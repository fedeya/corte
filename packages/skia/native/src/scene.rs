//! corte's laid geometry, in pixels. The worker constructs paths, applies transforms and
//! paints the group's children in layout order directly on the frame's Skia canvas.

mod ribbon;
mod sheet;
use std::any::Any;
use std::cell::RefCell;
use std::collections::BTreeMap;

use crate::{Drawing, GpuContext, Picture, SpaceInputImage, runtime_shader};
use anyhow::{Context, Result};
use serde::Deserialize;
use skia_safe::{
    self as sk, BlendMode, ClipOp, Color4f, TileMode, canvas::SaveLayerRec, gradient, image_filters,
};
use skia_safe::{
    Canvas, Color, Matrix, Paint, PaintCap, PaintJoin, PaintStyle, Path, PathBuilder, PathEffect,
    PathFillType, PictureRecorder, Rect,
};
use svgtypes::{SimplePathSegment, SimplifyingPathParser};

#[derive(Deserialize)]
#[serde(tag = "_tag", rename_all_fields = "camelCase")]
pub enum Node {
    Group {
        antialias: Option<bool>,
        deformation: Option<sheet::Sheet>,
        translate: Option<Point>,
        transform: Option<Transform>,
        opacity: Option<f32>,
        backdrop: Option<Box<Node>>,
        mask: Option<Vec<Node>>,
        clip: Option<Clip>,
        blur: Option<f32>,
        color: Option<Adjust>,
        shadow: Option<Shadow>,
        blend: Option<Blend>,
        order: Option<Vec<usize>>,
        children: Vec<Node>,
    },
    Paragraph {
        x: f32,
        y: f32,
        line_advance: f32,
        runs: Vec<crate::lettering::Run>,
        anchor: Option<crate::lettering::Anchor>,
        spacing: Option<f32>,
        width: Option<f32>,
    },
    Line {
        x: f32,
        y: f32,
        runs: Vec<crate::lettering::Run>,
        anchor: Option<crate::lettering::Anchor>,
        spacing: Option<f32>,
        path: Option<crate::lettering::Curve>,
    },
    Image(PlacedImage),
    Instances {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        opacity: Option<f32>,
        sampling: Option<Sampling>,
        blend_copies: Option<Blend>,
        inputs: Vec<ShaderInput>,
        placements: Vec<Placement>,
    },
    LayerInput {
        width: i32,
        height: i32,
        root: Box<Node>,
    },
    Layer {
        image: PlacedImage,
        columns: i32,
        rows: i32,
        root: Box<Node>,
        samples: Option<Vec<Node>>,
        filters: LayerFilters,
        linear: Option<crate::linear::Linear>,
        placement: LayerGrid,
    },
    Shader {
        image: PlacedImage,
        columns: i32,
        rows: i32,
        shader: runtime_shader::Program,
        inputs: BTreeMap<String, ShaderInput>,
    },
    Space {
        image: PlacedImage,
        space: usize,
        columns: i32,
        rows: i32,
        inputs: Vec<SpaceInput>,
    },
    Rect {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        radius: Option<f32>,
        radius_y: Option<f32>,
        #[serde(flatten)]
        paint: Style,
    },
    Ellipse {
        cx: f32,
        cy: f32,
        rx: f32,
        ry: f32,
        #[serde(flatten)]
        paint: Style,
    },
    Path {
        d: String,
        fill_rule: Option<FillRule>,
        #[serde(flatten)]
        paint: Style,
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
pub struct Style {
    fill: Option<Fill>,
    opacity: Option<f32>,
    fill_opacity: Option<f32>,
    stroke: Option<Stroke>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stroke {
    paint: Fill,
    paint_space: Option<PaintSpace>,
    #[serde(flatten)]
    shape: StrokeShape,
    opacity: Option<f32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum PaintSpace {
    Box,
    Stroke,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StrokeShape {
    width: f32,
    profile: Option<Vec<[f32; 2]>>,
    range: Option<Range>,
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

#[derive(Deserialize)]
struct Range {
    from: f32,
    to: f32,
}

fn solid_paint(hex: &str, opacity: Option<f32>) -> Result<Paint> {
    if hex == "none" {
        return Ok(Paint::new(Color4f::new(0., 0., 0., 0.), None));
    }
    let rgb: svgtypes::Color = hex
        .parse()
        .map_err(|_| anyhow::anyhow!("invalid color {hex}"))?;
    let alpha = (f32::from(rgb.alpha) * opacity.unwrap_or(1.)).round() as u8;
    let mut paint = Paint::default();
    paint.set_color(Color::from_argb(alpha, rgb.red, rgb.green, rgb.blue));
    Ok(paint)
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Fill {
    Color(String),
    Gradient(Gradient),
}

#[derive(Deserialize)]
#[serde(tag = "_tag", rename_all_fields = "camelCase")]
enum Gradient {
    Pattern {
        name: String,
        repeat: Option<PaintPoint>,
        matrix: [f32; 6],
    },
    Conic {
        center: PaintPoint,
        angle: Option<f32>,
        stops: Vec<Stop>,
        interpolation: Option<Interpolation>,
    },
    Linear {
        from: PaintPoint,
        to: PaintPoint,
        stops: Vec<Stop>,
        interpolation: Option<Interpolation>,
    },
    Radial {
        center: PaintPoint,
        radius: f32,
        radius_y: Option<f32>,
        stops: Vec<Stop>,
        interpolation: Option<Interpolation>,
    },
}

/// How a gradient mixes between its stops, as `Scene.ColorInterpolation` names it in CSS Color 4's
/// words: in OKLab when a film names none, as `Scene.colorInterpolator` mixes two colors.
#[derive(Deserialize, Clone, Copy, Default)]
enum Interpolation {
    #[default]
    #[serde(rename = "oklab")]
    Oklab,
    #[serde(rename = "oklch")]
    Oklch,
    #[serde(rename = "oklch longer hue")]
    OklchLonger,
    #[serde(rename = "oklch increasing hue")]
    OklchIncreasing,
    #[serde(rename = "oklch decreasing hue")]
    OklchDecreasing,
    #[serde(rename = "srgb")]
    Srgb,
    #[serde(rename = "srgb-linear")]
    SrgbLinear,
}

impl Interpolation {
    /// Skia's way to mix so. Alpha is always premultiplied, as CSS Color 4 mixes: a transparent
    /// stop then adds no color of its own, even when its RGB is black.
    fn skia(self) -> gradient::Interpolation {
        use gradient::interpolation::{ColorSpace, HueMethod, InPremul};
        let (color_space, hue_method) = match self {
            Self::Oklab => (ColorSpace::OKLab, HueMethod::Shorter),
            Self::Oklch => (ColorSpace::OKLCH, HueMethod::Shorter),
            Self::OklchLonger => (ColorSpace::OKLCH, HueMethod::Longer),
            Self::OklchIncreasing => (ColorSpace::OKLCH, HueMethod::Increasing),
            Self::OklchDecreasing => (ColorSpace::OKLCH, HueMethod::Decreasing),
            Self::Srgb => (ColorSpace::SRGB, HueMethod::Shorter),
            Self::SrgbLinear => (ColorSpace::SRGBLinear, HueMethod::Shorter),
        };
        gradient::Interpolation {
            in_premul: InPremul::Yes,
            color_space,
            hue_method,
        }
    }
}

#[derive(Deserialize)]
struct PaintPoint {
    x: Coordinate,
    y: Coordinate,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum Coordinate {
    Pixels(f32),
    Percent(String),
}

impl Coordinate {
    fn resolve(&self, size: f32) -> Result<f32> {
        Ok(match self {
            Self::Pixels(n) => *n,
            Self::Percent(text) => {
                text.strip_suffix('%')
                    .context("expected a percentage")?
                    .parse::<f32>()?
                    * size
                    / 100.
            }
        })
    }
}
impl PaintPoint {
    fn at(&self, size: (f32, f32)) -> Result<sk::Point> {
        Ok(sk::Point::new(
            self.x.resolve(size.0)?,
            self.y.resolve(size.1)?,
        ))
    }
}

#[derive(Deserialize)]
struct Stop {
    offset: f32,
    color: String,
    opacity: Option<f32>,
}

impl Fill {
    fn paint(&self, frame: &Drawing, opacity: Option<f32>, size: (f32, f32)) -> Result<Paint> {
        let mut paint = self.brush(frame, opacity, size)?;
        paint.set_anti_alias(frame.antialias);
        Ok(paint)
    }

    fn brush(&self, frame: &Drawing, opacity: Option<f32>, size: (f32, f32)) -> Result<Paint> {
        let g = match self {
            Self::Color(c) => return solid_paint(c, opacity),
            Self::Gradient(g) => g,
        };
        let (stops, interpolation) = match g {
            Gradient::Linear {
                stops,
                interpolation,
                ..
            }
            | Gradient::Radial {
                stops,
                interpolation,
                ..
            }
            | Gradient::Conic {
                stops,
                interpolation,
                ..
            } => (stops, interpolation.unwrap_or_default()),
            Gradient::Pattern {
                name,
                repeat,
                matrix: [a, b, c, d, e, f],
            } => {
                let Some(Picture::Raster(image)) = frame.layers.get(name) else {
                    anyhow::bail!("missing pattern {name}")
                };
                let mut local = Matrix::new_all(*a, *c, *e, *b, *d, *f, 0., 0., 1.);
                if let Some(repeat) = repeat {
                    let r = repeat.at(size)?;
                    local.pre_scale(
                        (r.x / image.0.width() as f32, r.y / image.0.height() as f32),
                        None,
                    );
                }
                let mut paint = Paint::default();
                if local.invert().is_none() {
                    paint.set_color(Color::TRANSPARENT);
                    return Ok(paint);
                }
                let shader = image
                    .0
                    .to_shader(
                        (TileMode::Repeat, TileMode::Repeat),
                        sk::FilterMode::Linear,
                        &local,
                    )
                    .context("could not repeat pattern")?;
                paint.set_alpha_f(opacity.unwrap_or(1.)).set_shader(shader);
                return Ok(paint);
            }
        };
        let mut colors = Vec::with_capacity(stops.len());
        let mut positions = Vec::with_capacity(stops.len());
        let mut last = 0.0f32;
        for stop in stops {
            colors.push(Color4f::from(
                solid_paint(
                    &stop.color,
                    Some(opacity.unwrap_or(1.) * stop.opacity.unwrap_or(1.)),
                )?
                .color(),
            ));
            last = last.max(stop.offset.clamp(0., 1.));
            positions.push(last);
        }
        let mut paint = Paint::default();
        if let Some(c) = colors.last() {
            paint.set_color4f(*c, None);
        }
        if colors.len() < 2 {
            return Ok(paint);
        }
        let gradient = gradient::Gradient::new(
            gradient::Colors::new(&colors, Some(&positions), TileMode::Clamp, None),
            interpolation.skia(),
        );
        let shader = match g {
            Gradient::Linear { from, to, .. } => {
                gradient::shaders::linear_gradient((from.at(size)?, to.at(size)?), &gradient, None)
            }
            Gradient::Pattern { .. } => unreachable!(),
            Gradient::Conic { center, angle, .. } => {
                let center = center.at(size)?;
                let mut local = Matrix::new_identity();
                local.set_rotate(angle.unwrap_or_default(), center);
                gradient::shaders::sweep_gradient(center, (0., 360.), &gradient, &local)
            }
            Gradient::Radial {
                center,
                radius,
                radius_y,
                ..
            } => {
                let center = center.at(size)?;
                let ry = radius_y.unwrap_or(*radius);
                if *radius <= 0. || ry <= 0. {
                    None
                } else {
                    let local = Matrix::scale_translate((*radius, ry), (center.x, center.y));
                    gradient::shaders::radial_gradient(((0., 0.), 1.), &gradient, Some(&local))
                }
            }
        };
        if let Some(shader) = shader {
            paint.set_color(Color::WHITE).set_shader(shader);
        }
        Ok(paint)
    }
}

#[derive(Deserialize)]
#[serde(untagged, rename_all_fields = "camelCase")]
pub enum Clip {
    Path {
        d: String,
    },
    Rect {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        radius: Option<f32>,
        radius_y: Option<f32>,
    },
}
impl Clip {
    fn path(&self) -> Path {
        match self {
            Self::Path { d } => path_data(d, None),
            Self::Rect {
                x,
                y,
                width,
                height,
                radius,
                radius_y,
            } => rectangle(x, y, width, height, radius, radius_y),
        }
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Fit {
    Contain,
    Cover,
    Fill,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Sampling {
    Smooth,
    Pixelated,
}
#[derive(Deserialize)]
pub struct Shadow {
    x: f32,
    y: f32,
    blur: f32,
    color: String,
    opacity: Option<f32>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Adjust {
    saturate: Option<f32>,
    hue_rotate: Option<f32>,
    brightness: Option<f32>,
    contrast: Option<f32>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Blend {
    Normal,
    Plus,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
    ColorDodge,
    ColorBurn,
    HardLight,
    SoftLight,
    Difference,
    Exclusion,
    Hue,
    Saturation,
    Color,
    Luminosity,
}
impl Blend {
    fn mode(self) -> BlendMode {
        match self {
            Self::Normal => BlendMode::SrcOver,
            Self::Plus => BlendMode::Plus,
            Self::Multiply => BlendMode::Multiply,
            Self::Screen => BlendMode::Screen,
            Self::Overlay => BlendMode::Overlay,
            Self::Darken => BlendMode::Darken,
            Self::Lighten => BlendMode::Lighten,
            Self::ColorDodge => BlendMode::ColorDodge,
            Self::ColorBurn => BlendMode::ColorBurn,
            Self::HardLight => BlendMode::HardLight,
            Self::SoftLight => BlendMode::SoftLight,
            Self::Difference => BlendMode::Difference,
            Self::Exclusion => BlendMode::Exclusion,
            Self::Hue => BlendMode::Hue,
            Self::Saturation => BlendMode::Saturation,
            Self::Color => BlendMode::Color,
            Self::Luminosity => BlendMode::Luminosity,
        }
    }
}

fn group_filter(
    m: &Matrix,
    adjust: Option<&Adjust>,
    blur: Option<f32>,
    shadow: Option<&Shadow>,
) -> Result<Option<sk::ImageFilter>> {
    let mut filter = None;
    if let Some(a) = adjust {
        if let Some(value) = a.saturate.filter(|v| *v != 1.) {
            filter = image_filters::color_filter(
                crate::filter::color_matrix(&usvg::filter::ColorMatrixKind::Saturate(
                    usvg::PositiveF32::new(value).unwrap_or_default(),
                )),
                filter,
                None,
            );
        }
        if let Some(value) = a.hue_rotate.filter(|v| *v != 0.) {
            filter = image_filters::color_filter(
                crate::filter::color_matrix(&usvg::filter::ColorMatrixKind::HueRotate(value)),
                filter,
                None,
            );
        }
        let contrast = a.contrast.unwrap_or(1.);
        let slope = a.brightness.unwrap_or(1.) * contrast;
        let intercept = (1. - contrast) * 0.5;
        if slope != 1. || intercept != 0. {
            let rows = [
                slope, 0., 0., 0., intercept, 0., slope, 0., 0., intercept, 0., 0., slope, 0.,
                intercept, 0., 0., 0., 1., 0.,
            ];
            filter = image_filters::color_filter(
                sk::color_filters::matrix_row_major(&rows, None),
                filter,
                None,
            );
        }
    }
    let sigma = |r: f32| {
        (
            r * m.scale_x().hypot(m.skew_x()),
            r * m.skew_y().hypot(m.scale_y()),
        )
    };
    if let Some(r) = blur.filter(|r| *r > 0.) {
        filter = image_filters::blur(sigma(r), TileMode::Decal, filter, None);
    }
    if let Some(s) = shadow {
        let offset = (
            m.scale_x() * s.x + m.skew_x() * s.y,
            m.skew_y() * s.x + m.scale_y() * s.y,
        );
        filter = image_filters::drop_shadow(
            offset,
            sigma(s.blur),
            Color4f::from(solid_paint(&s.color, s.opacity)?.color()),
            None,
            filter,
            None,
        );
    }
    Ok(filter)
}

fn configure(paint: &mut Paint, stroke: &StrokeShape) {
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
}

/// The same stroke used for drawing, returned as a filled path in local coordinates.
pub fn outline(d: &str, shape: &StrokeShape) -> Result<String> {
    let path = path_data(d, None);
    if shape.width <= 0. {
        return Ok("M0 0".into());
    }
    let area = if shape.profile.is_some() || shape.range.is_some() {
        ribbon::build(&path, shape)?.area()
    } else {
        let mut paint = Paint::default();
        configure(&mut paint, shape);
        let mut outline = PathBuilder::new();
        anyhow::ensure!(
            sk::path_utils::fill_path_with_paint(&path, &paint, &mut outline, None, None),
            "cannot outline path"
        );
        outline.detach()
    };
    if area.is_empty() {
        return Ok("M0 0".into());
    }
    let resolved = area
        .simplify()
        .context("could not resolve stroke outline")?
        .as_winding()
        .context("could not orient stroke outline")?;
    Ok(if resolved.is_empty() {
        "M0 0".into()
    } else {
        resolved.to_svg()
    })
}

impl Style {
    pub(crate) fn draw_color_glyph(
        &self,
        canvas: &Canvas,
        frame: &Drawing,
        font: &sk::Font,
        glyph: u16,
        matrix: &Matrix,
    ) -> Result<()> {
        if let Some(fill) = &self.fill {
            let paint = fill.paint(
                frame,
                Some(self.fill_opacity.unwrap_or(1.) * self.opacity.unwrap_or(1.)),
                (0., 0.),
            )?;
            let saved = canvas.save();
            canvas.concat(matrix);
            let mut aliased;
            let font = if frame.antialias {
                font
            } else {
                aliased = font.clone();
                aliased.set_edging(sk::font::Edging::Alias);
                &aliased
            };
            canvas.draw_glyphs_at(
                &[glyph],
                &[sk::Point::default()][..],
                (0., 0.),
                font,
                &paint,
            );
            canvas.restore_to_count(saved);
        }
        Ok(())
    }
    pub(crate) fn draw(&self, canvas: &Canvas, frame: &Drawing, path: Path) -> Result<()> {
        let saved = canvas.save_count();
        let stroke = self.stroke.as_ref().filter(|s| s.shape.width > 0.);
        let opacity = self.opacity.filter(|a| *a < 1.);
        if opacity == Some(0.) {
            return Ok(());
        }
        // A fill and a stroke over it fade as one only through a layer: without it the fill shows
        // through the half of the stroke that covers it. Either one alone fades the same in its
        // own paint, with no layer to make, fill and blend for each shape.
        let together = self.fill.is_some() && stroke.is_some();
        let own = match opacity {
            Some(opacity) if together => {
                // A square cap or a miter can extend past the half-width along either axis.
                let reach = stroke.map_or(0., |s| {
                    0.5 * s.shape.width * s.shape.miter_limit.unwrap_or(4.).max(2.)
                });
                canvas.save_layer_alpha_f(path.bounds().with_outset((reach, reach)), opacity);
                1.
            }
            Some(opacity) => opacity,
            None => 1.,
        };
        if let Some(fill) = &self.fill {
            canvas.draw_path(
                &path,
                &fill.paint(frame, Some(self.fill_opacity.unwrap_or(1.) * own), (0., 0.))?,
            );
        }
        if let Some(stroke) = stroke {
            let opacity = Some(stroke.opacity.unwrap_or(1.) * own);
            let along = matches!(stroke.paint_space, Some(PaintSpace::Stroke))
                && !matches!(stroke.paint, Fill::Color(_));
            if along || stroke.shape.profile.is_some() || stroke.shape.range.is_some() {
                let mesh = ribbon::build(&path, &stroke.shape)?;
                let paint =
                    stroke
                        .paint
                        .paint(frame, opacity, (mesh.length, stroke.shape.width))?;
                mesh.draw(canvas, paint, along)?;
            } else {
                let mut paint = stroke.paint.paint(frame, opacity, (0., 0.))?;
                configure(&mut paint, &stroke.shape);
                canvas.draw_path(&path, &paint);
            }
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

fn rectangle(
    x: &f32,
    y: &f32,
    width: &f32,
    height: &f32,
    radius: &Option<f32>,
    radius_y: &Option<f32>,
) -> Path {
    let rect = Rect::from_xywh(*x, *y, *width, *height);
    let rx = radius.or(*radius_y).unwrap_or(0.).min(width * 0.5);
    let ry = radius_y.or(*radius).unwrap_or(0.).min(height * 0.5);
    if rx == 0. || ry == 0. {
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
    }
}

pub(crate) fn path_data(d: &str, fill_rule: Option<&FillRule>) -> Path {
    let mut builder = PathBuilder::new();
    if matches!(fill_rule, Some(FillRule::Evenodd)) {
        builder.set_fill_type(PathFillType::EvenOdd);
    }
    for segment in SimplifyingPathParser::from(d) {
        // SVG draws the valid prefix when a later path command is malformed.
        let Ok(segment) = segment else {
            break;
        };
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

    builder.detach()
}

#[derive(Deserialize)]
pub struct PlacedImage {
    href: String,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    sampling: Option<Sampling>,
    fit: Option<Fit>,
    opacity: Option<f32>,
    /// Seconds into an animation, for a picture that moves.
    time: Option<f64>,
}
#[derive(Deserialize)]
pub struct LayerGrid {
    #[serde(rename = "box")]
    origin: Origin,
    scale: f64,
}

#[derive(Deserialize)]
#[serde(tag = "kind")]
pub enum LayerFilters {
    BuiltIn {
        passes: Vec<corte_effects::LayerFilter>,
    },
    SkSL {
        passes: Vec<ShaderPass>,
    },
}

#[derive(Deserialize)]
pub struct Placement(f32, f32, f32, f32, u32, usize);

// Pack rows of textures, leaving a transparent texel on each side for linear sampling.
// Start another page rather than limit how many textures a film can use. A single oversized
// texture gets its own page, subject to the backend's ordinary surface limits.
fn atlas_layout(inputs: &[ShaderInput]) -> Result<(Vec<(i32, i32)>, Vec<(usize, Rect)>)> {
    let mut pages = vec![(0, 0)];
    let mut sprites = Vec::with_capacity(inputs.len());
    let (mut x, mut y, mut row) = (0, 0, 0);
    for input in inputs {
        let (w, h) = (input.width, input.height);
        anyhow::ensure!(
            (1..=16384).contains(&w) && (1..=16384).contains(&h),
            "texture size {w}×{h} is outside 1…16384"
        );
        if x + w + 2 > 4096 {
            x = 0;
            y += row;
            row = 0;
        }
        if y + h + 2 > 4096 && (x != 0 || y != 0) {
            pages.push((0, 0));
            (x, y, row) = (0, 0, 0);
        }
        let page = pages.len() - 1;
        let rect = Rect::from_xywh((x + 1) as f32, (y + 1) as f32, w as f32, h as f32);
        sprites.push((page, rect));
        x += w + 2;
        row = row.max(h + 2);
        pages[page].0 = pages[page].0.max(x);
        pages[page].1 = y + row;
    }
    Ok((pages, sprites))
}

#[derive(Deserialize)]
pub struct ShaderPass {
    shader: runtime_shader::Program,
    inputs: BTreeMap<String, ShaderInput>,
}

#[derive(Deserialize)]
pub struct ShaderInput {
    width: i32,
    height: i32,
    root: Node,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceInput {
    width: i32,
    height: i32,
    pixelated: bool,
    color: bool,
    root: Node,
}
#[derive(Deserialize)]
struct Origin {
    left: f64,
    top: f64,
    width: f64,
    height: f64,
}
impl LayerGrid {
    pub fn placement(&self, x: i32, y: i32) -> corte_effects::Placement {
        corte_effects::Placement {
            box_left: self.origin.left - f64::from(x),
            box_top: self.origin.top - f64::from(y),
            scale: self.scale,
        }
    }

    pub fn local_size(&self) -> (f32, f32) {
        (
            (self.origin.width / self.scale) as f32,
            (self.origin.height / self.scale) as f32,
        )
    }
}

impl PlacedImage {
    fn draw(&self, canvas: &Canvas, picture: &Picture, antialias: bool) -> Result<()> {
        match picture {
            Picture::Raster(image) => self.draw_image(canvas, &image.0, antialias),
            Picture::Vector(picture, size) => {
                self.draw_placed(canvas, antialias, (size.width, size.height), |canvas, _| {
                    if let Some(alpha) = self.opacity.filter(|a| *a < 1.) {
                        canvas.save_layer_alpha_f(Rect::from_wh(size.width, size.height), alpha);
                    }
                    canvas.draw_picture(picture, None, None);
                })
            }
            Picture::Animation(animation) => {
                let size = animation.size();
                let mut drawn = Ok(());
                self.draw_placed(canvas, antialias, size, |canvas, _| {
                    if let Some(alpha) = self.opacity.filter(|a| *a < 1.) {
                        canvas.save_layer_alpha_f(Rect::from_wh(size.0, size.1), alpha);
                    }
                    drawn = animation.draw(canvas, self.time.unwrap_or(0.));
                });
                return drawn;
            }
        }
        Ok(())
    }

    fn draw_image(&self, canvas: &Canvas, image: &sk::Image, antialias: bool) {
        self.draw_placed(
            canvas,
            antialias,
            (image.width() as f32, image.height() as f32),
            |canvas, rect| {
                draw_bitmap(
                    canvas,
                    image,
                    rect,
                    self.sampling.as_ref(),
                    self.opacity,
                    antialias,
                );
            },
        );
    }

    fn draw_placed(
        &self,
        canvas: &Canvas,
        antialias: bool,
        (w, h): (f32, f32),
        draw: impl FnOnce(&Canvas, Rect),
    ) {
        if self.width <= 0. || self.height <= 0. {
            return;
        }
        let (sx, sy) = (self.width / w, self.height / h);
        let (sx, sy) = match self.fit {
            Some(Fit::Fill) => (sx, sy),
            Some(Fit::Cover) => (sx.max(sy), sx.max(sy)),
            _ => (sx.min(sy), sx.min(sy)),
        };
        let saved = canvas.save();
        canvas.clip_rect(
            Rect::from_xywh(self.x, self.y, self.width, self.height),
            ClipOp::Intersect,
            antialias,
        );
        canvas.translate((
            self.x + (self.width - w * sx) * 0.5,
            self.y + (self.height - h * sy) * 0.5,
        ));
        canvas.scale((sx, sy));
        draw(canvas, Rect::from_wh(w, h));
        canvas.restore_to_count(saved);
    }
}

fn draw_bitmap(
    canvas: &Canvas,
    image: &sk::Image,
    dst: Rect,
    sampling: Option<&Sampling>,
    opacity: Option<f32>,
    antialias: bool,
) {
    let mode = if matches!(sampling, Some(Sampling::Pixelated))
        || (canvas.local_to_device_as_3x3().is_translate()
            && (dst.width() - image.width() as f32).abs() < 1e-5
            && (dst.height() - image.height() as f32).abs() < 1e-5)
    {
        sk::FilterMode::Nearest
    } else {
        sk::FilterMode::Linear
    };
    let mut paint = Paint::default();
    paint
        .set_anti_alias(antialias)
        .set_alpha_f(opacity.unwrap_or(1.));
    canvas.draw_image_rect_with_sampling_options(
        image,
        None,
        dst,
        sk::SamplingOptions::from(mode),
        &paint,
    );
}

fn linear_channel() -> &'static [f64; 256] {
    static TABLE: std::sync::OnceLock<[f64; 256]> = std::sync::OnceLock::new();
    TABLE.get_or_init(|| {
        std::array::from_fn(|channel| {
            let c = channel as f64 / 255.0;
            if c <= 0.04045 {
                c / 12.92
            } else {
                ((c + 0.055) / 1.055).powf(2.4)
            }
        })
    })
}

fn from_linear(channel: f64) -> f64 {
    if channel <= 0.0031308 {
        12.92 * channel
    } else {
        1.055 * channel.powf(1.0 / 2.4) - 0.055
    }
}

/// Averages exposure pictures in linear light weighted by alpha, returning the straight RGBA buffer
/// alongside the raster surface it was drawn on.
fn average_pictures(
    pictures: &[sk::Picture],
    rect: sk::IRect,
) -> Result<(sk::Surface, sk::ImageInfo, Vec<u8>)> {
    let (w, h) = (rect.width(), rect.height());
    let mut surface =
        sk::surfaces::raster_n32_premul((w, h)).context("could not allocate layer")?;
    let info = sk::ImageInfo::new(
        (w, h),
        sk::ColorType::RGBA8888,
        sk::AlphaType::Unpremul,
        None,
    );
    let len = info.compute_min_byte_size();
    let mut bytes = vec![0u8; len];
    let mut sum = vec![0f32; len];
    let table = linear_channel();
    for picture in pictures {
        let target = surface.canvas();
        target.reset_matrix();
        target.clear(Color::TRANSPARENT);
        target.translate((-(rect.left as f32), -(rect.top as f32)));
        target.draw_picture(picture, None, None);
        anyhow::ensure!(
            surface.read_pixels(&info, &mut bytes, info.min_row_bytes(), (0, 0)),
            "could not read exposure pixels"
        );
        for offset in (0..len).step_by(4) {
            let alpha = bytes[offset + 3];
            if alpha == 0 {
                continue;
            }
            let a = f64::from(alpha);
            for c in 0..3 {
                sum[offset + c] += (table[bytes[offset + c] as usize] * a) as f32;
            }
            sum[offset + 3] += alpha as f32;
        }
    }
    let count = pictures.len() as f64;
    for offset in (0..len).step_by(4) {
        let alpha = f64::from(sum[offset + 3]);
        let coverage = (alpha / count + 0.5).floor().clamp(0.0, 255.0) as u8;
        if coverage == 0 {
            bytes[offset..offset + 4].fill(0);
            continue;
        }
        for c in 0..3 {
            let linear = f64::from(sum[offset + c]) / alpha;
            bytes[offset + c] = (255.0 * from_linear(linear) + 0.5)
                .floor()
                .clamp(0.0, 255.0) as u8;
        }
        bytes[offset + 3] = coverage;
    }
    Ok((surface, info, bytes))
}

fn draw_inputs(
    inputs: &BTreeMap<String, ShaderInput>,
    frame: &Drawing,
    gpu_canvas: Option<&Canvas>,
    gpu_context: Option<&GpuContext>,
    retained: &RefCell<Vec<Box<dyn Any>>>,
) -> Result<BTreeMap<String, sk::Image>> {
    let mut drawn = BTreeMap::new();
    for (name, input) in inputs {
        let mut surface = runtime_shader::surface(gpu_canvas, (input.width, input.height))?;
        surface.canvas().clear(Color::TRANSPARENT);
        input
            .root
            .draw(surface.canvas(), &frame.source(), gpu_canvas, gpu_context, retained)?;
        drawn.insert(name.clone(), surface.image_snapshot());
    }
    Ok(drawn)
}

#[allow(clippy::too_many_arguments)]
fn draw_layer(
    canvas: &Canvas,
    image: &PlacedImage,
    columns: i32,
    rows: i32,
    root: &Node,
    samples: Option<&[Node]>,
    filters: &LayerFilters,
    linear: Option<&crate::linear::Linear>,
    grid: &LayerGrid,
    frame: &Drawing,
    gpu_canvas: Option<&Canvas>,
    gpu_context: Option<&GpuContext>,
    retained: &RefCell<Vec<Box<dyn Any>>>,
) -> Result<()> {
    let full = Rect::from_wh(columns as f32, rows as f32);
    if linear.is_some() || frame.linear {
        anyhow::ensure!(
            linear.is_none() || !frame.linear,
            "Keep linear on the outer layer only"
        );
        anyhow::ensure!(
            matches!(filters, LayerFilters::BuiltIn { passes } if passes.is_empty())
                && samples.is_none(),
            "Move filters and Video.shutter outside the linear layer"
        );
        let size = (columns, rows);
        let mut surface = crate::linear::surface(gpu_canvas, size)?;
        let target = surface.canvas();
        target.clear(Color::TRANSPARENT);
        let drawing = Drawing {
            linear: true,
            ..*frame
        };
        root.draw(target, &drawing, gpu_canvas, gpu_context, retained)?;
        let image_linear = surface.image_snapshot();
        let bitmap = match linear {
            Some(output) => output.develop(image_linear, gpu_canvas)?,
            None => image_linear,
        };
        frame
            .layer_pixels
            .borrow_mut()
            .push(f64::from(columns) * f64::from(rows));
        place_layer(canvas, frame.antialias, image, size, &bitmap, full);
        return Ok(());
    }
    let filters = match filters {
        LayerFilters::BuiltIn { passes } => passes,
        LayerFilters::SkSL { passes } => {
            let size = (columns, rows);
            let mut surface = runtime_shader::surface(gpu_canvas, size)?;
            surface.canvas().clear(Color::TRANSPARENT);
            let averaged = match samples {
                Some(exposures) if exposures.len() > 1 => {
                    let pictures = exposures
                        .iter()
                        .map(|sample| sample.record_layer(full, frame, None, None, retained))
                        .collect::<Result<Vec<_>>>()?;
                    let rect = sk::IRect::from_wh(columns, rows);
                    let (mut avg_surface, info, bytes) = average_pictures(&pictures, rect)?;
                    anyhow::ensure!(
                        avg_surface.canvas().write_pixels(
                            &info,
                            &bytes,
                            info.min_row_bytes(),
                            (0, 0)
                        ),
                        "could not write averaged layer pixels"
                    );
                    Some(avg_surface.image_snapshot())
                }
                _ => None,
            };
            let images = passes
                .iter()
                .map(|pass| draw_inputs(&pass.inputs, frame, gpu_canvas, gpu_context, retained))
                .collect::<Result<Vec<_>>>()?;
            let bound = passes.iter().map(|pass| &pass.shader).zip(&images);
            runtime_shader::apply(surface.canvas(), size, grid, frame.fields, bound, |target| {
                if let Some(bitmap) = &averaged {
                    target.draw_image(bitmap, (0, 0), None);
                    Ok(())
                } else {
                    root.draw(target, frame, gpu_canvas, gpu_context, retained)
                }
            })?;
            let bitmap = surface.image_snapshot();
            if bitmap.is_texture_backed() {
                frame.sksl_gpu_layers.set(frame.sksl_gpu_layers.get() + 1);
            }
            frame
                .layer_pixels
                .borrow_mut()
                .push(f64::from(columns) * f64::from(rows));
            place_layer(
                canvas,
                frame.antialias,
                image,
                (columns, rows),
                &bitmap,
                full,
            );
            return Ok(());
        }
    };
    let m = canvas.local_to_device_as_3x3();
    let dx = image.x + m.translate_x();
    let dy = image.y + m.translate_y();
    let aligned = m.is_translate()
        && image.width == columns as f32
        && image.height == rows as f32
        && (dx - dx.round()).abs() < 1e-5
        && (dy - dy.round()).abs() < 1e-5;
    let exposures = samples.filter(|s| s.len() > 1);
    if aligned && filters.is_empty() && exposures.is_none() {
        let saved = canvas.save();
        canvas.translate((image.x, image.y));
        canvas.clip_rect(full, ClipOp::Intersect, false);
        canvas.save_layer(&SaveLayerRec::default().bounds(&full));
        root.draw(canvas, frame, gpu_canvas, gpu_context, retained)?;
        canvas.restore_to_count(saved);
        return Ok(());
    }
    let reach = corte_effects::reach(filters, grid.scale);
    // Smooth interpolation needs its neighbouring transparent texel when the layer is resampled.
    let pad = reach
        + if !aligned && !matches!(image.sampling, Some(Sampling::Pixelated)) {
            1.
        } else {
            0.
        };
    if let Some(exposures) = exposures {
        let pictures = exposures
            .iter()
            .map(|sample| sample.record_layer(full, frame, None, None, retained))
            .collect::<Result<Vec<_>>>()?;
        let mut bounds = Rect::new_empty();
        for picture in &pictures {
            bounds.join(picture.cull_rect());
        }
        bounds = bounds.with_outset((pad, pad));
        if !bounds.intersect(full) {
            return Ok(());
        }
        let rect: sk::IRect = sk::RoundOut::round_out(&bounds);
        if rect.is_empty() {
            return Ok(());
        }
        let (w, h) = (rect.width(), rect.height());
        frame
            .layer_pixels
            .borrow_mut()
            .push(f64::from(w) * f64::from(h));
        let (mut surface, info, mut bytes) = average_pictures(&pictures, rect)?;
        if !filters.is_empty() {
            corte_effects::apply(
                &mut bytes,
                w as u32,
                h as u32,
                grid.placement(rect.left, rect.top),
                filters,
            );
        }
        anyhow::ensure!(
            surface
                .canvas()
                .write_pixels(&info, &bytes, info.min_row_bytes(), (0, 0)),
            "could not write averaged layer pixels"
        );
        let bitmap = surface.image_snapshot();
        place_layer(
            canvas,
            frame.antialias,
            image,
            (columns, rows),
            &bitmap,
            Rect::from_xywh(rect.left as f32, rect.top as f32, w as f32, h as f32),
        );
        return Ok(());
    }
    // This picture plays back on a raster surface for the built-in filters.
    let picture = root.record_layer(full, frame, None, None, retained)?;
    let mut bounds = picture.cull_rect().with_outset((pad, pad));
    if !bounds.intersect(full) {
        return Ok(());
    }
    let rect: sk::IRect = sk::RoundOut::round_out(&bounds);
    if rect.is_empty() {
        return Ok(());
    }
    let (w, h) = (rect.width(), rect.height());
    frame
        .layer_pixels
        .borrow_mut()
        .push(f64::from(w) * f64::from(h));
    let mut surface =
        sk::surfaces::raster_n32_premul((w, h)).context("could not allocate layer")?;
    let target = surface.canvas();
    target.clear(Color::TRANSPARENT);
    target.translate((-(rect.left as f32), -(rect.top as f32)));
    target.draw_picture(picture, None, None);
    let bitmap = if filters.is_empty() {
        surface.image_snapshot()
    } else {
        let info = sk::ImageInfo::new(
            (w, h),
            sk::ColorType::RGBA8888,
            sk::AlphaType::Unpremul,
            None,
        );
        let mut bytes = vec![0; info.compute_min_byte_size()];
        anyhow::ensure!(
            surface.read_pixels(&info, &mut bytes, info.min_row_bytes(), (0, 0)),
            "could not read layer pixels"
        );
        corte_effects::apply(
            &mut bytes,
            w as u32,
            h as u32,
            grid.placement(rect.left, rect.top),
            filters,
        );
        anyhow::ensure!(
            surface
                .canvas()
                .write_pixels(&info, &bytes, info.min_row_bytes(), (0, 0)),
            "could not write filtered layer pixels"
        );
        surface.image_snapshot()
    };
    place_layer(
        canvas,
        frame.antialias,
        image,
        (columns, rows),
        &bitmap,
        Rect::from_xywh(rect.left as f32, rect.top as f32, w as f32, h as f32),
    );
    Ok(())
}

fn place_layer(
    canvas: &Canvas,
    antialias: bool,
    image: &PlacedImage,
    grid: (i32, i32),
    bitmap: &sk::Image,
    bounds: Rect,
) {
    let saved = canvas.save();
    canvas.translate((image.x, image.y));
    canvas.scale((image.width / grid.0 as f32, image.height / grid.1 as f32));
    draw_bitmap(
        canvas,
        bitmap,
        bounds,
        image.sampling.as_ref(),
        image.opacity,
        antialias,
    );
    canvas.restore_to_count(saved);
}

fn render_cpu_space_input(
    input: &SpaceInput,
    frame: &Drawing,
    retained: &RefCell<Vec<Box<dyn Any>>>,
) -> Result<SpaceInputImage> {
    let mut surface = sk::surfaces::raster_n32_premul((input.width, input.height))
        .context("could not allocate Space input surface")?;
    let target = surface.canvas();
    target.clear(Color::TRANSPARENT);
    input.root.draw(target, &frame.source(), None, None, retained)?;
    let info = sk::ImageInfo::new(
        (input.width, input.height),
        sk::ColorType::RGBA8888,
        sk::AlphaType::Unpremul,
        None,
    );
    let mut rgba = vec![0; info.compute_min_byte_size()];
    anyhow::ensure!(
        surface.read_pixels(&info, &mut rgba, info.min_row_bytes(), (0, 0)),
        "could not read Space input pixels"
    );
    Ok(SpaceInputImage::Cpu {
        width: input.width as u32,
        height: input.height as u32,
        rgba,
        pixelated: input.pixelated,
        color: input.color,
    })
}

#[allow(clippy::too_many_arguments)]
fn draw_space(
    canvas: &Canvas,
    image: &PlacedImage,
    space: usize,
    columns: i32,
    rows: i32,
    inputs: &[SpaceInput],
    frame: &Drawing,
    gpu_canvas: Option<&Canvas>,
    gpu_context: Option<&GpuContext>,
    retained: &RefCell<Vec<Box<dyn Any>>>,
) -> Result<()> {
    let bridge = frame
        .space
        .context("missing Space renderer for native Space node")?;
    let bounds = Rect::from_wh(columns as f32, rows as f32);
    #[cfg(target_os = "macos")]
    if let (Some(_), Some(ctx)) = (gpu_canvas, gpu_context) {
        let driver_key = ctx.gpu().driver_key();
        if bridge.supports_metal(&driver_key) {
            let mut drawn_inputs = Vec::with_capacity(inputs.len());
            let mut inputs_gpu = 0u32;
            let mut inputs_cpu = 0u32;
            for input in inputs {
                if let Some(metal_in) =
                    bridge.create_metal_input(input.width as u32, input.height as u32)?
                {
                    let mut surface = ctx.wrap_metal_surface(&metal_in.texture, &metal_in.queue)?;
                    {
                        let target = surface.canvas();
                        target.clear(Color::TRANSPARENT);
                        input
                            .root
                            .draw(target, &frame.source(), Some(target), Some(ctx), retained)?;
                    }
                    ctx.flush_and_submit_surface(&mut surface)?;
                    drop(surface);
                    drawn_inputs.push(SpaceInputImage::Metal {
                        owner: metal_in.owner,
                        pixelated: input.pixelated,
                        color: input.color,
                    });
                    inputs_gpu += 1;
                } else {
                    drawn_inputs.push(render_cpu_space_input(input, frame, retained)?);
                    inputs_cpu += 1;
                }
            }
            if let Some(metal_out) = bridge.render_metal(
                space,
                columns as u32,
                rows as u32,
                drawn_inputs,
                frame.linear,
                &driver_key,
            )? {
                let bitmap =
                    ctx.borrow_metal_image(&metal_out.texture, &metal_out.queue, frame.linear)?;
                retained.borrow_mut().push(metal_out.owner);
                frame.space_gpu.set(frame.space_gpu.get() + 1);
                frame
                    .space_inputs_gpu
                    .set(frame.space_inputs_gpu.get() + inputs_gpu);
                frame
                    .space_inputs_cpu
                    .set(frame.space_inputs_cpu.get() + inputs_cpu);
                place_layer(
                    canvas,
                    frame.antialias,
                    image,
                    (columns, rows),
                    &bitmap,
                    bounds,
                );
                return Ok(());
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (gpu_canvas, gpu_context);
    let mut drawn_inputs = Vec::with_capacity(inputs.len());
    for input in inputs {
        drawn_inputs.push(render_cpu_space_input(input, frame, retained)?);
    }
    let rgba = bridge.render_cpu(
        space,
        columns as u32,
        rows as u32,
        drawn_inputs,
        frame.linear,
    )?;
    let bitmap = if frame.linear {
        let info = crate::linear::info((columns, rows));
        sk::images::raster_from_data(&info, sk::Data::new_with_owner(rgba), info.min_row_bytes())
            .context("could not import Space linear pixels")?
    } else {
        crate::raster(columns as u32, rows as u32, &rgba)?.0
    };
    frame.space_cpu.set(frame.space_cpu.get() + 1);
    frame
        .space_inputs_cpu
        .set(frame.space_inputs_cpu.get() + inputs.len() as u32);
    place_layer(
        canvas,
        frame.antialias,
        image,
        (columns, rows),
        &bitmap,
        bounds,
    );
    Ok(())
}

impl Drawing<'_> {
    // Textures, atlas tiles and shader inputs are source rasters. Their own
    // internal blends precede the enclosing layer's color conversion.
    fn source(&self) -> Drawing<'_> {
        Drawing { linear: false, ..*self }
    }
}

impl Node {
    // Record both native and JS-bound layer inputs the same way. Skia can fold opacity into a
    // recorded shape; even one rounding difference can flip a pixel across a dither threshold.
    fn record_layer(
        &self,
        bounds: Rect,
        frame: &Drawing,
        gpu_canvas: Option<&Canvas>,
        gpu_context: Option<&GpuContext>,
        retained: &RefCell<Vec<Box<dyn Any>>>,
    ) -> Result<sk::Picture> {
        let mut recorder = PictureRecorder::new();
        self.draw(
            recorder.begin_recording(bounds, true),
            frame,
            gpu_canvas,
            gpu_context,
            retained,
        )?;
        recorder
            .finish_recording_as_picture(None)
            .context("could not record layer")
    }

    // A picture can record texture-backed images for later playback on the frame's GPU canvas.
    pub(crate) fn draw(
        &self,
        canvas: &Canvas,
        frame: &Drawing,
        gpu_canvas: Option<&Canvas>,
        gpu_context: Option<&GpuContext>,
        retained: &RefCell<Vec<Box<dyn Any>>>,
    ) -> Result<()> {
        match self {
            Self::Instances {
                x,
                y,
                width,
                height,
                opacity,
                sampling,
                blend_copies,
                inputs,
                placements,
            } => {
                if placements.is_empty() || *width <= 0. || *height <= 0. {
                    return Ok(());
                }
                let (sizes, sprites) = atlas_layout(inputs)?;
                let mut surfaces = Vec::with_capacity(sizes.len());
                for size in sizes {
                    let mut surface = runtime_shader::surface(gpu_canvas, size)
                        .context("could not allocate a texture atlas")?;
                    surface.canvas().clear(Color::TRANSPARENT);
                    surfaces.push(surface);
                }
                for (input, (page, rect)) in inputs.iter().zip(&sprites) {
                    let target = surfaces[*page].canvas();
                    let saved = target.save();
                    target.clip_rect(rect, ClipOp::Intersect, false);
                    target.translate((rect.left, rect.top));
                    input
                        .root
                        .draw(target, &frame.source(), gpu_canvas, gpu_context, retained)?;
                    target.restore_to_count(saved);
                }
                let sheets: Vec<_> = surfaces.iter_mut().map(|s| s.image_snapshot()).collect();
                let mut paint = Paint::default();
                let mode = blend_copies.map_or(BlendMode::SrcOver, Blend::mode);
                crate::linear::blend(&mut paint, mode, frame.linear)?;
                let filter = if matches!(sampling, Some(Sampling::Pixelated)) {
                    sk::FilterMode::Nearest
                } else {
                    sk::FilterMode::Linear
                };
                let saved = canvas.save();
                canvas.translate((*x, *y));
                let clip = Rect::from_wh(*width, *height);
                canvas.clip_rect(clip, ClipOp::Intersect, false);
                if mode != BlendMode::SrcOver || opacity.unwrap_or(1.) != 1. {
                    canvas.save_layer_alpha_f(clip, opacity.unwrap_or(1.));
                }
                let mut transforms = Vec::with_capacity(placements.len());
                let mut colors = Vec::with_capacity(placements.len());
                let mut rects = Vec::with_capacity(placements.len());
                let mut current = 0;
                // Only split at page changes, never sort translucent copies by texture.
                for &Placement(cx, cy, scale, degrees, argb, index) in placements {
                    if scale == 0. || argb >> 24 == 0 {
                        continue;
                    }
                    let &(page, rect) = sprites
                        .get(index)
                        .context("unknown texture in instance batch")?;
                    if page != current && !rects.is_empty() {
                        canvas.draw_atlas(
                            &sheets[current],
                            &transforms,
                            &rects,
                            colors.as_slice(),
                            BlendMode::Modulate,
                            filter,
                            None,
                            Some(&paint),
                        );
                        transforms.clear();
                        rects.clear();
                        colors.clear();
                    }
                    current = page;
                    transforms.push(sk::RSXform::from_radians(
                        scale,
                        degrees.to_radians(),
                        (cx, cy),
                        (rect.width() * 0.5, rect.height() * 0.5),
                    ));
                    rects.push(rect);
                    colors.push(Color::new(argb));
                }
                if !rects.is_empty() {
                    canvas.draw_atlas(
                        &sheets[current],
                        &transforms,
                        &rects,
                        colors.as_slice(),
                        BlendMode::Modulate,
                        filter,
                        None,
                        Some(&paint),
                    );
                }
                canvas.restore_to_count(saved);
            }
            Self::Shader {
                image,
                columns,
                rows,
                shader,
                inputs,
            } => {
                let drawn = draw_inputs(inputs, frame, gpu_canvas, gpu_context, retained)?;
                let size = (*columns, *rows);
                let mut surface = runtime_shader::surface(gpu_canvas, size)?;
                runtime_shader::draw_source(surface.canvas(), size, shader, &drawn, frame.fields)?;
                let bitmap = surface.image_snapshot();
                if bitmap.is_texture_backed() {
                    frame.sksl_gpu_sources.set(frame.sksl_gpu_sources.get() + 1);
                }
                place_layer(
                    canvas,
                    frame.antialias,
                    image,
                    size,
                    &bitmap,
                    Rect::from_wh(*columns as f32, *rows as f32),
                );
            }
            Self::Space {
                image,
                space,
                columns,
                rows,
                inputs,
            } => {
                draw_space(
                    canvas,
                    image,
                    *space,
                    *columns,
                    *rows,
                    inputs,
                    frame,
                    gpu_canvas,
                    gpu_context,
                    retained,
                )?;
            }
            Self::LayerInput {
                width,
                height,
                root,
            } => {
                let bounds = Rect::from_wh(*width as f32, *height as f32);
                canvas.draw_picture(
                    root.record_layer(bounds, frame, gpu_canvas, gpu_context, retained)?,
                    None,
                    None,
                );
            }
            Self::Group {
                antialias,
                deformation,
                translate,
                transform,
                backdrop,
                order,
                children,
                opacity,
                mask,
                clip,
                blur,
                color,
                shadow,
                blend,
            } => {
                if *opacity == Some(0.) {
                    return Ok(());
                }
                // A layer or source starts its own raster. Borrow a scoped override so
                // ordinary groups and masks inherit it and siblings keep their own.
                let drawing;
                let frame = if let Some(&antialias) = antialias.as_ref() {
                    drawing = Drawing {
                        antialias,
                        ..*frame
                    };
                    &drawing
                } else {
                    frame
                };
                let saved = canvas.save();
                if let Some(p) = translate {
                    canvas.translate((p.x, p.y));
                }
                if let Some(t) = transform {
                    t.apply(canvas);
                }
                // Skia computes a picture's tight cull rect when a recording has a bounding box
                // hierarchy. Use it to isolate only the pixels the translucent group can touch.
                let draw_rest = |target: &Canvas| -> Result<()> {
                    if let Some(box_) = backdrop {
                        box_.draw(target, frame, gpu_canvas, gpu_context, retained)?;
                    }
                    if let Some(order) = order {
                        for &index in order {
                            children
                                .get(index)
                                .context("invalid child paint order")?
                                .draw(target, frame, gpu_canvas, gpu_context, retained)?;
                        }
                    } else {
                        for child in children {
                            child.draw(target, frame, gpu_canvas, gpu_context, retained)?;
                        }
                    }
                    Ok(())
                };
                let draw_children = |target: &Canvas| match deformation {
                    Some(sheet) => sheet.draw(target, gpu_canvas, frame.antialias, draw_rest),
                    None => draw_rest(target),
                };
                let alpha = opacity.unwrap_or(1.);
                let mode = blend.map_or(BlendMode::SrcOver, Blend::mode);
                if alpha == 1.
                    && mode == BlendMode::SrcOver
                    && mask.is_none()
                    && clip.is_none()
                    && blur.unwrap_or(0.) == 0.
                    && shadow.is_none()
                    && color.is_none()
                {
                    draw_children(canvas)?;
                } else {
                    // Record in device coordinates so rotated and scaled shadows and blurs use
                    // frame pixels. The picture bounds include strokes, masks and nested effects.
                    let matrix = canvas.local_to_device_as_3x3();
                    if let Some(clip_bounds) = canvas.device_clip_bounds()
                        && matrix.invert().is_some()
                    {
                        let filter = group_filter(&matrix, color.as_ref(), *blur, shadow.as_ref())?;
                        // A blur or a displaced shadow can bring pixels from outside the device clip.
                        let input = filter.as_ref().map_or(clip_bounds, |f| {
                            f.filter_bounds(
                                clip_bounds,
                                &Matrix::new_identity(),
                                sk::image_filter::MapDirection::Reverse,
                                None,
                            )
                        });
                        let mut recorder = PictureRecorder::new();
                        let target = recorder.begin_recording(Rect::from(input), true);
                        target.concat(&matrix);
                        let clip_path = clip.as_ref().map(Clip::path);
                        if mask.is_some() || clip_path.is_some() {
                            target.save_layer(&SaveLayerRec::default());
                        }
                        draw_children(target)?;
                        let mut keep = Paint::default();
                        keep.set_blend_mode(BlendMode::DstIn);
                        if let Some(path) = clip_path {
                            target.save_layer(&SaveLayerRec::default().paint(&keep));
                            let mut ink = Paint::default();
                            ink.set_anti_alias(frame.antialias);
                            target.draw_path(&path, &ink);
                            target.restore();
                        }
                        if let Some(nodes) = mask {
                            target.save_layer(&SaveLayerRec::default().paint(&keep));
                            for node in nodes {
                                node.draw(target, frame, gpu_canvas, gpu_context, retained)?;
                            }
                            target.restore();
                        }
                        if mask.is_some() || clip.is_some() {
                            target.restore();
                        }
                        let picture = recorder
                            .finish_recording_as_picture(None)
                            .context("could not record group")?;
                        let mut paint = Paint::default();
                        paint.set_alpha_f(alpha);
                        crate::linear::blend(&mut paint, mode, frame.linear)?;
                        let filtered = filter.is_some();
                        canvas.reset_matrix();
                        let bounds = picture.cull_rect();
                        if let Some(f) = &filter {
                            let source: sk::IRect = sk::RoundOut::round_out(&bounds);
                            let visible = f.filter_bounds(
                                source,
                                &Matrix::new_identity(),
                                sk::image_filter::MapDirection::Forward,
                                None,
                            );
                            canvas.clip_rect(Rect::from(visible), ClipOp::Intersect, false);
                        }
                        paint.set_image_filter(filter);
                        let rec = SaveLayerRec::default().paint(&paint);
                        canvas.save_layer(&if filtered { rec } else { rec.bounds(&bounds) });
                        canvas.draw_picture(picture, None, None);
                        canvas.restore();
                    }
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
                let path = rectangle(x, y, width, height, radius, radius_y);
                paint.draw(canvas, frame, path)?;
            }
            Self::Image(image) => {
                let href = &image.href;
                let picture = frame
                    .layers
                    .get(href)
                    .or_else(|| frame.assets.images.get(href).map(AsRef::as_ref))
                    .with_context(|| format!("missing picture {href}"))?;
                image.draw(canvas, picture, frame.antialias)?;
            }
            Self::Layer {
                image,
                columns,
                rows,
                root,
                samples,
                filters,
                linear,
                placement,
            } => {
                draw_layer(
                    canvas,
                    image,
                    *columns,
                    *rows,
                    root,
                    samples.as_deref(),
                    filters,
                    linear.as_ref(),
                    placement,
                    frame,
                    gpu_canvas,
                    gpu_context,
                    retained,
                )?;
            }
            Self::Paragraph {
                x,
                y,
                line_advance,
                runs,
                anchor,
                spacing,
                width,
            } => crate::lettering::draw_paragraph(
                canvas,
                frame,
                *x,
                *y,
                *line_advance,
                runs,
                spacing.unwrap_or(0.),
                *width,
                *anchor,
            )?,
            Self::Line {
                x,
                y,
                runs,
                spacing,
                anchor,
                path,
            } => crate::lettering::draw(
                canvas,
                frame,
                *x,
                *y,
                runs,
                spacing.unwrap_or(0.),
                *anchor,
                path.as_ref(),
            )?,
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
                    paint.draw(canvas, frame, path.close().detach())?;
                }
            }
            Self::Path {
                d,
                fill_rule,
                paint,
            } => {
                paint.draw(canvas, frame, path_data(d, fill_rule.as_ref()))?;
            }
        }
        Ok(())
    }
}
