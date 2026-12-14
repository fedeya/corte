//! The image and its glow, weighed as one exposure of the frame's and added to the picture: the
//! first exposure clears it.

use super::CLEARED;
use super::post::{Kit, Post};
use crate::gpu::COLOR;

/// Adds what's drawn to what's there.
const ADD: wgpu::BlendState = wgpu::BlendState {
    color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
    alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
};

pub(super) struct Resolve {
    pipeline: wgpu::RenderPipeline,
}

impl Resolve {
    pub(super) fn new(kit: &Kit) -> Self {
        Resolve { pipeline: kit.pipeline("resolve", include_str!("resolve.wgsl"), "fs_resolve", &kit.layouts.post[2], [COLOR], Some(ADD), 1, false) }
    }

    pub(super) fn run(&self, post: &Post, encoder: &mut wgpu::CommandEncoder, current: usize, first: bool) {
        let targets = post.targets;
        let load = if first { CLEARED } else { wgpu::LoadOp::Load };
        post.run(encoder, "resolve", &self.pipeline, &targets.picture, &[&targets.images[current], &targets.glow[0]], load);
    }
}
