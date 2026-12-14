//! The solid things, lit, into samples: their color, normals and depths.

use napi::bindgen_prelude::Result;

use super::scene::{Lit, Scene, Things, View};
use crate::targets::Targets;

pub(super) struct Solid {
    pipelines: Lit,
}

impl Solid {
    pub(super) fn new(things: &Things) -> Self {
        Solid { pipelines: things.lit(super::scene::Mode::Solid) }
    }

    /// Draws the scene's solid things seen through `view` into `targets`, with several samples a
    /// pixel when `many` is 1.
    pub(super) fn run(&self, scene: &Scene, view: &View, targets: &Targets, encoder: &mut wgpu::CommandEncoder, many: usize) -> Result<()> {
        let clear = |view, color| {
            Some(wgpu::RenderPassColorAttachment {
                view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(color), store: wgpu::StoreOp::Store },
            })
        };
        let timed = crate::frame::timing::slot();
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("solid"),
            // Empty rays have no surface in front of any pane. A zero distance is a valid
            // orthographic hit. Keeping this in depth frees the normal slot for the glass pass.
            color_attachments: &[
                clear(&targets.color, wgpu::Color::TRANSPARENT),
                clear(&targets.drawn_normal, wgpu::Color::TRANSPARENT),
                clear(&targets.drawn_depth, wgpu::Color { r: f64::from(f32::MAX), ..wgpu::Color::TRANSPARENT }),
            ],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &targets.depth,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::render),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_bind_group(0, &view.group, &[]);
        scene.draw(&mut pass, &scene.solids, Some(view), |batch, shader| {
            let pipelines = shader.map_or(&self.pipelines, |s| &s.solid);
            pipelines.get(many, batch.double_sided, batch.mirrored != view.mirrored)
        })
    }
}
