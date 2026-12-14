//! GPU texture preparation: unpremultiplying Skia-rendered Metal textures into straight RGBA and
//! generating linear-light (or data) 2x2 box-filtered mipmap chains without CPU loops.

use crate::frame::{CLEARED, pass};
use crate::store::Holds;

pub(crate) struct Mipmap {
    layout: wgpu::BindGroupLayout,
    unpremul: wgpu::RenderPipeline,
    downsample_color: wgpu::RenderPipeline,
    downsample_data: wgpu::RenderPipeline,
}

impl Mipmap {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("mipmap"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: false },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                count: None,
            }],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("mipmap"),
            source: wgpu::ShaderSource::Wgsl(include_str!("mipmap.wgsl").into()),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("mipmap"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let make = |label: &str, entry: &str, format: wgpu::TextureFormat| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: wgpu::PrimitiveState::default(),
                depth_stencil: None,
                multisample: wgpu::MultisampleState::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format,
                        blend: None,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        Self {
            layout,
            unpremul: make("unpremul", "fs_unpremul", wgpu::TextureFormat::Rgba8Unorm),
            downsample_color: make(
                "downsample color",
                "fs_downsample",
                wgpu::TextureFormat::Rgba8UnormSrgb,
            ),
            downsample_data: make(
                "downsample data",
                "fs_downsample",
                wgpu::TextureFormat::Rgba8Unorm,
            ),
        }
    }

    /// Creates a mipmapped texture from a premultiplied `Rgba8Unorm` GPU texture (drawn by Skia)
    /// by unpremultiplying into mip 0 and generating levels `1..levels` on `encoder`.
    pub(crate) fn from_premul(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        source: &wgpu::Texture,
        holds: Holds,
    ) -> wgpu::TextureView {
        let size = source.size();
        let levels = 32 - size.width.max(size.height).leading_zeros();
        let (format, view_formats): (wgpu::TextureFormat, &[wgpu::TextureFormat]) =
            if holds == Holds::Color {
                (
                    wgpu::TextureFormat::Rgba8UnormSrgb,
                    &[wgpu::TextureFormat::Rgba8Unorm],
                )
            } else {
                (wgpu::TextureFormat::Rgba8Unorm, &[])
            };
        let target = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("frame texture"),
            size: wgpu::Extent3d {
                width: size.width,
                height: size.height,
                depth_or_array_layers: 1,
            },
            mip_level_count: levels,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats,
        });
        let source_view = source.create_view(&wgpu::TextureViewDescriptor {
            base_mip_level: 0,
            mip_level_count: Some(1),
            ..Default::default()
        });
        // Write unpremultiplied bytes directly into mip 0 through an Rgba8Unorm view so sRGB
        // bytes are preserved without an extra sRGB->linear->sRGB round trip.
        let mip0 = target.create_view(&wgpu::TextureViewDescriptor {
            format: Some(wgpu::TextureFormat::Rgba8Unorm),
            base_mip_level: 0,
            mip_level_count: Some(1),
            ..Default::default()
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("unpremul"),
            layout: &self.layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&source_view),
            }],
        });
        {
            let mut render = pass(encoder, "unpremul", &mip0, CLEARED);
            render.set_pipeline(&self.unpremul);
            render.set_bind_group(0, &group, &[]);
            render.draw(0..3, 0..1);
        }
        if levels > 1 {
            self.generate(device, encoder, &target, levels, holds);
        }
        target.create_view(&Default::default())
    }

    /// Generates mip levels `1..levels` of `texture` (which already holds mip 0) on `encoder`.
    pub(crate) fn generate(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        texture: &wgpu::Texture,
        levels: u32,
        holds: Holds,
    ) {
        self.generate_layer(device, encoder, texture, levels, holds, 0);
    }

    /// Generates mip levels `1..levels` of one layer of `texture`, as `generate` does a picture's.
    pub(crate) fn generate_layer(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        texture: &wgpu::Texture,
        levels: u32,
        holds: Holds,
        layer: u32,
    ) {
        let pipeline = if holds == Holds::Color {
            &self.downsample_color
        } else {
            &self.downsample_data
        };
        for mip in 1..levels {
            let previous = texture.create_view(&wgpu::TextureViewDescriptor {
                dimension: Some(wgpu::TextureViewDimension::D2),
                base_mip_level: mip - 1,
                mip_level_count: Some(1),
                base_array_layer: layer,
                array_layer_count: Some(1),
                ..Default::default()
            });
            let next = texture.create_view(&wgpu::TextureViewDescriptor {
                dimension: Some(wgpu::TextureViewDimension::D2),
                base_mip_level: mip,
                mip_level_count: Some(1),
                base_array_layer: layer,
                array_layer_count: Some(1),
                ..Default::default()
            });
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("downsample"),
                layout: &self.layout,
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&previous),
                }],
            });
            let mut render = pass(encoder, "mipmap", &next, CLEARED);
            render.set_pipeline(pipeline);
            render.set_bind_group(0, &group, &[]);
            render.draw(0..3, 0..1);
        }
    }
}
