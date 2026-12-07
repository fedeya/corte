//! The clear things, back to front, over the image: sample by sample into `samples` and averaged
//! into it when there are several, or straight onto it.

use napi::bindgen_prelude::Result;

use super::{Batch, Scene};
use crate::targets::Targets;

#[allow(clippy::too_many_arguments)]
pub(super) fn draw(scene: &Scene, encoder: &mut wgpu::CommandEncoder, targets: &Targets, frame_group: &wgpu::BindGroup, clears: &[Batch], instances: &wgpu::Buffer, many: usize, samples: Option<&wgpu::TextureView>, current: usize) -> Result<()> {
    let gpu = scene.gpu;
    let (view, resolve_target) = match samples {
        Some(samples) => (samples, Some(&targets.images[current])),
        None => (&targets.images[current], None),
    };
    let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some("clear"),
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view,
            depth_slice: None,
            resolve_target,
            ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
        })],
        depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
            view: &targets.depth,
            depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
            stencil_ops: None,
        }),
        timestamp_writes: None,
        occlusion_query_set: None,
        multiview_mask: None,
    });
    pass.set_bind_group(0, frame_group, &[]);
    scene.draw(&mut pass, clears, instances, &|batch, mesh| Some(&gpu.clear[many][usize::from(mesh.double_sided)][usize::from(batch.mirrored)]))
}
