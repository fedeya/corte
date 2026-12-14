//! What the groups that reflect what's round them, or are lit by it, see: for each, the world
//! drawn from the middle of its things onto the six faces of a cube, its own things left out, kept
//! with how far each texel is and which way the surface there faces; then blurred level by level
//! for rougher surfaces to read, and gathered into patches for matte ones to be lit by. It's drawn
//! after the other cameras and before the main view, the only view whose things read it: one bounce.

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use super::post::{Kit, Post};
use super::scene::{Mode, Pane, Things, View};
use super::{CLEARED, Scene, Step, pass, run};
use crate::failure;
use crate::gpu::COLOR;
use crate::layout::FrameUniform;
use crate::targets::{Captures, Targets};
use crate::world::Capture;

/// Captures in one array texture, two cubes each, within WebGPU's 256 layers; and fewer than the
/// 31 a row's toon lane numbers (scene.wgsl's `capture_of`).
pub(crate) const MOST: usize = 21;

/// Cells on a side of each face that the gather makes a patch each of (gather.wgsl).
pub(super) const CELLS: u32 = 8;
/// The patches a capture is gathered into: its six faces' cells.
pub(super) const PATCHES: usize = 6 * (CELLS * CELLS) as usize;
/// Texels on a side of each face the gather reads, at most: a level of its colors this wide, and
/// its distances as far apart.
const GATHERED: u32 = 128;

/// What each face looks along, and which ways are right and up on it, as cubes lay their faces
/// out (+x, -x, +y, -y, +z, -z): a texel `s` across and `t` down a face is the direction
/// `forward + s right - t up`. A cube's faces turn the other way round from a camera's.
const FACES: [([f32; 3], [f32; 3], [f32; 3]); 6] = [
    ([1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]),
    ([-1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, 1.0, 0.0]),
    ([0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0]),
    ([0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]),
    ([0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
    ([0.0, 0.0, -1.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
];

fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// The frame of a face of `capture`, `index` of the world's, `size` texels a side, from `base`,
/// the main view's: its camera at the capture's middle, a quarter turn wide, as far as it sees;
/// none of the sky or the background drawn, which the things reading it add themselves; none of
/// the looks drawn over a picture; and none of the captures read, one bounce.
pub(super) fn face(base: &FrameUniform, capture: &Capture, face: usize, size: u32) -> FrameUniform {
    let (forward, right, up) = FACES[face];
    let eye = capture.center;
    // World to view, row by row; then a perspective as wide as it's tall, depth reversed, its far
    // plane at infinity: depth is `capture.near / z`. Both as WGSL reads them, column by column.
    let rows = [right, up, forward];
    let mut view = [0.0; 16];
    let mut view_proj = [0.0; 16];
    for (row, axis) in rows.iter().enumerate() {
        for column in 0..3 {
            view[column * 4 + row] = axis[column];
        }
        view[12 + row] = -dot(*axis, eye);
    }
    view[15] = 1.0;
    for column in 0..4 {
        view_proj[column * 4] = view[column * 4];
        view_proj[column * 4 + 1] = view[column * 4 + 1];
        view_proj[column * 4 + 3] = view[column * 4 + 2];
    }
    view_proj[14] = capture.near;
    let side = size as f32;
    FrameUniform {
        view_proj,
        view,
        clip: [0.0; 4],
        eye,
        right,
        up,
        forward,
        projection: [1.0, 1.0, 1.0],
        size: [side, side],
        samples: 1.0,
        sky_shown: 0.0,
        background_on: 0.0,
        occlusion_on: 0.0,
        focus_on: 0.0,
        bloom_on: 0.0,
        outline_width: 0.0,
        rays_on: 0.0,
        capture_read: 0.0,
        capture_hidden: [capture.hides[0] as f32, capture.hides[1] as f32],
        ..*base
    }
}

/// A level of a capture's blur: the face it draws, and its texels a side, as blur.wgsl reads them.
#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Level {
    face: u32,
    size: f32,
    _size: [f32; 2],
}

/// What gather.wgsl reads of a capture.
#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Gather {
    center: [f32; 3],
    first: u32,
    layer: u32,
    side: u32,
    stride: u32,
    _pad: u32,
}

/// The level of a capture `size` texels a side whose colors the gather reads.
fn gathered_level(size: u32) -> u32 {
    (size / GATHERED.min(size)).max(1).ilog2()
}

pub(super) struct Captured {
    color: wgpu::RenderPipeline,
    distance: wgpu::RenderPipeline,
    clear_depth: Pane,
    blur: wgpu::RenderPipeline,
    blur_layout: wgpu::BindGroupLayout,
    gather: wgpu::ComputePipeline,
    gather_layout: wgpu::BindGroupLayout,
}

impl Captured {
    pub(super) fn new(kit: &Kit, things: &Things) -> Self {
        let device = kit.device;
        let store = include_str!("store.wgsl");
        let blur_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("capture blur"),
            entries: &[
                crate::gpu::entry(0, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }),
                crate::gpu::entry(
                    1,
                    wgpu::ShaderStages::FRAGMENT,
                    wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::Cube, multisampled: false },
                ),
                crate::gpu::entry(2, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("capture blur"), source: wgpu::ShaderSource::Wgsl(include_str!("blur.wgsl").into()) });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("capture blur"), bind_group_layouts: &[Some(&blur_layout)], immediate_size: 0 });
        let blur = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("capture blur"),
            layout: Some(&layout),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs_full"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs_blur"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: COLOR, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let compute = wgpu::ShaderStages::COMPUTE;
        let array = |binding| crate::gpu::entry(
            binding,
            compute,
            wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2Array, multisampled: false },
        );
        let gather_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("capture gather"),
            entries: &[
                crate::gpu::entry(0, compute, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }),
                array(1),
                array(2),
                crate::gpu::entry(3, compute, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None }),
            ],
        });
        let source = include_str!("gather.wgsl").replace("CELLS", &format!("{CELLS}u"));
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("capture gather"), source: wgpu::ShaderSource::Wgsl(source.into()) });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("capture gather"), bind_group_layouts: &[Some(&gather_layout)], immediate_size: 0 });
        let gather = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("capture gather"),
            layout: Some(&layout),
            module: &module,
            entry_point: Some("gather_patches"),
            compilation_options: Default::default(),
            cache: None,
        });
        Captured {
            color: kit.pass("capture color", store, "store_color", 1, COLOR),
            distance: kit.pass("capture distance", store, "store_distance", 2, COLOR),
            clear_depth: things.pane(Mode::ClearDepth),
            blur,
            blur_layout,
            gather,
            gather_layout,
        }
    }

    /// Draws what each of the world's captures sees into `targets`' captures, its faces on their
    /// own targets, lit by `targets`' shadow maps, from `base`, the main view's frame.
    pub(super) fn draw(&self, scene: &Scene, targets: &Targets, encoder: &mut wgpu::CommandEncoder, base: &FrameUniform) -> Result<()> {
        let captures = targets.captures.as_ref().ok_or_else(|| failure("missing the captures' targets"))?;
        let faces = &captures.faces;
        let size = faces.size.width;
        let clears = !scene.clears.batches.is_empty();
        let transmission = scene.clears.batches.iter().any(|batch| batch.transmits);
        let mut steps = vec![Step::Solid, Step::Composite];
        if scene.world.scatters() {
            steps.push(Step::Scatter(None));
        }
        if clears {
            steps.push(Step::Clear { samples: None, transmission });
        }
        // All cubes share the same six directions. Sort and upload transparent rows
        // once per direction, then move the buffer between views without copying it.
        for (side, &(forward, _, _)) in FACES.iter().enumerate() {
            let mut ordered = scene.ordered_clears(forward);
            for (index, capture) in scene.world.captures.iter().enumerate() {
                let frame = face(base, capture, side, size);
                let mut view = scene.reflected(&frame, targets);
                view.clears = ordered;
                let current = run(scene, &view, faces, encoder, &steps)?.unwrap_or(0);
                let post = Post { gpu: scene.gpu, targets: faces, frame: &view.frame, sky: &scene.sky.group };
                let index = index as u32;
                let color = captures.face(index, 0, side as u32, 0);
                post.run(encoder, "capture color", &self.color, &color, &[&faces.images[current]], CLEARED);
                if clears { self.nearest_pane(scene, &view, faces, encoder)?; }
                let distance = captures.face(index, 1, side as u32, 0);
                post.run(encoder, "capture distance", &self.distance, &distance, &[&faces.depth_view, &faces.normal], CLEARED);
                ordered = view.clears;
            }
        }
        // Each level a rough surface reads, or as many as the gather reads its colors at.
        let gathered = gathered_level(size);
        for (index, capture) in scene.world.captures.iter().enumerate() {
            let levels = if capture.reflects { captures.levels } else if capture.bounce { gathered + 1 } else { 1 };
            self.blur(scene, captures, encoder, index as u32, levels);
        }
        for (index, first) in scene.patches.iter().enumerate() {
            if let Some(first) = first {
                self.gather(scene, captures, encoder, index, *first as u32, gathered);
            }
        }
        Ok(())
    }

    // Keep the solid depth and normal intact until
    // all glass has sampled it, then depth-test the same rows into the same targets.
    fn nearest_pane(&self, scene: &Scene, view: &View, faces: &Targets, encoder: &mut wgpu::CommandEncoder) -> Result<()> {
        let timed = crate::frame::timing::slot();
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("capture clear depth"),
            color_attachments: &[&faces.depth_view, &faces.normal].map(|view| Some(wgpu::RenderPassColorAttachment {
                view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
            })),
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &faces.depth,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::render),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_bind_group(0, &view.group, &[]);
        scene.draw(&mut pass, &scene.clears, Some(view), |batch, shader| {
            let pipelines = shader.map_or(&self.clear_depth, |s| &s.clear_depth);
            pipelines.get(batch.double_sided, batch.mirrored != view.mirrored)
        })
    }

    /// Capture `index`'s patches, into the palette from row `first`, from its colors at `level`.
    fn gather(&self, scene: &Scene, captures: &Captures, encoder: &mut wgpu::CommandEncoder, index: usize, first: u32, level: u32) {
        let gpu = scene.gpu;
        let size = captures.faces.size.width;
        let uniform = Gather {
            center: scene.world.captures[index].center,
            first,
            layer: 12 * index as u32,
            side: (size >> level).max(1),
            stride: 1 << level,
            _pad: 0,
        };
        let buffer = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("capture gather"), contents: bytemuck::bytes_of(&uniform), usage: wgpu::BufferUsages::UNIFORM });
        let colors = captures.layers(level);
        let distances = captures.layers(0);
        let group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("capture gather"),
            layout: &self.gather_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: buffer.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&colors) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&distances) },
                wgpu::BindGroupEntry { binding: 3, resource: scene.palette.as_entire_binding() },
            ],
        });
        let timed = crate::frame::timing::slot();
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("capture gather"), timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::compute) });
        pass.set_pipeline(&self.gather);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(1, 1, 6);
    }

    /// Each level of what capture `index` sees after the first, from the one before it, up to `levels`.
    fn blur(&self, scene: &Scene, captures: &Captures, encoder: &mut wgpu::CommandEncoder, index: u32, levels: u32) {
        let gpu = scene.gpu;
        let side = captures.faces.size.width;
        for level in 1..levels.min(captures.levels) {
            let before = captures.level(index, level - 1);
            for face in 0..6u32 {
                let uniform = Level { face, size: (side >> level).max(1) as f32, _size: [0.0; 2] };
                let buffer = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("capture level"), contents: bytemuck::bytes_of(&uniform), usage: wgpu::BufferUsages::UNIFORM });
                let group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("capture blur"),
                    layout: &self.blur_layout,
                    entries: &[
                        wgpu::BindGroupEntry { binding: 0, resource: buffer.as_entire_binding() },
                        wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&before) },
                        wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&gpu.sky_sampler) },
                    ],
                });
                let target = captures.face(index, 0, face, level);
                let mut pass = pass(encoder, "capture blur", &target, CLEARED);
                pass.set_pipeline(&self.blur);
                pass.set_bind_group(0, &group, &[]);
                pass.draw(0..3, 0..1);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytemuck::Zeroable;

    /// Where a face's frame sends a point of the world: its texel `s` across and `t` down, from -1
    /// to 1, and its depth.
    fn projected(frame: &FrameUniform, point: [f32; 3]) -> [f32; 3] {
        let m = frame.view_proj;
        let clip: Vec<f32> = (0..4).map(|row| (0..3).map(|column| m[column * 4 + row] * point[column]).sum::<f32>() + m[12 + row]).collect();
        [clip[0] / clip[3], -clip[1] / clip[3], clip[2] / clip[3]]
    }

    /// The direction through a texel of a face, as cubes lay them out and blur.wgsl reads them.
    fn toward(face: usize, s: f32, t: f32) -> [f32; 3] {
        match face {
            0 => [1.0, -t, -s],
            1 => [-1.0, -t, s],
            2 => [s, 1.0, t],
            3 => [s, -1.0, -t],
            4 => [s, -t, 1.0],
            _ => [-s, -t, -1.0],
        }
    }

    #[test]
    fn each_face_draws_a_direction_where_the_cube_reads_it() {
        let capture = Capture { near: 0.001, center: [1.0, -2.0, 3.0], hides: [0, 0], reflects: true, bounce: false };
        for side in 0..6 {
            let frame = face(&FrameUniform::zeroed(), &capture, side, 64);
            for (s, t) in [(0.0, 0.0), (0.5, -0.25), (-0.75, 0.6)] {
                let [x, y, z] = toward(side, s, t);
                let distance = 2.5;
                let point = [capture.center[0] + x * distance, capture.center[1] + y * distance, capture.center[2] + z * distance];
                let [ps, pt, depth] = projected(&frame, point);
                assert!((ps - s).abs() < 1e-5 && (pt - t).abs() < 1e-5, "face {side} draws ({s}, {t}) at ({ps}, {pt})");
                // Reversed depth: the nearest plane at 1, infinity at 0.
                assert!((depth - capture.near / distance).abs() < 1e-6);
            }
        }
    }

    #[test]
    fn a_face_turns_the_other_way_round_from_a_camera() {
        for (forward, right, up) in FACES {
            let turned = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
            assert_eq!(turned, forward, "right × up is forward on a cube's face, -forward on a camera");
        }
    }

    #[test]
    fn gathers_colors_at_most_a_level_as_wide_as_it_reads() {
        assert_eq!(gathered_level(64), 0);
        assert_eq!(gathered_level(128), 0);
        assert_eq!(gathered_level(512), 2);
        assert_eq!(gathered_level(1024), 3);
        // Each cell reads whole texels of that level.
        for size in [64, 128, 512, 1024] {
            assert_eq!((size >> gathered_level(size)) % CELLS, 0);
        }
    }

    #[test]
    fn fits_the_captures_in_the_layers_a_texture_has() {
        assert!(12 * MOST as u32 <= wgpu::Limits::default().max_texture_array_layers);
    }
}
