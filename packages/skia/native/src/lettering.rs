//! Shape a laid line using the composition's font files, then paint its glyphs on the scene canvas.
use crate::{
    Drawing,
    scene::{Style, path_data},
};
use anyhow::{Context, Result};
use harfrust::{Buffer, Direction, ShapeOptions, ShaperFont};
use serde::Deserialize;
use skia_safe::{
    Canvas, ContourMeasureIter, Data, Font, FontHinting, FontMgr, Matrix, PathBuilder, Typeface,
};
use unicode_bidi::{BidiInfo, Level};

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

struct Glyph {
    font: usize,
    id: u16,
    x: f32,
    y: f32,
    advance: f32,
}

fn shape(text: &str, font: usize, size: f32, spacing: f32, faces: &[Face]) -> Result<Vec<Glyph>> {
    let bidi = BidiInfo::new(text, Some(Level::ltr()));
    let mut result = Vec::new();
    for paragraph in &bidi.paragraphs {
        let (levels, runs) = bidi.visual_runs(paragraph, paragraph.range.clone());
        for run in runs {
            let rtl = levels[run.start].is_rtl();
            // Keep combining marks with their base when possible, and use only declared faces.
            let mut spans: Vec<(usize, String)> = Vec::new();
            for c in text[run].chars() {
                let id = if faces[font].face.unichar_to_glyph(c as i32) != 0 {
                    font
                } else {
                    faces
                        .iter()
                        .position(|f| f.face.unichar_to_glyph(c as i32) != 0)
                        .unwrap_or(font)
                };
                if let Some(last) = spans.last_mut()
                    && last.0 == id
                {
                    last.1.push(c)
                } else {
                    spans.push((id, c.to_string()))
                }
            }
            if rtl {
                spans.reverse();
            }
            for (id, span) in spans {
                let face = &faces[id].shape;
                let factor = size / f32::from(face.units_per_em());
                let mut buf = Buffer::new();
                buf.push_str(&span);
                buf.set_direction(if rtl {
                    Direction::RightToLeft
                } else {
                    Direction::LeftToRight
                });
                buf.guess_segment_properties();
                harfrust::shape(&ShaperFont::new(face), &mut buf, ShapeOptions::new())
                    .context("could not shape text")?;
                let infos = buf.glyph_infos();
                for (i, (g, p)) in infos.iter().zip(buf.glyph_positions()).enumerate() {
                    let end = infos
                        .get(i + 1)
                        .is_none_or(|next| next.cluster != g.cluster);
                    result.push(Glyph {
                        font: id,
                        id: g.glyph_id as u16,
                        x: p.x_offset as f32 * factor,
                        y: -(p.y_offset as f32) * factor,
                        advance: p.x_advance as f32 * factor + if end { spacing } else { 0. },
                    });
                }
            }
        }
    }
    Ok(result)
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
    let faces = &frame.assets.fonts;
    let mut shaped = Vec::with_capacity(runs.len());
    let mut width = 0.;
    for run in runs {
        anyhow::ensure!(run.font < faces.len(), "missing declared font");
        let glyphs = shape(&run.text, run.font, run.size, spacing, faces)?;
        width += glyphs.iter().map(|g| g.advance).sum::<f32>();
        shaped.push((run, glyphs));
    }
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
    for (run, glyphs) in shaped {
        let mut outline = PathBuilder::new();
        let mut current = None;
        for g in glyphs {
            let (id, font) = current.get_or_insert_with(|| {
                (
                    g.font,
                    Font::from_typeface(faces[g.font].face.clone(), run.size),
                )
            });
            if *id != g.font {
                *id = g.font;
                *font = Font::from_typeface(faces[g.font].face.clone(), run.size);
            }
            font.set_hinting(FontHinting::None);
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
            if faces[g.font].color {
                run.paint.draw(canvas, outline.detach())?;
                run.paint.draw_color_glyph(canvas, font, g.id, &m)?;
            } else if let Some(path) = font.get_path(g.id) {
                outline.add_path_with_transform(&path, &m, None);
            }
            cursor += g.advance;
        }
        run.paint.draw(canvas, outline.detach())?;
    }
    canvas.restore_to_count(saved);
    Ok(())
}
