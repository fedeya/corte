//! The levels of the solid depths after the picture's own, each texel the nearest depth of those
//! it stands for: the view bent into a volume passes over a whole texel once it's all beyond it
//! (scene/volume.wgsl). They're levels of the depth texture itself, so reading them takes no
//! other texture, and they're made again for each view, whose depths they are.

use super::{CLEARED, pass};
use crate::targets::Levels;

pub(super) struct Pyramid(wgpu::RenderPipeline);

impl Pyramid {
    pub(super) fn new(device: &wgpu::Device) -> Self {
        let label = Some("nearest solid depths");
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label, source: wgpu::ShaderSource::Wgsl(include_str!("pyramid.wgsl").into()) });
        Self(device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label,
            layout: None,
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs_full"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs_nearest"),
                compilation_options: Default::default(),
                targets: &[Some(crate::gpu::DEPTH_VIEW.into())],
            }),
            multiview_mask: None,
            cache: None,
        }))
    }

    /// Fills `levels` from the first, which holds the solid depths drawn.
    pub(super) fn run(&self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, levels: &Levels) {
        for pair in levels.each.windows(2) {
            let [finer, coarser] = pair else { continue };
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("nearest solid depths"),
                layout: &self.0.get_bind_group_layout(0),
                entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(finer) }],
            });
            let mut pass = pass(encoder, "nearest solid depths", coarser, CLEARED);
            pass.set_pipeline(&self.0);
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
    }
}
