//! The clear things, back to front, over the image: sample by sample into `samples` and averaged
//! into it when there are several, or straight onto it.

use napi::bindgen_prelude::Result;

use super::scene::{Lit, Scene, Things, View};
use crate::targets::Targets;

pub(super) struct Clear {
    pipelines: Lit,
}

impl Clear {
    pub(super) fn new(things: &Things) -> Self {
        Clear { pipelines: things.lit(true) }
    }

    /// Draws the scene's clear things seen through `view` over the image `current` of `targets`.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn run(&self, scene: &Scene, view: &View, targets: &Targets, encoder: &mut wgpu::CommandEncoder, many: usize, samples: Option<&wgpu::TextureView>, current: usize) -> Result<()> {
        let (onto, resolve_target) = match samples {
            Some(samples) => (samples, Some(&targets.images[current])),
            None => (&targets.images[current], None),
        };
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("clear"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: onto,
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
        pass.set_bind_group(0, &view.group, &[]);
        scene.draw(&mut pass, view.clears.as_ref().unwrap_or(&scene.clears), Some(view), |batch, shader| {
            let pipelines = shader.map_or(&self.pipelines, |s| &s.clear);
            &pipelines[many][usize::from(batch.double_sided)][usize::from(batch.mirrored != view.mirrored)]
        })
    }
}
