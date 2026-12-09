//! corte's laid geometry, in pixels. The worker constructs paths, applies transforms and
//! paints the group's children in layout order directly on the frame's Skia canvas.

use anyhow::{Context, Result};
use serde::Deserialize;
use skia_safe::{
    Canvas, Color, Matrix, Paint, PaintCap, PaintJoin, PaintStyle, Path, PathBuilder, PathEffect,
    PathFillType, PictureRecorder, Rect,
};
use svgtypes::{SimplePathSegment, SimplifyingPathParser};

#[derive(Deserialize)]
#[serde(tag = "_tag", rename_all_fields = "camelCase")]
pub enum Node {
    Group {
        translate: Option<Point>,
        transform: Option<Transform>,
        opacity: Option<f32>,
        backdrop: Option<Box<Node>>,
        order: Option<Vec<usize>>,
        children: Vec<Node>,
    },
    Rect {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        radius: Option<f32>,
        radius_y: Option<f32>,
        #[serde(flatten)]
        paint: Solid,
    },
    Ellipse {
        cx: f32,
        cy: f32,
        rx: f32,
        ry: f32,
        #[serde(flatten)]
        paint: Solid,
    },
    Path {
        d: String,
        fill_rule: Option<FillRule>,
        #[serde(flatten)]
        paint: Solid,
    },
}

#[derive(Deserialize)]
pub struct Point {
    x: f32,
    y: f32,
}

#[derive(Deserialize)]
#[serde(untagged, rename_all_fields = "camelCase")]
pub enum Transform {
    Matrix {
        matrix: [f32; 6],
    },
    Parts {
        scale: Option<f32>,
        scale_x: Option<f32>,
        scale_y: Option<f32>,
        rotation: Option<f32>,
        skew_x: Option<f32>,
        skew_y: Option<f32>,
        origin: Option<Point>,
    },
}

impl Transform {
    fn apply(&self, canvas: &Canvas) {
        match self {
            Self::Matrix {
                matrix: [a, b, c, d, e, f],
            } => {
                canvas.concat(&Matrix::new_all(*a, *c, *e, *b, *d, *f, 0., 0., 1.));
            }
            Self::Parts {
                scale,
                scale_x,
                scale_y,
                rotation,
                skew_x,
                skew_y,
                origin,
            } => {
                if let Some(p) = origin {
                    canvas.translate((p.x, p.y));
                }
                if let Some(angle) = rotation {
                    canvas.rotate(*angle, None);
                }
                if let Some(angle) = skew_y {
                    canvas.skew((0., angle.to_radians().tan()));
                }
                if let Some(angle) = skew_x {
                    canvas.skew((angle.to_radians().tan(), 0.));
                }
                let scale = scale.unwrap_or(1.);
                canvas.scale((scale * scale_x.unwrap_or(1.), scale * scale_y.unwrap_or(1.)));
                if let Some(p) = origin {
                    canvas.translate((-p.x, -p.y));
                }
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FillRule {
    Nonzero,
    Evenodd,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Solid {
    fill: Option<String>,
    opacity: Option<f32>,
    fill_opacity: Option<f32>,
    stroke: Option<Stroke>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stroke {
    color: String,
    width: f32,
    opacity: Option<f32>,
    cap: Option<Cap>,
    join: Option<Join>,
    miter_limit: Option<f32>,
    dash: Option<Vec<f32>>,
    dash_offset: Option<f32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Cap {
    Butt,
    Round,
    Square,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Join {
    Miter,
    Round,
    Bevel,
}

fn solid_paint(hex: &str, opacity: Option<f32>) -> Result<Paint> {
    let rgb = u32::from_str_radix(hex.strip_prefix('#').context("expected a hex color")?, 16)?;
    let alpha = (255. * opacity.unwrap_or(1.)).round() as u8;
    let mut paint = Paint::default();
    paint.set_color(Color::from_argb(
        alpha,
        (rgb >> 16) as u8,
        (rgb >> 8) as u8,
        rgb as u8,
    ));
    paint.set_anti_alias(true);
    Ok(paint)
}

impl Solid {
    fn draw(&self, canvas: &Canvas, path: Path) -> Result<()> {
        let saved = canvas.save_count();
        if let Some(opacity) = self.opacity.filter(|a| *a < 1.) {
            if opacity == 0. {
                return Ok(());
            }
            // A square cap or a miter can extend past the half-width along either axis.
            let reach = self
                .stroke
                .as_ref()
                .map_or(0., |s| 0.5 * s.width * s.miter_limit.unwrap_or(4.).max(2.));
            canvas.save_layer_alpha_f(path.bounds().with_outset((reach, reach)), opacity);
        }
        if let Some(hex) = &self.fill {
            canvas.draw_path(&path, &solid_paint(hex, self.fill_opacity)?);
        }
        if let Some(stroke) = &self.stroke
            && stroke.width > 0.
        {
            let mut paint = solid_paint(&stroke.color, stroke.opacity)?;
            paint.set_style(PaintStyle::Stroke);
            paint.set_stroke_width(stroke.width);
            paint.set_stroke_miter(stroke.miter_limit.unwrap_or(4.));
            paint.set_stroke_join(match stroke.join {
                Some(Join::Round) => PaintJoin::Round,
                Some(Join::Bevel) => PaintJoin::Bevel,
                _ => PaintJoin::Miter,
            });
            paint.set_stroke_cap(match stroke.cap {
                Some(Cap::Round) => PaintCap::Round,
                Some(Cap::Square) => PaintCap::Square,
                _ => PaintCap::Butt,
            });
            if let Some(dashes) = &stroke.dash {
                let doubled;
                let pattern = if dashes.len() % 2 == 1 {
                    doubled = dashes.repeat(2);
                    &doubled
                } else {
                    dashes
                };
                paint.set_path_effect(PathEffect::dash(pattern, stroke.dash_offset.unwrap_or(0.)));
            }
            canvas.draw_path(&path, &paint);
        }
        canvas.restore_to_count(saved);
        Ok(())
    }
}

// Use the same cubic approximation for an elliptical corner and an arc in authored path data.
// This keeps fractional edges and the start of a dashed contour consistent across both inputs.
fn quarter(builder: &mut PathBuilder, from: (f32, f32), to: (f32, f32), rx: f32, ry: f32) {
    let arc = kurbo::SvgArc {
        from: (f64::from(from.0), f64::from(from.1)).into(),
        to: (f64::from(to.0), f64::from(to.1)).into(),
        radii: (f64::from(rx), f64::from(ry)).into(),
        x_rotation: 0.,
        large_arc: false,
        sweep: true,
    };
    if let Some(arc) = kurbo::Arc::from_svg_arc(&arc) {
        arc.to_cubic_beziers(0.1, |a, b, c| {
            builder.cubic_to(
                (a.x as f32, a.y as f32),
                (b.x as f32, b.y as f32),
                (c.x as f32, c.y as f32),
            );
        });
    } else {
        builder.line_to(to);
    }
}

impl Node {
    pub(crate) fn draw(&self, canvas: &Canvas) -> Result<()> {
        match self {
            Self::Group {
                translate,
                transform,
                backdrop,
                order,
                children,
                opacity,
            } => {
                if *opacity == Some(0.) {
                    return Ok(());
                }
                let saved = canvas.save();
                if let Some(p) = translate {
                    canvas.translate((p.x, p.y));
                }
                if let Some(t) = transform {
                    t.apply(canvas);
                }
                // Skia computes a picture's tight cull rect when a recording has a bounding box
                // hierarchy. Use it to isolate only the pixels the translucent group can touch.
                let draw_children = |target: &Canvas| -> Result<()> {
                    if let Some(box_) = backdrop {
                        box_.draw(target)?;
                    }
                    if let Some(order) = order {
                        for &index in order {
                            children
                                .get(index)
                                .context("invalid child paint order")?
                                .draw(target)?;
                        }
                    } else {
                        for child in children {
                            child.draw(target)?;
                        }
                    }
                    Ok(())
                };
                if let Some(alpha) = opacity.filter(|a| *a < 1.) {
                    if let Some(clip) = canvas.local_clip_bounds() {
                        let mut recording = PictureRecorder::new();
                        draw_children(recording.begin_recording(clip, true))?;
                        let picture = recording
                            .finish_recording_as_picture(None)
                            .context("could not record translucent group")?;
                        canvas.save_layer_alpha_f(picture.cull_rect(), alpha);
                        canvas.draw_picture(picture, None, None);
                    }
                } else {
                    draw_children(canvas)?;
                }
                canvas.restore_to_count(saved);
            }
            Self::Rect {
                x,
                y,
                width,
                height,
                radius,
                radius_y,
                paint,
            } => {
                if *width <= 0. || *height <= 0. {
                    return Ok(());
                }
                let rect = Rect::from_xywh(*x, *y, *width, *height);
                let rx = radius.or(*radius_y).unwrap_or(0.).min(width * 0.5);
                let ry = radius_y.or(*radius).unwrap_or(0.).min(height * 0.5);
                let path = if rx == 0. || ry == 0. {
                    Path::rect(rect, None)
                } else {
                    let (l, t, r, b) = (rect.left, rect.top, rect.right, rect.bottom);
                    let mut path = PathBuilder::new();
                    path.move_to((l + rx, t));
                    for (start, end) in [
                        ((r - rx, t), (r, t + ry)),
                        ((r, b - ry), (r - rx, b)),
                        ((l + rx, b), (l, b - ry)),
                        ((l, t + ry), (l + rx, t)),
                    ] {
                        path.line_to(start);
                        quarter(&mut path, start, end, rx, ry);
                    }
                    path.close().detach()
                };
                paint.draw(canvas, path)?;
            }
            Self::Ellipse {
                cx,
                cy,
                rx,
                ry,
                paint,
            } => {
                if *rx > 0. && *ry > 0. {
                    let first = (cx + rx, *cy);
                    let mut path = PathBuilder::new();
                    path.move_to(first);
                    let mut start = first;
                    for end in [(*cx, cy + ry), (cx - rx, *cy), (*cx, cy - ry), first] {
                        quarter(&mut path, start, end, *rx, *ry);
                        start = end;
                    }
                    paint.draw(canvas, path.close().detach())?;
                }
            }
            Self::Path {
                d,
                fill_rule,
                paint,
            } => {
                let mut builder = PathBuilder::new();
                if matches!(fill_rule, Some(FillRule::Evenodd)) {
                    builder.set_fill_type(PathFillType::EvenOdd);
                }
                for segment in SimplifyingPathParser::from(d.as_str()) {
                    // SVG draws the valid prefix when a later path command is malformed.
                    let Ok(segment) = segment else { break };
                    match segment {
                        SimplePathSegment::MoveTo { x, y } => builder.move_to((x as f32, y as f32)),
                        SimplePathSegment::LineTo { x, y } => builder.line_to((x as f32, y as f32)),
                        SimplePathSegment::Quadratic { x1, y1, x, y } => {
                            builder.quad_to((x1 as f32, y1 as f32), (x as f32, y as f32))
                        }
                        SimplePathSegment::CurveTo {
                            x1,
                            y1,
                            x2,
                            y2,
                            x,
                            y,
                        } => builder.cubic_to(
                            (x1 as f32, y1 as f32),
                            (x2 as f32, y2 as f32),
                            (x as f32, y as f32),
                        ),
                        SimplePathSegment::ClosePath => builder.close(),
                    };
                }
                paint.draw(canvas, builder.detach())?;
            }
        }
        Ok(())
    }
}
