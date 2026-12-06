//! Draws a usvg tree on a Skia canvas, as resvg draws it on a tiny-skia pixmap: resvg is the
//! reference these semantics follow, group by group, so both backends show a frame alike.

use std::collections::HashMap;
use std::sync::Arc;

use skia_safe::{
    self as sk, BlendMode, ClipOp, Color4f, FilterMode, Matrix, MipmapMode, Paint, PaintCap,
    PaintJoin, PaintStyle, PathEffect, PathFillType, PictureRecorder, Rect, SamplingOptions,
    TileMode, canvas::SaveLayerRec, gradient,
};
use usvg::tiny_skia_path::PathSegment;

use crate::{Shared, filter};

/// What a frame draws with besides its tree: the pictures its images name, by the address of the
/// stand-in each image's data holds.
pub(crate) struct Context<'a> {
    pub images: &'a HashMap<usize, Shared>,
}

pub(crate) fn tree(tree: &usvg::Tree, canvas: &sk::Canvas, context: &Context) {
    nodes(tree.root(), canvas, context);
}

pub(crate) fn nodes(parent: &usvg::Group, canvas: &sk::Canvas, context: &Context) {
    for node in parent.children() {
        match node {
            usvg::Node::Group(group) => self::group(group, canvas, context),
            usvg::Node::Path(path) => self::path(path, canvas, context),
            usvg::Node::Image(image) => self::image(image, canvas, context),
            usvg::Node::Text(text) => self::group(text.flattened(), canvas, context),
        }
    }
}

pub(crate) fn matrix(transform: usvg::Transform) -> Matrix {
    Matrix::new_all(
        transform.sx,
        transform.kx,
        transform.tx,
        transform.ky,
        transform.sy,
        transform.ty,
        0.0,
        0.0,
        1.0,
    )
}

pub(crate) fn rect(rect: usvg::Rect) -> Rect {
    Rect::new(rect.left(), rect.top(), rect.right(), rect.bottom())
}

fn blend_mode(mode: usvg::BlendMode) -> BlendMode {
    match mode {
        usvg::BlendMode::Normal => BlendMode::SrcOver,
        usvg::BlendMode::Multiply => BlendMode::Multiply,
        usvg::BlendMode::Screen => BlendMode::Screen,
        usvg::BlendMode::Overlay => BlendMode::Overlay,
        usvg::BlendMode::Darken => BlendMode::Darken,
        usvg::BlendMode::Lighten => BlendMode::Lighten,
        usvg::BlendMode::ColorDodge => BlendMode::ColorDodge,
        usvg::BlendMode::ColorBurn => BlendMode::ColorBurn,
        usvg::BlendMode::HardLight => BlendMode::HardLight,
        usvg::BlendMode::SoftLight => BlendMode::SoftLight,
        usvg::BlendMode::Difference => BlendMode::Difference,
        usvg::BlendMode::Exclusion => BlendMode::Exclusion,
        usvg::BlendMode::Hue => BlendMode::Hue,
        usvg::BlendMode::Saturation => BlendMode::Saturation,
        usvg::BlendMode::Color => BlendMode::Color,
        usvg::BlendMode::Luminosity => BlendMode::Luminosity,
        usvg::BlendMode::PlusLighter => BlendMode::Plus,
    }
}

// A group draws on a layer of its own when it must, as resvg's does: its filters, then its clip,
// then its mask apply to that layer, which then lands with the group's opacity and blend. Two cases
// need no layer of their own, as they cut what's drawn rather than change it: a filter that only
// bounds its group, which corte writes to keep resvg's layers small and which cuts in whole
// pixels, and a clip by one path, such as a nested `<svg>`'s viewport. Either keeps its layer when
// something inside blends, since that layer is the backdrop it blends with: an imported SVG's
// `mix-blend-mode` blends within the SVG.
fn group(group: &usvg::Group, canvas: &sk::Canvas, context: &Context) {
    canvas.save();
    canvas.concat(&matrix(group.transform()));
    if !group.should_isolate() {
        nodes(group, canvas, context);
        canvas.restore();
        return;
    }
    let Some(bounds) = group.layer_bounding_box() else {
        canvas.restore();
        return;
    };
    let bound = filter::bound(group.filters());
    let filter = if bound.is_some() {
        None
    } else {
        filter::build(group.filters(), context)
    };
    if let Some(region) = bound {
        // resvg keeps the box the region covers on the canvas, out to whole pixels, so its edges
        // are hard, and a turned region keeps the upright box around it.
        let at = canvas.local_to_device();
        let (covered, _) = canvas.local_to_device_as_3x3().map_rect(region);
        let (left, top) = (covered.left.floor(), covered.top.floor());
        let pixels = Rect::from_xywh(
            left,
            top,
            covered.width().ceil().max(1.0),
            covered.height().ceil().max(1.0),
        );
        canvas.reset_matrix();
        canvas.clip_rect(pixels, ClipOp::Intersect, false);
        canvas.set_matrix(&at);
    }
    let clip = group.clip_path().filter(|_| filter.is_none());
    // Skia clips each shape on its own, so shapes overlapping a soft edge would add up their
    // coverage there; resvg clips the group as one. A soft edge is clipped directly only when one
    // shape meets it, or when it falls on whole pixels and so isn't soft at all.
    let clipped = clip.and_then(single_path).filter(|(path, anti_alias)| {
        !*anti_alias || on_whole_pixels(path, canvas) || shapes(group, 2) < 2
    });
    if let Some((path, anti_alias)) = &clipped {
        canvas.clip_path(path, ClipOp::Intersect, *anti_alias);
    }
    let masked = group.mask();
    let clip = group.clip_path().filter(|_| clipped.is_none());
    let composited = group.opacity().get() != 1.0
        || group.blend_mode() != usvg::BlendMode::Normal
        || group.isolate()
        || ((bound.is_some() || clipped.is_some()) && blends(group));
    let mut look = Paint::default();
    look.set_alpha_f(group.opacity().get());
    look.set_blend_mode(blend_mode(group.blend_mode()));
    let bounds = rect(bounds.to_rect());

    match (&filter, clip.is_some() || masked.is_some()) {
        // One layer filters the group and lands it.
        (Some(filter), false) => {
            look.set_image_filter(filter.clone());
            canvas.save_layer(&SaveLayerRec::default().paint(&look));
            nodes(group, canvas, context);
            canvas.restore();
        }
        (filter, after) => {
            let outer = composited || after || filter.is_some();
            if outer {
                let record = SaveLayerRec::default().paint(&look);
                // A filter can draw beyond the group's box, so Skia sizes that layer from the filter.
                let record = if filter.is_none() {
                    record.bounds(&bounds)
                } else {
                    record
                };
                canvas.save_layer(&record);
            }
            if let Some(filter) = filter {
                let mut filtered = Paint::default();
                filtered.set_image_filter(filter.clone());
                canvas.save_layer(&SaveLayerRec::default().paint(&filtered));
                nodes(group, canvas, context);
                canvas.restore();
            } else {
                nodes(group, canvas, context);
            }
            if let Some(clip) = clip {
                clip_to(clip, canvas);
            }
            if let Some(mask) = masked {
                mask_to(mask, canvas, context);
            }
            if outer {
                canvas.restore();
            }
        }
    }
    canvas.restore();
}

// Whether a group inside `parent` blends with what's beneath it rather than draw over it.
fn blends(parent: &usvg::Group) -> bool {
    parent.children().iter().any(|node| match node {
        usvg::Node::Group(group) => group.blend_mode() != usvg::BlendMode::Normal || blends(group),
        _ => false,
    })
}

// Whether `path` is a rectangle whose every edge falls between two pixels of the canvas.
fn on_whole_pixels(path: &sk::Path, canvas: &sk::Canvas) -> bool {
    let Some((rect, _, _)) = path.is_rect() else {
        return false;
    };
    let matrix = canvas.local_to_device_as_3x3();
    if !matrix.rect_stays_rect() {
        return false;
    }
    let (on_canvas, _) = matrix.map_rect(rect);
    [
        on_canvas.left,
        on_canvas.top,
        on_canvas.right,
        on_canvas.bottom,
    ]
    .iter()
    .all(|edge| (edge - edge.round()).abs() < 1.0 / 256.0)
}

// How many shapes `parent` draws, counted up to `most`: a fill and a stroke count as two.
fn shapes(parent: &usvg::Group, most: usize) -> usize {
    let mut count = 0;
    for node in parent.children() {
        count += match node {
            usvg::Node::Group(group) => shapes(group, most - count),
            usvg::Node::Path(path) => {
                usize::from(path.fill().is_some()) + usize::from(path.stroke().is_some())
            }
            usvg::Node::Image(image) => match image.kind() {
                usvg::ImageKind::SVG(tree) => shapes(tree.root(), most - count),
                _ => 1,
            },
            usvg::Node::Text(text) => shapes(text.flattened(), most - count),
        };
        if count >= most {
            return count;
        }
    }
    count
}

// A clip made of one visible path, which Skia clips to directly: the path in the clip's units.
fn single_path(clip: &usvg::ClipPath) -> Option<(sk::Path, bool)> {
    if clip.clip_path().is_some() {
        return None;
    }
    let [usvg::Node::Path(path)] = clip.root().children() else {
        return None;
    };
    let fill = path.fill()?;
    if !path.is_visible() {
        return None;
    }
    let shape = skia_path(path.data(), fill.rule()).with_transform(&matrix(clip.transform()));
    Some((shape, path.rendering_mode().use_shape_antialiasing()))
}

// Keeps what the clip's shapes cover, as resvg's clip does: their fills, by their clip rule.
fn clip_to(clip: &usvg::ClipPath, canvas: &sk::Canvas) {
    let mut keep = Paint::default();
    keep.set_blend_mode(BlendMode::DstIn);
    canvas.save_layer(&SaveLayerRec::default().paint(&keep));
    canvas.save();
    canvas.concat(&matrix(clip.transform()));
    clip_shapes(clip.root(), canvas);
    canvas.restore();
    if let Some(inner) = clip.clip_path() {
        clip_to(inner, canvas);
    }
    canvas.restore();
}

fn clip_shapes(parent: &usvg::Group, canvas: &sk::Canvas) {
    for node in parent.children() {
        match node {
            usvg::Node::Path(path) => {
                let Some(fill) = path.fill() else { continue };
                let bounds = path.data().bounds();
                if !path.is_visible() || bounds.width() == 0.0 || bounds.height() == 0.0 {
                    continue;
                }
                let mut paint = Paint::new(Color4f::new(0.0, 0.0, 0.0, 1.0), None);
                paint.set_anti_alias(path.rendering_mode().use_shape_antialiasing());
                canvas.draw_path(&skia_path(path.data(), fill.rule()), &paint);
            }
            usvg::Node::Text(text) => clip_shapes(text.flattened(), canvas),
            usvg::Node::Group(group) => {
                canvas.save();
                canvas.concat(&matrix(group.transform()));
                if let Some(clip) = group.clip_path() {
                    canvas.save_layer(&SaveLayerRec::default());
                    clip_shapes(group, canvas);
                    clip_to(clip, canvas);
                    canvas.restore();
                } else {
                    clip_shapes(group, canvas);
                }
                canvas.restore();
            }
            usvg::Node::Image(_) => {}
        }
    }
}

// Keeps what the mask shows, inside its rectangle: by its luminance or by its alpha.
fn mask_to(mask: &usvg::Mask, canvas: &sk::Canvas, context: &Context) {
    if mask.root().children().is_empty() {
        let mut clear = Paint::default();
        clear.set_blend_mode(BlendMode::Clear);
        canvas.draw_paint(&clear);
        return;
    }
    let mut keep = Paint::default();
    keep.set_blend_mode(BlendMode::DstIn);
    if mask.kind() == usvg::MaskType::Luminance {
        keep.set_color_filter(sk::luma_color_filter::new());
    }
    canvas.save_layer(&SaveLayerRec::default().paint(&keep));
    canvas.clip_rect(rect(mask.rect().to_rect()), ClipOp::Intersect, true);
    nodes(mask.root(), canvas, context);
    canvas.restore();
    if let Some(inner) = mask.mask() {
        mask_to(inner, canvas, context);
    }
}

pub(crate) fn skia_path(data: &usvg::tiny_skia_path::Path, rule: usvg::FillRule) -> sk::Path {
    let mut builder = sk::PathBuilder::new();
    for segment in data.segments() {
        match segment {
            PathSegment::MoveTo(p) => builder.move_to((p.x, p.y)),
            PathSegment::LineTo(p) => builder.line_to((p.x, p.y)),
            PathSegment::QuadTo(p1, p) => builder.quad_to((p1.x, p1.y), (p.x, p.y)),
            PathSegment::CubicTo(p1, p2, p) => {
                builder.cubic_to((p1.x, p1.y), (p2.x, p2.y), (p.x, p.y))
            }
            PathSegment::Close => builder.close(),
        };
    }
    builder.set_fill_type(match rule {
        usvg::FillRule::NonZero => PathFillType::Winding,
        usvg::FillRule::EvenOdd => PathFillType::EvenOdd,
    });
    builder.detach()
}

fn path(path: &usvg::Path, canvas: &sk::Canvas, context: &Context) {
    if !path.is_visible() {
        return;
    }
    let rule = path
        .fill()
        .map_or(usvg::FillRule::NonZero, usvg::Fill::rule);
    let shape = skia_path(path.data(), rule);
    let anti_alias = path.rendering_mode().use_shape_antialiasing();
    match path.paint_order() {
        usvg::PaintOrder::FillAndStroke => {
            fill(path, &shape, anti_alias, canvas, context);
            stroke(path, &shape, anti_alias, canvas, context);
        }
        usvg::PaintOrder::StrokeAndFill => {
            stroke(path, &shape, anti_alias, canvas, context);
            fill(path, &shape, anti_alias, canvas, context);
        }
    }
}

fn fill(
    path: &usvg::Path,
    shape: &sk::Path,
    anti_alias: bool,
    canvas: &sk::Canvas,
    context: &Context,
) {
    let Some(fill) = path.fill() else { return };
    let bounds = path.data().bounds();
    if bounds.width() == 0.0 || bounds.height() == 0.0 {
        return;
    }
    let Some(mut paint) = paint(fill.paint(), fill.opacity(), context) else {
        return;
    };
    paint.set_anti_alias(anti_alias);
    canvas.draw_path(shape, &paint);
}

fn stroke(
    path: &usvg::Path,
    shape: &sk::Path,
    anti_alias: bool,
    canvas: &sk::Canvas,
    context: &Context,
) {
    let Some(stroke) = path.stroke() else { return };
    let Some(mut paint) = paint(stroke.paint(), stroke.opacity(), context) else {
        return;
    };
    paint.set_anti_alias(anti_alias);
    paint.set_style(PaintStyle::Stroke);
    paint.set_stroke_width(stroke.width().get());
    paint.set_stroke_miter(stroke.miterlimit().get());
    paint.set_stroke_cap(match stroke.linecap() {
        usvg::LineCap::Butt => PaintCap::Butt,
        usvg::LineCap::Round => PaintCap::Round,
        usvg::LineCap::Square => PaintCap::Square,
    });
    paint.set_stroke_join(match stroke.linejoin() {
        usvg::LineJoin::Miter | usvg::LineJoin::MiterClip => PaintJoin::Miter,
        usvg::LineJoin::Round => PaintJoin::Round,
        usvg::LineJoin::Bevel => PaintJoin::Bevel,
    });
    if let Some(dashes) = stroke.dasharray() {
        paint.set_path_effect(PathEffect::dash(dashes, stroke.dashoffset()));
    }
    canvas.draw_path(shape, &paint);
}

fn color(color: usvg::Color, alpha: u8) -> sk::Color {
    sk::Color::from_argb(alpha, color.red, color.green, color.blue)
}

fn paint(paint: &usvg::Paint, opacity: usvg::Opacity, context: &Context) -> Option<Paint> {
    let mut skia = Paint::default();
    match paint {
        usvg::Paint::Color(c) => {
            skia.set_color(color(*c, opacity.to_u8()));
        }
        usvg::Paint::LinearGradient(linear) => {
            let (colors, positions, tile) = stops(linear, opacity);
            let gradient = gradient::Gradient::new(
                gradient::Colors::new(&colors, Some(&positions), tile, None),
                gradient::Interpolation::default(),
            );
            skia.set_shader(gradient::shaders::linear_gradient(
                ((linear.x1(), linear.y1()), (linear.x2(), linear.y2())),
                &gradient,
                &matrix(linear.transform()),
            )?);
        }
        usvg::Paint::RadialGradient(radial) => {
            let (colors, positions, tile) = stops(radial, opacity);
            let gradient = gradient::Gradient::new(
                gradient::Colors::new(&colors, Some(&positions), tile, None),
                gradient::Interpolation::default(),
            );
            skia.set_shader(gradient::shaders::two_point_conical_gradient(
                ((radial.fx(), radial.fy()), radial.fr().get()),
                ((radial.cx(), radial.cy()), radial.r().get()),
                &gradient,
                &matrix(radial.transform()),
            )?);
        }
        usvg::Paint::Pattern(pattern) => {
            let tile = pattern.rect();
            let bounds = Rect::from_wh(tile.width(), tile.height());
            let mut recorder = PictureRecorder::new();
            nodes(
                pattern.root(),
                recorder.begin_recording(bounds, false),
                context,
            );
            let picture = recorder.finish_recording_as_picture(Some(&bounds))?;
            let mut local = matrix(pattern.transform());
            local.pre_translate((tile.x(), tile.y()));
            skia.set_shader(picture.to_shader(
                (TileMode::Repeat, TileMode::Repeat),
                FilterMode::Linear,
                &local,
                &bounds,
            ));
            skia.set_alpha_f(opacity.get());
        }
    }
    Some(skia)
}

fn stops(
    gradient: &usvg::BaseGradient,
    opacity: usvg::Opacity,
) -> (Vec<Color4f>, Vec<f32>, TileMode) {
    let colors = gradient
        .stops()
        .iter()
        .map(|stop| Color4f::from(color(stop.color(), (stop.opacity() * opacity).to_u8())))
        .collect();
    let positions = gradient
        .stops()
        .iter()
        .map(|stop| stop.offset().get())
        .collect();
    let tile = match gradient.spread_method() {
        usvg::SpreadMethod::Pad => TileMode::Clamp,
        usvg::SpreadMethod::Reflect => TileMode::Mirror,
        usvg::SpreadMethod::Repeat => TileMode::Repeat,
    };
    (colors, positions, tile)
}

// How an image's pixels are sampled, by its `image-rendering` and how it lands on the frame. An
// image only moved, not scaled or turned, takes the nearest pixel, as tiny-skia's does; a smooth
// one, the bilinear blend. resvg samples those with Mitchell's cubic, which softens an enlarged
// image a shade more and costs Skia as much as the rest of the frame.
fn sampling(rendering: usvg::ImageRendering, placed: &Matrix) -> SamplingOptions {
    let nearest = SamplingOptions::new(FilterMode::Nearest, MipmapMode::None);
    if placed.is_translate() {
        return nearest;
    }
    match rendering {
        usvg::ImageRendering::OptimizeSpeed
        | usvg::ImageRendering::CrispEdges
        | usvg::ImageRendering::Pixelated => nearest,
        usvg::ImageRendering::Smooth
        | usvg::ImageRendering::OptimizeQuality
        | usvg::ImageRendering::HighQuality => {
            SamplingOptions::new(FilterMode::Linear, MipmapMode::None)
        }
    }
}

// An image draws in its own pixels: usvg's group around it places them.
fn image(image: &usvg::Image, canvas: &sk::Canvas, context: &Context) {
    if !image.is_visible() {
        return;
    }
    let size = image.size();
    let bounds = Rect::from_wh(size.width(), size.height());
    let data = match image.kind() {
        usvg::ImageKind::SVG(tree) => {
            nodes(tree.root(), canvas, context);
            return;
        }
        usvg::ImageKind::PNG(data)
        | usvg::ImageKind::JPEG(data)
        | usvg::ImageKind::GIF(data)
        | usvg::ImageKind::WEBP(data) => data,
    };
    let picture = match context.images.get(&(Arc::as_ptr(data) as usize)) {
        Some(Shared(picture)) => picture.clone(),
        // An image the SVG carries itself, which nothing registered: decoded for this frame.
        None => match crate::decode(data) {
            Ok(Shared(picture)) => picture,
            Err(_) => return,
        },
    };
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    let sampling = sampling(image.rendering_mode(), &canvas.local_to_device_as_3x3());
    canvas.draw_image_rect_with_sampling_options(&picture, None, bounds, sampling, &paint);
}
