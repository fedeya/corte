//! Depth of field: how far each tile's blur reaches, spread to its neighbours, then the blur.

use super::{CLEARED, Post};

pub(super) fn run(post: &Post, encoder: &mut wgpu::CommandEncoder, current: &mut usize) {
    let (passes, targets) = (&post.gpu.passes, post.targets);
    post.run(encoder, "tiles", &passes.tiles, &targets.tiles, &[&targets.depth_view, &targets.normal], CLEARED);
    post.run(encoder, "dilate", &passes.dilate, &targets.reach, &[&targets.tiles], CLEARED);
    post.flip(encoder, "focus", &passes.focus, current, &[&targets.depth_view, &targets.normal, &targets.reach]);
}
