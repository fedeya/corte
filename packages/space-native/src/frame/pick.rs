//! With several samples a pixel: a normal and a depth a pixel, picked from its samples, for the
//! passes that read their neighbours.

use super::{CLEARED, Post};

pub(super) fn run(post: &Post, encoder: &mut wgpu::CommandEncoder) {
    let (gpu, targets) = (post.gpu, post.targets);
    let samples = [&targets.drawn_depth, &targets.drawn_normal];
    post.run_in(encoder, "pick normal", &gpu.passes.pick_normal, &gpu.pick_layout, &targets.normal, &samples, CLEARED, false);
    post.run_in(encoder, "pick depth", &gpu.passes.pick_depth, &gpu.pick_layout, &targets.depth_view, &samples, CLEARED, false);
}
