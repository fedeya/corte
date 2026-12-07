//! The composite: the solid things' color with occlusion and fog, the sky or the background where
//! nothing covers, into the first image.

use super::CLEARED;
use super::post::{EDGE, Kit, Post};
use crate::gpu::{COLOR, MSAA};

pub(super) struct Composite {
    /// A pixel at a time, from one sample a pixel.
    one: wgpu::RenderPipeline,
    /// A pixel at a time, from its samples, read sample by sample by `many_layout`.
    many: wgpu::RenderPipeline,
    many_layout: wgpu::BindGroupLayout,
    /// Each sample apart, outlined, read and drawn sample by sample by `samples_layout`.
    samples: wgpu::RenderPipeline,
    samples_layout: wgpu::BindGroupLayout,
}

impl Composite {
    pub(super) fn new(kit: &Kit) -> Self {
        let composited = include_str!("composite.wgsl");
        let one = format!("{composited}\n{}", include_str!("one.wgsl"));
        let many = format!("{composited}\n{}", include_str!("many.wgsl"));
        let samples = format!("{composited}\n{EDGE}\n{}", include_str!("samples.wgsl"));
        let many_layout = kit.layout(&[true, true, true, false]);
        let samples_layout = kit.layout(&[true, true, true, false, false, false]);
        Composite {
            one: kit.pipeline("composite", &one, "fs_composite", &kit.layouts.post[4], COLOR, None, 1, true),
            many: kit.pipeline("composite", &many, "fs_composite", &many_layout, COLOR, None, 1, true),
            samples: kit.pipeline("composite samples", &samples, "fs_composite_sample", &samples_layout, COLOR, None, MSAA, true),
            many_layout,
            samples_layout,
        }
    }

    /// A pixel at a time, from its samples when there are several (`many` 1).
    pub(super) fn run(&self, post: &Post, encoder: &mut wgpu::CommandEncoder, many: usize) {
        let targets = post.targets;
        let (pipeline, layout) = if many == 1 { (&self.many, &self.many_layout) } else { (&self.one, &post.gpu.layouts.post[4]) };
        let textures = [&targets.color, &targets.drawn_depth, &targets.drawn_normal, &targets.occlusion];
        post.run_in(encoder, "composite", pipeline, layout, &targets.images[0], &textures, CLEARED, true);
    }

    /// Each sample apart, outlined, into `samples`, for clear things to be drawn over sample by sample.
    pub(super) fn run_samples(&self, post: &Post, encoder: &mut wgpu::CommandEncoder, samples: &wgpu::TextureView) {
        let targets = post.targets;
        let textures = [&targets.color, &targets.drawn_depth, &targets.drawn_normal, &targets.occlusion, &targets.depth_view, &targets.normal];
        post.run_in(encoder, "composite samples", &self.samples, &self.samples_layout, samples, &textures, CLEARED, true);
    }
}
