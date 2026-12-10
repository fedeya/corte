//! SkSL sources and filters, drawn on the compositor's backend or on the CPU for RGBA and SVG.

use std::cell::RefCell;
use std::collections::{BTreeMap, VecDeque};

use anyhow::{Context, Result, anyhow, ensure};
use skia_safe::runtime_effect::{ChildPtr, ChildType, RuntimeShaderBuilder, uniform};
use skia_safe::{self as sk, Canvas, Image, Paint, Rect, RuntimeEffect, TileMode};

use crate::scene::LayerGrid;

const LAYER_SIZE: &str = "layerSize";
const CANVAS_SIZE: &str = "canvasSize";

#[derive(serde::Deserialize)]
pub struct Program {
    pub name: String,
    pub source: String,
    pub uniforms: BTreeMap<String, Vec<f32>>,
}

// A runtime effect stays on the thread that compiled it.
thread_local! {
    static PROGRAMS: RefCell<VecDeque<(String, RuntimeEffect)>> = const { RefCell::new(VecDeque::new()) };
}

fn program(source: &str) -> Result<RuntimeEffect> {
    PROGRAMS.with_borrow_mut(|programs| cached_program(source, programs))
}

fn cached_program(
    source: &str,
    programs: &mut VecDeque<(String, RuntimeEffect)>,
) -> Result<RuntimeEffect> {
    if let Some(index) = programs.iter().position(|(code, _)| code == source) {
        let entry = programs.remove(index).expect("the program is cached");
        let effect = entry.1.clone();
        programs.push_back(entry);
        return Ok(effect);
    }
    let effect =
        RuntimeEffect::make_for_shader(source, None).map_err(|error| anyhow!("{error}"))?;
    if programs.len() == 64 {
        programs.pop_front();
    }
    programs.push_back((source.to_owned(), effect.clone()));
    Ok(effect)
}

fn floats(value: &sk::runtime_effect::Uniform) -> usize {
    if value.is_array() {
        return 0;
    }
    match value.ty() {
        uniform::Type::Float => 1,
        uniform::Type::Float2 => 2,
        uniform::Type::Float3 => 3,
        uniform::Type::Float4 => 4,
        _ => 0,
    }
}

pub fn check(
    source: &str,
    params: &BTreeMap<String, usize>,
    inputs: Option<&[String]>,
) -> Result<()> {
    let effect = program(source)?;
    let layer = [String::from("layer")];
    let names = inputs.unwrap_or(&layer);
    let mut sizes = Vec::new();
    if inputs.is_some() {
        sizes.push(CANVAS_SIZE.to_owned());
        sizes.extend(names.iter().map(|name| format!("{name}Size")));
    } else {
        sizes.push(LAYER_SIZE.to_owned());
    }
    for name in names {
        ensure!(
            effect
                .children()
                .iter()
                .any(|child| child.name() == name && child.ty() == ChildType::Shader),
            "declare `uniform shader {name};` for the input \"{name}\""
        );
        ensure!(
            !sizes.contains(name),
            "the input \"{name}\" conflicts with a size uniform"
        );
    }
    for child in effect.children() {
        ensure!(
            names.iter().any(|name| name == child.name()),
            "add the input \"{}\" to the shader's inputs",
            child.name()
        );
    }
    for (name, count) in params {
        ensure!(
            !names.contains(name) && !sizes.contains(name),
            "`{name}` is supplied by corte; remove it from the shader's params"
        );
        let ty = ["float", "float2", "float3", "float4"]
            .get(count.wrapping_sub(1))
            .context("a shader param needs one to four components")?;
        ensure!(
            effect
                .find_uniform(name)
                .is_some_and(|value| floats(value) == *count),
            "declare `uniform {ty} {name};` for the param \"{name}\""
        );
    }
    for uniform in effect.uniforms() {
        ensure!(
            sizes.iter().any(|name| name == uniform.name()) || params.contains_key(uniform.name()),
            "add the uniform \"{}\" to the filter's params",
            uniform.name()
        );
        if sizes.iter().any(|name| name == uniform.name()) {
            ensure!(
                floats(uniform) == 2,
                "`{}` must be declared as `uniform float2 {};`",
                uniform.name(),
                uniform.name()
            );
        }
    }
    Ok(())
}

fn image_shader(input: &Image) -> Result<sk::Shader> {
    input
        .to_shader(
            (TileMode::Clamp, TileMode::Clamp),
            sk::SamplingOptions::from(sk::FilterMode::Linear),
            None,
        )
        .context("could not sample the shader input")
}

fn uniform_values<'a>(
    shader: &'a Program,
    uniform: &sk::runtime_effect::Uniform,
    dimension: Option<&'a [f32; 2]>,
) -> Result<&'a [f32]> {
    let name = uniform.name();
    let values = dimension
        .map(|value| value.as_slice())
        .or_else(|| shader.uniforms.get(name).map(Vec::as_slice))
        .with_context(|| format!("the uniform \"{name}\" has no value"))?;
    ensure!(
        values.len() == floats(uniform) && values.iter().all(|value| value.is_finite()),
        "the uniform \"{name}\" needs {} finite floats",
        floats(uniform)
    );
    Ok(values)
}

fn paint(
    shader: &Program,
    size: impl Fn(&str) -> Option<[f32; 2]>,
    mut child: impl FnMut(&str) -> Result<sk::Shader>,
) -> Result<Paint> {
    let effect = program(&shader.source)?;
    let mut bytes = vec![0; effect.uniform_size()];
    for uniform in effect.uniforms() {
        let dimension = size(uniform.name());
        let values = uniform_values(shader, uniform, dimension.as_ref())?;
        let offset = uniform.offset();
        for (i, value) in values.iter().enumerate() {
            let at = offset + i * size_of::<f32>();
            bytes[at..at + size_of::<f32>()].copy_from_slice(&value.to_ne_bytes());
        }
    }
    let children = effect
        .children()
        .iter()
        .map(|input| child(input.name()).map(ChildPtr::Shader))
        .collect::<Result<Vec<_>>>()?;
    let bound = effect
        .make_shader(sk::Data::new_copy(&bytes), &children, None)
        .context("could not bind the shader")?;
    let mut paint = Paint::default();
    paint.set_shader(bound);
    paint.set_blend_mode(sk::BlendMode::Src);
    Ok(paint)
}

pub fn surface(gpu_canvas: Option<&Canvas>, size: (i32, i32)) -> Result<sk::Surface> {
    let info = sk::ImageInfo::new_n32_premul(size, None);
    let surface = if let Some(canvas) = gpu_canvas {
        canvas.new_surface(&info, None)
    } else {
        sk::surfaces::raster(&info, None, None)
    };
    surface.context("could not allocate a surface for the shader")
}

pub fn apply(
    target: &Canvas,
    size: (i32, i32),
    grid: &LayerGrid,
    filters: &[Program],
    contents: impl FnOnce(&Canvas) -> Result<()>,
) -> Result<()> {
    let placement = grid.placement(0, 0);
    let scale = placement.scale as f32;
    ensure!(
        scale.is_finite() && scale > 0.,
        "the layer has no usable scale"
    );
    let origin = (placement.box_left as f32, placement.box_top as f32);
    let bounds = Rect::from_xywh(
        -origin.0 / scale,
        -origin.1 / scale,
        size.0 as f32 / scale,
        size.1 as f32 / scale,
    );
    ensure!(bounds.is_finite(), "the layer has no usable bounds");
    // The grid already contains the margin requested by the film. A shader may sample anywhere
    // on that grid; cropping every pass keeps samples beyond it transparent.
    let radius = bounds.width().max(bounds.height());
    let mut input = sk::image_filters::crop(bounds, TileMode::Decal, None)
        .context("could not crop the layer to the grid")?;
    let layer_size = grid.local_size().into();
    for filter in filters {
        let next = || -> Result<sk::ImageFilter> {
            let effect = program(&filter.source)?;
            let mut builder = RuntimeShaderBuilder::new(effect.clone());
            for uniform in effect.uniforms() {
                let name = uniform.name();
                let values =
                    uniform_values(filter, uniform, (name == LAYER_SIZE).then_some(&layer_size))?;
                builder
                    .set_uniform_float(name, values)
                    .context("could not bind the filter uniform")?;
            }
            let pass = sk::image_filters::runtime_shader_with_options(
                &builder, radius, "layer", input, false,
            )
            .context("could not attach the layer shader")?;
            sk::image_filters::crop(bounds, TileMode::Decal, pass)
                .context("could not crop the filtered layer to the grid")
        };
        input = next().with_context(|| format!("the SkSL filter \"{}\"", filter.name))?;
    }
    let mut paint = Paint::default();
    paint.set_image_filter(input);
    let saved = target.save();
    target.translate(origin);
    target.scale((scale, scale));
    target.save_layer(
        &sk::canvas::SaveLayerRec::default()
            .bounds(&bounds)
            .paint(&paint),
    );
    // Only the filters use layer-local coordinates. The children are already on the pixel grid.
    target.reset_matrix();
    let result = contents(target);
    target.restore_to_count(saved);
    result
}

pub fn rgba(input: &[u8], size: (i32, i32), grid: &LayerGrid, filter: &Program) -> Result<Vec<u8>> {
    let image = from_rgba(input, size)?;
    let mut output =
        sk::surfaces::raster_n32_premul(size).context("could not allocate the RGBA layer")?;
    apply(
        output.canvas(),
        size,
        grid,
        std::slice::from_ref(filter),
        |target| {
            target.draw_image(&image, (0, 0), None);
            Ok(())
        },
    )?;
    read_rgba(&mut output, size)
}

pub fn from_rgba(input: &[u8], size: (i32, i32)) -> Result<Image> {
    let info = sk::ImageInfo::new(size, sk::ColorType::RGBA8888, sk::AlphaType::Unpremul, None);
    ensure!(
        size.0 > 0 && size.1 > 0 && input.len() == info.compute_min_byte_size(),
        "the SkSL filter needs a complete RGBA layer"
    );
    sk::images::raster_from_data(&info, sk::Data::new_copy(input), info.min_row_bytes())
        .context("could not read the image's RGBA pixels")
}

pub fn read_rgba(output: &mut sk::Surface, size: (i32, i32)) -> Result<Vec<u8>> {
    let info = sk::ImageInfo::new(size, sk::ColorType::RGBA8888, sk::AlphaType::Unpremul, None);
    let mut bytes = vec![0; info.compute_min_byte_size()];
    ensure!(
        output.read_pixels(&info, &mut bytes, info.min_row_bytes(), (0, 0)),
        "could not read the filtered RGBA layer"
    );
    Ok(bytes)
}

pub fn draw_source(
    target: &Canvas,
    size: (i32, i32),
    shader: &Program,
    inputs: &BTreeMap<String, Image>,
) -> Result<()> {
    let paint = paint(
        shader,
        |name| {
            if name == CANVAS_SIZE {
                return Some([size.0 as f32, size.1 as f32]);
            }
            let image = inputs.get(name.strip_suffix("Size")?)?;
            Some([image.width() as f32, image.height() as f32])
        },
        |name| {
            let image = inputs
                .get(name)
                .with_context(|| format!("the input \"{name}\" has no image"))?;
            image_shader(image)
        },
    )
    .with_context(|| format!("the SkSL source \"{}\"", shader.name))?;
    target.draw_paint(&paint);
    Ok(())
}

pub fn source_rgba<'a>(
    size: (i32, i32),
    shader: &Program,
    inputs: impl IntoIterator<Item = (String, (i32, i32), &'a [u8])>,
) -> Result<Vec<u8>> {
    let images = inputs
        .into_iter()
        .map(|(name, size, pixels)| Ok((name, from_rgba(pixels, size)?)))
        .collect::<Result<BTreeMap<_, _>>>()?;
    let mut output =
        sk::surfaces::raster_n32_premul(size).context("could not allocate the RGBA canvas")?;
    draw_source(output.canvas(), size, shader, &images)?;
    read_rgba(&mut output, size)
}
