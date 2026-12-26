//! A frame: each world, an exposure, drawn into the picture and added to it, then the picture
//! made straight RGBA and read back.
//!
//! Each pass is a folder of its own, its code in `mod.rs` and its shaders beside it: it makes its
//! pipelines once a process, and runs them. The solid and clear things' passes read the scene's
//! shaders, in `scene/`; what the passes over the whole picture share is in `post/`. An exposure makes its world ready to draw once, a `Scene`, and sees it
//! from a camera, a `View`; what it draws is a list of steps, one pass each, which `run` plays in
//! order into a set of targets. Seeing the world again from another camera, into other targets,
//! as a reflection or a probe would, is another view and another list.

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use crate::api::FrameTexture;
use crate::gpu::{Gpu, Layouts, MSAA, gpu};
use crate::layout::{INSTANCE_FLOATS, Instance};
use crate::store::{Holds, Material, Stage, material, upload_texture_into};
use crate::targets::{LayerSize, Size, Targets};
use crate::world::World;
use crate::failure;

pub(crate) mod area;
pub(crate) mod visibility;
mod bloom;
mod camera;
mod capture;
mod clear;
mod coverage;
mod composite;
pub(crate) mod compute;
pub(crate) mod data;
mod focus;
mod isosurface;
mod link;
#[cfg(target_os = "macos")]
pub(crate) mod metal;
pub(crate) mod mipmap;
mod occlusion;
mod outline;
pub(crate) mod params;
mod pick;
mod post;
mod rays;
mod resolve;
mod scatter;
mod scene;
pub(crate) mod program;
pub(crate) mod simulate;
mod shadow;
mod solid;
mod straight;
pub(crate) mod timing;
mod uniform;

use post::Post;
use scene::{Scene, Things, View};
pub(crate) use scene::contact::{PathPlan, Paths};
#[cfg(test)]
pub(crate) use scene::scene_source;

/// What frames have asked of the GPU, counted for benchmarks: see `api::space_counters`.
pub(crate) struct Counters {
    pub(crate) uploaded: std::sync::atomic::AtomicU64,
    pub(crate) draws: std::sync::atomic::AtomicU64,
    pub(crate) dispatches: std::sync::atomic::AtomicU64,
    pub(crate) columns: std::sync::atomic::AtomicU64,
    /// Pipelines made to draw things, each the first time a frame drew that way.
    pub(crate) pipelines: std::sync::atomic::AtomicU64,
}

pub(crate) static COUNTERS: Counters = Counters {
    uploaded: std::sync::atomic::AtomicU64::new(0),
    draws: std::sync::atomic::AtomicU64::new(0),
    dispatches: std::sync::atomic::AtomicU64::new(0),
    columns: std::sync::atomic::AtomicU64::new(0),
    pipelines: std::sync::atomic::AtomicU64::new(0),
};

/// One exposure's raw inputs validated on the JS thread and parsed into `Exposure` off-thread.
pub struct PreparedFrame {
    pub(crate) world: String,
    pub(crate) instances: Vec<Instance>,
    pub(crate) palette: Vec<f32>,
    pub(crate) attributes: Vec<std::sync::Arc<[f32]>>,
}

/// Validates and copies world frames for off-thread rendering in `Stage::render_cpu` / `render_metal`.
pub fn prepare_frames(frames: Vec<(String, &[f32], &[f32], Vec<&[f32]>)>) -> Result<Vec<PreparedFrame>> {
    if frames.is_empty() {
        return Err(failure("every world needs its instances and its palette"));
    }
    frames
        .into_iter()
        .map(|(world, rows, palette, attributes)| {
            let instances = bytemuck::try_cast_slice::<f32, Instance>(rows)
                .map(<[Instance]>::to_vec)
                .map_err(|_| failure(format!("instances come {INSTANCE_FLOATS} floats a thing; a world has {}", rows.len())))?;
            Ok(PreparedFrame { world, instances, palette: palette.to_vec(), attributes: attributes.into_iter().map(std::sync::Arc::from).collect() })
        })
        .collect()
}

pub(crate) fn parse_exposures(frames: &[PreparedFrame]) -> Result<Vec<Exposure>> {
    if frames.is_empty() {
        return Err(failure("every world needs its instances and its palette"));
    }
    frames
        .iter()
        .map(|frame| {
            let world = serde_json::from_str::<World>(&frame.world).map_err(|error| failure(format!("A world the renderer can't read: {error}")))?;
            Ok(Exposure { world, instances: frame.instances.clone(), palette: frame.palette.clone(), attributes: frame.attributes.clone() })
        })
        .collect()
}

/// A per-frame texture input to a native `Stage` draw: either straight CPU RGBA or a premultiplied
/// Metal texture already rendered on the shared queue by Skia.
pub enum NativeTexture<'a> {
    Cpu {
        width: u32,
        height: u32,
        rgba: &'a [u8],
        pixelated: bool,
        color: bool,
    },
    #[cfg(target_os = "macos")]
    Metal {
        input: &'a metal::MetalInput,
        pixelated: bool,
        color: bool,
    },
}

/// One exposure: the world, its instances, and the joints of its skins.
pub(crate) struct Exposure {
    pub(crate) world: World,
    pub(crate) instances: Vec<Instance>,
    pub(crate) palette: Vec<f32>,
    pub(crate) attributes: Vec<std::sync::Arc<[f32]>>,
}

/// The settings shared by the shutter's samples and the output pass.
#[derive(Clone, Copy)]
struct Shutter {
    samples: u32,
    tone: f32,
    output_stops: f32,
}

impl Shutter {
    fn new(exposures: &[Exposure]) -> Self {
        let (tone, stops) = exposures.first().map_or((0.0, 0.0), |e| (e.world.tone, e.world.exposure));
        // A common gain commutes with averaging. Keep it after the half-float accumulator
        // for exactly the same rounding as a fixed exposure, including a single sample
        // which can skip resolve altogether.
        let output_stops = if exposures.iter().all(|e| e.world.exposure == stops) { stops } else { 0.0 };
        Self { samples: exposures.len() as u32, tone, output_stops }
    }
}

pub(crate) fn pass<'a>(encoder: &'a mut wgpu::CommandEncoder, label: &str, target: &'a wgpu::TextureView, load: wgpu::LoadOp<wgpu::Color>) -> wgpu::RenderPass<'a> {
    pass_into(encoder, label, [target], load)
}

fn pass_into<'a, const N: usize>(encoder: &'a mut wgpu::CommandEncoder, label: &str, targets: [&'a wgpu::TextureView; N], load: wgpu::LoadOp<wgpu::Color>) -> wgpu::RenderPass<'a> {
    let timed = timing::slot();
    encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some(label),
        color_attachments: &targets.map(|view| Some(wgpu::RenderPassColorAttachment {
            view,
            depth_slice: None,
            resolve_target: None,
            ops: wgpu::Operations { load, store: wgpu::StoreOp::Store },
        })),
        depth_stencil_attachment: None,
        timestamp_writes: timed.as_ref().map(timing::Slot::render),
        occlusion_query_set: None,
        multiview_mask: None,
    })
}

fn storage(device: &wgpu::Device, label: &str, contents: &[u8], least: usize) -> wgpu::Buffer {
    let mut bytes = contents.to_vec();
    if bytes.len() < least {
        bytes.resize(least, 0);
    }
    device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents: &bytes, usage: wgpu::BufferUsages::STORAGE })
}

/// A target cleared before a pass draws on it.
const CLEARED: wgpu::LoadOp<wgpu::Color> = wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT);

/// Every pass, its pipelines made once a process.
pub(crate) struct Passes {
    pub(crate) mipmap: mipmap::Mipmap,
    cameras: camera::Outputs,
    captures: capture::Captured,
    shadow: shadow::Shadow,
    solid: solid::Solid,
    pick: pick::Pick,
    occlusion: occlusion::Occlusion,
    composite: composite::Composite,
    outline: outline::Outline,
    clear: clear::Clear,
    rays: rays::Rays,
    scatter: scatter::Scatter,
    focus: focus::Focus,
    bloom: bloom::Bloom,
    resolve: resolve::Resolve,
    straight: straight::Straight,
    pack: compute::Pack,
    surfaces: std::sync::OnceLock<isosurface::Pipelines>,
}

impl Passes {
    pub(crate) fn new(device: &wgpu::Device, layouts: &Layouts) -> Self {
        let things = Things::new(device, layouts);
        let kit = post::Kit::new(device, layouts);
        Passes {
            mipmap: mipmap::Mipmap::new(device),
            cameras: camera::Outputs::new(&kit),
            captures: capture::Captured::new(&kit, &things),
            shadow: shadow::Shadow::new(device, layouts),
            solid: solid::Solid::new(&things),
            pick: pick::Pick::new(&kit),
            occlusion: occlusion::Occlusion::new(&kit, &things),
            composite: composite::Composite::new(&kit),
            outline: outline::Outline::new(&kit),
            clear: clear::Clear::new(&things),
            rays: rays::Rays::new(&kit),
            scatter: scatter::Scatter::new(&kit),
            focus: focus::Focus::new(&kit),
            bloom: bloom::Bloom::new(&kit),
            resolve: resolve::Resolve::new(&kit),
            straight: straight::Straight::new(&kit),
            pack: compute::Pack::new(device),
            surfaces: Default::default(),
        }
    }
}

/// A pass of an exposure. What an exposure draws is a list of these, which `run` plays in order.
enum Step<'a> {
    /// Shadow maps, from the sun and from each lamp that casts shadows: depth only.
    Shadows,
    /// How much of the light from all round reaches each pixel, for the solid things to be lit with.
    Occlusion,
    /// The solid things, lit, into samples: color, normal and depth.
    Solid,
    /// With several samples a pixel, a normal and a depth a pixel for the passes that read them.
    Pick { depth: bool },
    /// The solid things with fog, and the sky where nothing covers, into the first image, a pixel
    /// at a time.
    Composite,
    /// The composite, outlined, sample by sample into these, for clear things to veil sample by sample.
    CompositeSamples(&'a wgpu::TextureView),
    /// The light the fog scatters, added to the image, or to each sample of these.
    Scatter(Option<&'a wgpu::TextureView>),
    /// Outlines, where depths or normals part.
    Outline,
    /// The clear things, back to front, over the image: sample by sample into these and averaged
    /// into it, or straight onto it.
    Clear { samples: Option<&'a wgpu::TextureView>, transmission: bool },
    /// One authored effect on the main camera's assembled image.
    Film(&'a wgpu::RenderPipeline, &'a wgpu::BindGroup, program::Reads),
    /// Rays from the sun.
    Rays,
    /// Depth of field.
    Focus,
    /// Glow around what's brightest.
    Bloom,
    /// The image added to the picture: the first exposure clears it.
    /// The image added to the picture, as one of a shutter's samples when `shutter`.
    Resolve { first: bool, shutter: bool },
}

impl Step<'_> {
    /// What a measure calls it: the world's setting it draws, or what it draws.
    fn name(&self) -> &'static str {
        match self {
            Step::Shadows => "shadows",
            Step::Occlusion => "occlusion",
            Step::Solid => "solid things",
            Step::Pick { .. } => "antialias",
            Step::Resolve { shutter: true, .. } => "shutter",
            Step::Resolve { shutter: false, .. } => "bloom",
            Step::Composite | Step::CompositeSamples(_) => "composite",
            Step::Scatter(_) => "fog scatter",
            Step::Outline => "outline",
            Step::Clear { .. } => "clear things",
            Step::Film(..) => "post",
            Step::Rays => "rays",
            Step::Focus => "focus",
            Step::Bloom => "bloom",
        }
    }
}

/// Work backwards from the consumers. The composite reads the original samples, even
/// when a later pass needs their nearest surface. Rays read only its normal.
fn plan<'a>(mut passes: Vec<Step<'a>>, samples: u32, outline: bool, exposures: u32, first: bool) -> Vec<Step<'a>> {
    if samples > 1 {
        let mut depth = false;
        let mut before = None;
        for (at, pass) in passes.iter().enumerate().rev() {
            match pass {
                Step::Clear { transmission: true, .. } | Step::Outline | Step::Focus | Step::Scatter(_) => depth = true,
                Step::CompositeSamples(_) if outline => depth = true,
                Step::Rays | Step::Film(_, _, program::Reads::Normal) => {},
                Step::Film(_, _, program::Reads::Depth) => depth = true,
                _ => continue,
            }
            before = Some(at);
        }
        if let Some(at) = before {
            passes.insert(at, Step::Pick { depth });
        }
    }
    // A single exposure already has the output's dimensions, format and weight.
    if exposures > 1 || passes.iter().any(|pass| matches!(pass, Step::Bloom)) {
        passes.push(Step::Resolve { first, shutter: exposures > 1 });
    }
    passes
}

/// What an exposure of `scene` draws into `targets`, in order: the first exposure of the frame's
/// when `first`.
fn steps<'a>(scene: &'a Scene, targets: &'a Targets, first: bool, exposures: u32) -> Vec<Step<'a>> {
    let world = scene.world;
    let clears = !scene.clears.batches.is_empty();
    // With several samples a pixel and clear things to draw over them, each sample is composited
    // and outlined on its own, the clear things drawn over it sample by sample and the samples
    // averaged into the image: a clear thing behind an edge veils only the samples the edge
    // leaves to it. Otherwise the image is composited and outlined a pixel at a time.
    let clear_samples = targets.clear.as_ref().filter(|_| clears);
    let mut steps = Vec::with_capacity(10);
    if !scene.panel_views.is_empty() || world.shadow.is_some() || world.lights.iter().any(|lamp| lamp.shadow.is_some()) {
        steps.push(Step::Shadows);
    }
    if world.occlusion.is_some() {
        steps.push(Step::Occlusion);
    }
    steps.push(Step::Solid);
    match clear_samples {
        Some(samples) => {
            steps.push(Step::CompositeSamples(samples));
            if world.scatters() {
                steps.push(Step::Scatter(Some(samples)));
            }
        }
        None => {
            steps.push(Step::Composite);
            if world.scatters() {
                steps.push(Step::Scatter(None));
            }
            if world.outline.is_some() {
                steps.push(Step::Outline);
            }
        }
    }
    if clears {
        steps.push(Step::Clear { samples: clear_samples, transmission: scene.clears.batches.iter().any(|batch| batch.transmits) });
    }
    for call in scene.calls {
        if let program::Pipeline::Post(pipeline, reads) = &call.program.pipeline {
            steps.push(Step::Film(pipeline, &call.bindings, *reads));
        }
    }
    if world.rays.is_some() {
        steps.push(Step::Rays);
    }
    if world.focus.is_some() {
        steps.push(Step::Focus);
    }
    if world.bloom.is_some() {
        steps.push(Step::Bloom);
    }
    plan(steps, targets.size.samples, world.outline.is_some(), exposures, first)
}

/// Plays `steps` of `scene`, seen through `view`, into `targets`.
fn run(scene: &Scene, view: &View, targets: &Targets, encoder: &mut wgpu::CommandEncoder, steps: &[Step]) -> Result<Option<usize>> {
    let passes = &scene.gpu.passes;
    let post = Post { gpu: scene.gpu, targets, frame: &view.frame, sky: &scene.sky.group };
    let many = usize::from(targets.size.samples > 1);
    // From the composite on, each pass draws the image from one target into the other.
    let mut current = 0;
    for step in steps {
        timing::within(step.name());
        match *step {
            Step::Shadows => passes.shadow.run(scene, encoder, targets)?,
            Step::Solid => passes.solid.run(scene, view, targets, encoder, many)?,
            Step::Pick { depth } => passes.pick.run(&post, encoder, depth),
            Step::Occlusion => passes.occlusion.run(scene, view, targets, encoder)?,
            Step::Composite => passes.composite.run(&post, encoder, many),
            Step::CompositeSamples(samples) => passes.composite.run_samples(&post, encoder, samples),
            Step::Scatter(samples) => passes.scatter.run(scene, &post, encoder, samples, current)?,
            Step::Outline => passes.outline.run(&post, encoder, &mut current),
            Step::Clear { samples, .. } => passes.clear.run(scene, view, targets, encoder, many, samples, current)?,
            Step::Film(pipeline, inputs, _) => post.film(encoder, &mut current, pipeline, inputs),
            Step::Rays => passes.rays.run(&post, encoder, &mut current),
            Step::Focus => passes.focus.run(&post, encoder, &mut current),
            Step::Bloom => passes.bloom.run(&post, encoder, current),
            Step::Resolve { first, .. } => {
                passes.resolve.run(&post, encoder, current, first);
                return Ok(None);
            }
        }
    }
    Ok(Some(current))
}

impl Stage {
    /// Draws `exposures` averaged into straight RGBA `width` by `height` in `into`.
    pub(crate) fn render(&self, width: u32, height: u32, exposures: &[Exposure], frame_textures: &[FrameTexture], into: &mut [u8]) -> Result<()> {
        let textures: Vec<NativeTexture<'_>> = frame_textures
            .iter()
            .map(|texture| NativeTexture::Cpu {
                width: texture.width,
                height: texture.height,
                rgba: &texture.rgba,
                pixelated: texture.pixelated,
                color: texture.color,
            })
            .collect();
        self.render_with(width, height, exposures, &textures, |gpu, targets, shutter, scope| {
            gpu.passes.straight.run(gpu, targets, shutter, scope, into)
        })
    }

    /// Draws `frames` averaged into a fresh straight-RGBA buffer, accepting GPU or CPU textures.
    pub fn render_cpu(&self, width: u32, height: u32, frames: &[PreparedFrame], frame_textures: &[NativeTexture<'_>]) -> Result<Vec<u8>> {
        if width == 0 || height == 0 {
            return Err(failure("an empty picture"));
        }
        let exposures = parse_exposures(frames)?;
        let mut into = vec![0u8; (width as usize) * (height as usize) * 4];
        self.render_with(width, height, &exposures, frame_textures, |gpu, targets, shutter, scope| {
            gpu.passes.straight.run(gpu, targets, shutter, scope, &mut into)
        })?;
        Ok(into)
    }

    /// Gives the output pass exclusive use of this frame's targets until it finishes consuming them.
    fn render_with<A>(
        &self,
        width: u32,
        height: u32,
        exposures: &[Exposure],
        frame_textures: &[NativeTexture<'_>],
        output: impl FnOnce(&Gpu, &Targets, Shutter, wgpu::ErrorScopeGuard) -> Result<A>,
    ) -> Result<A> {
        let gpu = gpu()?;
        let device = &gpu.device;
        let limit = device.limits().max_texture_dimension_2d;
        if width.max(height) > limit.min(8192) {
            return Err(failure(format!("{width}×{height} is wider than the GPU draws")));
        }
        // Smooth edges, from `MSAA` samples a pixel, or hard ones.
        let samples = if exposures.first().is_some_and(|exposure| exposure.world.antialias) { MSAA } else { 1 };
        let shadow = exposures.iter().filter_map(|exposure| exposure.world.shadow.as_ref().map(|shadow| shadow.size)).max().unwrap_or(1);
        // Share the allocation across samples. Each view keeps its requested viewport.
        let casters = {
            let meshes = self.meshes.read().map_err(|_| failure("the meshes are unusable after a panic"))?;
            let materials = self.materials.read().map_err(|_| failure("the textures are unusable after a panic"))?;
            let programs = self.programs.read().map_err(|_| failure("shader store unavailable"))?;
            let capacity = visibility::capacity(device);
            exposures.iter().map(|e| visibility::PanelCasters::new(capacity, e, &meshes, &materials, &programs)).collect::<Result<Vec<_>>>()?
        };
        let panel_maps = exposures.iter().zip(&casters).map(|(exposure, plan)| {
            exposure.world.area_lights.iter().filter(|lamp| plan.maps(lamp)).count() as u32
        }).collect::<Vec<_>>();
        let lamp_size = exposures.iter().flat_map(|e| &e.world.lights)
            .filter_map(|lamp| lamp.shadow.as_ref().map(|s| s.preferred_side())).max().unwrap_or(1).max(if panel_maps.iter().any(|&n| n > 0) { 2048 } else { 1 });
        if shadow.max(lamp_size) > limit || lamp_size == 0 || shadow == 0 {
            return Err(failure(format!("Shadow resolution must fit the GPU's {limit} texel limit")));
        }
        let lamp_maps = exposures.iter().zip(panel_maps).map(|(exposure, panels)| {
            area::layers(panels, lamp_size) +
            exposure.world.lights.iter().filter_map(|lamp| lamp.shadow.as_ref()).map(|s| s.layers(lamp_size)).sum::<u32>()
        }).max().unwrap_or(0);
        if lamp_maps > device.limits().max_texture_array_layers {
            return Err(failure(format!("Too many shadow maps for this GPU ({lamp_maps}). Turn off shadow on some lamps")));
        }
        let occlusion = exposures.iter().any(|exposure| exposure.world.occlusion.is_some()).then(|| LayerSize::new(width, height, limit));
        let scatter = exposures.iter().any(|exposure| exposure.world.scatters());
        let fills = exposures.iter().any(|exposure| exposure.instances.iter().any(|row| row.flags as u32 & crate::layout::VOLUME != 0));
        let captures = exposures.iter().map(|exposure| exposure.world.captures.len()).max().unwrap_or(0);
        if captures > capture::MOST {
            return Err(failure(format!(
                "{captures} groups reflect their surroundings or are lit by them at one moment, and a world draws what at most {} of them see: reflect the sky in the others and turn their bounce off, or put things that reflect or are lit together in one group",
                capture::MOST
            )));
        }
        let capture_size = if captures == 0 { 0 } else { exposures.iter().map(|exposure| exposure.world.capture_size).max().unwrap_or(0).clamp(1, 1024).next_power_of_two() };
        let mut size = Size { width, height, samples, shadow, lamp_maps, lamp_size, views: 0, depths: 0, occlusion, scatter, fills, captures: captures as u32, capture_size };
        let mut paths = PathPlan::default();
        for exposure in exposures {
            if fills {
                paths.include(exposure)?;
            }
            let (mut views, mut depths) = (0, 0);
            for output in exposure.world.passes.iter().flat_map(|pass| &pass.outputs) {
                if output.channel == "depth" { depths += 1 } else { views += 1 }
            }
            size.views = size.views.max(views);
            size.depths = size.depths.max(depths);
        }
        timing::begin(gpu);
        gpu.targets.draw(device, size, paths, |targets| self.draw(gpu, targets, exposures, &casters, frame_textures, output))
    }

    fn draw<A>(
        &self,
        gpu: &'static Gpu,
        targets: &mut Targets,
        exposures: &[Exposure],
        casters: &[visibility::PanelCasters],
        frame_textures: &[NativeTexture<'_>],
        output: impl FnOnce(&Gpu, &Targets, Shutter, wgpu::ErrorScopeGuard) -> Result<A>,
    ) -> Result<A> {
        let device = &gpu.device;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        timing::step("textures", 0);
        // Textures of this frame, such as screens showing scenes: prepared in one GPU batch.
        let frame_materials: Vec<Material> = if frame_textures.is_empty() {
            Vec::new()
        } else {
            let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("frame textures") });
            let mut needs_submit = false;
            let materials = frame_textures
                .iter()
                .map(|texture| match texture {
                    NativeTexture::Cpu { width, height, rgba, pixelated, color } => {
                        timing::record(|work| work.uploaded_bytes += rgba.len() as u64);
                        let holds = if *color { Holds::Color } else { Holds::Data };
                        let (view, generated) = upload_texture_into(device, &gpu.queue, &gpu.passes.mipmap, &mut encoder, *width, *height, rgba, holds);
                        needs_submit |= generated;
                        material(device, &gpu.layouts.material, &view, if *pixelated { &gpu.pixelated_sampler } else { &gpu.smooth_sampler })
                    }
                    #[cfg(target_os = "macos")]
                    NativeTexture::Metal { input, pixelated, color } => {
                        let holds = if *color { Holds::Color } else { Holds::Data };
                        let view = gpu.passes.mipmap.from_premul(device, &mut encoder, input.texture(), holds);
                        needs_submit = true;
                        material(device, &gpu.layouts.material, &view, if *pixelated { &gpu.pixelated_sampler } else { &gpu.smooth_sampler })
                    }
                })
                .collect();
            if needs_submit {
                gpu.queue.submit([encoder.finish()]);
            }
            materials
        };
        let shutter = Shutter::new(exposures);
        let mut checks = compute::Checks::default();
        for (index, (exposure, plan)) in exposures.iter().zip(casters).enumerate() {
            self.expose(gpu, targets, exposure, plan, &frame_materials, index as u32, shutter, &mut checks)?;
        }
        timing::within("output");
        let drawn = output(gpu, targets, shutter, scope)?;
        // What the computes counted, read back only when the frame ran any.
        if !checks.is_empty() {
            checks.read(gpu)?;
        }
        timing::finish(gpu, shutter.samples)?;
        Ok(drawn)
    }

    /// Draws one world into the picture, the sample at `index` of `shutter`.
    #[allow(clippy::too_many_arguments)]
    fn expose(&self, gpu: &'static Gpu, targets: &mut Targets, exposure: &Exposure, casters: &visibility::PanelCasters, frame_materials: &[Material], index: u32, shutter: Shutter, checks: &mut compute::Checks) -> Result<()> {
        let first = index == 0;
        let world = &exposure.world;
        let meshes = self.meshes.read().map_err(|_| failure("the meshes are unusable after a panic"))?;
        let materials = self.materials.read().map_err(|_| failure("the textures are unusable after a panic"))?;
        let skies = self.skies.read().map_err(|_| failure("the skies are unusable after a panic"))?;
        let picture = match world.picture.as_ref() {
            Some(picture) => {
                let staged = skies.get(picture.index as usize).ok_or_else(|| failure(format!("no sky {}", picture.index)))?;
                Some((picture, staged))
            }
            None => None,
        };
        let sky = picture.map_or(&gpu.no_sky, |(_, staged)| &staged.resources);
        let written = self.written(world)?;
        let uploads = targets.attributes.update(gpu, &exposure.attributes, &written)?;
        let bytes = uploads.bytes + (exposure.instances.len() * std::mem::size_of::<Instance>() + exposure.palette.len() * 4) as u64;
        timing::record(|work| work.uploaded_bytes += bytes);
        COUNTERS.uploaded.fetch_add(bytes, std::sync::atomic::Ordering::Relaxed);
        COUNTERS.columns.store(targets.attributes.bytes(), std::sync::atomic::Ordering::Relaxed);
        let outputs = gpu.passes.cameras.bind(world, targets)?;
        let calls = self.bind_shaders(gpu, world, &materials, frame_materials, &outputs, &targets.attributes)?;
        for call in &calls {
            if let Some((buffer, lists)) = &call.status {
                checks.lists(buffer.clone(), call.program.name.clone(), lists.clone());
            }
        }
        let mut scene = Scene::new(gpu, exposure, casters, &meshes, &materials, frame_materials, sky, &calls, targets)?;
        let mut frame = uniform::frame(world, picture, targets.size.width, targets.size.height, shutter);
        frame.capture_base = scene::capture_base(exposure) as f32;
        frame.shutter_sample = index as f32;
        let view = scene.view(&frame, targets);
        let mut encoder = gpu.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("world") });
        // A simulation steps and copies its state in submissions of its own, before this one.
        timing::step("simulations", index);
        simulate::record(self, gpu, &world.simulations, &exposure.attributes, &targets.attributes, checks)?;
        timing::within("computes");
        compute::record(self, gpu, world, &exposure.instances, &materials, frame_materials, &targets.attributes, scene.copy_draws(), &mut encoder, checks)?;
        if !world.isosurfaces.is_empty() {
            timing::within("isosurfaces");
            scene.extract(&exposure.instances, &targets.attributes, &mut encoder)?;
        }
        // What the shaders read by position, copied from the columns once the computes wrote them.
        for call in &calls {
            call.fill(&mut encoder);
        }
        let mut main = steps(&scene, targets, first, shutter.samples);
        // Other cameras, then what the groups that reflect what's round them see, then the main
        // view, which reads both: each lit by shadows cast once.
        if !world.passes.is_empty() || !world.captures.is_empty() {
            if matches!(main.first(), Some(Step::Shadows)) {
                timing::within("shadows");
                gpu.passes.shadow.run(&scene, &mut encoder, targets)?;
                main.remove(0);
            }
            timing::within("passes");
            for camera in &world.passes {
                gpu.passes.cameras.draw(&scene, targets, &mut encoder, camera, &frame, &outputs)?;
            }
            if !world.captures.is_empty() {
                timing::within("reflections");
                gpu.passes.captures.draw(&scene, targets, &mut encoder, &frame)?;
            }
        }
        timing::main_view();
        let direct = run(&scene, &view, targets, &mut encoder, &main)?;
        if let Some(image) = direct {
            // All three attachments are interchangeable. Hand the last writer's texture to
            // the output pass without copying it, including when an effect flipped the pair.
            std::mem::swap(&mut targets.picture, &mut targets.images[image]);
        }
        targets.submitted = Some(gpu.queue.submit([encoder.finish()]));
        Ok(())
    }
}

impl Stage {
    /// The exposure's columns its computes and packs write, by index, with the floats each holds.
    fn written(&self, world: &World) -> Result<Vec<(usize, u64)>> {
        let mut written = Vec::new();
        for call in &world.computes {
            let program = self.compute_program(call.program)?;
            for (column, (_, size)) in call.outputs.iter().zip(&program.outputs) {
                written.push((*column as usize, u64::from(call.count) * *size as u64));
            }
        }
        for cloud in &world.packs {
            written.push((cloud.into as usize, u64::from(cloud.count) * 8));
        }
        for batch in &world.copies {
            written.push((batch.into as usize, u64::from(batch.count) * u64::from(batch.rows) * u64::from(batch.views()) * compute::COPY_ROW_FLOATS as u64));
        }
        for call in &world.simulations {
            let program = self.simulation_program(call.program)?;
            for (column, (_, size)) in call.outputs.iter().zip(&program.state) {
                if let Ok(column) = usize::try_from(*column) {
                    written.push((column, u64::from(call.count) * *size as u64));
                }
            }
        }
        Ok(written)
    }
}

#[cfg(test)]
mod tests {
    use super::{plan, Step::*};

    #[test]
    fn only_resolve_images_that_need_accumulation_or_bloom() {
        let single = plan(vec![Solid, Composite], 4, false, 1, true);
        assert!(matches!(single.as_slice(), [Solid, Composite]));
        for first in [true, false] {
            let multiple = plan(vec![Solid, Composite], 4, false, 2, first);
            assert!(matches!(multiple.as_slice(), [Solid, Composite, Resolve { first: clear, .. }] if *clear == first));
        }
        let glow = plan(vec![Solid, Composite, Bloom], 4, false, 1, true);
        assert!(matches!(glow.as_slice(), [Solid, Composite, Bloom, Resolve { first: true, .. }]));
    }

    #[test]
    fn nearest_surface_is_picked_once_before_its_first_reader() {
        let rays = plan(vec![Solid, Composite, Rays], 4, false, 1, true);
        assert!(matches!(rays.as_slice(), [Solid, Composite, Pick { depth: false }, Rays]));
        let focus = plan(vec![Solid, Composite, Rays, Focus], 4, false, 1, true);
        assert!(matches!(focus.as_slice(), [Solid, Composite, Pick { depth: true }, Rays, Focus]));
        let outlines = plan(vec![Occlusion, Solid, Composite, Outline], 4, true, 1, true);
        assert!(matches!(outlines.as_slice(), [Occlusion, Solid, Composite, Pick { depth: true }, Outline]));
        // Occlusion reads layers of its own, drawn before the solid things are lit.
        let lit = plan(vec![Occlusion, Solid, Composite], 4, false, 1, true);
        assert!(matches!(lit.as_slice(), [Occlusion, Solid, Composite]));
        let single = plan(vec![Solid, Composite, Outline], 1, true, 1, true);
        assert!(matches!(single.as_slice(), [Solid, Composite, Outline]));
    }

    #[test]
    fn the_fog_marches_to_the_nearest_surface_of_each_pixel() {
        let scatter = plan(vec![Solid, Composite, Scatter(None), Rays], 4, false, 1, true);
        assert!(matches!(scatter.as_slice(), [Solid, Composite, Pick { depth: true }, Scatter(None), Rays]));
        let single = plan(vec![Solid, Composite, Scatter(None)], 1, false, 1, true);
        assert!(matches!(single.as_slice(), [Solid, Composite, Scatter(None)]));
    }
}
