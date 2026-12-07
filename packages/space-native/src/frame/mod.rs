//! A frame: each world, an exposure, drawn into the picture and added to it, then the picture
//! made straight RGBA and read back. Each pass has a file of its own; this runs them in order.

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use crate::api::FrameTexture;
use crate::gpu::{FRAME_SKY, Gpu, MSAA, gpu};
use crate::layout::{CASTS_SHADOW, CLEAR, INSTANCE_FLOATS, INSTANCE_HEADER, Instance, MIRRORED};
use crate::store::{Holds, Mesh, Stage, material, upload_texture};
use crate::targets::{Size, Targets};
use crate::world::World;
use crate::failure;

mod bloom;
mod clear;
mod composite;
mod focus;
mod occlusion;
mod outline;
mod pick;
mod rays;
mod resolve;
mod shadow;
mod solid;
mod straight;
mod uniform;

/// One exposure: the world, its instances, and the joints of its skins.
pub(crate) struct Exposure {
    pub(crate) world: World,
    pub(crate) instances: Vec<Instance>,
    pub(crate) palette: Vec<f32>,
}

/// One run of things that share a mesh, a texture, a normal map and a way of being drawn.
pub(super) struct Batch {
    mesh: usize,
    texture: i32,
    normal_map: i32,
    pub(super) mirrored: bool,
    first: u32,
    count: u32,
}

/// Instances sorted into batches, or kept in order when `ordered`, and their rows as the GPU reads them.
fn batches(instances: &[Instance], keep: impl Fn(u32) -> bool, ordered: bool) -> (Vec<Batch>, Vec<f32>) {
    let mut rows: Vec<&Instance> = instances.iter().filter(|row| keep(row.flags as u32)).collect();
    if !ordered {
        let key = |row: &Instance| (row.mesh, row.texture, row.normal_map, row.flags as u32 & MIRRORED);
        rows.sort_by(|a, b| key(a).partial_cmp(&key(b)).unwrap_or(std::cmp::Ordering::Equal));
    }
    let mut batches: Vec<Batch> = Vec::new();
    let mut data = Vec::with_capacity(rows.len() * (INSTANCE_FLOATS - INSTANCE_HEADER));
    for (index, row) in rows.iter().enumerate() {
        let (mesh, texture, normal_map, mirrored) = (row.mesh as usize, row.texture as i32, row.normal_map as i32, row.flags as u32 & MIRRORED != 0);
        data.extend_from_slice(&bytemuck::cast_slice::<Instance, f32>(std::slice::from_ref(*row))[INSTANCE_HEADER..]);
        match batches.last_mut() {
            Some(last) if last.mesh == mesh && last.texture == texture && last.normal_map == normal_map && last.mirrored == mirrored => last.count += 1,
            _ => batches.push(Batch { mesh, texture, normal_map, mirrored, first: index as u32, count: 1 }),
        }
    }
    (batches, data)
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

/// What the passes that draw things share: the stage's meshes and textures, and the frame's own.
struct Scene<'a> {
    gpu: &'static Gpu,
    meshes: &'a [Mesh],
    materials: &'a [wgpu::BindGroup],
    frame_materials: &'a [wgpu::BindGroup],
}

impl Scene<'_> {
    /// The texture numbered `texture`: the stage's, then the frame's own, or white for -1.
    fn material(&self, texture: i32) -> Result<&wgpu::BindGroup> {
        let statics = self.materials.len() as i32;
        if texture < 0 {
            return Ok(&self.gpu.white);
        }
        if texture < statics {
            return self.materials.get(texture as usize).ok_or_else(|| failure(format!("no texture {texture}")));
        }
        self.frame_materials.get((texture - statics) as usize).ok_or_else(|| failure(format!("no frame texture {texture}")))
    }

    /// Rows of instances as a vertex buffer.
    fn instances(&self, data: &[f32]) -> wgpu::Buffer {
        self.gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("instances"),
            contents: if data.is_empty() { &[0; 16] } else { bytemuck::cast_slice(data) },
            usage: wgpu::BufferUsages::VERTEX,
        })
    }

    /// Draws `batches` of `instances`, each with the pipeline `pick` gives it, or the one set before.
    fn draw(&self, pass: &mut wgpu::RenderPass<'_>, batches: &[Batch], instances: &wgpu::Buffer, pick: &dyn Fn(&Batch, &Mesh) -> Option<&'static wgpu::RenderPipeline>) -> Result<()> {
        pass.set_vertex_buffer(1, instances.slice(..));
        for batch in batches {
            let mesh = self.meshes.get(batch.mesh).ok_or_else(|| failure(format!("no mesh {}", batch.mesh)))?;
            if let Some(pipeline) = pick(batch, mesh) {
                pass.set_pipeline(pipeline);
            }
            pass.set_bind_group(1, self.material(batch.texture)?, &[]);
            pass.set_bind_group(2, self.material(mesh.finish)?, &[]);
            pass.set_bind_group(3, self.material(batch.normal_map)?, &[]);
            pass.set_vertex_buffer(0, mesh.vertices.slice(..));
            pass.set_index_buffer(mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..mesh.count, 0, batch.first..batch.first + batch.count);
        }
        Ok(())
    }
}

/// What the passes over the whole picture share: the targets, the frame's uniform, and the sky a
/// composite draws where nothing covers.
struct Post<'a> {
    gpu: &'static Gpu,
    targets: &'a Targets,
    frame: &'a wgpu::Buffer,
    sky: &'a wgpu::BindGroup,
}

impl Post<'_> {
    /// Draws `pipeline` over `target`, reading the frame's uniform and `textures` bound by `layout`,
    /// and the sky when `sky`.
    #[allow(clippy::too_many_arguments)]
    fn run_in(&self, encoder: &mut wgpu::CommandEncoder, label: &str, pipeline: &wgpu::RenderPipeline, layout: &wgpu::BindGroupLayout, target: &wgpu::TextureView, textures: &[&wgpu::TextureView], load: wgpu::LoadOp<wgpu::Color>, sky: bool) {
        let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: self.frame.as_entire_binding() }];
        for (index, view) in textures.iter().enumerate() {
            entries.push(wgpu::BindGroupEntry { binding: index as u32 + 1, resource: wgpu::BindingResource::TextureView(view) });
        }
        let group = self.gpu.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("post"), layout, entries: &entries });
        let mut pass = pass(encoder, label, target, load);
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, &group, &[]);
        if sky {
            pass.set_bind_group(1, self.sky, &[]);
        }
        pass.draw(0..3, 0..1);
    }

    /// Draws `pipeline` over `target`, reading `textures` whole.
    fn run(&self, encoder: &mut wgpu::CommandEncoder, label: &str, pipeline: &wgpu::RenderPipeline, target: &wgpu::TextureView, textures: &[&wgpu::TextureView], load: wgpu::LoadOp<wgpu::Color>) {
        self.run_in(encoder, label, pipeline, &self.gpu.post_layouts[textures.len()], target, textures, load, false);
    }

    /// Draws `pipeline` from the image `current` and `rest` into the other image, which is current after.
    fn flip(&self, encoder: &mut wgpu::CommandEncoder, label: &str, pipeline: &wgpu::RenderPipeline, current: &mut usize, rest: &[&wgpu::TextureView]) {
        let images = &self.targets.images;
        let mut textures = vec![&images[*current]];
        textures.extend_from_slice(rest);
        self.run(encoder, label, pipeline, &images[1 - *current], &textures, CLEARED);
        *current = 1 - *current;
    }
}

impl Stage {
    /// Draws `exposures` averaged into straight RGBA `width` by `height` in `into`.
    pub(crate) fn render(&self, width: u32, height: u32, exposures: &[Exposure], frame_textures: &[FrameTexture], into: &mut [u8]) -> Result<()> {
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
        let drawn = self.draw(gpu, &targets, exposures, frame_textures, into);
        gpu.targets.give(drawn.is_ok().then_some(targets));
        drawn
    }

    fn draw(&self, gpu: &'static Gpu, targets: &Targets, exposures: &[Exposure], frame_textures: &[FrameTexture], into: &mut [u8]) -> Result<()> {
        let device = &gpu.device;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        // Textures of this frame, such as screens showing scenes: uploaded for this call only.
        let frame_materials: Vec<wgpu::BindGroup> = frame_textures
            .iter()
            .map(|texture| {
                let holds = if texture.color { Holds::Color } else { Holds::Data };
                let view = upload_texture(device, &gpu.queue, texture.width, texture.height, &texture.rgba, holds);
                material(device, &gpu.material_layout, &view, if texture.pixelated { &gpu.pixelated_sampler } else { &gpu.smooth_sampler })
            })
            .collect();
        for (index, exposure) in exposures.iter().enumerate() {
            self.expose(gpu, targets, exposure, &frame_materials, index == 0, exposures.len() as u32)?;
        }
        straight::read_back(gpu, targets, exposures, scope, into)
    }

    /// Draws one world into the picture, added to it with the weight of one exposure of `exposures`.
    fn expose(&self, gpu: &'static Gpu, targets: &Targets, exposure: &Exposure, frame_materials: &[wgpu::BindGroup], first: bool, exposures: u32) -> Result<()> {
        let device = &gpu.device;
        let world = &exposure.world;
        let instances = &exposure.instances;
        let meshes = self.meshes.read().map_err(|_| failure("the meshes are unusable after a panic"))?;
        let materials = self.materials.read().map_err(|_| failure("the textures are unusable after a panic"))?;
        let skies = self.skies.read().map_err(|_| failure("the skies are unusable after a panic"))?;
        let size = targets.size;
        let many = usize::from(size.samples > 1);
        let picture = match world.picture.as_ref() {
            Some(picture) => {
                let staged = skies.get(picture.index as usize).ok_or_else(|| failure(format!("no sky {}", picture.index)))?;
                Some((picture, staged))
            }
            None => None,
        };
        let sky_resources = picture.map_or(&gpu.no_sky, |(_, staged)| &staged.resources);
        let lamps = uniform::lamps(world);
        let shadowed_spots = uniform::shadowed_spots(world);
        let frame = uniform::frame(world, picture, size.width, size.height, exposures);
        let frame_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("frame"),
            contents: bytemuck::bytes_of(&frame),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let palette = storage(device, "palette", bytemuck::cast_slice(&exposure.palette), 64);
        let lights = storage(device, "lights", bytemuck::cast_slice(&lamps), 64);
        let spot_matrices: Vec<f32> = shadowed_spots.iter().flat_map(|matrix| matrix.iter().copied()).collect();
        let spot_buffer = storage(device, "spot matrices", bytemuck::cast_slice(&spot_matrices), 64);
        let scene = Scene { gpu, meshes: &meshes, materials: &materials, frame_materials };

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("world") });

        // Shadow maps, from the sun and from each spot that casts shadows: depth only.
        let (casters, caster_data) = batches(instances, |flags| flags & CASTS_SHADOW != 0, false);
        let caster_buffer = scene.instances(&caster_data);
        if let Some(shadow) = world.shadow.as_ref() {
            shadow::cast(&scene, &mut encoder, &palette, &casters, &caster_buffer, &shadow.view_proj, &targets.sun)?;
        }
        for (layer, matrix) in shadowed_spots.iter().enumerate() {
            let target = targets.spot_layers.get(layer).ok_or_else(|| failure("no spot shadow layer"))?;
            shadow::cast(&scene, &mut encoder, &palette, &casters, &caster_buffer, matrix, target)?;
        }

        let mut frame_entries = vec![
            wgpu::BindGroupEntry { binding: 0, resource: frame_buffer.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&targets.sun) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&gpu.shadow_sampler) },
            wgpu::BindGroupEntry { binding: 3, resource: lights.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&targets.spots) },
            wgpu::BindGroupEntry { binding: 5, resource: spot_buffer.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 6, resource: palette.as_entire_binding() },
        ];
        frame_entries.extend(sky_resources.bindings(FRAME_SKY, &gpu.sky_sampler));
        let frame_group = device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("frame"), layout: &gpu.frame_layout, entries: &frame_entries });

        // The solid things, lit, into samples: color, normal and depth.
        let (solids, solid_data) = batches(instances, |flags| flags & CLEAR == 0, false);
        let solid_buffer = scene.instances(&solid_data);
        solid::draw(&scene, &mut encoder, targets, &frame_group, &solids, &solid_buffer, many)?;

        let post = Post { gpu, targets, frame: &frame_buffer, sky: &sky_resources.group };
        if many == 1 {
            pick::run(&post, &mut encoder);
        }
        if world.occlusion.is_some() {
            occlusion::run(&post, &mut encoder);
        }
        // Clear things, back to front, over the image.
        let (clears, clear_data) = batches(instances, |flags| flags & CLEAR != 0, true);
        // With several samples a pixel and clear things to draw over them, each sample is
        // composited and outlined on its own, the clear things drawn over it sample by sample and
        // the samples averaged into the image: a clear thing behind an edge veils only the samples
        // the edge leaves to it. Otherwise the image is composited and outlined a pixel at a time.
        let clear_samples = targets.clear.as_ref().filter(|_| !clears.is_empty());
        // From here on, each pass draws the image from one target into the other.
        let mut current = 0;
        match clear_samples {
            Some(samples) => composite::run_samples(&post, &mut encoder, samples),
            None => {
                composite::run(&post, &mut encoder, many);
                if world.outline.is_some() {
                    outline::run(&post, &mut encoder, &mut current);
                }
            }
        }
        if !clears.is_empty() {
            let clear_buffer = scene.instances(&clear_data);
            clear::draw(&scene, &mut encoder, targets, &frame_group, &clears, &clear_buffer, many, clear_samples, current)?;
        }
        if world.rays.is_some() {
            rays::run(&post, &mut encoder, &mut current);
        }
        if world.focus.is_some() {
            focus::run(&post, &mut encoder, &mut current);
        }
        if world.bloom.is_some() {
            bloom::run(&post, &mut encoder, current);
        }
        resolve::run(&post, &mut encoder, current, first);
        gpu.queue.submit([encoder.finish()]);
        Ok(())
    }
}
