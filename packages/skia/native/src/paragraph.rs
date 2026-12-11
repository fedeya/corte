//! Lays a paragraph out with Parley: where its lines break, where each glyph goes, which run each
//! cluster belongs to. Measuring text and drawing it both call `lay`, so what's measured is what's
//! drawn.
use anyhow::{Result, ensure};
use parley::fontique::{Blob, FontInfoOverride};
use parley::{
    FontContext, FontFamily, FontFamilyName, InlineBox, Layout, LayoutContext,
    PositionedLayoutItem, StyleProperty, VerticalAlign,
};
use std::borrow::Cow;
use std::collections::HashMap;
use std::ops::Range;
use std::sync::{Arc, Mutex};

/// The object replacement character a badge stands in the text as.
const BOX: char = '\u{FFFC}';

struct Contexts {
    fonts: FontContext,
    layouts: LayoutContext<u32>,
}

/// The declared fonts, registered with Parley under names of their own, so a run's font is the one
/// it names and the others are its fallbacks, in the order they were declared.
pub struct Engine {
    contexts: Mutex<Contexts>,
    /// Each font's blob id, by its index: which declared font a shaped run fell on.
    fonts: HashMap<u64, usize>,
    names: Vec<String>,
}

impl Engine {
    pub fn new(fonts: &[Vec<u8>]) -> Result<Self> {
        let mut context = FontContext::new();
        let mut ids = HashMap::new();
        let mut names = Vec::with_capacity(fonts.len());
        for (index, bytes) in fonts.iter().enumerate() {
            let blob = Blob::new(Arc::new(bytes.clone()));
            ids.insert(blob.id(), index);
            let name = format!("corte font {index}");
            let registered = context.collection.register_fonts(
                blob,
                Some(FontInfoOverride {
                    family_name: Some(&name),
                    ..Default::default()
                }),
            );
            ensure!(!registered.is_empty(), "declared font {index} has no face");
            names.push(name);
        }
        Ok(Self {
            contexts: Mutex::new(Contexts {
                fonts: context,
                layouts: LayoutContext::new(),
            }),
            fonts: ids,
            names,
        })
    }
}

/// A stretch of a paragraph in one font and size, or a badge: a box of `badge` width standing in
/// the line where its text would be.
pub struct Run<'a> {
    pub text: &'a str,
    pub font: usize,
    pub size: f32,
    pub badge: Option<f32>,
}

pub struct Glyph {
    pub font: usize,
    pub id: u32,
    /// From the line's start, and from its baseline.
    pub x: f32,
    pub y: f32,
}

/// What the shaper keeps together: a letter and its marks, a ligature, an emoji.
pub struct Cluster {
    pub run: usize,
    /// Its stretch of the paragraph's text, in bytes.
    pub text: Range<usize>,
    pub x: f32,
    pub advance: f32,
    pub glyphs: Range<usize>,
    /// The font has no glyph for it.
    pub missing: bool,
}

/// Where a run is on a line: from the first of its clusters there to the last, as drawn.
pub struct Piece {
    pub run: usize,
    pub x: f32,
    pub width: f32,
    /// Its clusters' advances, signed: a letter spacing below the glyphs' runs it back.
    pub advance: f32,
}

pub struct Line {
    pub text: Range<usize>,
    /// The line's advance without the spaces it breaks at.
    pub advance: f32,
    pub glyphs: Vec<Glyph>,
    /// In the order they're drawn, left to right.
    pub clusters: Vec<Cluster>,
    /// In the runs' order.
    pub pieces: Vec<Piece>,
}

pub struct Paragraph {
    /// The runs' text joined, a badge as one object replacement character.
    pub text: String,
    /// Where each run starts in `text`, in bytes.
    pub starts: Vec<usize>,
    pub lines: Vec<Line>,
}

/// Lays `runs` out as one paragraph, `spacing` between letters, broken into lines no wider than
/// `width` where Unicode allows a break, and at every "\n".
pub fn lay(
    engine: &Engine,
    runs: &[Run<'_>],
    spacing: f32,
    width: Option<f32>,
) -> Result<Paragraph> {
    ensure!(
        spacing.is_finite(),
        "letter spacing is outside Skia's coordinate range"
    );
    let mut text = String::new();
    let mut starts = Vec::with_capacity(runs.len());
    for run in runs {
        ensure!(run.font < engine.names.len(), "missing declared font");
        ensure!(
            run.size.is_finite() && run.size >= 0.,
            "font size is outside Skia's coordinate range"
        );
        starts.push(text.len());
        if run.badge.is_some() {
            text.push(BOX);
        } else {
            text.push_str(run.text);
        }
    }
    let mut guard = engine
        .contexts
        .lock()
        .map_err(|_| anyhow::anyhow!("text layout poisoned"))?;
    let Contexts { fonts, layouts } = &mut *guard;
    let mut builder = layouts.ranged_builder(fonts, &text, 1., false);
    if spacing != 0. {
        builder.push_default(StyleProperty::LetterSpacing(spacing));
    }
    let family = |font: usize| {
        // Its own font first, then every other declared one, for what it has no glyph for.
        let mut order: Vec<FontFamilyName<'_>> = vec![FontFamilyName::named(&engine.names[font])];
        order.extend(
            engine
                .names
                .iter()
                .enumerate()
                .filter(|&(index, _)| index != font)
                .map(|(_, name)| FontFamilyName::named(name)),
        );
        FontFamily::List(Cow::Owned(order))
    };
    for (index, run) in runs.iter().enumerate() {
        let start = starts[index];
        let end = if run.badge.is_some() {
            start + BOX.len_utf8()
        } else {
            start + run.text.len()
        };
        let range = start..end;
        builder.push(StyleProperty::FontFamily(family(run.font)), range.clone());
        builder.push(StyleProperty::FontSize(run.size), range.clone());
        builder.push(StyleProperty::Brush(index as u32), range);
        if let Some(width) = run.badge {
            builder.push_inline_box(InlineBox {
                id: index as u64,
                index: start,
                width,
                height: run.size,
                baseline: None,
                vertical_align: VerticalAlign::BASELINE,
            });
        }
    }
    let mut layout: Layout<u32> = builder.build(&text);
    layout.break_all_lines(width.map(|width| width.max(0.)));
    let lines = layout
        .lines()
        .map(|line| lay_line(engine, &line, &text))
        .collect();
    Ok(Paragraph {
        text,
        starts,
        lines,
    })
}

fn lay_line(engine: &Engine, line: &parley::Line<'_, u32>, text: &str) -> Line {
    let metrics = line.metrics();
    // The spaces and the "\n" a line breaks at belong to neither line.
    let range = line.text_range();
    let end = range.start + text[range.clone()].trim_end().len();
    let origin = metrics.offset;
    let mut glyphs = Vec::new();
    // Each cluster, and whether it continues the ligature the cluster before it in the text starts.
    let mut laid: Vec<(Cluster, bool)> = Vec::new();
    let mut seen = Vec::new();
    for item in line.items() {
        match item {
            PositionedLayoutItem::GlyphRun(glyph_run) => {
                // A shaped run is drawn as glyph runs, one per style; its first, in the order
                // they're drawn, starts where the run does: lay its clusters out from there.
                let run = glyph_run.run();
                if seen.contains(&run.index()) {
                    continue;
                }
                seen.push(run.index());
                let font = engine
                    .fonts
                    .get(&run.font().data.id())
                    .copied()
                    .unwrap_or(0);
                let mut pen = glyph_run.offset() - origin;
                for cluster in run.visual_clusters() {
                    let first = glyphs.len();
                    let mut x = pen;
                    let mut missing = false;
                    for glyph in cluster.glyphs() {
                        missing |= glyph.id == 0;
                        glyphs.push(Glyph {
                            font,
                            id: glyph.id,
                            x: x + glyph.x,
                            y: -glyph.y,
                        });
                        x += glyph.advance;
                    }
                    laid.push((
                        Cluster {
                            run: cluster.style().brush as usize,
                            text: cluster.text_range(),
                            x: pen,
                            advance: cluster.advance(),
                            glyphs: first..glyphs.len(),
                            missing,
                        },
                        cluster.is_ligature_continuation(),
                    ));
                    pen += cluster.advance();
                }
            }
            PositionedLayoutItem::InlineBox(placed) => laid.push((
                Cluster {
                    run: placed.id as usize,
                    text: 0..0,
                    x: placed.x - origin,
                    advance: placed.width,
                    glyphs: glyphs.len()..glyphs.len(),
                    missing: false,
                },
                false,
            )),
        }
    }
    // A ligature is one cluster over all the letters it joins, in the run of the letter it starts
    // with, as its glyph is drawn in that run's style.
    let mut clusters: Vec<Cluster> = Vec::with_capacity(laid.len());
    let laid = laid
        .into_iter()
        .filter(|(cluster, _)| cluster.text.start < end || cluster.text.is_empty());
    let (starts, continuations): (Vec<_>, Vec<_>) = laid.partition(|(_, continues)| !continues);
    clusters.extend(starts.into_iter().map(|(cluster, _)| cluster));
    let mut continuations: Vec<Cluster> = continuations
        .into_iter()
        .map(|(cluster, _)| cluster)
        .collect();
    continuations.sort_by_key(|cluster| cluster.text.start);
    for continuation in continuations {
        if let Some(start) = clusters.iter_mut().find(|cluster| {
            cluster.text.end == continuation.text.start && cluster.text.start < cluster.text.end
        }) {
            start.text.end = continuation.text.end;
            let (low, high) = (
                start.x.min(continuation.x),
                (start.x + start.advance).max(continuation.x + continuation.advance),
            );
            start.x = low;
            start.advance = high - low;
        }
    }
    let mut pieces: Vec<Piece> = Vec::new();
    for cluster in &clusters {
        let (low, high) = if cluster.advance >= 0. {
            (cluster.x, cluster.x + cluster.advance)
        } else {
            (cluster.x + cluster.advance, cluster.x)
        };
        match pieces.iter_mut().find(|piece| piece.run == cluster.run) {
            Some(piece) => {
                let right = (piece.x + piece.width).max(high);
                piece.x = piece.x.min(low);
                piece.width = right - piece.x;
                piece.advance += cluster.advance;
            }
            None => pieces.push(Piece {
                run: cluster.run,
                x: low,
                width: high - low,
                advance: cluster.advance,
            }),
        }
    }
    pieces.sort_by_key(|piece| piece.run);
    Line {
        text: range.start..end,
        advance: metrics.advance - metrics.hanging_advance,
        glyphs,
        clusters,
        pieces,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const INTER: &[u8] =
        include_bytes!("../../../../examples/hello-video/assets/Inter-SemiBold.otf");
    const FELL: &[u8] =
        include_bytes!("../../../../examples/cuadro/assets/fonts/IMFellEnglish-Italic.ttf");

    fn engine() -> Engine {
        Engine::new(&[INTER.to_vec(), FELL.to_vec()]).unwrap()
    }

    fn run(text: &str, font: usize) -> Run<'_> {
        Run {
            text,
            font,
            size: 100.,
            badge: None,
        }
    }

    fn lines(paragraph: &Paragraph) -> Vec<&str> {
        paragraph
            .lines
            .iter()
            .map(|line| paragraph.text[line.text.clone()].trim_end())
            .collect()
    }

    #[test]
    fn a_word_split_in_runs_keeps_its_kerning() {
        let engine = engine();
        let whole = lay(&engine, &[run("AVATAR", 0)], 0., None).unwrap();
        let letters: Vec<_> = ["A", "V", "A", "T", "A", "R"]
            .iter()
            .map(|l| run(l, 0))
            .collect();
        let split = lay(&engine, &letters, 0., None).unwrap();
        assert!((whole.lines[0].advance - split.lines[0].advance).abs() < 1e-3);
        assert_eq!(split.lines[0].pieces.len(), 6);
    }

    #[test]
    fn a_ligature_is_one_cluster_in_the_run_it_starts_in() {
        let engine = engine();
        let laid = lay(&engine, &[run("of", 1), run("fice", 1)], 0., None).unwrap();
        let clusters: Vec<_> = laid.lines[0]
            .clusters
            .iter()
            .map(|c| (c.run, &laid.text[c.text.clone()]))
            .collect();
        assert!(clusters.contains(&(0, "ffi")), "{clusters:?}");
        let text: String = clusters.iter().map(|(_, t)| *t).collect();
        assert_eq!(text, "office");
    }

    #[test]
    fn right_to_left_runs_are_where_bidi_draws_them() {
        let engine = engine();
        let laid = lay(&engine, &[run("אב ", 0), run("גד", 0)], 0., None).unwrap();
        let pieces = &laid.lines[0].pieces;
        assert!(pieces[0].x > pieces[1].x);
    }

    #[test]
    fn lines_break_at_spaces_not_at_no_break_spaces_nor_inside_a_word() {
        let engine = engine();
        let word = lay(&engine, &[run("aaa", 0)], 0., None).unwrap().lines[0].advance;
        let nbsp = lay(&engine, &[run("aaa\u{a0}bbb ccc", 0)], 0., Some(word + 4.)).unwrap();
        assert_eq!(lines(&nbsp), ["aaa\u{a0}bbb", "ccc"]);
        let joined = lay(
            &engine,
            &[run("x aaa", 0), run("bbb", 0)],
            0.,
            Some(word + 4.),
        )
        .unwrap();
        assert_eq!(lines(&joined), ["x", "aaabbb"]);
    }

    #[test]
    fn a_badge_takes_its_width_on_the_line() {
        let engine = engine();
        let laid = lay(
            &engine,
            &[
                run("a ", 0),
                Run {
                    text: "key",
                    font: 0,
                    size: 100.,
                    badge: Some(300.),
                },
                run(" b", 0),
            ],
            0.,
            None,
        )
        .unwrap();
        let badge = laid.lines[0]
            .pieces
            .iter()
            .find(|piece| piece.run == 1)
            .unwrap();
        assert!((badge.width - 300.).abs() < 1e-3);
    }

    #[test]
    fn tracking_below_the_advances_runs_a_line_back() {
        let engine = engine();
        let laid = lay(
            &engine,
            &[Run {
                size: 30.,
                ..run("AA", 0)
            }],
            -60.,
            None,
        )
        .unwrap();
        assert!(laid.lines[0].advance < 0.);
    }

    #[test]
    fn a_letter_a_font_lacks_falls_back_to_another_declared_one() {
        let engine = engine();
        // IM Fell has no arrow; Inter does.
        let laid = lay(&engine, &[run("a→", 1)], 0., None).unwrap();
        assert!(
            laid.lines[0]
                .clusters
                .iter()
                .all(|cluster| !cluster.missing)
        );
    }
}
