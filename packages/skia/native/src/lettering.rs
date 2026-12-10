//! Shape a laid line using the composition's font files, then paint its glyphs on the scene canvas.
use crate::{
    Drawing,
    scene::{Style, path_data},
};
use anyhow::{Context, Result};
use harfrust::{Buffer, Direction, Feature, Script, ShapeOptions, ShaperFont, Tag};
use serde::Deserialize;
use skia_safe::{
    Canvas, ContourMeasureIter, Data, Font, FontHinting, FontMgr, Matrix, PathBuilder, Rect,
    Typeface,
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

// Resolve visual order on the whole line. Style, font and script boundaries only divide a
// directional run into buffers that can be shaped together; their byte ranges stay logical.
fn visual_spans(
    text: &str,
    style_ends: &[usize],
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
                    && (last.style, last.font, last.script) == (style, font, script)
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
    let tracking = [
        Feature::new(Tag::new(b"liga"), 0, ..),
        Feature::new(Tag::new(b"clig"), 0, ..),
    ];
    let options = if spacing == 0. {
        ShapeOptions::new()
    } else {
        ShapeOptions::new().features(&tracking)
    };
    harfrust::shape(&ShaperFont::new(face), &mut buf, options).context("could not shape text")?;
    let infos = buf.glyph_infos();
    Ok(infos
        .iter()
        .zip(buf.glyph_positions())
        .enumerate()
        .map(|(i, (g, p))| {
            let end = infos
                .get(i + 1)
                .is_none_or(|next| next.cluster != g.cluster);
            Glyph {
                id: g.glyph_id as u16,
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
    let spans = visual_spans(&text, &style_ends, |style, cluster| {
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
        let glyphs = shape(&text, &span, &face.shape, run.size, spacing)?;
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
        ink: (!ink.is_empty()).then_some(ink),
        missing,
    })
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
    let mut outline = PathBuilder::new();
    let mut spans = shaped.into_iter().peekable();
    while let Some(ShapedSpan {
        style,
        face,
        glyphs,
    }) = spans.next()
    {
        let run = &runs[style];
        let font = drawing_font(face, run.size);
        for g in glyphs {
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
                run.paint.draw(canvas, outline.detach())?;
                run.paint.draw_color_glyph(canvas, &font, g.id, &m)?;
            } else if let Some(path) = font.get_path(g.id) {
                outline.add_path_with_transform(&path, &m, None);
            }
            cursor += g.advance;
        }
        if spans.peek().is_none_or(|next| next.style != style) {
            run.paint.draw(canvas, outline.detach())?;
        }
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
        let spans = visual_spans(text, &ends, |_, _| 0);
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
        let spans = visual_spans(text, &[text.len()], |_, _| 0);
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
        let spans = visual_spans(text, &[text.len()], |_, _| 0);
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
        let span = visual_spans(text, &[text.len()], |_, _| 0).pop().unwrap();
        let normal = shape(text, &span, &face, 32., 0.).unwrap();
        for spacing in [-1., 3.] {
            let tracked = shape(text, &span, &face, 32., spacing).unwrap();
            assert_eq!(tracked.len(), text.chars().count());
            assert!(normal.len() < tracked.len());
        }
    }
}
