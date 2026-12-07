//! Outlines, where depths or normals part.

use super::Post;

pub(super) fn run(post: &Post, encoder: &mut wgpu::CommandEncoder, current: &mut usize) {
    let targets = post.targets;
    post.flip(encoder, "outline", &post.gpu.passes.outline, current, &[&targets.depth_view, &targets.normal]);
}
