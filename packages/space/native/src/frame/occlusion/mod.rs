//! Ambient occlusion: how much of the light from all round reaches each pixel's surface, for the
//! solid things to be lit with. It's found before they're lit, over a frame wider than the picture:
//! the nearest surfaces and where the things they belong to end, then rays from each surface out to
//! the radius, blocked where they go into a thing, from a pixel in each two by two; then smoothed
//! to every pixel across what's the same surface.

use napi::bindgen_prelude::Result;

use super::CLEARED;
use super::post::{Kit, Post};
use super::scene::{Layers, Scene, Things, View};
use crate::failure;
use crate::gpu::SINGLE;
use crate::targets::Targets;

pub(super) struct Occlusion {
    layers: Layers,
    occlusion: wgpu::RenderPipeline,
    smooth: wgpu::RenderPipeline,
}

impl Occlusion {
    pub(super) fn new(kit: &Kit, things: &Things) -> Self {
        Occlusion {
            layers: things.layers(),
            occlusion: kit.pass("occlusion", include_str!("occlusion.wgsl"), "fs_occlusion", 2, SINGLE),
            smooth: kit.pass("smooth", include_str!("smooth.wgsl"), "fs_smooth", 3, SINGLE),
        }
    }

    /// How open each pixel of `view` is, into `targets.occlusion`, for the solid things drawn next.
    pub(super) fn run(&self, scene: &Scene, view: &View, targets: &Targets, encoder: &mut wgpu::CommandEncoder) -> Result<()> {
        let gpu = scene.gpu;
        let layers = targets.layers.as_ref().ok_or_else(|| failure("occlusion drawn on targets made without its layers"))?;
        let wide = scene.widened(view, layers.margin, targets);
        let attachment = |view, load| {
            Some(wgpu::RenderPassColorAttachment { view, depth_slice: None, resolve_target: None, ops: wgpu::Operations { load, store: wgpu::StoreOp::Store } })
        };
        // Where nothing is drawn, the nearest surface is infinitely far and nothing ends behind it.
        let empty = wgpu::LoadOp::Clear(wgpu::Color { r: f64::from(f32::MAX), g: 0.0, b: 0.0, a: 0.0 });
        let depth = || {
            Some(wgpu::RenderPassDepthStencilAttachment {
                view: &layers.depth,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Discard }),
                stencil_ops: None,
            })
        };
        let mirrored = |batch: &super::scene::Batch| batch.mirrored != wide.mirrored;
        {
            let timed = crate::frame::timing::slot();
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("occlusion front"),
                color_attachments: &[attachment(&layers.normal, CLEARED), attachment(&layers.depths, empty)],
                depth_stencil_attachment: depth(),
                timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::render),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(0, &wide.group, &[]);
            scene.draw(&mut pass, &scene.solids, Some(&wide), |batch, shader| {
                let layers = shader.map_or(&self.layers, |s| &s.layers);
                layers.front(batch.double_sided, mirrored(batch))
            })?;
        }
        {
            // A thing drawn on both sides has no inside to end: what's behind it is taken as solid.
            let timed = crate::frame::timing::slot();
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("occlusion back"),
                color_attachments: &[attachment(&layers.depths, wgpu::LoadOp::Load)],
                depth_stencil_attachment: depth(),
                timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::render),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(0, &wide.group, &[]);
            let one_sided = scene.solids.batches.iter().filter(|batch| !batch.double_sided);
            scene.draw_batches(&mut pass, &scene.solids, one_sided, Some(&wide), |batch, shader| {
                let layers = shader.map_or(&self.layers, |s| &s.layers);
                layers.back(mirrored(batch))
            })?;
        }
        let post = Post { gpu, targets, frame: &wide.frame, sky: &scene.sky.group };
        post.run(encoder, "occlusion", &self.occlusion, &layers.raw, &[&layers.depths, &layers.normal], CLEARED);
        post.run(encoder, "smooth", &self.smooth, &targets.occlusion, &[&layers.depths, &layers.normal, &layers.raw], CLEARED);
        Ok(())
    }
}
