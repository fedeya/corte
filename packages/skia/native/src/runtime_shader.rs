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
    images: BTreeMap<String, Field>,
    edges: BTreeMap<String, Edge>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum Edge {
    Clamp,
    Repeat,
    Zero,
}

#[derive(serde::Deserialize)]
struct Field {
    width: i32,
    height: i32,
    size: usize,
    values: Vec<f32>,
}

impl Field {
    fn shader(&self, mode: TileMode) -> Result<sk::Shader> {
        ensure!(
            (1..=8192).contains(&self.width)
                && (1..=8192).contains(&self.height)
                && (1..=4).contains(&self.size),
            "invalid data dimensions"
        );
        let cells = self.width as usize * self.height as usize;
        ensure!(
            self.values.len() == cells * self.size && self.values.iter().all(|x| x.is_finite()),
            "expected {} finite floats",
            cells * self.size
        );
        let info = sk::ImageInfo::new(
            (self.width, self.height),
            sk::ColorType::RGBAF32,
            sk::AlphaType::Unpremul,
            None,
        );
        let mut bytes = Vec::with_capacity(info.compute_min_byte_size());
        for entry in self.values.chunks_exact(self.size) {
            for value in entry {
                bytes.extend_from_slice(&value.to_ne_bytes());
            }
            bytes.resize(bytes.len() + (4 - self.size) * 4, 0);
        }
        let image =
            sk::images::raster_from_data(&info, sk::Data::new_copy(&bytes), info.min_row_bytes())
                .context("could not make a float image")?;
        image
            .to_raw_shader(
                (mode, mode),
                sk::SamplingOptions::from(sk::FilterMode::Linear),
                None,
            )
            .context("could not read the float image")
    }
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

pub fn check(source: &str, params: &BTreeMap<String, usize>, names: &[String]) -> Result<()> {
    let effect = program(source)?;
    for name in names {
        ensure!(
            effect
                .children()
                .iter()
                .any(|child| child.name() == name && child.ty() == ChildType::Shader),
            "missing shader input {name}"
        );
    }
    for child in effect.children() {
        ensure!(
            names.iter().any(|name| name == child.name()),
            "use Pixels.input.picture for the shader input {}",
            child.name()
        );
    }
    for (name, count) in params {
        ensure!(
            effect
                .find_uniform(name)
                .is_some_and(|u| floats(u) == *count),
            "expected {count} floats for {name}"
        );
    }
    for uniform in effect.uniforms() {
        ensure!(
            params.contains_key(uniform.name()),
            "add {} to params and remove its uniform declaration",
            uniform.name()
        );
    }
    Ok(())
}

fn picture_size(name: &str, pictures: &BTreeMap<String, Image>) -> Option<[f32; 2]> {
    let image = pictures.get(name.strip_prefix("corte_dimensions_")?)?;
    Some([image.width() as f32, image.height() as f32])
}

fn child_shader(
    program: &Program,
    name: &str,
    pictures: &BTreeMap<String, Image>,
) -> Result<sk::Shader> {
    let key = name
        .strip_prefix("corte_image_")
        .context("unknown SkSL child")?;
    let mode = match program
        .edges
        .get(key)
        .with_context(|| format!("missing edge for {key}"))?
    {
        Edge::Clamp => TileMode::Clamp,
        Edge::Repeat => TileMode::Repeat,
        Edge::Zero => TileMode::Decal,
    };
    if let Some(data) = program.images.get(name) {
        return data.shader(mode).with_context(|| format!("reading {key}"));
    }
    pictures
        .get(key)
        .with_context(|| format!("the input {key} has no image"))?
        .to_shader(
            (mode, mode),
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

pub fn apply<'a>(
    target: &Canvas,
    size: (i32, i32),
    grid: &LayerGrid,
    filters: impl IntoIterator<Item = (&'a Program, &'a BTreeMap<String, Image>)>,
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
    for (filter, pictures) in filters {
        let next = || -> Result<sk::ImageFilter> {
            let effect = program(&filter.source)?;
            let mut builder = RuntimeShaderBuilder::new(effect.clone());
            for uniform in effect.uniforms() {
                let name = uniform.name();
                let size = picture_size(name, pictures);
                let values = uniform_values(
                    filter,
                    uniform,
                    (name == LAYER_SIZE)
                        .then_some(&layer_size)
                        .or(size.as_ref()),
                )?;
                builder
                    .set_uniform_float(name, values)
                    .context("could not bind the filter uniform")?;
            }
            for child in effect.children() {
                let name = child.name();
                if name != "layer" {
                    builder
                        .set_child(
                            name,
                            ChildPtr::Shader(child_shader(filter, name, pictures)?),
                        )
                        .context("could not bind a filter input")?;
                }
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

pub fn rgba(
    input: &[u8],
    size: (i32, i32),
    grid: &LayerGrid,
    filter: &Program,
    pictures: &BTreeMap<String, Image>,
) -> Result<Vec<u8>> {
    let image = from_rgba(input, size)?;
    let mut output =
        sk::surfaces::raster_n32_premul(size).context("could not allocate the RGBA layer")?;
    apply(
        output.canvas(),
        size,
        grid,
        [(filter, pictures)],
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
            picture_size(name, inputs)
        },
        |name| child_shader(shader, name, inputs),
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
