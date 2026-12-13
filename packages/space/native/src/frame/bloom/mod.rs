//! Bloom: what's brighter than the threshold, at a quarter of the size, blurred across and down
//! into the glow the resolve adds.

use super::CLEARED;
use super::post::{Kit, Post};
use crate::gpu::COLOR;

pub(super) struct Bloom {
    bright: wgpu::RenderPipeline,
    across: wgpu::RenderPipeline,
    down: wgpu::RenderPipeline,
}

impl Bloom {
    pub(super) fn new(kit: &Kit) -> Self {
        let blur = include_str!("blur.wgsl");
        Bloom {
            bright: kit.pass("bright", include_str!("bright.wgsl"), "fs_bright", 1, COLOR),
            across: kit.pass("across", blur, "fs_across", 1, COLOR),
            down: kit.pass("down", blur, "fs_down", 1, COLOR),
        }
    }

    pub(super) fn run(&self, post: &Post, encoder: &mut wgpu::CommandEncoder, current: usize) {
        let targets = post.targets;
        post.run(encoder, "bright", &self.bright, &targets.glow[0], &[&targets.images[current]], CLEARED);
        post.run(encoder, "across", &self.across, &targets.glow[1], &[&targets.glow[0]], CLEARED);
        post.run(encoder, "down", &self.down, &targets.glow[0], &[&targets.glow[1]], CLEARED);
    }
}
