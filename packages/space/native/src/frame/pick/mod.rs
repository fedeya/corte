//! With several samples a pixel: a normal and a depth a pixel, picked from its samples, for the
//! passes that read their neighbours.

use super::CLEARED;
use super::post::{Kit, Post};
use crate::gpu::{DEPTH_VIEW, NORMAL};

pub(super) struct Pick {
    /// The samples' depths and normals, read sample by sample.
    layout: wgpu::BindGroupLayout,
    normal: wgpu::RenderPipeline,
    both: wgpu::RenderPipeline,
}

impl Pick {
    pub(super) fn new(kit: &Kit) -> Self {
        let layout = kit.layout(&[true, true]);
        let source = include_str!("pick.wgsl");
        Pick {
            normal: kit.pipeline("pick normal", source, "fs_pick_normal", &layout, [NORMAL], None, 1, false),
            both: kit.pipeline("pick normal and depth", source, "fs_pick_both", &layout, [NORMAL, DEPTH_VIEW], None, 1, false),
            layout,
        }
    }

    pub(super) fn run(&self, post: &Post, encoder: &mut wgpu::CommandEncoder, depth: bool) {
        let targets = post.targets;
        let samples = [&targets.drawn_depth, &targets.drawn_normal];
        if depth {
            post.run_in(encoder, "pick normal and depth", &self.both, &self.layout, [&targets.normal, &targets.depth_view], &samples, CLEARED, false);
        } else {
            post.run_in(encoder, "pick normal", &self.normal, &self.layout, [&targets.normal], &samples, CLEARED, false);
        }
    }
}
