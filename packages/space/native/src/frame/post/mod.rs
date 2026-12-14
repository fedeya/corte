//! What the passes over the whole picture share: how their pipelines are made, a triangle over the
//! target with the code every one starts with, and how they're run.

use super::{CLEARED, pass_into};
use crate::gpu::{Gpu, Layouts, common, sampled_layout};
use crate::targets::Targets;

/// Where depths or normals part, as the outline and the composite of samples find it.
pub(super) const EDGE: &str = include_str!("edge.wgsl");

/// What a pass over the whole picture's pipelines are made with.
pub(super) struct Kit<'a> {
    pub(super) device: &'a wgpu::Device,
    pub(super) layouts: &'a Layouts,
    /// What every pass shares, the sky's functions bound after a pass's textures, and the triangle.
    common: String,
    prelude: &'static str,
}

impl<'a> Kit<'a> {
    pub(super) fn new(device: &'a wgpu::Device, layouts: &'a Layouts) -> Self {
        Kit { device, layouts, common: common(1, 0), prelude: include_str!("post.wgsl") }
    }

    /// A layout of the frame's uniform and textures read whole, or sample by sample where `multisampled`.
    pub(super) fn layout(&self, multisampled: &[bool]) -> wgpu::BindGroupLayout {
        sampled_layout(self.device, multisampled)
    }

    /// The pipeline of `entry_point` in `source`, reading the textures `textures` binds and the sky
    /// after them when `sky`, drawing `samples` a pixel in each of `formats`, blended by `blend`.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn pipeline<const N: usize>(&self, name: &str, source: &str, entry_point: &str, textures: &wgpu::BindGroupLayout, formats: [wgpu::TextureFormat; N], blend: Option<wgpu::BlendState>, samples: u32, sky: bool) -> wgpu::RenderPipeline {
        let groups = [Some(textures), Some(&self.layouts.sky)];
        let targets = formats.map(|format| Some(wgpu::ColorTargetState { format, blend, write_mask: wgpu::ColorWrites::ALL }));
        self.build(name, &format!("{}\n{}\n{source}", self.common, self.prelude), entry_point, if sky { &groups } else { &groups[..1] }, &targets, samples)
    }

    pub(super) fn film(&self, name: &str, source: &str, inputs: &wgpu::BindGroupLayout) -> wgpu::RenderPipeline {
        self.build(name, source, "fs_film", &[Some(&self.layouts.film), Some(inputs)], &[Some(crate::gpu::COLOR.into())], 1)
    }

    fn build(&self, name: &str, source: &str, entry_point: &str, groups: &[Option<&wgpu::BindGroupLayout>], targets: &[Option<wgpu::ColorTargetState>], samples: u32) -> wgpu::RenderPipeline {
        let device = self.device;
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(name), source: wgpu::ShaderSource::Wgsl(source.into()) });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some(name),
            bind_group_layouts: groups,
            immediate_size: 0,
        });
        device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(name),
            layout: Some(&layout),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs_full"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState { count: samples, ..Default::default() },
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some(entry_point),
                compilation_options: Default::default(),
                targets,
            }),
            multiview_mask: None,
            cache: None,
        })
    }

    /// The pipeline of `entry_point` in `source`, reading `textures` textures whole into `format`.
    pub(super) fn pass(&self, name: &str, source: &str, entry_point: &str, textures: usize, format: wgpu::TextureFormat) -> wgpu::RenderPipeline {
        self.pipeline(name, source, entry_point, &self.layouts.post[textures], [format], None, 1, false)
    }
}

/// What a pass over the whole picture runs with: the targets, the view's uniform, and the sky a
/// composite draws where nothing covers.
pub(super) struct Post<'a> {
    pub(super) gpu: &'static Gpu,
    pub(super) targets: &'a Targets,
    pub(super) frame: &'a wgpu::Buffer,
    pub(super) sky: &'a wgpu::BindGroup,
}

impl Post<'_> {
    /// Draws `pipeline` over `targets`, reading the frame's uniform and `textures` bound by `layout`,
    /// and the sky when `sky`.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn run_in<const N: usize>(&self, encoder: &mut wgpu::CommandEncoder, label: &str, pipeline: &wgpu::RenderPipeline, layout: &wgpu::BindGroupLayout, targets: [&wgpu::TextureView; N], textures: &[&wgpu::TextureView], load: wgpu::LoadOp<wgpu::Color>, sky: bool) {
        self.draw(encoder, label, pipeline, layout, targets, textures, load, sky.then_some(self.sky));
    }

    pub(super) fn film(&self, encoder: &mut wgpu::CommandEncoder, current: &mut usize, pipeline: &wgpu::RenderPipeline, inputs: &wgpu::BindGroup) {
        let targets = self.targets;
        let textures = [&targets.images[*current], &targets.normal, &targets.depth_view];
        self.draw(encoder, "film post", pipeline, &self.gpu.layouts.film, [&targets.images[1 - *current]], &textures, CLEARED, Some(inputs));
        *current = 1 - *current;
    }

    #[allow(clippy::too_many_arguments)]
    fn draw<const N: usize>(&self, encoder: &mut wgpu::CommandEncoder, label: &str, pipeline: &wgpu::RenderPipeline, layout: &wgpu::BindGroupLayout, targets: [&wgpu::TextureView; N], textures: &[&wgpu::TextureView], load: wgpu::LoadOp<wgpu::Color>, extra: Option<&wgpu::BindGroup>) {
        let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: self.frame.as_entire_binding() }];
        for (index, view) in textures.iter().enumerate() {
            entries.push(wgpu::BindGroupEntry { binding: index as u32 + 1, resource: wgpu::BindingResource::TextureView(view) });
        }
        let group = self.gpu.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("post"), layout, entries: &entries });
        let mut pass = pass_into(encoder, label, targets, load);
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, &group, &[]);
        if let Some(extra) = extra {
            pass.set_bind_group(1, extra, &[]);
        }
        pass.draw(0..3, 0..1);
    }

    /// Draws `pipeline` over `target`, reading `textures` whole.
    pub(super) fn run(&self, encoder: &mut wgpu::CommandEncoder, label: &str, pipeline: &wgpu::RenderPipeline, target: &wgpu::TextureView, textures: &[&wgpu::TextureView], load: wgpu::LoadOp<wgpu::Color>) {
        self.run_in(encoder, label, pipeline, &self.gpu.layouts.post[textures.len()], [target], textures, load, false);
    }

    /// Draws `pipeline` from the image `current` and `rest` into the other image, which is current after.
    pub(super) fn flip(&self, encoder: &mut wgpu::CommandEncoder, label: &str, pipeline: &wgpu::RenderPipeline, current: &mut usize, rest: &[&wgpu::TextureView]) {
        let images = &self.targets.images;
        let mut textures = vec![&images[*current]];
        textures.extend_from_slice(rest);
        self.run(encoder, label, pipeline, &images[1 - *current], &textures, CLEARED);
        *current = 1 - *current;
    }
}
