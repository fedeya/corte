//! Shadow maps: the depth of what casts shadows, seen from the sun and from each lamp that casts
//! them.

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use super::program::Sources;
use super::scene::{SKIN, Scene, buffers};
use crate::failure;
use crate::gpu::{DEPTH, Layouts};
use crate::layout::{instance_attributes, vertex_attributes};
use crate::targets::Targets;
use crate::world::Matrix;

/// The shadow maps' shaders.
pub(super) fn source() -> String {
    format!("{SKIN}\n{}", include_str!("shadow.wgsl"))
}

pub(super) struct Shadow {
    pub(super) pipeline: wgpu::RenderPipeline,
}

impl Shadow {
    pub(super) fn new(device: &wgpu::Device, layouts: &Layouts) -> Self {
        Self::with_source(device, layouts, Sources::shared(source()), &layouts.material)
    }

    pub(super) fn with_source(device: &wgpu::Device, layouts: &Layouts, source: Sources, material: &wgpu::BindGroupLayout) -> Self {
        let (vs, fs) = source.compile(device, "shadow");
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("shadow"),
            // Of the surface only where its alpha cuts it out is read, and the normal map goes
            // unread, but they're bound all the same, as the scene binds them.
            bind_group_layouts: &[Some(&layouts.cast), Some(material), Some(&layouts.surface), Some(&layouts.material)],
            immediate_size: 0,
        });
        let (vertex, instance) = (vertex_attributes(), instance_attributes());
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("shadow"),
            layout: Some(&layout),
            vertex: wgpu::VertexState { module: &vs, entry_point: Some("vs_shadow"), compilation_options: Default::default(), buffers: &buffers(&vertex, &instance) },
            primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleList, cull_mode: None, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState { module: &fs, entry_point: Some("fs_shadow"), compilation_options: Default::default(), targets: &[] }),
            multiview_mask: None,
            cache: None,
        });
        Shadow { pipeline }
    }

    /// Casts the scene's shadow maps into `targets`: the sun's, and one layer per shadowed lamp.
    pub(super) fn run(&self, scene: &Scene, encoder: &mut wgpu::CommandEncoder, targets: &Targets) -> Result<()> {
        if let Some(shadow) = scene.world.shadow.as_ref() {
            self.cast(scene, encoder, std::slice::from_ref(&shadow.view_proj), &targets.sun)?;
        }
        for (layer, lamp) in scene.world.lights.iter().filter(|lamp| !lamp.shadow.is_empty()).enumerate() {
            if lamp.shadow.len() != if lamp.spot { 1 } else { 6 } {
                return Err(failure("a spot needs one shadow view and a point light needs six"));
            }
            let target = targets.lamp_layers.get(layer).ok_or_else(|| failure("no lamp shadow layer"))?;
            self.cast(scene, encoder, &lamp.shadow, target)?;
        }
        Ok(())
    }

    /// Draws the depth of the scene's casters seen through `views` into `target`, bent by the
    /// joints of their skins.
    fn cast(&self, scene: &Scene, encoder: &mut wgpu::CommandEncoder, views: &[Matrix], target: &wgpu::TextureView) -> Result<()> {
        let gpu = scene.gpu;
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("shadow"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: target,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        // A point light shares one layer across six square viewports in a 3 by 2 grid.
        let side = target.texture().width() / 3;
        for (face, view_proj) in views.iter().enumerate() {
            if views.len() == 6 {
                let (x, y) = (face as u32 % 3 * side, face as u32 / 3 * side);
                pass.set_scissor_rect(x, y, side, side);
                pass.set_viewport(x as f32, y as f32, side as f32, side as f32, 0.0, 1.0);
            }
            let uniform = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("cast"), contents: bytemuck::cast_slice(view_proj), usage: wgpu::BufferUsages::UNIFORM });
            let group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("cast"),
                layout: &gpu.layouts.cast,
                entries: &[wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: scene.palette.as_entire_binding() }],
            });
            pass.set_bind_group(0, &group, &[]);
            scene.draw(&mut pass, &scene.casters, None, |_, shader| shader.map_or(&self.pipeline, |s| &s.shadow.pipeline))?;
        }
        Ok(())
    }
}
