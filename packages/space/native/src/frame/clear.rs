//! Clear surfaces draw back to front. A transmitting surface samples a snapshot
//! of everything already drawn by this camera, never its own attachment.

use napi::bindgen_prelude::Result;

use super::scene::{Lit, Mode, Pane, Scene, Things, View};
use crate::targets::Targets;

pub(super) struct Clear {
    pipelines: Lit,
    transmission: Lit,
    fog: Pane,
}

impl Clear {
    pub(super) fn new(things: &Things) -> Self {
        Clear { pipelines: things.lit(Mode::Blend), transmission: things.lit(Mode::Transmission), fog: things.pane(Mode::Pane) }
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn run(&self, scene: &Scene, view: &View, targets: &Targets, encoder: &mut wgpu::CommandEncoder, many: usize, samples: Option<&wgpu::TextureView>, current: usize) -> Result<()> {
        let image = &targets.images[current];
        let behind = &targets.images[1 - current];
        let instances = view.clears.as_ref().unwrap_or(&scene.clears);
        let batches = &instances.batches;
        // The half-resolution scatter pass has already added its light to the image.
        // Reuse its storage for one pane at a time, without another texture or binding.
        let fog = targets.scattered.as_ref().filter(|_| scene.world.scatters());
        let mut glass = None;
        let mut first = 0;
        // Stop before every pane. With MSAA the first pass also resolves the
        // composite if the very first surface is glass.
        for end in batches.iter().enumerate().filter_map(|(i, b)| (b.transmits && view.sees(b)).then_some(i)).chain([batches.len()]) {
            if first == end && samples.is_none() {
                continue;
            }
            let pane = first < end && batches[first].transmits && view.sees(&batches[first]);
            if pane {
                if let Some(cache) = fog.filter(|_| batches[first].may_blur) {
                    let mut pass = super::pass(encoder, "pane fog", cache, super::CLEARED);
                    pass.set_bind_group(0, &view.group, &[]);
                    scene.draw_batches(&mut pass, instances, &batches[first..first+1], Some(view), |batch, shader| {
                        let pipelines = shader.map_or(&self.fog, |s| &s.pane);
                        pipelines.get(batch.double_sided, batch.mirrored != view.mirrored)
                    })?;
                }
                encoder.copy_texture_to_texture(image.texture().as_image_copy(), behind.texture().as_image_copy(), image.texture().size());
            }
            let timed = crate::frame::timing::slot();
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("clear"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: samples.unwrap_or(image),
                    depth_slice: None,
                    resolve_target: samples.map(|_| image),
                    ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &targets.depth,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                    stencil_ops: None,
                }),
                timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::render),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            if pane {
                let group = glass.get_or_insert_with(|| scene.frame_group(&view.frame, targets, Some((behind, fog.unwrap_or(&targets.normal)))));
                pass.set_bind_group(0, &*group, &[]);
                scene.draw_batches(&mut pass, instances, &batches[first..first+1], Some(view), |batch, shader| {
                    let pipelines = shader.and_then(|s| s.transmission.as_ref()).unwrap_or(&self.transmission);
                    pipelines.get(many, batch.double_sided, batch.mirrored != view.mirrored)
                })?;
                first += 1;
            }
            if first < end {
                pass.set_bind_group(0, &view.group, &[]);
                scene.draw_batches(&mut pass, instances, &batches[first..end], Some(view), |batch, shader| {
                    let pipelines = shader.map_or(&self.pipelines, |s| &s.clear);
                    pipelines.get(many, batch.double_sided, batch.mirrored != view.mirrored)
                })?;
            }
            first = end;
        }
        Ok(())
    }
}
