//! Ambient occlusion: how much of the light from all round each pixel's neighbours hide, then smoothed.

use super::CLEARED;
use super::post::{Kit, Post};
use crate::gpu::SINGLE;

pub(super) struct Occlusion {
    occlusion: wgpu::RenderPipeline,
    smooth: wgpu::RenderPipeline,
}

impl Occlusion {
    pub(super) fn new(kit: &Kit) -> Self {
        Occlusion {
            occlusion: kit.pass("occlusion", include_str!("occlusion.wgsl"), "fs_occlusion", 2, SINGLE),
            smooth: kit.pass("smooth", include_str!("smooth.wgsl"), "fs_smooth", 3, SINGLE),
        }
    }

    pub(super) fn run(&self, post: &Post, encoder: &mut wgpu::CommandEncoder) {
        let targets = post.targets;
        post.run(encoder, "occlusion", &self.occlusion, &targets.occlusion_raw, &[&targets.depth_view, &targets.normal], CLEARED);
        post.run(encoder, "smooth", &self.smooth, &targets.occlusion, &[&targets.depth_view, &targets.normal, &targets.occlusion_raw], CLEARED);
    }
}
