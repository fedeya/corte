//! Draws a Lottie animation on a Skia canvas. velato reads the file and works out each layer at a
//! time; this is the sink it hands every clip, layer, filter, shape and picture to.

use std::collections::HashMap;
use std::panic::{AssertUnwindSafe, catch_unwind};

use anyhow::{Result, anyhow, bail};
use kurbo::{Affine, Cap, Join, PathEl, Shape};
use peniko::{BlendMode as Blend, Brush, Compose, Extend, GradientKind, Mix, color::Srgb};
use skia_safe::{
    self as sk, BlendMode, ClipOp, Color4f, FilterMode, Matrix, MipmapMode, Paint, PaintCap,
    PaintJoin, PaintStyle, Path, PathBuilder, PathEffect, Rect, SamplingOptions, TileMode,
    canvas::SaveLayerRec, color_filters, gradient, image_filters,
};
use velato::model::{ImageAsset, fixed};
use velato::{BlurEdgeMode, Composition, FilterEffect, FilterLayerResult, RenderSink, Renderer};

use crate::Shared;

/// A Lottie animation read once: its composition and the pictures its image layers show.
pub struct Animation {
    composition: Composition,
    images: HashMap<String, Shared>,
}

/// What a prepared animation is: its size, its frame rate and the frames it plays, from its in
/// point to its out point.
pub struct Prepared {
    pub animation: Animation,
    pub width: f64,
    pub height: f64,
    pub frame_rate: f64,
    pub first_frame: f64,
    pub end_frame: f64,
}

/// Reads a Lottie JSON with the pictures its image layers name, by their asset id.
pub fn prepare(json: &[u8], images: Vec<(String, Vec<u8>)>) -> Result<Prepared> {
    // velato stops on a few parts of the format it hasn't written yet. The caller checks for them
    // first; this keeps a file it missed an error rather than the end of the process.
    let composition = catch_unwind(AssertUnwindSafe(|| Composition::from_slice(json)))
        .map_err(|panic| {
            let reason = panic
                .downcast_ref::<&str>()
                .map(|text| (*text).to_owned())
                .or_else(|| panic.downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "a part the Lottie reader doesn't support".to_owned());
            anyhow!("the Lottie reader stopped: {reason}")
        })?
        .map_err(|error| anyhow!("{error}"))?;
    if !(composition.frame_rate.is_finite() && composition.frame_rate > 0.) {
        bail!("its frame rate isn't a positive number");
    }
    if composition.frames.end <= composition.frames.start {
        bail!("its out point isn't after its in point");
    }
    if composition.width == 0 || composition.height == 0 {
        bail!("its width or height is 0");
    }
    let mut pictures = HashMap::with_capacity(images.len());
    for (id, bytes) in images {
        let picture = crate::decode(&bytes)
            .map_err(|error| anyhow!("its picture \"{id}\" doesn't decode: {error}"))?;
        pictures.insert(id, picture);
    }
    let (width, height) = (composition.width as f64, composition.height as f64);
    let (frame_rate, frames) = (composition.frame_rate, composition.frames.clone());
    Ok(Prepared {
        animation: Animation {
            composition,
            images: pictures,
        },
        width,
        height,
        frame_rate,
        first_frame: frames.start,
        end_frame: frames.end,
    })
}

impl Animation {
    pub fn size(&self) -> (f32, f32) {
        (
            self.composition.width as f32,
            self.composition.height as f32,
        )
    }

    /// The animation's frame `seconds` after its in point, between two of its own frames as
    /// often as not: before it, its first frame, and from its last frame on, that one, held.
    fn frame(&self, seconds: f64) -> f64 {
        let frames = &self.composition.frames;
        let last = (frames.end - 1.).max(frames.start);
        if seconds.is_finite() {
            (frames.start + seconds * self.composition.frame_rate).clamp(frames.start, last)
        } else {
            frames.start
        }
    }

    /// The names of the layers it shows `seconds` in, front first. A layer inside a precomposition
    /// is named after it: `Badge › Star`.
    pub fn layers_at(&self, seconds: f64) -> Result<Vec<String>> {
        fn visit(layers: &[velato::EvaluatedLayer<'_>], prefix: &str, names: &mut Vec<String>) {
            for layer in layers {
                if !layer.visible || layer.layer.hidden || layer.layer.is_matte_source {
                    continue;
                }
                let name = if prefix.is_empty() {
                    layer.layer.name.clone()
                } else {
                    format!("{prefix} › {}", layer.layer.name)
                };
                match layer.layer.content {
                    // A null only moves the layers parented to it: it shows nothing itself.
                    velato::model::Content::None => {}
                    velato::model::Content::Instance { .. } => visit(&layer.children, &name, names),
                    _ => names.push(name),
                }
            }
        }
        let frame = self.frame(seconds);
        let evaluated = self
            .composition
            .evaluate(frame)
            .map_err(|error| anyhow!("the Lottie can't be read at frame {frame}: {error}"))?;
        let mut names = Vec::new();
        visit(&evaluated.layers, "", &mut names);
        Ok(names)
    }

    /// Draws the animation `seconds` after its in point, in its own size, as `frame` places it.
    pub fn draw(&self, canvas: &sk::Canvas, seconds: f64) -> Result<()> {
        let frame = self.frame(seconds);
        let mut sink = Sink {
            canvas,
            images: &self.images,
            saved: Vec::new(),
        };
        let saved = canvas.save();
        let drawn =
            Renderer::new().try_append(&self.composition, frame, Affine::IDENTITY, 1., &mut sink);
        canvas.restore_to_count(saved);
        drawn.map_err(|error| anyhow!("the Lottie can't be drawn at frame {frame}: {error}"))
    }
}

struct Sink<'a> {
    canvas: &'a sk::Canvas,
    images: &'a HashMap<String, Shared>,
    /// The save count before each layer velato pushed, to return to when it pops it.
    saved: Vec<usize>,
}

fn matrix(affine: Affine) -> Matrix {
    let [a, b, c, d, e, f] = affine.as_coeffs().map(|value| value as f32);
    Matrix::new_all(a, c, e, b, d, f, 0., 0., 1.)
}

fn path(shape: &impl Shape) -> Path {
    let mut builder = PathBuilder::new();
    for element in shape.path_elements(0.1) {
        match element {
            PathEl::MoveTo(p) => builder.move_to((p.x as f32, p.y as f32)),
            PathEl::LineTo(p) => builder.line_to((p.x as f32, p.y as f32)),
            PathEl::QuadTo(a, p) => {
                builder.quad_to((a.x as f32, a.y as f32), (p.x as f32, p.y as f32))
            }
            PathEl::CurveTo(a, b, p) => builder.cubic_to(
                (a.x as f32, a.y as f32),
                (b.x as f32, b.y as f32),
                (p.x as f32, p.y as f32),
            ),
            PathEl::ClosePath => builder.close(),
        };
    }
    builder.detach()
}

fn color(color: peniko::Color) -> Color4f {
    let [r, g, b, a] = color.components;
    Color4f::new(r, g, b, a)
}

fn blend_mode(blend: Blend) -> BlendMode {
    match (blend.mix, blend.compose) {
        (Mix::Normal, compose) => match compose {
            Compose::Clear => BlendMode::Clear,
            Compose::Copy => BlendMode::Src,
            Compose::Dest => BlendMode::Dst,
            Compose::SrcOver => BlendMode::SrcOver,
            Compose::DestOver => BlendMode::DstOver,
            Compose::SrcIn => BlendMode::SrcIn,
            Compose::DestIn => BlendMode::DstIn,
            Compose::SrcOut => BlendMode::SrcOut,
            Compose::DestOut => BlendMode::DstOut,
            Compose::SrcAtop => BlendMode::SrcATop,
            Compose::DestAtop => BlendMode::DstATop,
            Compose::Xor => BlendMode::Xor,
            Compose::Plus | Compose::PlusLighter => BlendMode::Plus,
        },
        (Mix::Multiply, _) => BlendMode::Multiply,
        (Mix::Screen, _) => BlendMode::Screen,
        (Mix::Overlay, _) => BlendMode::Overlay,
        (Mix::Darken, _) => BlendMode::Darken,
        (Mix::Lighten, _) => BlendMode::Lighten,
        (Mix::ColorDodge, _) => BlendMode::ColorDodge,
        (Mix::ColorBurn, _) => BlendMode::ColorBurn,
        (Mix::HardLight, _) => BlendMode::HardLight,
        (Mix::SoftLight, _) => BlendMode::SoftLight,
        (Mix::Difference, _) => BlendMode::Difference,
        (Mix::Exclusion, _) => BlendMode::Exclusion,
        (Mix::Hue, _) => BlendMode::Hue,
        (Mix::Saturation, _) => BlendMode::Saturation,
        (Mix::Color, _) => BlendMode::Color,
        (Mix::Luminosity, _) => BlendMode::Luminosity,
    }
}

fn tile_mode(extend: Extend) -> TileMode {
    match extend {
        Extend::Pad => TileMode::Clamp,
        Extend::Repeat => TileMode::Repeat,
        Extend::Reflect => TileMode::Mirror,
    }
}

/// A paint for velato's brush, in the coordinates of the shape it fills.
fn paint(brush: &fixed::Brush) -> Option<Paint> {
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    match brush {
        Brush::Solid(solid) => {
            paint.set_color4f(color(*solid), None);
        }
        Brush::Gradient(g) => {
            let (colors, positions): (Vec<_>, Vec<_>) = g
                .stops
                .iter()
                .map(|stop| {
                    (
                        color(stop.color.to_alpha_color::<Srgb>()),
                        stop.offset.clamp(0., 1.),
                    )
                })
                .unzip();
            match colors.as_slice() {
                [] => return None,
                [only] => {
                    paint.set_color4f(*only, None);
                    return Some(paint);
                }
                _ => {}
            }
            let gradient = gradient::Gradient::new(
                gradient::Colors::new(&colors, Some(&positions), tile_mode(g.extend), None),
                gradient::Interpolation::default(),
            );
            let point = |p: kurbo::Point| sk::Point::new(p.x as f32, p.y as f32);
            let shader = match g.kind {
                GradientKind::Linear(line) => gradient::shaders::linear_gradient(
                    (point(line.start), point(line.end)),
                    &gradient,
                    None,
                ),
                GradientKind::Radial(radial) => gradient::shaders::two_point_conical_gradient(
                    (point(radial.start_center), radial.start_radius),
                    (point(radial.end_center), radial.end_radius),
                    &gradient,
                    None,
                ),
                GradientKind::Sweep(sweep) => gradient::shaders::sweep_gradient(
                    point(sweep.center),
                    (sweep.start_angle.to_degrees(), sweep.end_angle.to_degrees()),
                    &gradient,
                    None,
                ),
            };
            paint.set_shader(shader?);
        }
        // Lottie's pictures come through `draw_image`, never as a brush.
        Brush::Image(_) => return None,
    }
    Some(paint)
}

fn stroked(paint: &mut Paint, stroke: &fixed::Stroke) {
    paint
        .set_style(PaintStyle::Stroke)
        .set_stroke_width(stroke.width as f32)
        .set_stroke_miter(stroke.miter_limit as f32)
        .set_stroke_join(match stroke.join {
            Join::Bevel => PaintJoin::Bevel,
            Join::Miter => PaintJoin::Miter,
            Join::Round => PaintJoin::Round,
        })
        .set_stroke_cap(match stroke.start_cap {
            Cap::Butt => PaintCap::Butt,
            Cap::Square => PaintCap::Square,
            Cap::Round => PaintCap::Round,
        });
    if !stroke.dash_pattern.is_empty() {
        let intervals: Vec<f32> = stroke.dash_pattern.iter().map(|v| *v as f32).collect();
        if let Some(effect) = PathEffect::dash(&intervals, stroke.dash_offset as f32) {
            paint.set_path_effect(effect);
        }
    }
}

/// Saturation 0 of Rec. 709 luma, as the tint's grey scale reads it.
const LUMA: [f32; 3] = [0.2126, 0.7152, 0.0722];

fn filter(effect: &FilterEffect, scale: f32) -> Option<sk::ImageFilter> {
    let sigma = |value: f64| value as f32 * scale;
    match effect {
        FilterEffect::GaussianBlur {
            std_deviation,
            edge_mode,
        } => image_filters::blur(
            (sigma(std_deviation.x), sigma(std_deviation.y)),
            match edge_mode {
                BlurEdgeMode::Duplicate => TileMode::Clamp,
                BlurEdgeMode::Wrap => TileMode::Repeat,
            },
            None,
            None,
        ),
        FilterEffect::DropShadow {
            color: shadow,
            offset,
            std_deviation,
        } => image_filters::drop_shadow(
            (offset.x as f32 * scale, offset.y as f32 * scale),
            (sigma(*std_deviation), sigma(*std_deviation)),
            color(*shadow),
            None,
            None,
            None,
        ),
        FilterEffect::Fill { color: fill } => {
            let [r, g, b, a] = fill.components;
            let rows = [
                0., 0., 0., 0., r, //
                0., 0., 0., 0., g, //
                0., 0., 0., 0., b, //
                0., 0., 0., a, 0.,
            ];
            image_filters::color_filter(color_filters::matrix_row_major(&rows, None), None, None)
        }
        FilterEffect::Tint {
            black,
            white,
            amount,
        } => {
            // Each pixel's grey goes from `black` to `white`, mixed with the pixel by `amount`.
            let [br, bg, bb, _] = black.components;
            let [wr, wg, wb, _] = white.components;
            let t = (*amount as f32).clamp(0., 1.);
            let row = |from: f32, to: f32, channel: usize| {
                let mut row = [0.; 5];
                for (i, weight) in LUMA.iter().enumerate() {
                    row[i] = t * (to - from) * weight + if i == channel { 1. - t } else { 0. };
                }
                row[4] = t * from;
                row
            };
            let [r, g, b] = [row(br, wr, 0), row(bg, wg, 1), row(bb, wb, 2)];
            let rows = [
                r[0], r[1], r[2], 0., r[4], //
                g[0], g[1], g[2], 0., g[4], //
                b[0], b[1], b[2], 0., b[4], //
                0., 0., 0., 1., 0.,
            ];
            image_filters::color_filter(color_filters::matrix_row_major(&rows, None), None, None)
        }
    }
}

impl RenderSink for Sink<'_> {
    fn push_layer(
        &mut self,
        blend: impl Into<Blend>,
        alpha: f32,
        transform: Affine,
        shape: &impl Shape,
    ) {
        self.saved.push(self.canvas.save());
        self.canvas.clip_path(
            &path(shape).with_transform(&matrix(transform)),
            ClipOp::Intersect,
            true,
        );
        let mut paint = Paint::default();
        paint
            .set_alpha_f(alpha.clamp(0., 1.))
            .set_blend_mode(blend_mode(blend.into()));
        self.canvas
            .save_layer(&SaveLayerRec::default().paint(&paint));
    }

    fn push_clip_layer(&mut self, transform: Affine, shape: &impl Shape) {
        self.saved.push(self.canvas.save());
        self.canvas.clip_path(
            &path(shape).with_transform(&matrix(transform)),
            ClipOp::Intersect,
            true,
        );
    }

    fn pop_layer(&mut self) {
        if let Some(count) = self.saved.pop() {
            self.canvas.restore_to_count(count);
        }
    }

    fn push_filter(&mut self, transform: Affine, effect: &FilterEffect) -> FilterLayerResult {
        // A filter's sizes are in its layer's units: the layer is made with the layer's own
        // transform in place, then undone, so the shapes it holds keep coming with theirs.
        let local = matrix(transform);
        let Some(inverse) = local.invert() else {
            return FilterLayerResult::Unsupported;
        };
        let Some(filter) = filter(effect, 1.) else {
            return FilterLayerResult::Unsupported;
        };
        self.saved.push(self.canvas.save());
        self.canvas.concat(&local);
        let mut paint = Paint::default();
        paint.set_image_filter(filter);
        self.canvas
            .save_layer(&SaveLayerRec::default().paint(&paint));
        self.canvas.concat(&inverse);
        FilterLayerResult::Pushed
    }

    fn draw(
        &mut self,
        stroke: Option<&fixed::Stroke>,
        transform: Affine,
        brush: &fixed::Brush,
        shape: &impl Shape,
    ) {
        let Some(mut paint) = paint(brush) else {
            return;
        };
        if let Some(stroke) = stroke {
            if stroke.width <= 0. {
                return;
            }
            stroked(&mut paint, stroke);
        }
        let saved = self.canvas.save();
        self.canvas.concat(&matrix(transform));
        self.canvas.draw_path(&path(shape), &paint);
        self.canvas.restore_to_count(saved);
    }

    fn draw_image(&mut self, asset: &ImageAsset, transform: Affine, alpha: f64) {
        let Some(image) = self.images.get(&asset.id) else {
            return;
        };
        let image = &image.0;
        let (iw, ih) = (f64::from(image.width()), f64::from(image.height()));
        // The picture fills the size its asset was authored at, as Lottie's players draw it.
        let (w, h) = match asset.width.zip(asset.height) {
            Some((w, h)) if w > 0. && h > 0. => (w, h),
            _ => (iw, ih),
        };
        let mut paint = Paint::default();
        paint.set_alpha_f(if alpha.is_finite() {
            alpha.clamp(0., 1.) as f32
        } else {
            0.
        });
        let saved = self.canvas.save();
        self.canvas.concat(&matrix(transform));
        self.canvas.draw_image_rect_with_sampling_options(
            image,
            None,
            Rect::from_wh(w as f32, h as f32),
            SamplingOptions::new(FilterMode::Linear, MipmapMode::Linear),
            &paint,
        );
        self.canvas.restore_to_count(saved);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SQUARE: &str = r#"{
        "v": "5.7.0", "fr": 30, "ip": 0, "op": 30, "w": 100, "h": 100,
        "layers": [{
            "ty": 4, "ind": 1, "ip": 0, "op": 30, "st": 0,
            "ks": {
                "o": {"a": 0, "k": 100}, "r": {"a": 0, "k": 0},
                "p": {"a": 1, "k": [
                    {"t": 0, "s": [25, 50], "i": {"x": [1], "y": [1]}, "o": {"x": [0], "y": [0]}},
                    {"t": 29, "s": [75, 50]}
                ]},
                "a": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [100, 100]}
            },
            "shapes": [
                {"ty": "rc", "p": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [20, 20]}, "r": {"a": 0, "k": 0}},
                {"ty": "fl", "c": {"a": 0, "k": [1, 0, 0, 1]}, "o": {"a": 0, "k": 100}}
            ]
        }]
    }"#;

    fn red_columns(prepared: &Prepared, seconds: f64) -> Vec<i32> {
        let mut surface = sk::surfaces::raster_n32_premul((100, 100)).unwrap();
        prepared
            .animation
            .draw(surface.canvas(), seconds)
            .expect("it draws");
        let mut pixels = vec![0u8; 100 * 100 * 4];
        let info = sk::ImageInfo::new_n32_premul((100, 100), None);
        assert!(surface.read_pixels(&info, &mut pixels, 400, (0, 0)));
        (0..100)
            .filter(|x| {
                let at = (50 * 100 + x) as usize * 4;
                pixels[at + 3] > 128
            })
            .collect()
    }

    #[test]
    fn reads_its_size_rate_and_frames() {
        let prepared = prepare(SQUARE.as_bytes(), vec![]).unwrap();
        assert_eq!(
            (prepared.width, prepared.height, prepared.frame_rate),
            (100., 100., 30.)
        );
        assert_eq!((prepared.first_frame, prepared.end_frame), (0., 30.));
    }

    #[test]
    fn draws_its_layers_where_the_time_puts_them() {
        let prepared = prepare(SQUARE.as_bytes(), vec![]).unwrap();
        let start = red_columns(&prepared, 0.);
        assert_eq!((start.first(), start.last()), (Some(&15), Some(&34)));
        // Its last frame, 29, is held past its end.
        let held = red_columns(&prepared, 10.);
        assert_eq!((held.first(), held.last()), (Some(&65), Some(&84)));
    }

    #[test]
    fn names_the_layers_it_shows() {
        let prepared = prepare(SQUARE.as_bytes(), vec![]).unwrap();
        assert_eq!(
            prepared.animation.layers_at(0.5).unwrap(),
            vec![String::new()]
        );
    }

    /// A still red square, 20 wide, in the middle of a 100 × 100 animation, with `effects`.
    fn square_with(effects: &str) -> Prepared {
        let json = format!(
            r#"{{
                "v": "5.7.0", "fr": 30, "ip": 0, "op": 30, "w": 100, "h": 100,
                "layers": [{{
                    "ty": 4, "ind": 1, "ip": 0, "op": 30, "st": 0, "ef": [{effects}],
                    "ks": {{
                        "o": {{"a": 0, "k": 100}}, "r": {{"a": 0, "k": 0}}, "p": {{"a": 0, "k": [50, 50]}},
                        "a": {{"a": 0, "k": [0, 0]}}, "s": {{"a": 0, "k": [100, 100]}}
                    }},
                    "shapes": [
                        {{"ty": "rc", "p": {{"a": 0, "k": [0, 0]}}, "s": {{"a": 0, "k": [20, 20]}}, "r": {{"a": 0, "k": 0}}}},
                        {{"ty": "fl", "c": {{"a": 0, "k": [1, 0, 0, 1]}}, "o": {{"a": 0, "k": 100}}}}
                    ]
                }}]
            }}"#
        );
        prepare(json.as_bytes(), vec![]).unwrap()
    }

    fn pixel(prepared: &Prepared, x: i32, y: i32) -> [u8; 4] {
        let mut surface = sk::surfaces::raster_n32_premul((100, 100)).unwrap();
        prepared
            .animation
            .draw(surface.canvas(), 0.)
            .expect("it draws");
        let mut pixels = vec![0u8; 100 * 100 * 4];
        let info = sk::ImageInfo::new(
            (100, 100),
            sk::ColorType::RGBA8888,
            sk::AlphaType::Unpremul,
            None,
        );
        assert!(surface.read_pixels(&info, &mut pixels, 400, (0, 0)));
        let at = (y * 100 + x) as usize * 4;
        [pixels[at], pixels[at + 1], pixels[at + 2], pixels[at + 3]]
    }

    #[test]
    fn fills_a_layer_with_its_fill_effect() {
        let fill = r#"{"ty": 21, "nm": "Fill", "ef": [{}, {}, {"v": {"a": 0, "k": [0, 1, 0, 1]}}, {}, {}, {}, {"v": {"a": 0, "k": 1}}]}"#;
        assert_eq!(pixel(&square_with(fill), 50, 50), [0, 255, 0, 255]);
        assert_eq!(pixel(&square_with(""), 50, 50), [255, 0, 0, 255]);
    }

    #[test]
    fn casts_a_drop_shadow_where_its_angle_and_distance_put_it() {
        // Black, opaque, 10 to the right (an angle of 90°), and sharp.
        let shadow = r#"{"ty": 25, "nm": "Shadow", "ef": [{"v": {"a": 0, "k": [0, 0, 0, 1]}}, {"v": {"a": 0, "k": 255}}, {"v": {"a": 0, "k": 90}}, {"v": {"a": 0, "k": 10}}, {"v": {"a": 0, "k": 0}}]}"#;
        let prepared = square_with(shadow);
        assert_eq!(pixel(&prepared, 50, 50), [255, 0, 0, 255]);
        // Past the square's right edge, at 60, the shadow; past the shadow's, at 70, nothing.
        assert_eq!(pixel(&prepared, 65, 50), [0, 0, 0, 255]);
        assert_eq!(pixel(&prepared, 75, 50)[3], 0);
    }

    #[test]
    fn refuses_what_isnt_a_lottie() {
        assert!(prepare(b"{\"hello\": 1}", vec![]).is_err());
        assert!(prepare(b"not json", vec![]).is_err());
    }
}
