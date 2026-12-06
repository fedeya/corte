//! SVG filters as Skia image filters, primitive by primitive, as resvg applies them: each takes
//! its inputs in its own color space, its output is cut to its subregion, and the last one's is
//! the filter's, cut to the filter's region. Skia's filters come from Chrome's SVG filters, so
//! each primitive has its twin.

use std::sync::Arc;

use skia_safe::{
    self as sk, BlendMode, Color4f, ColorChannel, ColorMatrix, ISize, ImageFilter, PictureRecorder,
    Point3, Rect, TileMode, color_filters, image_filters, shaders,
};
use usvg::filter::{self as fe, ColorInterpolation, Input, Kind};

use crate::render::{self, Context, rect};

/// The region a filter keeps when all it does is bound its group: one offset by nothing of the
/// group itself. corte writes these so resvg's layers stay small; on Skia they are a clip.
pub(crate) fn bound(filters: &[Arc<fe::Filter>]) -> Option<Rect> {
    let [filter] = filters else { return None };
    let [primitive] = filter.primitives() else {
        return None;
    };
    let Kind::Offset(offset) = primitive.kind() else {
        return None;
    };
    if offset.dx() != 0.0 || offset.dy() != 0.0 || *offset.input() != Input::SourceGraphic {
        return None;
    }
    let mut region = rect(filter.rect().to_rect());
    region
        .intersect(rect(primitive.rect().to_rect()))
        .then_some(region)
}

/// The group's filters, one after another, as one image filter.
pub(crate) fn build(filters: &[Arc<fe::Filter>], context: &Context) -> Option<ImageFilter> {
    let mut source: Option<ImageFilter> = None;
    for filter in filters {
        source = Some(one(filter, source, context));
    }
    source
}

struct Output {
    name: String,
    filter: Option<ImageFilter>,
    space: ColorInterpolation,
    region: Rect,
}

// A filter's result is transparent when it can't be made, as resvg's is.
fn transparent() -> ImageFilter {
    image_filters::empty()
}

// In Skia a missing input is the source; `source` is `None` for the group's own pixels.
fn one(filter: &fe::Filter, source: Option<ImageFilter>, context: &Context) -> ImageFilter {
    let region = rect(filter.rect().to_rect());
    let mut outputs: Vec<Output> = Vec::new();
    for primitive in filter.primitives() {
        let space = primitive.color_interpolation();
        let mut subregion = rect(primitive.rect().to_rect());
        let input = |input: &Input, into: ColorInterpolation| -> Option<ImageFilter> {
            let (filter, from) = match input {
                Input::SourceGraphic => (source.clone(), ColorInterpolation::SRGB),
                Input::SourceAlpha => (alpha_only(source.clone()), ColorInterpolation::SRGB),
                Input::Reference(name) => {
                    match outputs.iter().rev().find(|output| output.name == *name) {
                        Some(output) => (output.filter.clone(), output.space),
                        None => (source.clone(), ColorInterpolation::SRGB),
                    }
                }
            };
            convert(filter, from, into)
        };
        let made: Option<(Option<ImageFilter>, ColorInterpolation)> = match primitive.kind() {
            Kind::Blend(blend) => image_filters::blend(
                blend_mode(blend.mode()),
                input(blend.input2(), space),
                input(blend.input1(), space),
                None,
            )
            .map(|filter| (Some(filter), space)),
            Kind::ColorMatrix(matrix) => image_filters::color_filter(
                color_matrix(matrix.kind()),
                input(matrix.input(), space),
                None,
            )
            .map(|filter| (Some(filter), space)),
            Kind::ComponentTransfer(transfer) => match component_transfer(transfer) {
                Some(table) => {
                    image_filters::color_filter(table, input(transfer.input(), space), None)
                        .map(|filter| (Some(filter), space))
                }
                None => Some((input(transfer.input(), space), space)),
            },
            Kind::Composite(composite) => {
                let background = input(composite.input2(), space);
                let foreground = input(composite.input1(), space);
                match composite.operator() {
                    fe::CompositeOperator::Arithmetic { k1, k2, k3, k4 } => {
                        image_filters::arithmetic(
                            k1, k2, k3, k4, true, background, foreground, None,
                        )
                    }
                    operator => image_filters::blend(
                        match operator {
                            fe::CompositeOperator::In => BlendMode::SrcIn,
                            fe::CompositeOperator::Out => BlendMode::SrcOut,
                            fe::CompositeOperator::Atop => BlendMode::SrcATop,
                            fe::CompositeOperator::Xor => BlendMode::Xor,
                            fe::CompositeOperator::Lighter => BlendMode::Plus,
                            _ => BlendMode::SrcOver,
                        },
                        background,
                        foreground,
                        None,
                    ),
                }
                .map(|filter| (Some(filter), space))
            }
            Kind::ConvolveMatrix(convolve) => {
                let data = convolve.matrix();
                // SVG walks the kernel from its far corner; Skia from its near one.
                let kernel: Vec<f32> = data.data().iter().rev().copied().collect();
                image_filters::matrix_convolution(
                    ISize::new(data.columns() as i32, data.rows() as i32),
                    &kernel,
                    1.0 / convolve.divisor().get(),
                    // SVG's bias is a fraction of a channel; Skia's is in a byte's levels.
                    convolve.bias() * 255.0,
                    (data.target_x() as i32, data.target_y() as i32),
                    match convolve.edge_mode() {
                        fe::EdgeMode::None => TileMode::Decal,
                        fe::EdgeMode::Duplicate => TileMode::Clamp,
                        fe::EdgeMode::Wrap => TileMode::Repeat,
                    },
                    !convolve.preserve_alpha(),
                    input(convolve.input(), space),
                    None,
                )
                .map(|filter| (Some(filter), space))
            }
            Kind::DisplacementMap(map) => image_filters::displacement_map(
                (
                    channel(map.x_channel_selector()),
                    channel(map.y_channel_selector()),
                ),
                map.scale(),
                input(map.input2(), space),
                input(map.input1(), space),
                None,
            )
            .map(|filter| (Some(filter), space)),
            Kind::DropShadow(shadow) => image_filters::drop_shadow(
                (shadow.dx(), shadow.dy()),
                (shadow.std_dev_x().get(), shadow.std_dev_y().get()),
                // Its color is sRGB's, as a flood's; the shadow joins its input in the filter's space.
                in_space(color4f(shadow.color(), shadow.opacity().to_u8()), space),
                None,
                input(shadow.input(), space),
                None,
            )
            .map(|filter| (Some(filter), space)),
            Kind::Flood(flood) => image_filters::shader(
                shaders::color(sk::Color::from_argb(
                    flood.opacity().to_u8(),
                    flood.color().red,
                    flood.color().green,
                    flood.color().blue,
                )),
                subregion,
            )
            .map(|filter| (Some(filter), ColorInterpolation::SRGB)),
            Kind::GaussianBlur(blur) => {
                let (x, y) = (blur.std_dev_x().get(), blur.std_dev_y().get());
                if x == 0.0 && y == 0.0 {
                    Some((input(blur.input(), space), space))
                } else {
                    image_filters::blur((x, y), TileMode::Decal, input(blur.input(), space), None)
                        .map(|filter| (Some(filter), space))
                }
            }
            Kind::Image(image) => {
                let mut recorder = PictureRecorder::new();
                let canvas = recorder.begin_recording(subregion, false);
                // usvg puts a picture the primitive names by file or data at the origin, and it
                // shows at its subregion's; an element it names by id draws where it stands.
                if is_picture(image.root()) {
                    canvas.translate((subregion.left, subregion.top));
                }
                render::nodes(image.root(), canvas, context);
                recorder
                    .finish_recording_as_picture(Some(&subregion))
                    .and_then(|picture| image_filters::picture(picture, &subregion))
                    .map(|filter| (Some(filter), ColorInterpolation::SRGB))
            }
            Kind::Merge(merge) => image_filters::merge(
                merge
                    .inputs()
                    .iter()
                    .map(|merged| input(merged, space))
                    .collect::<Vec<_>>(),
                None,
            )
            .map(|filter| (Some(filter), space)),
            Kind::Morphology(morphology) => {
                let radius = (morphology.radius_x().get(), morphology.radius_y().get());
                let from = input(morphology.input(), space);
                match morphology.operator() {
                    fe::MorphologyOperator::Erode => image_filters::erode(radius, from, None),
                    fe::MorphologyOperator::Dilate => image_filters::dilate(radius, from, None),
                }
                .map(|filter| (Some(filter), space))
            }
            Kind::Offset(offset) => {
                // An offset keeps its input's subregion's place, and its color space.
                if let Input::Reference(name) = offset.input()
                    && let Some(output) = outputs.iter().rev().find(|output| output.name == *name)
                {
                    subregion = output.region;
                }
                let from = match offset.input() {
                    Input::Reference(name) => outputs
                        .iter()
                        .rev()
                        .find(|output| output.name == *name)
                        .map_or(ColorInterpolation::SRGB, |output| output.space),
                    _ => ColorInterpolation::SRGB,
                };
                image_filters::offset(
                    (offset.dx(), offset.dy()),
                    input(offset.input(), from),
                    None,
                )
                .map(|filter| (Some(filter), from))
            }
            Kind::DiffuseLighting(light) => diffuse(light, input(light.input(), space), subregion)
                .map(|filter| (Some(filter), space)),
            Kind::SpecularLighting(light) => {
                specular(light, input(light.input(), space), subregion)
                    .map(|filter| (Some(filter), space))
            }
            Kind::Tile(tile) => {
                let from = match tile.input() {
                    Input::Reference(name) => {
                        outputs.iter().rev().find(|output| output.name == *name)
                    }
                    _ => None,
                };
                let source_region = from.map_or(region, |output| output.region);
                let space = from.map_or(ColorInterpolation::SRGB, |output| output.space);
                image_filters::tile(source_region, subregion, input(tile.input(), space))
                    .map(|filter| (Some(filter), space))
            }
            Kind::Turbulence(turbulence) => {
                let frequency = (
                    turbulence.base_frequency_x().get(),
                    turbulence.base_frequency_y().get(),
                );
                let octaves = turbulence.num_octaves() as usize;
                let seed = turbulence.seed() as f32;
                let tile = turbulence.stitch_tiles().then(|| {
                    ISize::new(
                        subregion.width().round() as i32,
                        subregion.height().round() as i32,
                    )
                });
                match turbulence.kind() {
                    fe::TurbulenceKind::FractalNoise => {
                        shaders::fractal_noise(frequency, octaves, seed, tile)
                    }
                    fe::TurbulenceKind::Turbulence => {
                        shaders::turbulence(frequency, octaves, seed, tile)
                    }
                }
                .map(|noise| {
                    noise.with_local_matrix(&sk::Matrix::translate((subregion.left, subregion.top)))
                })
                .and_then(|noise| image_filters::shader(noise, subregion))
                .map(|filter| (Some(filter), space))
            }
        };
        let (filter, space) = made.unwrap_or((Some(transparent()), space));
        // What lies outside the primitive's subregion is cleared; an offset clears nothing.
        let kept = if matches!(primitive.kind(), Kind::Offset(_)) {
            region
        } else {
            subregion
        };
        let filter = image_filters::crop(kept, TileMode::Decal, filter).unwrap_or_else(transparent);
        outputs.push(Output {
            name: primitive.result().to_owned(),
            filter: Some(filter),
            space,
            region: subregion,
        });
    }
    let Some(last) = outputs.pop() else {
        return transparent();
    };
    let filter = convert(last.filter, last.space, ColorInterpolation::SRGB);
    image_filters::crop(region, TileMode::Decal, filter).unwrap_or_else(transparent)
}

fn convert(
    filter: Option<ImageFilter>,
    from: ColorInterpolation,
    into: ColorInterpolation,
) -> Option<ImageFilter> {
    if from == into {
        return filter;
    }
    let change = match into {
        ColorInterpolation::LinearRGB => color_filters::srgb_to_linear_gamma(),
        ColorInterpolation::SRGB => color_filters::linear_to_srgb_gamma(),
    };
    image_filters::color_filter(change, filter, None).or_else(|| Some(transparent()))
}

fn alpha_only(source: Option<ImageFilter>) -> Option<ImageFilter> {
    #[rustfmt::skip]
    let matrix = ColorMatrix::new(
        0.0, 0.0, 0.0, 0.0, 0.0,
        0.0, 0.0, 0.0, 0.0, 0.0,
        0.0, 0.0, 0.0, 0.0, 0.0,
        0.0, 0.0, 0.0, 1.0, 0.0,
    );
    image_filters::color_filter(color_filters::matrix(&matrix, None), source, None)
        .or_else(|| Some(transparent()))
}

// Whether an feImage's content is a picture rather than an element of the document. usvg wraps a
// picture in a group whose id it makes up, `image` and a number no element of the document has,
// holding the image itself, or, when it's sliced, a group that does. An element named by id comes
// with its own id, or none, and never holds an image straight away.
fn is_picture(root: &usvg::Group) -> bool {
    let [usvg::Node::Group(group)] = root.children() else {
        return false;
    };
    let made_up = group.id().strip_prefix("image").is_some_and(|number| {
        !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit())
    });
    let holds_image = |group: &usvg::Group| matches!(group.children(), [usvg::Node::Image(_)]);
    made_up
        && (holds_image(group)
            || matches!(group.children(), [usvg::Node::Group(sliced)] if group.clip_path().is_some() && holds_image(sliced)))
}

// An sRGB color in `space`, as Skia's sRGB-to-linear filter would make it.
fn in_space(color: Color4f, space: ColorInterpolation) -> Color4f {
    if space == ColorInterpolation::SRGB {
        return color;
    }
    let linear = |c: f32| {
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    };
    Color4f::new(linear(color.r), linear(color.g), linear(color.b), color.a)
}

fn color4f(color: usvg::Color, alpha: u8) -> Color4f {
    Color4f::from(sk::Color::from_argb(
        alpha,
        color.red,
        color.green,
        color.blue,
    ))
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

fn channel(channel: fe::ColorChannel) -> ColorChannel {
    match channel {
        fe::ColorChannel::R => ColorChannel::R,
        fe::ColorChannel::G => ColorChannel::G,
        fe::ColorChannel::B => ColorChannel::B,
        fe::ColorChannel::A => ColorChannel::A,
    }
}

// The matrices SVG defines for each kind of feColorMatrix, on straight color, offsets in 0..1.
fn color_matrix(kind: &fe::ColorMatrixKind) -> sk::ColorFilter {
    let rows: [f32; 20] = match kind {
        fe::ColorMatrixKind::Matrix(values) => {
            let mut rows = [0.0; 20];
            for (row, value) in rows.iter_mut().zip(values) {
                *row = *value;
            }
            rows
        }
        fe::ColorMatrixKind::Saturate(value) => {
            let s = value.get();
            #[rustfmt::skip]
            let rows = [
                0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0.0, 0.0,
                0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0.0, 0.0,
                0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s, 0.0, 0.0,
                0.0, 0.0, 0.0, 1.0, 0.0,
            ];
            rows
        }
        fe::ColorMatrixKind::HueRotate(degrees) => {
            let (sin, cos) = degrees.to_radians().sin_cos();
            #[rustfmt::skip]
            let rows = [
                0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928, 0.0, 0.0,
                0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.140, 0.072 - cos * 0.072 - sin * 0.283, 0.0, 0.0,
                0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072, 0.0, 0.0,
                0.0, 0.0, 0.0, 1.0, 0.0,
            ];
            rows
        }
        fe::ColorMatrixKind::LuminanceToAlpha => {
            #[rustfmt::skip]
            let rows = [
                0.0, 0.0, 0.0, 0.0, 0.0,
                0.0, 0.0, 0.0, 0.0, 0.0,
                0.0, 0.0, 0.0, 0.0, 0.0,
                0.2125, 0.7154, 0.0721, 0.0, 0.0,
            ];
            rows
        }
    };
    color_filters::matrix_row_major(&rows, None)
}

// feComponentTransfer as a table per channel, worked out as resvg works out each byte.
fn component_transfer(transfer: &fe::ComponentTransfer) -> Option<sk::ColorFilter> {
    fn table(function: &fe::TransferFunction) -> Option<[u8; 256]> {
        let identity = match function {
            fe::TransferFunction::Identity => true,
            fe::TransferFunction::Table(values) | fe::TransferFunction::Discrete(values) => {
                values.is_empty()
            }
            _ => false,
        };
        if identity {
            return None;
        }
        let mut table = [0u8; 256];
        for (byte, slot) in table.iter_mut().enumerate() {
            let c = byte as f32 / 255.0;
            let value = match function {
                fe::TransferFunction::Identity => c,
                fe::TransferFunction::Table(values) => {
                    let n = values.len() - 1;
                    let k = ((c * n as f32).floor() as usize).min(n);
                    if k == n {
                        values[k]
                    } else {
                        values[k]
                            + (c - k as f32 / n as f32) * n as f32 * (values[k + 1] - values[k])
                    }
                }
                fe::TransferFunction::Discrete(values) => {
                    let n = values.len();
                    values[((c * n as f32).floor() as usize).min(n - 1)]
                }
                fe::TransferFunction::Linear { slope, intercept } => slope * c + intercept,
                fe::TransferFunction::Gamma {
                    amplitude,
                    exponent,
                    offset,
                } => amplitude * c.powf(*exponent) + offset,
            };
            *slot = (value.clamp(0.0, 1.0) * 255.0) as u8;
        }
        Some(table)
    }
    let (r, g, b, a) = (
        table(transfer.func_r()),
        table(transfer.func_g()),
        table(transfer.func_b()),
        table(transfer.func_a()),
    );
    if r.is_none() && g.is_none() && b.is_none() && a.is_none() {
        return None;
    }
    color_filters::table_argb(a.as_ref(), r.as_ref(), g.as_ref(), b.as_ref())
}

fn light_color(color: usvg::Color) -> sk::Color {
    sk::Color::from_rgb(color.red, color.green, color.blue)
}

fn diffuse(
    light: &fe::DiffuseLighting,
    input: Option<ImageFilter>,
    crop: Rect,
) -> Option<ImageFilter> {
    let color = light_color(light.lighting_color());
    let (scale, kd) = (light.surface_scale(), light.diffuse_constant());
    match light.light_source() {
        fe::LightSource::DistantLight(distant) => {
            image_filters::distant_lit_diffuse(direction(distant), color, scale, kd, input, crop)
        }
        fe::LightSource::PointLight(point) => image_filters::point_lit_diffuse(
            Point3::new(point.x, point.y, point.z),
            color,
            scale,
            kd,
            input,
            crop,
        ),
        fe::LightSource::SpotLight(spot) => image_filters::spot_lit_diffuse(
            Point3::new(spot.x, spot.y, spot.z),
            Point3::new(spot.points_at_x, spot.points_at_y, spot.points_at_z),
            spot.specular_exponent.get(),
            spot.limiting_cone_angle.unwrap_or(90.0),
            color,
            scale,
            kd,
            input,
            crop,
        ),
    }
}

fn specular(
    light: &fe::SpecularLighting,
    input: Option<ImageFilter>,
    crop: Rect,
) -> Option<ImageFilter> {
    let color = light_color(light.lighting_color());
    let (scale, ks, shininess) = (
        light.surface_scale(),
        light.specular_constant(),
        light.specular_exponent(),
    );
    match light.light_source() {
        fe::LightSource::DistantLight(distant) => image_filters::distant_lit_specular(
            direction(distant),
            color,
            scale,
            ks,
            shininess,
            input,
            crop,
        ),
        fe::LightSource::PointLight(point) => image_filters::point_lit_specular(
            Point3::new(point.x, point.y, point.z),
            color,
            scale,
            ks,
            shininess,
            input,
            crop,
        ),
        fe::LightSource::SpotLight(spot) => image_filters::spot_lit_specular(
            Point3::new(spot.x, spot.y, spot.z),
            Point3::new(spot.points_at_x, spot.points_at_y, spot.points_at_z),
            spot.specular_exponent.get(),
            spot.limiting_cone_angle.unwrap_or(90.0),
            color,
            scale,
            ks,
            shininess,
            input,
            crop,
        ),
    }
}

// The direction a distant light shines from, by its azimuth and elevation.
fn direction(light: fe::DistantLight) -> Point3 {
    let (azimuth, elevation) = (light.azimuth.to_radians(), light.elevation.to_radians());
    Point3::new(
        azimuth.cos() * elevation.cos(),
        azimuth.sin() * elevation.cos(),
        elevation.sin(),
    )
}
