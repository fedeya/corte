//! Clear surfaces draw back to front. A transmitting surface samples a snapshot
//! of everything already drawn by this camera, never its own attachment. One filled with a
//! volume is measured first: how much of it each pixel sees through (`fs_inside`).

use napi::bindgen_prelude::Result;

use super::scene::{Batch, Instances, Lit, Mode, Pane, Scene, Things, View};
use crate::failure;
use crate::gpu::INSIDE;
use crate::targets::Targets;

pub(super) struct Clear {
    pipelines: Lit,
    transmission: Lit,
    inside: Pane,
}

impl Clear {
    pub(super) fn new(things: &Things) -> Self {
        Clear { pipelines: things.lit(Mode::Blend), transmission: things.lit(Mode::Transmission), inside: things.pane(Mode::Inside) }
    }

    /// Adds up `pane`'s faces into `inside`: for each pixel, the depths of those turned away from
    /// the camera less those toward it, each no deeper than what's solid there, and how many more
    /// face the camera than away. A closed volume's count comes to none and its depths to how much
    /// of it the pixel sees through, however many pieces it's in; an open surface's, to one more
    /// toward the camera, which ends at what's solid behind it, or nowhere.
    #[allow(clippy::too_many_arguments)]
    fn measure(&self, scene: &Scene, view: &View, encoder: &mut wgpu::CommandEncoder, instances: &Instances, pane: &[Batch], group: &wgpu::BindGroup, inside: &wgpu::TextureView) -> Result<()> {
        let timed = crate::frame::timing::slot();
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("volume inside"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: inside,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::render),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_bind_group(0, group, &[]);
        scene.draw_batches(&mut pass, instances, pane, Some(view), |batch, shader| {
            let pipelines = shader.and_then(|s| s.inside.as_ref()).unwrap_or(&self.inside);
            pipelines.get(batch.double_sided, batch.mirrored != view.mirrored)
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn run(&self, scene: &Scene, view: &View, targets: &Targets, encoder: &mut wgpu::CommandEncoder, many: usize, samples: Option<&wgpu::TextureView>, current: usize) -> Result<()> {
        let image = &targets.images[current];
        let behind = &targets.images[1 - current];
        let instances = view.clears.as_ref().unwrap_or(&scene.clears);
        let batches = &instances.batches;
        // Clear surfaces use no ambient occlusion. Share its texture slot with
        // the volume, leaving the same number of material inputs on every GPU.
        let fog = (scene.world.scatters() && batches.iter().any(|batch| view.sees(batch)))
            .then(|| scene.gpu.passes.scatter.volume(scene, view, targets, encoder));
        let clear = fog.map(|atlas| scene.frame_group(&view.frame, targets, None, Some(atlas)));
        let mut coverage = super::timing::counting().then(|| super::coverage::Coverage::new(&scene.gpu.device, targets.size));
        let mut glass = None;
        let mut measuring = None;
        // Where each pane filled with a volume is measured, made the first time a frame draws one.
        let inside = if batches.iter().any(|batch| batch.volume && view.sees(batch)) {
            if !scene.gpu.blends_floats {
                return Err(failure(format!(
                    "The GPU {} can't add up 32-bit floats as it blends, which a material's volume needs to measure how much of it each pixel sees through. Draw on another GPU, or leave the volume out",
                    scene.gpu.adapter
                )));
            }
            Some(targets.inside.get_or_init(|| {
                scene.gpu.device.create_texture(&wgpu::TextureDescriptor {
                    label: Some("volume inside"),
                    size: wgpu::Extent3d { width: targets.size.width, height: targets.size.height, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: INSIDE,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                }).create_view(&Default::default())
            }))
        } else {
            None
        };
        let mut first = 0;
        // Stop before every pane. With MSAA the first pass also resolves the
        // composite if the very first surface is glass.
        for end in batches.iter().enumerate().filter_map(|(i, b)| (b.transmits && view.sees(b)).then_some(i)).chain([batches.len()]) {
            if first == end && samples.is_none() {
                continue;
            }
            let pane = first < end && batches[first].transmits && view.sees(&batches[first]);
            if pane {
                encoder.copy_texture_to_texture(image.texture().as_image_copy(), behind.texture().as_image_copy(), image.texture().size());
                if let (true, Some(inside)) = (batches[first].volume, inside) {
                    let group = measuring.get_or_insert_with(|| scene.glass_group(&view.frame, targets, Some((behind, fog.unwrap_or(&targets.normal))), None, None));
                    self.measure(scene, view, encoder, instances, &batches[first..first + 1], group, inside)?;
                }
            }
            let timed = crate::frame::timing::slot();
            let color = wgpu::RenderPassColorAttachment {
                view: samples.unwrap_or(image),
                depth_slice: None,
                resolve_target: samples.map(|_| image),
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
            };
            let attachments = [Some(color), coverage.as_mut().map(super::coverage::Coverage::attachment)];
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("clear"),
                color_attachments: &attachments[..if attachments[1].is_some() { 2 } else { 1 }],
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
                let group = glass.get_or_insert_with(|| scene.glass_group(&view.frame, targets, Some((behind, fog.unwrap_or(&targets.normal))), inside, None));
                pass.set_bind_group(0, &*group, &[]);
                scene.draw_batches(&mut pass, instances, &batches[first..first+1], Some(view), |batch, shader| {
                    let pipelines = shader.and_then(|s| s.transmission.as_ref()).unwrap_or(&self.transmission);
                    pipelines.get(many, batch.double_sided, batch.mirrored != view.mirrored)
                })?;
                first += 1;
            }
            if first < end {
                pass.set_bind_group(0, clear.as_ref().unwrap_or(&view.group), &[]);
                scene.draw_batches(&mut pass, instances, &batches[first..end], Some(view), |batch, shader| {
                    let pipelines = shader.map_or(&self.pipelines, |s| &s.clear);
                    pipelines.get(many, batch.double_sided, batch.mirrored != view.mirrored)
                })?;
            }
            first = end;
        }
        if let Some(coverage) = coverage { coverage.copy(scene.gpu, encoder); }
        Ok(())
    }
}
