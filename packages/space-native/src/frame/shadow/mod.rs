//! Shadow maps: the depth of what casts shadows, seen from the sun and from each spot that casts
//! them.

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use super::scene::{SKIN, Scene, buffers};
use super::uniform;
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
        Self::with_source(device, layouts, source(), &layouts.material)
    }

    pub(super) fn with_source(device: &wgpu::Device, layouts: &Layouts, source: String, material: &wgpu::BindGroupLayout) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("shadow"), source: wgpu::ShaderSource::Wgsl(source.into()) });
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
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs_shadow"), compilation_options: Default::default(), buffers: &buffers(&vertex, &instance) },
            primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleList, cull_mode: None, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("fs_shadow"), compilation_options: Default::default(), targets: &[] }),
            multiview_mask: None,
            cache: None,
        });
        Shadow { pipeline }
    }

    /// Casts the scene's shadow maps into `targets`: the sun's, and each shadowed spot's in its layer.
    pub(super) fn run(&self, scene: &Scene, encoder: &mut wgpu::CommandEncoder, targets: &Targets) -> Result<()> {
        if let Some(shadow) = scene.world.shadow.as_ref() {
            self.cast(scene, encoder, &shadow.view_proj, &targets.sun)?;
        }
        for (layer, matrix) in uniform::shadowed_spots(scene.world).iter().enumerate() {
            let target = targets.spot_layers.get(layer).ok_or_else(|| failure("no spot shadow layer"))?;
            self.cast(scene, encoder, matrix, target)?;
        }
        Ok(())
    }

    /// Draws the depth of the scene's casters seen through `view_proj` into `target`, bent by the
    /// joints of their skins.
    fn cast(&self, scene: &Scene, encoder: &mut wgpu::CommandEncoder, view_proj: &Matrix, target: &wgpu::TextureView) -> Result<()> {
        let gpu = scene.gpu;
        let uniform = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("cast"), contents: bytemuck::cast_slice(view_proj), usage: wgpu::BufferUsages::UNIFORM });
        let group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("cast"),
            layout: &gpu.layouts.cast,
            entries: &[wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: scene.palette.as_entire_binding() }],
        });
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
        pass.set_bind_group(0, &group, &[]);
        scene.draw(&mut pass, &scene.casters, |_, shader| shader.map_or(&self.pipeline, |s| &s.shadow.pipeline))
    }
}
