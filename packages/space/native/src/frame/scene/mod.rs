//! A world made ready to draw, a camera's view of it, and what the passes that draw its things,
//! the shadows', the solid and the clear, are made with: the scene's shaders and how they read a
//! vertex and an instance.

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use super::program::{Bound, Sources};
use super::{Exposure, storage, uniform};
use crate::failure;
use crate::gpu::{COLOR, DEPTH, DEPTH_VIEW, FRAME_SKY, Gpu, Layouts, MSAA, NORMAL, common};
use crate::layout::{CASTS_SHADOW, CLEAR, DOUBLE_SIDED, FrameUniform, INSTANCE_FLOATS, INSTANCE_HEADER, Instance, MIRRORED, VERTEX_FLOATS, instance_attributes, vertex_attributes, wgsl_constants};
use crate::store::{Material, Mesh, SkyResources};
use crate::targets::Targets;
use crate::world::World;

/// How a vertex and an instance are read and bent by their joints, as the scene and the shadow
/// maps read them.
pub(super) const SKIN: &str = include_str!("skin.wgsl");

/// The scene's shaders: the solid and the clear things'.
pub(crate) fn scene_source() -> String {
    format!("{}{}\n{SKIN}\n{}", wgsl_constants(), common(0, FRAME_SKY), include_str!("scene.wgsl"))
}

/// How a pipeline that draws things reads a vertex and an instance, from the attributes given.
pub(super) fn buffers<'a>(vertex: &'a [wgpu::VertexAttribute], instance: &'a [wgpu::VertexAttribute]) -> [Option<wgpu::VertexBufferLayout<'a>>; 2] {
    [
        Some(wgpu::VertexBufferLayout { array_stride: (VERTEX_FLOATS * 4) as u64, step_mode: wgpu::VertexStepMode::Vertex, attributes: vertex }),
        Some(wgpu::VertexBufferLayout { array_stride: ((INSTANCE_FLOATS - INSTANCE_HEADER) * 4) as u64, step_mode: wgpu::VertexStepMode::Instance, attributes: instance }),
    ]
}

/// Pipelines that draw things lit: by samples a pixel (one, then `MSAA`), culled or not, by
/// winding (counterclockwise, then mirrored).
pub(super) type Lit = [[[wgpu::RenderPipeline; 2]; 2]; 2];

/// What the solid and the clear things' pipelines are made with: the scene's shaders, compiled
/// once for both, and the layout they bind by.
pub(super) struct Things<'a> {
    device: &'a wgpu::Device,
    vs: wgpu::ShaderModule,
    fs: wgpu::ShaderModule,
    layout: wgpu::PipelineLayout,
}

impl<'a> Things<'a> {
    pub(super) fn new(device: &'a wgpu::Device, layouts: &Layouts) -> Self {
        Self::with_source(device, layouts, Sources::shared(scene_source()), &layouts.material)
    }

    pub(super) fn with_source(device: &'a wgpu::Device, layouts: &Layouts, source: Sources, material: &wgpu::BindGroupLayout) -> Self {
        let (vs, fs) = source.compile(device, "scene");
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("scene"),
            // The thing's picture, its mesh's surface (its finish, glow and coat pixel by pixel, and
            // its alpha), and the normal map that tilts its normals pixel by pixel.
            bind_group_layouts: &[Some(&layouts.frame), Some(material), Some(&layouts.surface), Some(&layouts.material)],
            immediate_size: 0,
        });
        Things { device, vs, fs, layout }
    }

    /// Every pipeline that draws solid things, or clear ones when `clear`.
    pub(super) fn lit(&self, clear: bool) -> Lit {
        [1, MSAA].map(|samples| {
            [
                [self.pipeline(clear, true, wgpu::FrontFace::Ccw, samples), self.pipeline(clear, true, wgpu::FrontFace::Cw, samples)],
                [self.pipeline(clear, false, wgpu::FrontFace::Ccw, samples), self.pipeline(clear, false, wgpu::FrontFace::Cw, samples)],
            ]
        })
    }

    fn pipeline(&self, clear: bool, cull: bool, front_face: wgpu::FrontFace, samples: u32) -> wgpu::RenderPipeline {
        let premultiplied = wgpu::BlendState {
            color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha, operation: wgpu::BlendOperation::Add },
            alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha, operation: wgpu::BlendOperation::Add },
        };
        let solid_targets = [Some(COLOR.into()), Some(NORMAL.into()), Some(DEPTH_VIEW.into())];
        let clear_targets = [Some(wgpu::ColorTargetState { format: COLOR, blend: Some(premultiplied), write_mask: wgpu::ColorWrites::ALL })];
        let (vertex, instance) = (vertex_attributes(), instance_attributes());
        self.device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(if clear { "clear" } else { "solid" }),
            layout: Some(&self.layout),
            vertex: wgpu::VertexState { module: &self.vs, entry_point: Some("vs_scene"), compilation_options: Default::default(), buffers: &buffers(&vertex, &instance) },
            primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleList, front_face, cull_mode: cull.then_some(wgpu::Face::Back), ..Default::default() },
            // Depth reversed: near is 1, far 0, for precision all the way out.
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH,
                depth_write_enabled: Some(!clear),
                depth_compare: Some(wgpu::CompareFunction::Greater),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            // A cutout covers the samples its alpha does, when there are several.
            multisample: wgpu::MultisampleState { count: samples, mask: !0, alpha_to_coverage_enabled: !clear && samples > 1 },
            fragment: Some(wgpu::FragmentState {
                module: &self.fs,
                entry_point: Some(match (clear, samples > 1) {
                    (true, _) => "fs_clear",
                    (false, false) => "fs_scene",
                    (false, true) => "fs_scene_covered",
                }),
                compilation_options: Default::default(),
                targets: if clear { &clear_targets } else { &solid_targets },
            }),
            multiview_mask: None,
            cache: None,
        })
    }
}

/// One run of things that share a mesh, a texture, a normal map and a way of being drawn: mirrored
/// or not, and on both sides or one.
pub(super) struct Batch {
    mesh: usize,
    shader: usize,
    layer: u32,
    texture: i32,
    normal_map: i32,
    pub(super) mirrored: bool,
    pub(super) double_sided: bool,
    first: u32,
    count: u32,
}

/// Instances sorted into batches, or kept in order when `ordered`, and their rows as the GPU reads them.
fn batches(instances: &[Instance], keep: impl Fn(u32) -> bool, ordered: bool) -> (Vec<Batch>, Vec<f32>) {
    let mut rows: Vec<&Instance> = instances.iter().filter(|row| keep(row.flags as u32)).collect();
    if !ordered {
        let key = |row: &Instance| (row.shader, row.mesh, row.texture, row.normal_map, row.unlit as u32 / 2, row.flags as u32 & (MIRRORED | DOUBLE_SIDED));
        rows.sort_by(|a, b| key(a).partial_cmp(&key(b)).unwrap_or(std::cmp::Ordering::Equal));
    }
    let mut batches: Vec<Batch> = Vec::new();
    let mut data = Vec::with_capacity(rows.len() * (INSTANCE_FLOATS - INSTANCE_HEADER));
    for (index, row) in rows.iter().enumerate() {
        let shader = row.shader as usize;
        let layer = row.unlit as u32 / 2;
        let (mesh, texture, normal_map) = (row.mesh as usize, row.texture as i32, row.normal_map as i32);
        let (mirrored, double_sided) = (row.flags as u32 & MIRRORED != 0, row.flags as u32 & DOUBLE_SIDED != 0);
        data.extend_from_slice(&bytemuck::cast_slice::<Instance, f32>(std::slice::from_ref(*row))[INSTANCE_HEADER..]);
        match batches.last_mut() {
            Some(last) if last.layer == layer && last.shader == shader && last.mesh == mesh && last.texture == texture && last.normal_map == normal_map && last.mirrored == mirrored && last.double_sided == double_sided => last.count += 1,
            _ => batches.push(Batch { mesh, shader, layer, texture, normal_map, mirrored, double_sided, first: index as u32, count: 1 }),
        }
    }
    (batches, data)
}

/// Some of a world's things in batches, and their rows on the GPU as a vertex buffer.
pub(super) struct Instances {
    pub(super) batches: Vec<Batch>,
    buffer: wgpu::Buffer,
}

impl Instances {
    /// The things whose flags `keep`, sorted into batches, or kept in order when `ordered`.
    fn new(gpu: &Gpu, instances: &[Instance], keep: impl Fn(u32) -> bool, ordered: bool) -> Self {
        let (batches, data) = batches(instances, keep, ordered);
        let buffer = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("instances"),
            contents: if data.is_empty() { &[0; 16] } else { bytemuck::cast_slice(&data) },
            usage: wgpu::BufferUsages::VERTEX,
        });
        Instances { batches, buffer }
    }
}

/// A world made ready to draw, once an exposure: the stage's meshes and textures and the frame's
/// own, its things in batches on the GPU, its lamps, the joints of its skins, and its sky. Its
/// shadow maps are cast once; it's drawn from any camera, into any targets.
pub(super) struct Scene<'a> {
    pub(super) gpu: &'static Gpu,
    pub(super) world: &'a World,
    pub(super) calls: &'a [Bound],
    meshes: &'a [Mesh],
    materials: &'a [Material],
    frame_materials: &'a [Material],
    pub(super) sky: &'a SkyResources,
    pub(super) palette: wgpu::Buffer,
    lights: wgpu::Buffer,
    spot_matrices: wgpu::Buffer,
    /// What casts shadows, what's solid, and what's clear, back to front.
    pub(super) casters: Instances,
    pub(super) solids: Instances,
    pub(super) clears: Instances,
}

/// A world seen from a camera: the frame's uniform for it, bound with the lamps, the shadow maps,
/// the joints and the sky as the things' shaders read them.
pub(super) struct View {
    pub(super) frame: wgpu::Buffer,
    pub(super) group: wgpu::BindGroup,
    pub(super) mirrored: bool,
    pub(super) clears: Option<Instances>,
    excluded: Vec<u32>,
    readers: Vec<u32>,
}

impl<'a> Scene<'a> {
    pub(super) fn new(gpu: &'static Gpu, exposure: &'a Exposure, meshes: &'a [Mesh], materials: &'a [Material], frame_materials: &'a [Material], sky: &'a SkyResources, calls: &'a [Bound]) -> Self {
        let device = &gpu.device;
        let (world, instances) = (&exposure.world, &exposure.instances);
        let spot_matrices: Vec<f32> = uniform::shadowed_spots(world).iter().flat_map(|matrix| matrix.iter().copied()).collect();
        Scene {
            gpu,
            world,
            meshes,
            calls,
            materials,
            frame_materials,
            sky,
            palette: storage(device, "palette", bytemuck::cast_slice(&exposure.palette), 64),
            lights: storage(device, "lights", bytemuck::cast_slice(&uniform::lamps(world)), 64),
            spot_matrices: storage(device, "spot matrices", bytemuck::cast_slice(&spot_matrices), 64),
            casters: Instances::new(gpu, instances, |flags| flags & CASTS_SHADOW != 0, false),
            solids: Instances::new(gpu, instances, |flags| flags & CLEAR == 0, false),
            clears: Instances::new(gpu, instances, |flags| flags & CLEAR != 0, true),
        }
    }

    /// The world seen as `frame` says, lit by the shadow maps cast into `shadows`.
    pub(super) fn view(&self, frame: &FrameUniform, shadows: &Targets) -> View {
        let gpu = self.gpu;
        let frame = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("frame"), contents: bytemuck::bytes_of(frame), usage: wgpu::BufferUsages::UNIFORM });
        let mut entries = vec![
            wgpu::BindGroupEntry { binding: 0, resource: frame.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&shadows.sun) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&gpu.shadow_sampler) },
            wgpu::BindGroupEntry { binding: 3, resource: self.lights.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&shadows.spots) },
            wgpu::BindGroupEntry { binding: 5, resource: self.spot_matrices.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 6, resource: self.palette.as_entire_binding() },
        ];
        entries.extend(self.sky.bindings(FRAME_SKY, &gpu.sky_sampler));
        let group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("frame"), layout: &gpu.layouts.frame, entries: &entries });
        View { frame, group, mirrored: false, clears: None, excluded: Vec::new(), readers: Vec::new() }
    }

    pub(super) fn camera(&self, frame: &FrameUniform, targets: &Targets, camera: &crate::world::CameraPass, instances: &[Instance]) -> Result<View> {
        let mut view = self.view(frame, targets);
        view.mirrored = camera.mirrored;
        view.excluded.clone_from(&camera.exclude);
        view.readers.clone_from(&camera.readers);
        if !camera.clear_order.is_empty() {
            let rows = camera.clear_order.iter().map(|&i| instances.get(i as usize).copied().ok_or_else(|| failure("bad transparent surface index"))).collect::<Result<Vec<_>>>()?;
            view.clears = Some(Instances::new(self.gpu, &rows, |flags| flags & CLEAR != 0, true));
        }
        Ok(view)
    }

    /// The texture numbered `texture`: the stage's, then the frame's own, or white for -1.
    fn material(&self, texture: i32) -> Result<&Material> {
        let statics = self.materials.len() as i32;
        if texture < 0 {
            return Ok(&self.gpu.white);
        }
        if texture < statics {
            return self.materials.get(texture as usize).ok_or_else(|| failure(format!("no texture {texture}")));
        }
        self.frame_materials.get((texture - statics) as usize).ok_or_else(|| failure(format!("no frame texture {texture}")))
    }

    /// Select a pipeline and bindings for every run, including switches back to plain materials.
    pub(super) fn draw<'p>(&'p self, pass: &mut wgpu::RenderPass<'_>, instances: &Instances, view: Option<&View>, pick: impl Fn(&Batch, Option<&'p super::program::Surface>) -> &'p wgpu::RenderPipeline) -> Result<()> {
        pass.set_vertex_buffer(1, instances.buffer.slice(..));
        for batch in &instances.batches {
            if view.is_some_and(|v| v.excluded.contains(&batch.layer) || v.readers.contains(&(batch.shader as u32))) {
                continue;
            }
            let mesh = self.meshes.get(batch.mesh).ok_or_else(|| failure(format!("no mesh {}", batch.mesh)))?;
            let call = batch.shader.checked_sub(1).map(|i| self.calls.get(i).ok_or_else(|| failure("missing shader call"))).transpose()?;
            let surface = match call.map(|c| &c.program.pipeline) {
                Some(super::program::Pipeline::Surface(surface)) => Some(surface.as_ref()),
                Some(super::program::Pipeline::Post(..)) => return Err(failure("A post effect belongs on the world")),
                None => None,
            };
            pass.set_pipeline(pick(batch, surface));
            let paint = match call {
                Some(call) => &call.bindings,
                None => &self.material(batch.texture)?.group,
            };
            pass.set_bind_group(1, paint, &[]);
            pass.set_bind_group(2, &mesh.surface, &[]);
            pass.set_bind_group(3, &self.material(batch.normal_map)?.group, &[]);
            pass.set_vertex_buffer(0, mesh.vertices.slice(..));
            pass.set_index_buffer(mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..mesh.count, 0, batch.first..batch.first + batch.count);
        }
        Ok(())
    }
}
