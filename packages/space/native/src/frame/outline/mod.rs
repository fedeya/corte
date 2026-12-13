//! Outlines, where depths or normals part.

use super::post::{EDGE, Kit, Post};
use crate::gpu::COLOR;

pub(super) struct Outline {
    pipeline: wgpu::RenderPipeline,
}

impl Outline {
    pub(super) fn new(kit: &Kit) -> Self {
        let source = format!("{EDGE}\n{}", include_str!("outline.wgsl"));
        Outline { pipeline: kit.pass("outline", &source, "fs_outline", 3, COLOR) }
    }

    pub(super) fn run(&self, post: &Post, encoder: &mut wgpu::CommandEncoder, current: &mut usize) {
        let targets = post.targets;
        post.flip(encoder, "outline", &self.pipeline, current, &[&targets.depth_view, &targets.normal]);
    }
}
