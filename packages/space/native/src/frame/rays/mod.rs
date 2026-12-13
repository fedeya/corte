//! Rays of sunlight, streaked from the sun across the picture.

use super::post::{Kit, Post};
use crate::gpu::COLOR;

pub(super) struct Rays {
    pipeline: wgpu::RenderPipeline,
}

impl Rays {
    pub(super) fn new(kit: &Kit) -> Self {
        Rays { pipeline: kit.pass("rays", include_str!("rays.wgsl"), "fs_rays", 2, COLOR) }
    }

    pub(super) fn run(&self, post: &Post, encoder: &mut wgpu::CommandEncoder, current: &mut usize) {
        post.flip(encoder, "rays", &self.pipeline, current, &[&post.targets.normal]);
    }
}
