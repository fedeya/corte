//! The image and its glow, weighed as one exposure of the frame's and added to the picture: the
//! first exposure clears it.

use super::{CLEARED, Post};

pub(super) fn run(post: &Post, encoder: &mut wgpu::CommandEncoder, current: usize, first: bool) {
    let targets = post.targets;
    let load = if first { CLEARED } else { wgpu::LoadOp::Load };
    post.run(encoder, "resolve", &post.gpu.passes.resolve, &targets.picture, &[&targets.images[current], &targets.glow[0]], load);
}
