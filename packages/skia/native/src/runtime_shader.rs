//! SkSL sources and filters, drawn on the compositor's backend or on the CPU for RGBA and SVG.

use std::cell::RefCell;
use std::collections::{BTreeMap, VecDeque};

use anyhow::{Context, Result, anyhow, ensure};
use skia_safe::runtime_effect::{ChildPtr, ChildType, uniform};
use skia_safe::{self as sk, Canvas, Image, Matrix, Paint, RuntimeEffect, TileMode};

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

fn image_shader(input: &Image, mode: TileMode, matrix: Option<&Matrix>) -> Result<sk::Shader> {
    input
        .to_shader(
            (mode, mode),
            sk::SamplingOptions::from(sk::FilterMode::Linear),
            matrix,
        )
        .context("could not sample the shader input")
}

fn paint(
    shader: &Program,
    size: impl Fn(&str) -> Option<[f32; 2]>,
    mut child: impl FnMut(&str) -> Result<sk::Shader>,
) -> Result<Paint> {
    let effect = program(&shader.source)?;
    let mut bytes = vec![0; effect.uniform_size()];
    for uniform in effect.uniforms() {
        let name = uniform.name();
        let dimension = size(name);
        let values = dimension
            .as_ref()
            .map(|v| v.as_slice())
            .or_else(|| shader.uniforms.get(name).map(Vec::as_slice))
            .with_context(|| format!("the uniform \"{name}\" has no value"))?;
        ensure!(
            values.len() == floats(uniform) && values.iter().all(|value| value.is_finite()),
            "the uniform \"{name}\" needs {} finite floats",
            floats(uniform)
        );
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

fn draw(target: &Canvas, input: &Image, grid: &LayerGrid, filter: &Program) -> Result<()> {
    let placement = grid.placement(0, 0);
    let scale = placement.scale as f32;
    ensure!(
        scale.is_finite() && scale > 0.,
        "the layer has no usable scale"
    );
    let origin = (placement.box_left as f32, placement.box_top as f32);
    let image_to_layer = Matrix::scale_translate(
        (1. / scale, 1. / scale),
        (-origin.0 / scale, -origin.1 / scale),
    );
    let paint = paint(
        filter,
        |name| (name == LAYER_SIZE).then(|| grid.local_size().into()),
        |_| image_shader(input, TileMode::Decal, Some(&image_to_layer)),
    )?;
    let saved = target.save();
    target.translate(origin);
    target.scale((scale, scale));
    target.draw_paint(&paint);
    target.restore_to_count(saved);
    Ok(())
}

pub fn surface(canvas: &Canvas, size: (i32, i32)) -> Result<sk::Surface> {
    let info = sk::ImageInfo::new_n32_premul(size, None);
    let surface = if canvas.recording_context().is_some() {
        canvas.new_surface(&info, None)
    } else {
        sk::surfaces::raster(&info, None, None)
    };
    surface.context("could not allocate a surface for the shader")
}

pub fn apply(
    canvas: &Canvas,
    mut image: Image,
    size: (i32, i32),
    grid: &LayerGrid,
    filters: &[Program],
) -> Result<Image> {
    let mut output = surface(canvas, size)?;
    for filter in filters {
        draw(output.canvas(), &image, grid, filter)
            .with_context(|| format!("the SkSL filter \"{}\"", filter.name))?;
        image = output.image_snapshot();
    }
    Ok(image)
}

pub fn rgba(input: &[u8], size: (i32, i32), grid: &LayerGrid, filter: &Program) -> Result<Vec<u8>> {
    let image = from_rgba(input, size)?;
    let mut output =
        sk::surfaces::raster_n32_premul(size).context("could not allocate the RGBA layer")?;
    draw(output.canvas(), &image, grid, filter)?;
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
            image_shader(image, TileMode::Clamp, None)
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
