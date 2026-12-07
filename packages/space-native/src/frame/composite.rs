//! The composite: the solid things' color with occlusion and fog, the sky or the background where
//! nothing covers, into the first image.

use super::{CLEARED, Post};

/// A pixel at a time, from its samples when there are several (`many` 1).
pub(super) fn run(post: &Post, encoder: &mut wgpu::CommandEncoder, many: usize) {
    let (gpu, targets) = (post.gpu, post.targets);
    let layout = if many == 1 { &gpu.composite_many_layout } else { &gpu.post_layouts[4] };
    post.run_in(
        encoder,
        "composite",
        &gpu.passes.composite[many],
        layout,
        &targets.images[0],
        &[&targets.color, &targets.drawn_depth, &targets.drawn_normal, &targets.occlusion],
        CLEARED,
        true,
    );
}

/// Each sample apart, outlined, into `samples`, for clear things to be drawn over sample by sample.
pub(super) fn run_samples(post: &Post, encoder: &mut wgpu::CommandEncoder, samples: &wgpu::TextureView) {
    let (gpu, targets) = (post.gpu, post.targets);
    post.run_in(
        encoder,
        "composite samples",
        &gpu.passes.composite_samples,
        &gpu.composite_samples_layout,
        samples,
        &[&targets.color, &targets.drawn_depth, &targets.drawn_normal, &targets.occlusion, &targets.depth_view, &targets.normal],
        CLEARED,
        true,
    );
}
