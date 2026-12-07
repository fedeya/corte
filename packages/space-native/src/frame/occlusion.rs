//! Ambient occlusion: how much of the light from all round each pixel's neighbours hide, then smoothed.

use super::{CLEARED, Post};

pub(super) fn run(post: &Post, encoder: &mut wgpu::CommandEncoder) {
    let (passes, targets) = (&post.gpu.passes, post.targets);
    post.run(encoder, "occlusion", &passes.occlusion, &targets.occlusion_raw, &[&targets.depth_view, &targets.normal], CLEARED);
    post.run(encoder, "smooth", &passes.smooth, &targets.occlusion, &[&targets.depth_view, &targets.normal, &targets.occlusion_raw], CLEARED);
}
