//! Capture the same vertices as the draw, including skinning, fields, film shaders and
//! GPU-extracted meshes. Build a binary hierarchy over runs of four triangles, bottom up.
//! Mesh order affects pruning, never which triangles can be hit. No readback.
use super::{Batch, Instances, Mesh, Scene, Targets, VERTEX_FLOATS, View, Volume};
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
                "Tracing this volume's {triangles} triangles needs {bytes} bytes, beyond the GPU storage binding limit of {limit}. Reduce the mesh resolution."
            )));
        }
        Ok(Self { leaves, bytes })
    }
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
        targets: &Targets,
        encoder: &mut wgpu::CommandEncoder,
        instances: &Instances,
        batch: &Batch,
        volume: &Volume,
        behind: (&wgpu::TextureView, &wgpu::TextureView),
        solid: bool,
    ) -> Result<wgpu::BindGroup> {
        let mesh = scene.mesh(batch.mesh)?;
        let device = &scene.gpu.device;
        let triangles = mesh.count / 3;
        let tree = Tree::new(
            triangles,
            device.limits().max_storage_buffer_binding_size.into(),
        )?;
        let count = vertex_count(mesh).max(1);
        let side = device.limits().max_texture_dimension_2d;
        let width = count.min(side);
        let height = count.div_ceil(width);
        if height > side {
            return Err(failure(format!(
                "This volume has {count} vertices. Reduce it to at most {} on this GPU.",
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
        let dimensions = uniform([width, height, 0, 0]);
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label,
            layout: &scene.gpu.layouts.boundary,
            entries: &[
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
            ],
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
            true,
            |_, shader| {
                shader
                    .and_then(|s| s.volume.as_ref())
                    .unwrap_or(volume)
                    .boundary
                    .get(true, false)
            },
        )?;
        drop(pass);
        let label = Some("volume bounds");
        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label,
            size: tree.bytes,
            usage: wgpu::BufferUsages::STORAGE,
            mapped_at_creation: false,
        });
        let timed = timing::slot();
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label,
            timestamp_writes: timed.as_ref().map(timing::Slot::compute),
        });
        pass.set_pipeline(&self.0);
        let layout = self.0.get_bind_group_layout(0);
        // How this draw's triangles are wound, whether both their sides are drawn, whether the
        // picture behind them blends surfaces along their edges, and whether it has any solid.
        let flags = u32::from(batch.mirrored)
            | u32::from(batch.double_sided) << 1
            | u32::from(targets.size.samples > 1) << 2
            | u32::from(solid) << 3;
        for level in (0..=tree.leaves.ilog2()).rev() {
            let nodes = 1 << level;
            let params = uniform([nodes, tree.leaves, triangles, flags]);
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
        Ok(scene.bind_frame(&view.frame, targets, Some(behind), None, Some(&buffer)))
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
