//! Rays of sunlight, streaked from the sun across the picture.

use super::Post;

pub(super) fn run(post: &Post, encoder: &mut wgpu::CommandEncoder, current: &mut usize) {
    post.flip(encoder, "rays", &post.gpu.passes.rays, current, &[&post.targets.normal]);
}
