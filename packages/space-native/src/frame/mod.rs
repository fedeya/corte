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
use crate::layout::Instance;
use crate::store::{Holds, Stage, material, upload_texture};
use crate::targets::{Size, Targets};
use crate::world::World;
use crate::failure;

mod bloom;
mod clear;
mod composite;
mod focus;
#[cfg(all(test, target_os = "macos"))]
mod metal_composite;
mod occlusion;
mod outline;
mod pick;
mod post;
mod rays;
mod resolve;
mod scene;
mod shadow;
mod solid;
mod straight;
mod uniform;

use post::Post;
use scene::{Scene, Things, View};
#[cfg(test)]
pub(crate) use scene::scene_source;

/// One exposure: the world, its instances, and the joints of its skins.
pub(crate) struct Exposure {
    pub(crate) world: World,
    pub(crate) instances: Vec<Instance>,
    pub(crate) palette: Vec<f32>,
}

pub(crate) fn pass<'a>(encoder: &'a mut wgpu::CommandEncoder, label: &str, target: &'a wgpu::TextureView, load: wgpu::LoadOp<wgpu::Color>) -> wgpu::RenderPass<'a> {
    encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some(label),
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view: target,
            depth_slice: None,
            resolve_target: None,
            ops: wgpu::Operations { load, store: wgpu::StoreOp::Store },
        })],
        depth_stencil_attachment: None,
        timestamp_writes: None,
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
    shadow: shadow::Shadow,
    solid: solid::Solid,
    pick: pick::Pick,
    occlusion: occlusion::Occlusion,
    composite: composite::Composite,
    outline: outline::Outline,
    clear: clear::Clear,
    rays: rays::Rays,
    focus: focus::Focus,
    bloom: bloom::Bloom,
    resolve: resolve::Resolve,
    straight: straight::Straight,
}

impl Passes {
    pub(crate) fn new(device: &wgpu::Device, layouts: &Layouts) -> Self {
        let things = Things::new(device, layouts);
        let kit = post::Kit::new(device, layouts);
        Passes {
            shadow: shadow::Shadow::new(device, layouts),
            solid: solid::Solid::new(&things),
            pick: pick::Pick::new(&kit),
            occlusion: occlusion::Occlusion::new(&kit),
            composite: composite::Composite::new(&kit),
            outline: outline::Outline::new(&kit),
            clear: clear::Clear::new(&things),
            rays: rays::Rays::new(&kit),
            focus: focus::Focus::new(&kit),
            bloom: bloom::Bloom::new(&kit),
            resolve: resolve::Resolve::new(&kit),
            straight: straight::Straight::new(&kit),
        }
    }
}

/// A pass of an exposure. What an exposure draws is a list of these, which `run` plays in order.
enum Step<'a> {
    /// Shadow maps, from the sun and from each spot that casts shadows: depth only.
    Shadows,
    /// The solid things, lit, into samples: color, normal and depth.
    Solid,
    /// With several samples a pixel, a normal and a depth a pixel for the passes that read them.
    Pick,
    /// Ambient occlusion, then smoothed.
    Occlusion,
    /// The solid things with occlusion and fog, and the sky where nothing covers, into the first
    /// image, a pixel at a time.
    Composite,
    /// The composite, outlined, sample by sample into these, for clear things to veil sample by sample.
    CompositeSamples(&'a wgpu::TextureView),
    /// Outlines, where depths or normals part.
    Outline,
    /// The clear things, back to front, over the image: sample by sample into these and averaged
    /// into it, or straight onto it.
    Clear(Option<&'a wgpu::TextureView>),
    /// Rays from the sun.
    Rays,
    /// Depth of field.
    Focus,
    /// Glow around what's brightest.
    Bloom,
    /// The image added to the picture: the first exposure clears it.
    Resolve { first: bool },
}

/// What an exposure of `scene` draws into `targets`, in order: the first exposure of the frame's
/// when `first`.
fn steps<'a>(scene: &Scene, targets: &'a Targets, first: bool) -> Vec<Step<'a>> {
    let world = scene.world;
    let clears = !scene.clears.batches.is_empty();
    // With several samples a pixel and clear things to draw over them, each sample is composited
    // and outlined on its own, the clear things drawn over it sample by sample and the samples
    // averaged into the image: a clear thing behind an edge veils only the samples the edge
    // leaves to it. Otherwise the image is composited and outlined a pixel at a time.
    let clear_samples = targets.clear.as_ref().filter(|_| clears);
    let mut steps = vec![Step::Shadows, Step::Solid];
    if targets.size.samples > 1 {
        steps.push(Step::Pick);
    }
    if world.occlusion.is_some() {
        steps.push(Step::Occlusion);
    }
    match clear_samples {
        Some(samples) => steps.push(Step::CompositeSamples(samples)),
        None => {
            steps.push(Step::Composite);
            if world.outline.is_some() {
                steps.push(Step::Outline);
            }
        }
    }
    if clears {
        steps.push(Step::Clear(clear_samples));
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
    steps.push(Step::Resolve { first });
    steps
}

/// Plays `steps` of `scene`, seen through `view`, into `targets`.
fn run(scene: &Scene, view: &View, targets: &Targets, encoder: &mut wgpu::CommandEncoder, steps: &[Step]) -> Result<()> {
    let passes = &scene.gpu.passes;
    let post = Post { gpu: scene.gpu, targets, frame: &view.frame, sky: &scene.sky.group };
    let many = usize::from(targets.size.samples > 1);
    // From the composite on, each pass draws the image from one target into the other.
    let mut current = 0;
    for step in steps {
        match *step {
            Step::Shadows => passes.shadow.run(scene, encoder, targets)?,
            Step::Solid => passes.solid.run(scene, view, targets, encoder, many)?,
            Step::Pick => passes.pick.run(&post, encoder),
            Step::Occlusion => passes.occlusion.run(&post, encoder),
            Step::Composite => passes.composite.run(&post, encoder, many),
            Step::CompositeSamples(samples) => passes.composite.run_samples(&post, encoder, samples),
            Step::Outline => passes.outline.run(&post, encoder, &mut current),
            Step::Clear(samples) => passes.clear.run(scene, view, targets, encoder, many, samples, current)?,
            Step::Rays => passes.rays.run(&post, encoder, &mut current),
            Step::Focus => passes.focus.run(&post, encoder, &mut current),
            Step::Bloom => passes.bloom.run(&post, encoder, current),
            Step::Resolve { first } => passes.resolve.run(&post, encoder, current, first),
        }
    }
    Ok(())
}

impl Stage {
    /// Draws `exposures` averaged into straight RGBA `width` by `height` in `into`.
    pub(crate) fn render(&self, width: u32, height: u32, exposures: &[Exposure], frame_textures: &[FrameTexture], into: &mut [u8]) -> Result<()> {
        self.render_with(width, height, exposures, frame_textures, |gpu, targets, scope| {
            gpu.passes.straight.run(gpu, targets, exposures, scope, into)
        })
    }

    /// Gives the output pass exclusive use of this frame's targets until it finishes consuming them.
    fn render_with(
        &self,
        width: u32,
        height: u32,
        exposures: &[Exposure],
        frame_textures: &[FrameTexture],
        output: impl FnOnce(&Gpu, &Targets, wgpu::ErrorScopeGuard) -> Result<()>,
    ) -> Result<()> {
        let gpu = gpu()?;
        let device = &gpu.device;
        // Smooth edges, from `MSAA` samples a pixel, or hard ones.
        let samples = if exposures.first().is_some_and(|exposure| exposure.world.antialias) { MSAA } else { 1 };
        let shadow = exposures.iter().filter_map(|exposure| exposure.world.shadow.as_ref().map(|shadow| shadow.size)).max().unwrap_or(1);
        let spots = exposures
            .iter()
            .map(|exposure| exposure.world.lights.iter().filter(|lamp| lamp.shadow.is_some()).count() as u32)
            .max()
            .unwrap_or(0);
        let size = Size { width, height, samples, shadow, spots };
        if width > 8192 || height > 8192 {
            return Err(failure(format!("{width}×{height} is wider than the GPU draws")));
        }
        let targets = gpu.targets.take(device, size)?;
        let drawn = self.draw(gpu, &targets, exposures, frame_textures, output);
        gpu.targets.give(drawn.is_ok().then_some(targets));
        drawn
    }

    fn draw(
        &self,
        gpu: &'static Gpu,
        targets: &Targets,
        exposures: &[Exposure],
        frame_textures: &[FrameTexture],
        output: impl FnOnce(&Gpu, &Targets, wgpu::ErrorScopeGuard) -> Result<()>,
    ) -> Result<()> {
        let device = &gpu.device;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        // Textures of this frame, such as screens showing scenes: uploaded for this call only.
        let frame_materials: Vec<wgpu::BindGroup> = frame_textures
            .iter()
            .map(|texture| {
                let holds = if texture.color { Holds::Color } else { Holds::Data };
                let view = upload_texture(device, &gpu.queue, texture.width, texture.height, &texture.rgba, holds);
                material(device, &gpu.layouts.material, &view, if texture.pixelated { &gpu.pixelated_sampler } else { &gpu.smooth_sampler })
            })
            .collect();
        for (index, exposure) in exposures.iter().enumerate() {
            self.expose(gpu, targets, exposure, &frame_materials, index == 0, exposures.len() as u32)?;
        }
        output(gpu, targets, scope)
    }

    /// Draws one world into the picture, added to it with the weight of one exposure of `exposures`.
    fn expose(&self, gpu: &'static Gpu, targets: &Targets, exposure: &Exposure, frame_materials: &[wgpu::BindGroup], first: bool, exposures: u32) -> Result<()> {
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
        let scene = Scene::new(gpu, exposure, &meshes, &materials, frame_materials, sky);
        let view = scene.view(&uniform::frame(world, picture, targets.size.width, targets.size.height, exposures), targets);
        let mut encoder = gpu.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("world") });
        run(&scene, &view, targets, &mut encoder, &steps(&scene, targets, first))?;
        gpu.queue.submit([encoder.finish()]);
        Ok(())
    }
}
