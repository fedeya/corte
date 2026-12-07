//! A shadow map: the depth of what casts shadows, seen from the sun or a spot.

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use super::{Batch, Scene};
use crate::world::Matrix;

fn depth_pass<'a>(encoder: &'a mut wgpu::CommandEncoder, label: &str, target: &'a wgpu::TextureView) -> wgpu::RenderPass<'a> {
    encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some(label),
        color_attachments: &[],
        depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
            view: target,
            depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }),
            stencil_ops: None,
        }),
        timestamp_writes: None,
        occlusion_query_set: None,
        multiview_mask: None,
    })
}

/// Draws the depth of `casters` seen through `view_proj` into `target`, bent by the joints in `palette`.
pub(super) fn cast(scene: &Scene, encoder: &mut wgpu::CommandEncoder, palette: &wgpu::Buffer, casters: &[Batch], instances: &wgpu::Buffer, view_proj: &Matrix, target: &wgpu::TextureView) -> Result<()> {
    let gpu = scene.gpu;
    let uniform = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("cast"),
        contents: bytemuck::cast_slice(view_proj),
        usage: wgpu::BufferUsages::UNIFORM,
    });
    let group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("cast"),
        layout: &gpu.cast_layout,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: palette.as_entire_binding() },
        ],
    });
    let mut pass = depth_pass(encoder, "shadow", target);
    pass.set_pipeline(&gpu.shadow);
    pass.set_bind_group(0, &group, &[]);
    scene.draw(&mut pass, casters, instances, &|_, _| None)
}
