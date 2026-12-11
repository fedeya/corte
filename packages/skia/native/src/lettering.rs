//! Shape a laid line using the composition's font files, then paint its glyphs on the scene canvas.
use crate::{
    Drawing,
    scene::{Style, path_data},
};
use anyhow::{Context, Result};
use harfrust::{Buffer, Direction, Feature, Script, ShapeOptions, ShaperFont, Tag};
use serde::Deserialize;
use skia_safe::{
    Canvas, ContourMeasureIter, Data, Font, FontHinting, FontMgr, Matrix, Paint, Path, PathBuilder,
    Rect, TileMode, Typeface, canvas::SaveLayerRec, image_filters,
};
use std::collections::BTreeSet;
use std::ops::Range;
use unicode_bidi::{BidiInfo, Level};
use unicode_segmentation::UnicodeSegmentation;

pub(crate) struct Face {
    shape: harfrust::Font,
    face: Typeface,
    color: bool,
}
impl Face {
    pub(crate) fn new(bytes: Vec<u8>) -> Result<Self> {
        let face = FontMgr::new()
            .new_from_data(Data::new_copy(&bytes), None)
            .context("could not load declared typeface")?;
        let shape = harfrust::Font::new(bytes, 0).context("could not read shaping tables")?;
        let color = [b"COLR", b"CBDT", b"sbix", b"SVG "]
            .iter()
            .any(|tag| face.get_table_size(u32::from_be_bytes(**tag)).is_some());
        Ok(Self { shape, face, color })
    }
}

#[derive(Copy, Clone, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Anchor {
    Start,
    Middle,
    End,
}
#[derive(Deserialize)]
pub struct Curve {
    d: String,
    offset: Option<f32>,
}
#[derive(Deserialize)]
pub struct Run {
    font: usize,
    size: f32,
    text: String,
    /// Where the run's glyphs go once the line is laid out, as SVG's `matrix(a b c d e f)` in the
    /// line's coordinates. It moves what's drawn, never the glyphs after it.
    matrix: Option<[f32; 6]>,
    /// Gaussian blur over the run's glyphs, in pixels.
    blur: Option<f32>,
    #[serde(flatten)]
    paint: Style,
}

pub struct TextRun<'a> {
    pub font: usize,
    pub size: f32,
    pub text: &'a str,
}

struct Glyph {
    id: u16,
    /// Where the glyph's cluster starts in the line's text, in bytes.
    cluster: usize,
    /// The run whose text the glyph's cluster starts in.
    style: usize,
    x: f32,
    y: f32,
    advance: f32,
}

struct Span {
    bytes: Range<usize>,
    style: usize,
    font: usize,
    script: Script,
    rtl: bool,
}

fn strong_script(c: char) -> Option<Script> {
    match harfrust::unicode::script(c as u32) {
        Script::COMMON | Script::INHERITED | Script::UNKNOWN => None,
        script => Some(script),
    }
}

// Resolve visual order on the whole line. Font and script boundaries, and styles that `shared`
// says can't be shaped together, divide a directional run into buffers; their byte ranges stay
// logical. Styles shaped together keep their kerning, and each glyph remembers its own style.
fn visual_spans(
    text: &str,
    style_ends: &[usize],
    shared: impl Fn(usize, usize) -> bool,
    mut font_for: impl FnMut(usize, &str) -> usize,
) -> Vec<Span> {
    let bidi = BidiInfo::new(text, Some(Level::ltr()));
    let mut spans: Vec<Span> = Vec::new();
    for paragraph in &bidi.paragraphs {
        let (levels, directions) = bidi.visual_runs(paragraph, paragraph.range.clone());
        for direction in directions {
            let rtl = levels[direction.start].is_rtl();
            let first = spans.len();
            let part = &text[direction.clone()];
            let mut script = part
                .chars()
                .find_map(strong_script)
                .unwrap_or(Script::COMMON);
            let mut style = style_ends.partition_point(|&end| end <= direction.start);
            for (offset, cluster) in part.grapheme_indices(true) {
                let start = direction.start + offset;
                let end = start + cluster.len();
                while style_ends[style] <= start {
                    style += 1;
                }
                let font = font_for(style, cluster);
                script = cluster.chars().find_map(strong_script).unwrap_or(script);
                if let Some(last) = spans[first..].last_mut()
                    && (last.font, last.script) == (font, script)
                    && shared(last.style, style)
                {
                    last.bytes.end = end;
                } else {
                    spans.push(Span {
                        bytes: start..end,
                        style,
                        font,
                        script,
                        rtl,
                    });
                }
            }
            if rtl {
                spans[first..].reverse();
            }
        }
    }
    spans
}

fn shape(
    text: &str,
    span: &Span,
    style_ends: &[usize],
    face: &harfrust::Font,
    size: f32,
    spacing: f32,
) -> Result<Vec<Glyph>> {
    let factor = size / f32::from(face.units_per_em());
    let mut buf = Buffer::new();
    buf.push_str(&text[span.bytes.clone()]);
    buf.set_pre_context(&text[..span.bytes.start]);
    buf.set_post_context(&text[span.bytes.end..]);
    buf.set_direction(if span.rtl {
        Direction::RightToLeft
    } else {
        Direction::LeftToRight
    });
    buf.set_script(Some(span.script));
    let optional = [Tag::new(b"liga"), Tag::new(b"clig")];
    // A ligature can't belong to two styles, a required one such as Arabic's lam-alef included: the
    // letters on either side of a style's edge stay apart, so each can move, fade or color on its
    // own. Kerning across it stays.
    let edges = style_ends
        .iter()
        .filter(|&&end| span.bytes.start < end && end < span.bytes.end)
        .flat_map(|&end| {
            let before = text[..end]
                .char_indices()
                .next_back()
                .map_or(end, |(i, _)| i);
            let after = text[end..]
                .chars()
                .next()
                .map_or(end, |c| end + c.len_utf8());
            let range = before - span.bytes.start..after - span.bytes.start;
            [Tag::new(b"liga"), Tag::new(b"clig"), Tag::new(b"rlig")]
                .map(|tag| Feature::new(tag, 0, range.clone()))
        });
    // Tracking separates the optional ligatures everywhere.
    let features: Vec<_> = if spacing == 0. {
        edges.collect()
    } else {
        optional
            .map(|tag| Feature::new(tag, 0, ..))
            .into_iter()
            .chain(edges)
            .collect()
    };
    harfrust::shape(
        &ShaperFont::new(face),
        &mut buf,
        ShapeOptions::new().features(&features),
    )
    .context("could not shape text")?;
    let infos = buf.glyph_infos();
    Ok(infos
        .iter()
        .zip(buf.glyph_positions())
        .enumerate()
        .map(|(i, (g, p))| {
            let end = infos
                .get(i + 1)
                .is_none_or(|next| next.cluster != g.cluster);
            let at = span.bytes.start + g.cluster as usize;
            Glyph {
                id: g.glyph_id as u16,
                cluster: at,
                style: style_ends.partition_point(|&end| end <= at),
                x: p.x_offset as f32 * factor,
                y: -(p.y_offset as f32) * factor,
                advance: p.x_advance as f32 * factor + if end { spacing } else { 0. },
            }
        })
        .collect())
}

struct ShapedSpan<'a> {
    style: usize,
    face: &'a Face,
    glyphs: Vec<Glyph>,
}

fn shape_line<'a>(
    faces: &'a [Face],
    runs: &[TextRun<'_>],
    spacing: f32,
    mut missing: impl FnMut(char),
) -> Result<(f32, Vec<ShapedSpan<'a>>)> {
    anyhow::ensure!(
        spacing.is_finite(),
        "letter spacing is outside Skia's coordinate range"
    );
    let mut text = String::new();
    let mut style_ends = Vec::with_capacity(runs.len());
    for run in runs {
        anyhow::ensure!(run.font < faces.len(), "missing declared font");
        anyhow::ensure!(
            run.size.is_finite(),
            "font size is outside Skia's coordinate range"
        );
        text.push_str(run.text);
        style_ends.push(text.len());
    }
    let shared = |a: usize, b: usize| runs[a].size == runs[b].size;
    let spans = visual_spans(&text, &style_ends, shared, |style, cluster| {
        let declared = runs[style].font;
        // Join controls and variation selectors are interpreted by the shaper. They do not
        // need standalone glyphs in a font that otherwise covers the grapheme.
        let has_glyph = |face: &Face, c: char| {
            matches!(c, '\u{200c}' | '\u{200d}' | '\u{fe00}'..='\u{fe0f}' | '\u{e0100}'..='\u{e01ef}')
                || face.face.unichar_to_glyph(c as i32) != 0
        };
        let covered = |face: &Face| cluster.chars().all(|c| has_glyph(face, c));
        if covered(&faces[declared]) {
            declared
        } else if let Some(fallback) = faces.iter().position(covered) {
            fallback
        } else {
            for c in cluster.chars().filter(|&c| !has_glyph(&faces[declared], c)) {
                missing(c);
            }
            declared
        }
    });
    let mut shaped = Vec::with_capacity(spans.len());
    let mut width = 0.;
    for span in spans {
        let run = &runs[span.style];
        let face = &faces[span.font];
        let glyphs = shape(&text, &span, &style_ends, &face.shape, run.size, spacing)?;
        width += glyphs.iter().map(|g| g.advance).sum::<f32>();
        shaped.push(ShapedSpan {
            style: span.style,
            face,
            glyphs,
        });
    }
    anyhow::ensure!(
        width.is_finite(),
        "the shaped line is outside Skia's coordinate range"
    );
    Ok((width, shaped))
}

pub struct TextMeasurement {
    pub width: f32,
    /// Each run's share of the width: the advances of the glyphs its text starts.
    pub runs: Vec<f32>,
    /// Where each run's glyphs start and end on the line, from its start, in the order they're
    /// drawn: a right-to-left run sits where bidi puts it. A run with no glyphs starts and ends at 0.
    pub extents: Vec<[f32; 2]>,
    pub ink: Option<Rect>,
    pub missing: BTreeSet<char>,
}

pub(crate) fn measure(
    faces: &[Face],
    runs: &[TextRun<'_>],
    spacing: f32,
    inspect: bool,
) -> Result<TextMeasurement> {
    let mut missing = BTreeSet::new();
    let (width, shaped) = shape_line(faces, runs, spacing, |c| {
        if inspect {
            missing.insert(c);
        }
    })?;
    let mut widths = vec![0.; runs.len()];
    let mut extents: Vec<Option<[f32; 2]>> = vec![None; runs.len()];
    let mut at = 0.;
    for glyph in shaped.iter().flat_map(|span| &span.glyphs) {
        widths[glyph.style] += glyph.advance;
        let [start, end] = extents[glyph.style].get_or_insert([at, at]);
        *start = start.min(at);
        *end = end.max(at + glyph.advance);
        at += glyph.advance;
    }
    let mut ink = Rect::default();
    if inspect {
        let mut cursor = 0.;
        for span in shaped {
            let font = drawing_font(span.face, runs[span.style].size);
            let ids: Vec<_> = span.glyphs.iter().map(|glyph| glyph.id).collect();
            let mut bounds = vec![Rect::default(); ids.len()];
            font.get_bounds(&ids, &mut bounds, None);
            for (glyph, bounds) in span.glyphs.into_iter().zip(bounds) {
                ink.join(bounds.with_offset((cursor + glyph.x, glyph.y)));
                cursor += glyph.advance;
            }
        }
    }
    Ok(TextMeasurement {
        width,
        runs: widths,
        extents: extents.into_iter().map(|e| e.unwrap_or([0., 0.])).collect(),
        ink: (!ink.is_empty()).then_some(ink),
        missing,
    })
}

/// A cluster of a shaped line: the smallest stretch of its text the shaper keeps together, a letter
/// with its marks, a ligature, an emoji, and where it is drawn.
pub struct ShapedCluster {
    /// Its stretch of the line's text, in bytes.
    pub start: usize,
    pub end: usize,
    /// The run its text starts in.
    pub style: usize,
    /// Where it starts along the line, from the line's start, and how far it advances.
    pub x: f32,
    pub advance: f32,
    /// Its glyphs' outlines as SVG path data, with the line's start on its baseline at `origin`.
    pub outline: String,
}

pub struct ShapedText {
    pub width: f32,
    /// In the order they're drawn, left to right.
    pub clusters: Vec<ShapedCluster>,
}

/// A line shaped as it's drawn, cluster by cluster, with each cluster's outline.
pub(crate) fn clusters(
    faces: &[Face],
    runs: &[TextRun<'_>],
    spacing: f32,
    origin: (f32, f32),
) -> Result<ShapedText> {
    let (width, shaped) = shape_line(faces, runs, spacing, |_| {})?;
    let mut clusters: Vec<ShapedCluster> = Vec::new();
    let mut outlines: Vec<PathBuilder> = Vec::new();
    let mut cursor = 0.;
    for span in &shaped {
        let font = drawing_font(span.face, runs[span.style].size);
        for g in &span.glyphs {
            if clusters.last().is_none_or(|last| last.start != g.cluster) {
                clusters.push(ShapedCluster {
                    start: g.cluster,
                    end: g.cluster,
                    style: g.style,
                    x: cursor,
                    advance: 0.,
                    outline: String::new(),
                });
                outlines.push(PathBuilder::new());
            }
            if let (Some(cluster), Some(outline)) = (clusters.last_mut(), outlines.last_mut()) {
                cluster.advance += g.advance;
                if let Some(path) = font.get_path(g.id) {
                    outline.add_path_with_transform(
                        &path,
                        &Matrix::translate((origin.0 + cursor + g.x, origin.1 + g.y)),
                        None,
                    );
                }
            }
            cursor += g.advance;
        }
    }
    // A cluster's text runs to where the next one, in the text's order, starts.
    let total: usize = runs.iter().map(|run| run.text.len()).sum();
    let mut starts: Vec<usize> = clusters.iter().map(|cluster| cluster.start).collect();
    starts.sort_unstable();
    starts.dedup();
    for (cluster, mut outline) in clusters.iter_mut().zip(outlines) {
        let next = starts.partition_point(|&start| start <= cluster.start);
        cluster.end = starts.get(next).copied().unwrap_or(total);
        cluster.outline = skia_safe::utils::parse_path::to_svg(&outline.detach());
    }
    Ok(ShapedText { width, clusters })
}

fn drawing_font(face: &Face, size: f32) -> Font {
    let mut font = Font::from_typeface(face.face.clone(), size);
    font.set_hinting(FontHinting::None);
    font
}

pub(crate) fn draw(
    canvas: &Canvas,
    frame: &Drawing,
    x: f32,
    y: f32,
    runs: &[Run],
    spacing: f32,
    anchor: Option<Anchor>,
    curve: Option<&Curve>,
) -> Result<()> {
    let text_runs: Vec<_> = runs
        .iter()
        .map(|run| TextRun {
            font: run.font,
            size: run.size,
            text: &run.text,
        })
        .collect();
    let (width, shaped) = shape_line(&frame.assets.fonts, &text_runs, spacing, |_| {})?;
    let saved = canvas.save();
    let (x, y) = if curve.is_some() {
        canvas.translate((x, y));
        (0., 0.)
    } else {
        (x, y)
    };
    let mut length = 0.;
    let contours = curve.map(|c| {
        ContourMeasureIter::new(&path_data(&c.d, None), false, Some(4.))
            .map(|measure| {
                let start = length;
                length += measure.length();
                (start, measure)
            })
            .collect::<Vec<_>>()
    });
    let mut cursor = curve.map_or(0., |c| c.offset.unwrap_or(0.) * length)
        - match anchor {
            Some(Anchor::Middle) => width * 0.5,
            Some(Anchor::End) => width,
            _ => 0.,
        };
    // Consecutive glyphs of one run fill one outline, painted once in the run's style. A run with a
    // blur is painted in a layer of its own that blurs it.
    let paint = |style: usize, outline: Option<Path>, color: Option<(&Font, u16, &Matrix)>| {
        let run = &runs[style];
        let saved = canvas.save();
        if let Some(r) = run.blur.filter(|r| *r > 0.) {
            let mut layer = Paint::default();
            layer.set_image_filter(image_filters::blur((r, r), TileMode::Decal, None, None));
            canvas.save_layer(&SaveLayerRec::default().paint(&layer));
        }
        // The run moves as a node does: its fill and stroke, a gradient's too, move with its glyphs.
        if let Some([a, b, c, d, e, f]) = run.matrix {
            canvas.concat(&Matrix::new_all(a, c, e, b, d, f, 0., 0., 1.));
        }
        if let Some(outline) = outline {
            run.paint.draw(canvas, outline)?;
        }
        if let Some((font, id, m)) = color {
            run.paint.draw_color_glyph(canvas, font, id, m)?;
        }
        canvas.restore_to_count(saved);
        anyhow::Ok(())
    };
    let mut outline = PathBuilder::new();
    let mut holding: Option<usize> = None;
    for ShapedSpan {
        style,
        face,
        glyphs,
    } in shaped
    {
        let font = drawing_font(face, runs[style].size);
        for g in glyphs {
            if let Some(held) = holding.filter(|&held| held != g.style) {
                paint(held, Some(outline.detach()), None)?;
            }
            holding = Some(g.style);
            let mut m = Matrix::translate((x + cursor + g.x, y + g.y));
            if let Some(contours) = &contours {
                let middle = cursor + g.advance * 0.5;
                if middle < 0. || middle > length {
                    cursor += g.advance;
                    continue;
                }
                let index = contours
                    .partition_point(|(start, _)| *start <= middle)
                    .saturating_sub(1);
                if let Some((p, t)) = contours
                    .get(index)
                    .and_then(|(start, measure)| measure.pos_tan(middle - start))
                {
                    m = Matrix::translate((x + p.x, y + p.y));
                    m.pre_rotate(t.y.atan2(t.x).to_degrees(), None);
                    m.pre_translate((g.x - g.advance * 0.5, g.y));
                }
            }
            if face.color {
                paint(g.style, Some(outline.detach()), Some((&font, g.id, &m)))?;
            } else if let Some(path) = font.get_path(g.id) {
                outline.add_path_with_transform(&path, &m, None);
            }
            cursor += g.advance;
        }
    }
    if let Some(held) = holding {
        paint(held, Some(outline.detach()), None)?;
    }
    canvas.restore_to_count(saved);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bidi_reorders_styles_within_a_directional_run() {
        let text = "Title אבג דהו 42";
        let ends = [
            "Title ".len(),
            "Title אבג ".len(),
            "Title אבג דהו".len(),
            text.len(),
        ];
        let spans = visual_spans(text, &ends, |a, b| a == b, |_, _| 0);
        let words: Vec<_> = spans
            .iter()
            .filter(|s| s.rtl && !text[s.bytes.clone()].trim().is_empty())
            .map(|s| (s.style, text[s.bytes.clone()].trim()))
            .collect();
        assert_eq!(words, [(2, "דהו"), (1, "אבג")]);
    }

    #[test]
    fn itemizes_scripts_even_when_direction_font_and_style_are_shared() {
        let text = "(Title) नमस्ते";
        let spans = visual_spans(text, &[text.len()], |_, _| true, |_, _| 0);
        let items: Vec<_> = spans
            .iter()
            .map(|s| (&text[s.bytes.clone()], s.script))
            .collect();
        assert_eq!(
            items,
            [("(Title) ", Script::LATIN), ("नमस्ते", Script::DEVANAGARI)]
        );
    }

    #[test]
    fn script_boundaries_preserve_graphemes() {
        let text = "a\u{0483}Б";
        let spans = visual_spans(text, &[text.len()], |_, _| true, |_, _| 0);
        let items: Vec<_> = spans
            .iter()
            .map(|s| (&text[s.bytes.clone()], s.script))
            .collect();
        assert_eq!(
            items,
            [("a\u{0483}", Script::LATIN), ("Б", Script::CYRILLIC)]
        );
    }

    #[test]
    fn tracking_separates_optional_ligatures() {
        let bytes =
            include_bytes!("../../../../examples/cuadro/assets/fonts/IMFellEnglish-Italic.ttf");
        let face = harfrust::Font::new(bytes.to_vec(), 0).unwrap();
        let text = "office";
        let ends = [text.len()];
        let span = visual_spans(text, &ends, |_, _| true, |_, _| 0)
            .pop()
            .unwrap();
        let normal = shape(text, &span, &ends, &face, 32., 0.).unwrap();
        for spacing in [-1., 3.] {
            let tracked = shape(text, &span, &ends, &face, 32., spacing).unwrap();
            assert_eq!(tracked.len(), text.chars().count());
            assert!(normal.len() < tracked.len());
        }
    }

    fn italic() -> Face {
        let bytes =
            include_bytes!("../../../../examples/cuadro/assets/fonts/IMFellEnglish-Italic.ttf");
        Face::new(bytes.to_vec()).unwrap()
    }

    fn runs<'a>(parts: &[&'a str]) -> Vec<TextRun<'a>> {
        parts
            .iter()
            .map(|&text| TextRun {
                font: 0,
                size: 64.,
                text,
            })
            .collect()
    }

    #[test]
    fn styles_split_one_at_a_time_keep_the_whole_lines_kerning() {
        let faces = [italic()];
        for text in ["AVATAR", "Toward", "office"] {
            let whole = measure(&faces, &runs(&[text]), 0., false).unwrap();
            let letters: Vec<_> = text
                .char_indices()
                .map(|(i, c)| &text[i..i + c.len_utf8()])
                .collect();
            let split = measure(&faces, &runs(&letters), 0., false).unwrap();
            let apart: f32 = letters
                .iter()
                .map(|&letter| measure(&faces, &runs(&[letter]), 0., false).unwrap().width)
                .sum();
            // The line is as wide as the word set whole, but for the ligatures it no longer forms.
            if text != "office" {
                assert!((split.width - whole.width).abs() < 1e-3, "{text}");
                assert!(whole.width < apart, "{text} has no kerning to keep");
            }
            assert_eq!(split.runs.len(), letters.len());
            assert!((split.runs.iter().sum::<f32>() - split.width).abs() < 1e-3);
        }
    }

    #[test]
    fn a_ligature_never_spans_two_styles() {
        let faces = [italic()];
        let text = "office";
        let ends = [2, text.len()];
        let span = visual_spans(text, &ends, |_, _| true, |_, _| 0)
            .pop()
            .unwrap();
        let glyphs = shape(text, &span, &ends, &faces[0].shape, 32., 0.).unwrap();
        let styles: Vec<_> = glyphs.iter().map(|g| g.style).collect();
        // "of" and "fice": the "ff" can't join across the edge, while "fi" may still form inside.
        assert_eq!(styles.iter().filter(|&&s| s == 0).count(), 2);
        assert!(styles.windows(2).all(|w| w[0] <= w[1]));
    }
}
