//! SkSL image filters. The same program draws on a GPU layer or on the CPU for RGBA and SVG.

use std::cell::RefCell;
use std::collections::{BTreeMap, VecDeque};

use anyhow::{Context, Result, anyhow, ensure};
use skia_safe::runtime_effect::{ChildPtr, ChildType, uniform};
use skia_safe::{self as sk, Canvas, Image, Matrix, Paint, RuntimeEffect, TileMode};

use crate::scene::LayerGrid;

const LAYER_SIZE: &str = "layerSize";

#[derive(serde::Deserialize)]
pub struct Filter {
    pub name: String,
    pub source: String,
    pub uniforms: BTreeMap<String, f32>,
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
    ensure!(
        matches!(effect.children(), [layer] if layer.name() == "layer" && layer.ty() == ChildType::Shader),
        "declare exactly one input, `uniform shader layer;`"
    );
    for uniform in effect.uniforms() {
        if uniform.name() == LAYER_SIZE {
            ensure!(
                uniform.ty() == uniform::Type::Float2 && !uniform.is_array(),
                "`layerSize` must be declared as `uniform float2 layerSize;`"
            );
            continue;
        }
        ensure!(
            uniform.ty() == uniform::Type::Float && !uniform.is_array(),
            "the uniform \"{}\" must be a single float",
            uniform.name()
        );
    }
    if programs.len() == 64 {
        programs.pop_front();
    }
    programs.push_back((source.to_owned(), effect.clone()));
    Ok(effect)
}

pub fn check(source: &str, names: &[String]) -> Result<()> {
    let effect = program(source)?;
    for name in names {
        ensure!(
            name != LAYER_SIZE && name != "layer",
            "`{name}` is supplied by corte; remove it from the filter's params"
        );
        effect
            .find_uniform(name)
            .with_context(|| format!("declare `uniform float {name};` for the param \"{name}\""))?;
    }
    for uniform in effect.uniforms() {
        ensure!(
            uniform.name() == LAYER_SIZE || names.iter().any(|name| name == uniform.name()),
            "add the uniform \"{}\" to the filter's params",
            uniform.name()
        );
    }
    Ok(())
}

fn draw(target: &Canvas, input: &Image, grid: &LayerGrid, filter: &Filter) -> Result<()> {
    let effect = program(&filter.source)?;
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
    let child = input
        .to_shader(
            (TileMode::Decal, TileMode::Decal),
            sk::SamplingOptions::from(sk::FilterMode::Linear),
            Some(&image_to_layer),
        )
        .context("could not sample the layer image")?;
    let mut bytes = vec![0; effect.uniform_size()];
    for uniform in effect.uniforms() {
        let name = uniform.name();
        let offset = uniform.offset();
        if name == LAYER_SIZE {
            let (width, height) = grid.local_size();
            bytes[offset..offset + 4].copy_from_slice(&width.to_ne_bytes());
            bytes[offset + 4..offset + 8].copy_from_slice(&height.to_ne_bytes());
            continue;
        }
        let value = filter
            .uniforms
            .get(name)
            .filter(|value| value.is_finite())
            .with_context(|| format!("the uniform \"{name}\" needs a finite float"))?;
        bytes[offset..offset + size_of::<f32>()].copy_from_slice(&value.to_ne_bytes());
    }
    let shader = effect
        .make_shader(sk::Data::new_copy(&bytes), &[ChildPtr::Shader(child)], None)
        .context("could not bind the layer shader")?;
    let mut paint = Paint::default();
    paint.set_shader(shader);
    paint.set_blend_mode(sk::BlendMode::Src);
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
    surface.context("could not allocate a surface for the SkSL layer")
}

pub fn apply(
    canvas: &Canvas,
    mut image: Image,
    size: (i32, i32),
    grid: &LayerGrid,
    filters: &[Filter],
) -> Result<Image> {
    let mut output = surface(canvas, size)?;
    for filter in filters {
        draw(output.canvas(), &image, grid, filter)
            .with_context(|| format!("the SkSL filter \"{}\"", filter.name))?;
        image = output.image_snapshot();
    }
    Ok(image)
}

pub fn rgba(input: &[u8], size: (i32, i32), grid: &LayerGrid, filter: &Filter) -> Result<Vec<u8>> {
    let info = sk::ImageInfo::new(size, sk::ColorType::RGBA8888, sk::AlphaType::Unpremul, None);
    ensure!(
        size.0 > 0 && size.1 > 0 && input.len() == info.compute_min_byte_size(),
        "the SkSL filter needs a complete RGBA layer"
    );
    let image =
        sk::images::raster_from_data(&info, sk::Data::new_copy(input), info.min_row_bytes())
            .context("could not read the RGBA layer")?;
    let mut output =
        sk::surfaces::raster_n32_premul(size).context("could not allocate the RGBA layer")?;
    draw(output.canvas(), &image, grid, filter)?;
    let mut bytes = vec![0; input.len()];
    ensure!(
        output.read_pixels(&info, &mut bytes, info.min_row_bytes(), (0, 0)),
        "could not read the filtered RGBA layer"
    );
    Ok(bytes)
}
