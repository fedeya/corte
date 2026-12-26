//! One hierarchy per visible solid batch. Each draw binds that batch's own
//! material and shader. A depth test compares the path lengths across draws.
use super::{Batch, Draw, Pane, Scene, Targets, View, common};
use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

pub(in crate::frame) struct Contacts {
    pub(super) record: Pane,
    pub(super) shade: Pane,
}

pub(in crate::frame) struct Paths {
    pub(in crate::frame) entries: Vec<wgpu::TextureView>,
    routes: wgpu::TextureView,
    distances: wgpu::TextureView,
    results: wgpu::TextureView,
    dispersed: bool,
}

pub(in crate::frame) fn pipeline(device: &wgpu::Device, many: bool) -> wgpu::ComputePipeline {
    let mut launch = include_str!("launch.wgsl").to_string();
    if many {
        launch = launch.replacen("texture_2d<f32>", "texture_multisampled_2d<f32>", 8);
    }
    let source = format!(
        "{}\n{}\n{launch}",
        common(0, 13),
        include_str!("trace.wgsl")
    );
    let label = Some("refracted rays");
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label,
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label,
        layout: None,
        module: &module,
        entry_point: Some("launch"),
        compilation_options: Default::default(),
        cache: None,
    })
}

impl Paths {
    pub(in crate::frame) fn dispersed(scene: &Scene, batch: &Batch) -> bool {
        scene.palette_words[(-batch.optics - 2.0) as usize * 16 + 3] > 0.0
    }

    pub(in crate::frame) fn new(scene: &Scene, targets: &Targets, dispersed: bool) -> Self {
        use wgpu::{TextureFormat::Rgba32Float, TextureUsages as U};
        let size = targets.size;
        let texture = |name, format, layers, sample_count, usage| {
            scene
                .gpu
                .device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(name),
                    size: wgpu::Extent3d {
                        width: size.width,
                        height: size.height,
                        depth_or_array_layers: layers,
                    },
                    mip_level_count: 1,
                    sample_count,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        let layers = 1 + size.samples + if dispersed { 8 } else { 0 };
        let drawn = U::TEXTURE_BINDING | U::RENDER_ATTACHMENT;
        Self {
            entries: (0..8)
                .map(|_| texture("entry", crate::gpu::DEPTH_VIEW, 1, size.samples, drawn))
                .collect(),
            routes: texture(
                "paths",
                Rgba32Float,
                2,
                1,
                U::TEXTURE_BINDING | U::STORAGE_BINDING,
            ),
            distances: texture("distance", crate::gpu::DEPTH, 1, 1, U::RENDER_ATTACHMENT),
            results: texture(
                "contacts",
                Rgba32Float,
                layers,
                1,
                drawn | U::STORAGE_BINDING,
            ),
            dispersed,
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub(in crate::frame) fn trace(
        &self,
        scene: &Scene,
        view: &View,
        targets: &Targets,
        encoder: &mut wgpu::CommandEncoder,
        pipeline: &wgpu::ComputePipeline,
        contacts: &Contacts,
        tree: &wgpu::Buffer,
        solids: &[(&Batch, wgpu::Buffer)],
    ) -> Result<&wgpu::TextureView> {
        let device = &scene.gpu.device;
        let groups: Vec<_> = solids
            .iter()
            .map(|(batch, tree)| {
                (
                    *batch,
                    scene.bind_frame(
                        &view.frame,
                        targets,
                        None,
                        None,
                        Some(tree),
                        Some(&self.routes),
                    ),
                )
            })
            .collect();
        let size = targets.size;
        let label = Some("refracted rays");
        let texture = |binding, view| wgpu::BindGroupEntry {
            binding,
            resource: wgpu::BindingResource::TextureView(view),
        };
        for channel in 0..if self.dispersed { 3 } else { 1 } {
            for sample in 0..size.samples {
                let layer = 1 + sample + 4 * channel;
                let params = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label,
                    contents: bytemuck::cast_slice(&[layer, sample, channel, 0]),
                    usage: wgpu::BufferUsages::UNIFORM,
                });
                let mut entries = vec![
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: view.frame.as_entire_binding(),
                    },
                    texture(9, &targets.depth_view),
                    texture(10, &self.routes),
                    texture(11, &self.results),
                    wgpu::BindGroupEntry {
                        binding: 12,
                        resource: params.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 18,
                        resource: tree.as_entire_binding(),
                    },
                ];
                entries.extend(
                    self.entries
                        .iter()
                        .enumerate()
                        .map(|(i, v)| texture(i as u32 + 1, v)),
                );
                entries.extend(
                    scene
                        .sky
                        .bindings(13, &scene.gpu.sky_sampler)
                        .into_iter()
                        .take(3),
                );
                let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label,
                    layout: &pipeline.get_bind_group_layout(0),
                    entries: &entries,
                });
                let timed = super::super::timing::slot();
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                    label,
                    timestamp_writes: timed.as_ref().map(super::super::timing::Slot::compute),
                });
                pass.set_pipeline(pipeline);
                pass.set_bind_group(0, &group, &[]);
                pass.dispatch_workgroups(size.width.div_ceil(8), size.height.div_ceil(8), 1);
                super::super::COUNTERS
                    .dispatches
                    .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                drop(pass);
                let target = self
                    .results
                    .texture()
                    .create_view(&wgpu::TextureViewDescriptor {
                        dimension: Some(wgpu::TextureViewDimension::D2),
                        base_array_layer: layer,
                        array_layer_count: Some(1),
                        ..Default::default()
                    });
                let timed = super::super::timing::slot();
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label,
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &target,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Load,
                            store: wgpu::StoreOp::Store,
                        },
                    })],
                    depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                        view: &self.distances,
                        depth_ops: Some(wgpu::Operations {
                            load: wgpu::LoadOp::Clear(1.0),
                            store: wgpu::StoreOp::Discard,
                        }),
                        stencil_ops: None,
                    }),
                    timestamp_writes: timed.as_ref().map(super::super::timing::Slot::render),
                    occlusion_query_set: None,
                    multiview_mask: None,
                });
                for (batch, group) in &groups {
                    pass.set_bind_group(0, group, &[]);
                    scene.draw_geometry(
                        &mut pass,
                        &scene.solids,
                        [*batch],
                        Some(view),
                        Draw::Contact,
                        |_, shader| {
                            shader
                                .map_or(contacts, |s| &s.contacts)
                                .shade
                                .get(true, false)
                        },
                    )?;
                }
            }
        }
        Ok(&self.results)
    }
}
