//! One hierarchy per visible solid batch. Each draw binds that batch's own
//! material and shader. A depth test compares the path lengths across draws.
use super::{Batch, Draw, Pane, Scene, Targets, View, common};
use crate::targets::Size;
use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

pub(in crate::frame) struct Contacts {
    pub(super) record: Pane,
    pub(super) shade: super::Lit,
}

pub(crate) struct Paths<T = wgpu::TextureView> {
    pub(in crate::frame) entries: [T; 8],
    routes: T,
    distances: T,
    pub(in crate::frame) results: T,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Channels {
    Single,
    Dispersed,
}

fn channels(palette: &[f32], optics: f32) -> Result<Channels> {
    let row = (-optics - 2.0) as usize;
    let spread = palette
        .as_chunks::<16>()
        .0
        .get(row)
        .ok_or_else(|| crate::failure("missing volume optics"))?[3];
    Ok(if spread > 0.0 {
        Channels::Dispersed
    } else {
        Channels::Single
    })
}

/// All cameras and shutter samples write the same attachments in queue order.
/// A single ray uses the first channel of a dispersed set. Cube faces need a
/// separate set because they're square and always single-sampled.
#[derive(Default)]
pub(crate) struct PathPlan {
    screen: Option<Channels>,
    faces: Option<Channels>,
}

impl PathPlan {
    pub(crate) fn include(&mut self, exposure: &super::Exposure) -> Result<()> {
        let world = &exposure.world;
        let needed_by = |bit, exclude: &[u32], readers: &[u32]| -> Result<Option<Channels>> {
            let mut solid = false;
            let mut needed = None;
            for row in &exposure.instances {
                if !super::visible(
                    bit,
                    exclude,
                    readers,
                    row.views as u32,
                    row.unlit as u32 / 4,
                    row.shader as u32,
                ) {
                    continue;
                }
                let flags = row.flags as u32;
                if flags & super::CLEAR == 0 {
                    solid |= usize::try_from(row.copies as i32)
                        .map_or(true, |i| world.copies.get(i).is_some_and(|c| c.count > 0));
                } else if flags & super::TRANSMITS != 0 && flags & super::VOLUME != 0 {
                    needed = needed.max(Some(channels(&exposure.palette, row.optics)?));
                }
            }
            Ok(if solid { needed } else { None })
        };
        let main = needed_by(super::CAMERA, &[], &[])?;
        self.screen = self.screen.max(main);
        if !world.captures.is_empty() {
            self.faces = self.faces.max(main);
        }
        for pass in &world.passes {
            if pass.outputs.iter().any(|o| o.channel == "color") {
                self.screen = self
                    .screen
                    .max(needed_by(pass.views, &pass.exclude, &pass.readers)?);
            }
        }
        Ok(())
    }

    pub(crate) fn bytes(&self, size: Size) -> u64 {
        let mut bytes = 0;
        let mut count = |desc: wgpu::TextureDescriptor<'_>| {
            bytes += crate::targets::texture_bytes(&desc);
        };
        if let Some(channels) = self.screen {
            channels.attachments(size, &mut count);
        }
        if let Some(channels) = self.faces {
            channels.attachments(size.capture(), count);
        }
        bytes
    }

    pub(crate) fn allocate(&self, device: &wgpu::Device, targets: &mut Targets) {
        let create = |desc: wgpu::TextureDescriptor<'_>| {
            device
                .create_texture(&desc)
                .create_view(&Default::default())
        };
        targets.paths = self
            .screen
            .map(|channels| channels.attachments(targets.size, create));
        if let Some(captures) = &mut targets.captures {
            captures.faces.paths = self
                .faces
                .map(|channels| channels.attachments(captures.faces.size, create));
        }
    }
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

impl Channels {
    fn count(self) -> u32 {
        match self {
            Self::Single => 1,
            Self::Dispersed => 3,
        }
    }

    // Layer zero is ordinary depth. The shader addresses four samples per channel
    // even on single-sampled faces. The last channel needs only the samples drawn.
    fn layer(channel: u32, sample: u32) -> u32 {
        1 + crate::gpu::MSAA * channel + sample
    }

    fn attachments<T>(
        self,
        size: Size,
        mut make: impl FnMut(wgpu::TextureDescriptor<'static>) -> T,
    ) -> Paths<T> {
        use wgpu::{TextureFormat::Rgba32Float, TextureUsages as U};
        let mut texture = |name, format, layers, samples, usage| {
            make(size.texture(name, format, layers, samples, usage))
        };
        let layers = Self::layer(self.count() - 1, size.samples - 1) + 1;
        let drawn = U::TEXTURE_BINDING | U::RENDER_ATTACHMENT;
        Paths {
            entries: std::array::from_fn(|_| {
                texture("entry", crate::gpu::DEPTH_VIEW, 1, size.samples, drawn)
            }),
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
        }
    }
}

impl Paths {
    #[allow(clippy::too_many_arguments)]
    pub(in crate::frame) fn trace(
        &self,
        scene: &Scene,
        view: &View,
        targets: &Targets,
        encoder: &mut wgpu::CommandEncoder,
        pipeline: &wgpu::ComputePipeline,
        contacts: &Contacts,
        volume: &Batch,
        tree: &wgpu::Buffer,
        solids: &[(&Batch, wgpu::Buffer)],
    ) -> Result<()> {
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
        let rays = channels(scene.palette_words, volume.optics)?;
        let slice = |layer| {
            self.results
                .texture()
                .create_view(&wgpu::TextureViewDescriptor {
                    dimension: Some(wgpu::TextureViewDimension::D2),
                    base_array_layer: layer,
                    array_layer_count: Some(1),
                    ..Default::default()
                })
        };
        // Layer zero is free until the glass reads ordinary depth. When
        // fog scatters, resolve each winning contact from there into its
        // final layer, then have launch put the depth back.
        let fog = scene.world.scatters().then(|| {
            let scratch = slice(0);
            let group = scene.bind_frame(
                &view.frame,
                targets,
                Some((&scratch, &targets.normal)),
                None,
                None,
                Some(&self.routes),
            );
            (scratch, group)
        });
        let launch = |encoder: &mut wgpu::CommandEncoder, route: [u32; 4]| {
            let params = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label,
                contents: bytemuck::cast_slice(&route),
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
        };
        for channel in 0..rays.count() {
            for sample in 0..size.samples {
                let layer = Channels::layer(channel, sample);
                let output = if fog.is_some() { 0 } else { layer };
                launch(encoder, [output, sample, channel, 0]);
                let target = slice(layer);
                let timed = super::super::timing::slot();
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label,
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: fog.as_ref().map_or(&target, |(scratch, _)| scratch),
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
                                .get(super::Way {
                                    many: false,
                                    double_sided: true,
                                    mirrored: false,
                                    traces: scene.traces,
                                    cuts: true,
                                })
                        },
                    )?;
                }
                drop(pass);
                if let Some((_, group)) = &fog {
                    let mut pass = super::super::pass(
                        encoder,
                        "refracted fog",
                        &target,
                        super::super::CLEARED,
                    );
                    pass.set_pipeline(scene.gpu.passes.scatter.refracted(scene));
                    pass.set_bind_group(0, group, &[]);
                    pass.draw(0..3, 0..1);
                }
            }
        }
        if fog.is_some() {
            launch(encoder, [0, 0, 0, 1]);
        }
        Ok(())
    }
}

#[cfg(test)]
impl Paths {
    pub(crate) fn allocated_bytes(&self) -> u64 {
        self.entries
            .iter()
            .chain([&self.routes, &self.distances, &self.results])
            .map(|view| {
                let texture = view.texture();
                texture
                    .format()
                    .theoretical_memory_footprint(texture.size())
                    * u64::from(texture.sample_count())
            })
            .sum()
    }
}
