//! The solid things, lit, into samples: their color, normals and depths.

use napi::bindgen_prelude::Result;

use super::{Batch, Scene};
use crate::targets::Targets;

pub(super) fn draw(scene: &Scene, encoder: &mut wgpu::CommandEncoder, targets: &Targets, frame_group: &wgpu::BindGroup, solids: &[Batch], instances: &wgpu::Buffer, many: usize) -> Result<()> {
    let gpu = scene.gpu;
    let clear = |view| {
        Some(wgpu::RenderPassColorAttachment {
            view,
            depth_slice: None,
            resolve_target: None,
            ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
        })
    };
    let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some("solid"),
        color_attachments: &[clear(&targets.color), clear(&targets.drawn_normal), clear(&targets.drawn_depth)],
        depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
            view: &targets.depth,
            depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Store }),
            stencil_ops: None,
        }),
        timestamp_writes: None,
        occlusion_query_set: None,
        multiview_mask: None,
    });
    pass.set_bind_group(0, frame_group, &[]);
    scene.draw(&mut pass, solids, instances, &|batch, mesh| Some(&gpu.solid[many][usize::from(mesh.double_sided)][usize::from(batch.mirrored)]))
}
