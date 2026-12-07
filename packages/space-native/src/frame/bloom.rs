//! Bloom: what's brighter than the threshold, at a quarter of the size, blurred across and down
//! into the glow the resolve adds.

use super::{CLEARED, Post};

pub(super) fn run(post: &Post, encoder: &mut wgpu::CommandEncoder, current: usize) {
    let (passes, targets) = (&post.gpu.passes, post.targets);
    post.run(encoder, "bright", &passes.bright, &targets.glow[0], &[&targets.images[current]], CLEARED);
    post.run(encoder, "across", &passes.across, &targets.glow[1], &[&targets.glow[0]], CLEARED);
    post.run(encoder, "down", &passes.down, &targets.glow[0], &[&targets.glow[1]], CLEARED);
}
