//! Shadow maps: the depth of what casts shadows, seen from the sun and from each lamp that casts
//! them.

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use super::program::Sources;
use super::scene::{Instances, SKIN, Scene, buffers};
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

impl crate::world::LampShadow {
    // Fit small point maps together, split large ones instead of allocating a 12K texture.
    pub(super) fn preferred_side(&self) -> u32 {
        if self.views.len() == 6 && self.size <= 2048 / 3 { self.size * 3 } else { self.size }
    }

    pub(super) fn columns(&self, side: u32) -> u32 {
        (side / self.size.max(1)).clamp(1, 3)
    }

    pub(super) fn layers(&self, side: u32) -> u32 {
        (self.views.len() as u32).div_ceil(self.columns(side).pow(2))
    }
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

    /// Render the same packing that the lamp uniforms describe, one pass per layer.
    pub(super) fn run(&self, scene: &Scene, encoder: &mut wgpu::CommandEncoder, targets: &Targets) -> Result<()> {
        if let Some(shadow) = scene.world.shadow.as_ref() {
            self.cast(scene, &scene.casters, encoder, std::slice::from_ref(&shadow.view_proj), &targets.sun, (shadow.size, 1))?;
        }
        let mut layers = targets.lamp_layers.iter();
        for lamp in &scene.world.lights {
            let Some(map) = lamp.shadow.as_ref() else { continue };
            if map.size == 0 || map.views.len() != if lamp.spot { 1 } else { 6 } {
                return Err(failure("a spot needs one shadow view and a point light needs six, all with positive resolution"));
            }
            let columns = map.columns(targets.size.lamp_size);
            for views in map.views.chunks(columns.pow(2) as usize) {
                let target = layers.next().ok_or_else(|| failure("no lamp shadow layer"))?;
                self.cast(scene, &scene.casters, encoder, views, target, (map.size, columns))?;
            }
        }
        if let Some(casters) = &scene.panel_casters {
            let columns = targets.size.lamp_size / super::area::SIDE;
            for views in scene.panel_views.chunks(columns.pow(2) as usize) {
                let target = layers.next().ok_or_else(|| failure("no panel shadow layer"))?;
                self.cast(scene, casters, encoder, views, target, (super::area::SIDE, columns))?;
            }
        }
        Ok(())
    }

    /// Draws the depth of the scene's casters seen through `views` into `target`, bent by the
    /// joints of their skins.
    fn cast(&self, scene: &Scene, casters: &Instances, encoder: &mut wgpu::CommandEncoder, views: &[Matrix], target: &wgpu::TextureView, (side, columns): (u32, u32)) -> Result<()> {
        let gpu = scene.gpu;
        let timed = crate::frame::timing::slot();
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("shadow"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: target,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::render),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        for (face, view_proj) in views.iter().enumerate() {
            let (x, y) = (face as u32 % columns * side, face as u32 / columns * side);
            pass.set_scissor_rect(x, y, side, side);
            pass.set_viewport(x as f32, y as f32, side as f32, side as f32, 0.0, 1.0);
            let uniform = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("cast"), contents: bytemuck::cast_slice(view_proj), usage: wgpu::BufferUsages::UNIFORM });
            let group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("cast"),
                layout: &gpu.layouts.cast,
                entries: &[wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: scene.palette.as_entire_binding() }],
            });
            pass.set_bind_group(0, &group, &[]);
            scene.draw(&mut pass, casters, None, |_, shader| shader.map_or(&self.pipeline, |s| &s.shadow.pipeline))?;
        }
        Ok(())
    }
}
