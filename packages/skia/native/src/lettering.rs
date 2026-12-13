//! Paint text as `paragraph::lay` lays it out, with the composition's font files, on the scene canvas.
use crate::{
    Drawing,
    scene::{Style, path_data},
};
use anyhow::{Context, Result};
use serde::Deserialize;
use skia_safe::{
    Canvas, ContourMeasureIter, Data, Font, FontHinting, FontMgr, Matrix, Paint, Path, PathBuilder,
    Rect, TileMode, Typeface, canvas::SaveLayerRec, image_filters,
};
use std::cell::RefCell;
use std::collections::HashMap;

pub(crate) struct Face {
    face: Typeface,
    color: bool,
}
impl Face {
    pub(crate) fn new(bytes: &[u8]) -> Result<Self> {
        let face = FontMgr::new()
            .new_from_data(Data::new_copy(bytes), None)
            .context("could not load declared typeface")?;
        let color = [b"COLR", b"CBDT", b"sbix", b"SVG "]
            .iter()
            .any(|tag| face.get_table_size(u32::from_be_bytes(**tag)).is_some());
        Ok(Self { face, color })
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
    /// A badge's width: the run is a box that wide on its line, its lettering drawn on its own.
    badge: Option<f32>,
    #[serde(flatten)]
    paint: Style,
}

fn drawing_font(face: &Face, size: f32) -> Font {
    let mut font = Font::from_typeface(face.face.clone(), size);
    font.set_hinting(FontHinting::None);
    font
}

/// The size outlines are kept at: the one Skia itself cuts every outline at before scaling it.
const OUTLINE_SIZE: f32 = 64.;

thread_local! {
    // Each glyph's outline at `OUTLINE_SIZE`, by its typeface, on the thread that draws with it.
    // Skia finds an outline behind a lock all its threads share, so frames drawn at once would
    // wait on each other for every letter; unhinted, an outline only scales with the font's size.
    static OUTLINES: RefCell<HashMap<(u32, u16), Option<Path>>> = RefCell::new(HashMap::new());
}

/// A glyph's outline at `size`, from its origin on the baseline, added to `outline` where `place`
/// puts it.
fn add_outline(outline: &mut PathBuilder, face: &Face, id: u16, size: f32, place: &Matrix) {
    const KEPT: usize = 1 << 15;
    let key = (u32::from(face.face.unique_id()), id);
    let path = OUTLINES.with_borrow_mut(|outlines| {
        if outlines.len() >= KEPT && !outlines.contains_key(&key) {
            outlines.clear();
        }
        outlines
            .entry(key)
            .or_insert_with(|| drawing_font(face, OUTLINE_SIZE).get_path(id))
            .clone()
    });
    if let Some(path) = path {
        let mut m = *place;
        m.pre_scale((size / OUTLINE_SIZE, size / OUTLINE_SIZE), None);
        outline.add_path_with_transform(&path, &m, None);
    }
}

#[allow(clippy::too_many_arguments)]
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
    let laid_runs: Vec<_> = runs
        .iter()
        .map(|run| crate::paragraph::Run {
            text: &run.text,
            font: run.font,
            size: run.size,
            badge: None,
        })
        .collect();
    // One line, laid out by the engine that lays out every text: its lines run on one after another.
    let laid = frame.assets.lay_text(&laid_runs, spacing, None)?;
    let width: f32 = laid.lines.iter().map(|line| line.advance).sum();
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
    let mut start = curve.map_or(0., |c| c.offset.unwrap_or(0.) * length)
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
        if let Some([a, b, c, d, e, f]) = run.matrix {
            canvas.concat(&Matrix::new_all(a, c, e, b, d, f, 0., 0., 1.));
        }
        if let Some(r) = run.blur.filter(|r| *r > 0.) {
            let mut layer = Paint::default();
            layer.set_image_filter(image_filters::blur((r, r), TileMode::Decal, None, None));
            canvas.save_layer(&SaveLayerRec::default().paint(&layer));
        }
        if let Some(outline) = outline {
            run.paint.draw(canvas, frame, outline)?;
        }
        if let Some((font, id, m)) = color {
            run.paint.draw_color_glyph(canvas, frame, font, id, m)?;
        }
        canvas.restore_to_count(saved);
        anyhow::Ok(())
    };
    let mut outline = PathBuilder::new();
    let mut holding: Option<usize> = None;
    for line in &laid.lines {
        for cluster in &line.clusters {
            if let Some(held) = holding.filter(|&held| held != cluster.run) {
                paint(held, Some(outline.detach()), None)?;
            }
            holding = Some(cluster.run);
            // Along a curve, a cluster stands on the point its middle reaches, turned with the curve.
            let middle = start + cluster.x + cluster.advance * 0.5;
            let place = match &contours {
                None => Some(Matrix::translate((x + start, y))),
                Some(contours) => {
                    if middle < 0. || middle > length {
                        None
                    } else {
                        let index = contours
                            .partition_point(|(from, _)| *from <= middle)
                            .saturating_sub(1);
                        contours
                            .get(index)
                            .and_then(|(from, measure)| measure.pos_tan(middle - from))
                            .map(|(p, t)| {
                                let mut m = Matrix::translate((x + p.x, y + p.y));
                                m.pre_rotate(t.y.atan2(t.x).to_degrees(), None);
                                m.pre_translate((-cluster.x - cluster.advance * 0.5, 0.));
                                m
                            })
                    }
                }
            };
            let Some(place) = place else { continue };
            for glyph in &line.glyphs[cluster.glyphs.clone()] {
                let face = &frame.assets.fonts[glyph.font];
                let size = runs[cluster.run].size;
                let Ok(id) = u16::try_from(glyph.id) else {
                    continue;
                };
                let mut m = place;
                m.pre_translate((glyph.x, glyph.y));
                if face.color {
                    let font = drawing_font(face, size);
                    paint(cluster.run, Some(outline.detach()), Some((&font, id, &m)))?;
                } else {
                    add_outline(&mut outline, face, id, size, &m);
                }
            }
        }
        start += line.advance;
    }
    if let Some(held) = holding {
        paint(held, Some(outline.detach()), None)?;
    }
    canvas.restore_to_count(saved);
    Ok(())
}

/// Draws a paragraph as `paragraph::lay` lays it out, each line's first baseline at `y` and the next
/// `line_advance` below, pinned at `x` by `anchor`; each run in its style, moved by its matrix.
#[allow(clippy::too_many_arguments)]
pub(crate) fn draw_paragraph(
    canvas: &Canvas,
    frame: &Drawing,
    x: f32,
    y: f32,
    line_advance: f32,
    runs: &[Run],
    spacing: f32,
    width: Option<f32>,
    anchor: Option<Anchor>,
) -> Result<()> {
    let laid_runs: Vec<_> = runs
        .iter()
        .map(|run| crate::paragraph::Run {
            text: &run.text,
            font: run.font,
            size: run.size,
            badge: run.badge,
        })
        .collect();
    let laid = frame.assets.lay_text(&laid_runs, spacing, width)?;
    // Consecutive glyphs of one run fill one outline, painted once in the run's style, moved by its
    // matrix with its paint, and blurred in a layer of its own measured in the moved space.
    let paint = |style: usize, outline: Option<Path>, color: Option<(&Font, u16, &Matrix)>| {
        let run = &runs[style];
        let saved = canvas.save();
        if let Some([a, b, c, d, e, f]) = run.matrix {
            canvas.concat(&Matrix::new_all(a, c, e, b, d, f, 0., 0., 1.));
        }
        if let Some(r) = run.blur.filter(|r| *r > 0.) {
            let mut layer = Paint::default();
            layer.set_image_filter(image_filters::blur((r, r), TileMode::Decal, None, None));
            canvas.save_layer(&SaveLayerRec::default().paint(&layer));
        }
        if let Some(outline) = outline {
            run.paint.draw(canvas, frame, outline)?;
        }
        if let Some((font, id, m)) = color {
            run.paint.draw_color_glyph(canvas, frame, font, id, m)?;
        }
        canvas.restore_to_count(saved);
        anyhow::Ok(())
    };
    for (index, line) in laid.lines.iter().enumerate() {
        let left = x - match anchor {
            Some(Anchor::Middle) => line.advance * 0.5,
            Some(Anchor::End) => line.advance,
            _ => 0.,
        };
        let baseline = y + index as f32 * line_advance;
        let mut outline = PathBuilder::new();
        let mut holding: Option<usize> = None;
        for cluster in &line.clusters {
            if runs[cluster.run].badge.is_some() {
                continue;
            }
            if let Some(held) = holding.filter(|&held| held != cluster.run) {
                paint(held, Some(outline.detach()), None)?;
            }
            holding = Some(cluster.run);
            for glyph in &line.glyphs[cluster.glyphs.clone()] {
                let face = &frame.assets.fonts[glyph.font];
                let size = runs[cluster.run].size;
                let Ok(id) = u16::try_from(glyph.id) else {
                    continue;
                };
                let m = Matrix::translate((left + glyph.x, baseline + glyph.y));
                if face.color {
                    let font = drawing_font(face, size);
                    paint(cluster.run, Some(outline.detach()), Some((&font, id, &m)))?;
                } else {
                    add_outline(&mut outline, face, id, size, &m);
                }
            }
        }
        if let Some(held) = holding {
            paint(held, Some(outline.detach()), None)?;
        }
    }
    Ok(())
}

/// What inspecting a laid line needs besides its layout: where its glyphs put ink, from its start
/// on its baseline, and, with an origin, each cluster's glyphs as SVG path data placed there.
pub struct LineDetail {
    pub ink: Option<Rect>,
    /// Each run's ink from the same origin, before the run's own motion.
    pub by_run: HashMap<usize, Rect>,
    pub outlines: Vec<String>,
}

pub(crate) fn paragraph_detail(
    faces: &[Face],
    laid: &crate::paragraph::Paragraph,
    sizes: &[f32],
    origins: Option<&[(f32, f32)]>,
) -> Vec<LineDetail> {
    laid.lines
        .iter()
        .enumerate()
        .map(|(index, line)| {
            let mut ink = Rect::default();
            let mut by_run = HashMap::<usize, Rect>::new();
            let origin = origins.and_then(|origins| origins.get(index).copied());
            let mut outlines = Vec::new();
            for cluster in &line.clusters {
                let size = sizes.get(cluster.run).copied().unwrap_or(0.);
                let mut outline = PathBuilder::new();
                for glyph in &line.glyphs[cluster.glyphs.clone()] {
                    let Ok(id) = u16::try_from(glyph.id) else {
                        continue;
                    };
                    let face = &faces[glyph.font];
                    // get_bounds rounds out to font pixels. For the outline renderer that
                    // can put a letter past the edge even when the path fits.
                    let placed = if face.color {
                        let mut bounds = [Rect::default()];
                        drawing_font(face, size).get_bounds(&[id], &mut bounds, None);
                        bounds[0].with_offset((glyph.x, glyph.y))
                    } else {
                        let mut path = PathBuilder::new();
                        add_outline(&mut path, face, id, size, &Matrix::translate((glyph.x, glyph.y)));
                        path.compute_tight_bounds().unwrap_or_default()
                    };
                    if !placed.is_empty() {
                        ink.join(placed);
                        by_run.entry(cluster.run).or_default().join(placed);
                    }
                    if let Some((x, y)) = origin {
                        add_outline(
                            &mut outline,
                            &faces[glyph.font],
                            id,
                            size,
                            &Matrix::translate((x + glyph.x, y + glyph.y)),
                        );
                    }
                }
                if origin.is_some() {
                    outlines.push(skia_safe::utils::parse_path::to_svg(&outline.detach()));
                }
            }
            LineDetail {
                ink: (!ink.is_empty()).then_some(ink),
                by_run,
                outlines,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const INTER: &[u8] =
        include_bytes!("../../../../examples/hello-video/assets/Inter-SemiBold.otf");

    #[test]
    fn a_kept_outline_scaled_is_the_outline_at_that_size() {
        let face = Face::new(INTER).unwrap();
        for size in [7.5, 28., 64., 120., 311.] {
            let font = drawing_font(&face, size);
            for id in [36u16, 68, 87, 300, 900] {
                let direct = font.get_path(id).unwrap();
                let mut kept = PathBuilder::new();
                add_outline(&mut kept, &face, id, size, &Matrix::new_identity());
                let kept = kept.detach();
                assert_eq!(direct.count_points(), kept.count_points());
                let (a, b) = (direct.bounds(), kept.bounds());
                for (a, b) in [
                    (a.left, b.left),
                    (a.top, b.top),
                    (a.right, b.right),
                    (a.bottom, b.bottom),
                ] {
                    assert!(
                        (a - b).abs() <= 1e-4 * size,
                        "glyph {id} at {size}: {a} {b}"
                    );
                }
            }
        }
    }
}
