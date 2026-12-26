//! Capture the same vertices as the draw, including skinning, fields, film shaders and
//! GPU-extracted meshes. Build a binary hierarchy over runs of four triangles, bottom up.
//! Mesh order affects pruning, never which triangles can be hit. No readback.
use super::{Batch, Contacts, Draw, Instances, Mesh, Scene, VERTEX_FLOATS, View, Volume};
use crate::{
    failure,
    frame::{COUNTERS, timing},
};
use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

pub(super) fn vertex_count(mesh: &Mesh) -> u32 {
    (mesh.vertices.size() / (VERTEX_FLOATS * 4) as u64) as u32
}

struct Tree {
    leaves: u32,
    bytes: u64,
}

impl Tree {
    fn new(triangles: u32, limit: u64) -> Result<Self> {
        let leaves = triangles.div_ceil(4).next_power_of_two();
        // Two vec4 per node (including slot zero for metadata), three per triangle.
        let bytes = (4 * u64::from(leaves) + 3 * u64::from(triangles)) * 16;
        if bytes > limit {
            return Err(failure(format!(
                "Tracing this batch's {triangles} triangles needs {bytes} bytes, beyond the GPU storage binding limit of {limit}. Reduce the mesh resolution."
            )));
        }
        Ok(Self { leaves, bytes })
    }
}

pub(in crate::frame) enum Payload<'a> {
    Solid(&'a Contacts),
    Volume(Option<(&'a crate::attributes::Columns, u32)>),
}

pub(in crate::frame) struct Builder(wgpu::ComputePipeline);

impl Builder {
    pub(in crate::frame) fn new(device: &wgpu::Device) -> Self {
        let label = Some("volume bounds");
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label,
            source: wgpu::ShaderSource::Wgsl(include_str!("bounds.wgsl").into()),
        });
        Self(
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label,
                layout: None,
                module: &module,
                entry_point: Some("bounds"),
                compilation_options: Default::default(),
                cache: None,
            }),
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub(in crate::frame) fn prepare(
        &self,
        scene: &Scene,
        view: &View,
        encoder: &mut wgpu::CommandEncoder,
        instances: &Instances,
        batch: &Batch,
        volume: &Volume,
        payload: Payload<'_>,
    ) -> Result<wgpu::Buffer> {
        let mesh = scene.mesh(batch.mesh)?;
        let device = &scene.gpu.device;
        let (contacts, density) = match payload {
            Payload::Solid(pipelines) => (Some(pipelines), None),
            Payload::Volume(grid) => (None, grid),
        };
        let record = contacts.is_some();
        let product = |n: u32| {
            n.checked_mul(batch.count).ok_or_else(|| {
                failure(
                    "Too many instances to trace. Reduce the mesh resolution or instance count.",
                )
            })
        };
        let triangles = product(mesh.count / 3)?;
        let tree = Tree::new(
            triangles,
            device.limits().max_storage_buffer_binding_size.into(),
        )?;
        let count = product(vertex_count(mesh).max(1))?;
        let words = if record {
            8 + batch
                .shader
                .checked_sub(1)
                .map_or(0, |i| scene.calls[i].program.attributes as u32)
        } else {
            0
        };
        // List-reading materials already use all fragment storage slots. For
        // a volume (no contact records), append the grid after the triangles.
        let samples = match density {
            Some((columns, column)) => columns.floats(column)? * 4,
            None => 0,
        };
        let bytes = tree.bytes + samples.next_multiple_of(16) + 16 * u64::from(words) * u64::from(count);
        let limit = device.limits().max_storage_buffer_binding_size;
        if bytes > u64::from(limit) {
            if density.is_some() {
                return Err(failure(format!("The mesh and volume.density need {bytes} bytes (GPU limit {limit}). Increase cellSize or reduce the mesh resolution.")));
            }
            return Err(failure(format!(
                "Tracing {triangles} triangles and {count} vertices needs {bytes} bytes, beyond the GPU storage binding limit of {limit}. Reduce the mesh resolution or instance count."
            )));
        }
        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("triangle hierarchy"),
            size: bytes,
            usage: wgpu::BufferUsages::STORAGE | if density.is_some() { wgpu::BufferUsages::COPY_DST } else { wgpu::BufferUsages::empty() },
            mapped_at_creation: false,
        });
        if let Some((columns, column)) = density {
            encoder.copy_buffer_to_buffer(&columns.buffer(column)?, 0, &buffer, tree.bytes, samples);
        }
        let side = device.limits().max_texture_dimension_2d;
        let width = count.min(side);
        let height = count.div_ceil(width);
        if height > side {
            return Err(failure(format!(
                "This batch has {count} vertices. Reduce it to at most {} on this GPU.",
                side * side
            )));
        }
        let label = Some("volume vertices");
        let vertices = device
            .create_texture(&wgpu::TextureDescriptor {
                label,
                size: wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba32Float,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                    | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        let uniform = |words: [u32; 4]| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label,
                contents: bytemuck::cast_slice(&words),
                usage: wgpu::BufferUsages::UNIFORM,
            })
        };
        let mut first = batch.first;
        let mut counts = &mesh.indices;
        let mut chosen = 0;
        if let (Some(index), Some((row, rows))) = (batch.copies, batch.chosen) {
            let views = scene.world.copies[index].views();
            let camera = view.bit.trailing_zeros().min(views - 1);
            counts = scene.copy_draws[index]
                .as_ref()
                .ok_or_else(|| failure("missing detail counts"))?;
            chosen = (camera * rows + row) * 5 + 1;
            first = 0;
        }
        let dimensions = uniform([width, height, vertex_count(mesh), first]);
        let layout = uniform([tree.bytes as u32 / 16, words, chosen, 0]);
        let mut entries = vec![
            wgpu::BindGroupEntry {
                binding: 0,
                resource: view.frame.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 6,
                resource: scene.palette.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 19,
                resource: dimensions.as_entire_binding(),
            },
        ];
        if record {
            entries.extend([
                wgpu::BindGroupEntry {
                    binding: 21,
                    resource: buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 22,
                    resource: counts.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 23,
                    resource: layout.as_entire_binding(),
                },
            ]);
        }
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label,
            layout: if record {
                &scene.gpu.layouts.record
            } else {
                &scene.gpu.layouts.boundary
            },
            entries: &entries,
        });
        let timed = timing::slot();
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label,
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &vertices,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: timed.as_ref().map(timing::Slot::render),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_bind_group(0, &group, &[]);
        scene.draw_geometry(
            &mut pass,
            instances,
            [batch],
            Some(view),
            Draw::Vertices,
            |_, shader| {
                if let Some(pipelines) = contacts {
                    return shader
                        .map_or(pipelines, |s| &s.contacts)
                        .record
                        .get(true, false);
                }
                shader
                    .and_then(|s| s.volume.as_ref())
                    .unwrap_or(volume)
                    .boundary
                    .get(true, false)
            },
        )?;
        drop(pass);
        let label = Some("volume bounds");
        let timed = timing::slot();
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label,
            timestamp_writes: timed.as_ref().map(timing::Slot::compute),
        });
        pass.set_pipeline(&self.0);
        let layout = self.0.get_bind_group_layout(0);
        let flags = u32::from(batch.mirrored) | (u32::from(batch.double_sided) << 1);
        for level in (0..=tree.leaves.ilog2()).rev() {
            let nodes = 1 << level;
            let params = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label,
                contents: bytemuck::cast_slice(&[
                    nodes,
                    tree.leaves,
                    triangles,
                    flags,
                    mesh.count,
                    vertex_count(mesh),
                    0,
                    0,
                ]),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label,
                layout: &layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: params.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&vertices),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: mesh.indices.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: buffer.as_entire_binding(),
                    },
                ],
            });
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(nodes.div_ceil(64), 1, 1);
            COUNTERS
                .dispatches
                .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        }
        drop(pass);
        Ok(buffer)
    }
}

#[test]
fn complete_tree_fits_exactly_or_reports_the_limit() {
    for (triangles, leaves) in [(0, 1), (4, 1), (5, 2), (12, 4), (17, 8)] {
        let bytes = u64::from(4 * leaves + 3 * triangles) * 16;
        assert_eq!(Tree::new(triangles, bytes).unwrap().leaves, leaves);
        assert!(Tree::new(triangles, bytes - 1).is_err());
    }
}
