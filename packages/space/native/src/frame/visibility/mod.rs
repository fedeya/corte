//! Segment visibility for direct lighting. Geometry lives with the uploaded mesh.
//! An exposure supplies its own set of instances, shared by all cameras and emitters.
use super::Exposure;
use crate::{
    failure,
    gpu::Gpu,
    layout::{CASTS_SHADOW, VERTEX_FLOATS, Vertex},
    store::Mesh,
};
use napi::bindgen_prelude::Result;
use std::sync::OnceLock;
use wgpu::util::DeviceExt;

mod boxes;
mod capacity;
mod portable;
mod triangles;
#[cfg(test)]
mod tests;

use capacity::{Capacity, Input};

pub(super) fn capacity(device: &wgpu::Device) -> Capacity {
    Capacity::new(hardware(device), &device.limits())
}

const BINDING: u32 = 18;
pub(super) const PORTABLE: &str = include_str!("portable.wgsl");

fn hardware(device: &wgpu::Device) -> bool {
    device
        .features()
        .contains(wgpu::Features::EXPERIMENTAL_RAY_QUERY)
}

pub(crate) fn layout(device: &wgpu::Device) -> wgpu::BindGroupLayoutEntry {
    if hardware(device) {
        crate::gpu::entry(
            BINDING,
            wgpu::ShaderStages::FRAGMENT,
            wgpu::BindingType::AccelerationStructure {
                vertex_return: false,
            },
        )
    } else {
        crate::gpu::storage_entry(BINDING, wgpu::ShaderStages::FRAGMENT)
    }
}

pub(super) fn shader(device: &wgpu::Device, source: String) -> String {
    if hardware(device) && source.contains(PORTABLE) {
        with_queries(&source)
    } else {
        source
    }
}

fn with_queries(source: &str) -> String {
    format!(
        "enable wgpu_ray_query;\n{}",
        source.replace(PORTABLE, include_str!("query.wgsl"))
    )
}

#[test]
fn ray_queries_link_in_the_surface_and_fog_programs() {
    use wgpu::naga;
    let source = with_queries(&format!(
        "{}\n{}\n{}",
        super::scene_source(),
        include_str!("../post/post.wgsl"),
        include_str!("../scatter/scatter.wgsl")
    ));
    let module = naga::front::wgsl::parse_str(&source)
        .unwrap_or_else(|error| panic!("{}", error.emit_to_string(&source)));
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::default() | naga::valid::Capabilities::RAY_QUERY,
    )
    .validate(&module)
    .unwrap_or_else(|error| panic!("{}", error.emit_to_string(&source)));
}

pub(crate) struct Geometry {
    blas: OnceLock<std::result::Result<wgpu::Blas, String>>,
    cutout: bool,
    reads_alpha: bool,
    /// The low and high corners of the box round its vertices, in the mesh's own axes.
    bounds: [[f32; 3]; 2],
    input: Input,
    triangles: Vec<triangles::Triangle>,
}
impl Geometry {
    pub(crate) fn new(
        device: &wgpu::Device,
        vertices: &[Vertex],
        indices: &[u32],
        cutoff: f32,
    ) -> Self {
        Self::prepare(capacity(device), vertices, indices, cutoff)
    }

    fn prepare(capacity: Capacity, vertices: &[Vertex], indices: &[u32], cutoff: f32) -> Self {
        let input = capacity.input(vertices, indices);
        Self {
            input,
            reads_alpha: cutoff > 0.0,
            bounds: boxes::bounds(vertices.iter().map(|v| [v.position[0], v.position[1], v.position[2]])),
            // Regular hardware geometry uses the original GPU buffers. Only
            // the portable index and meshes that need strips read positions.
            triangles: if matches!(input, Input::Portable(_) | Input::Split(_)) {
                triangles::read(vertices, indices).collect()
            } else {
                Vec::new()
            },
            blas: OnceLock::new(),
            cutout: cutoff > 0.0 && vertices.iter().any(|v| v.color[3] < cutoff),
        }
    }
    pub(crate) fn usage(&self) -> wgpu::BufferUsages {
        if self.input == Input::Indexed {
            wgpu::BufferUsages::BLAS_INPUT
        } else {
            wgpu::BufferUsages::empty()
        }
    }

    fn build(&self, gpu: &Gpu, mesh: &Mesh) -> Result<&wgpu::Blas> {
        self.blas
            .get_or_init(|| {
                let split;
                let (vertices, stride, indices, index_count) = if self.input == Input::Indexed {
                    (&mesh.vertices, VERTEX_FLOATS as u64 * 4, Some(&mesh.indices), Some(mesh.count))
                } else {
                    let Input::Split(count) = self.input else {
                        return Err("Invalid panel geometry for hardware tracing".into());
                    };
                    let mut faces = Vec::with_capacity(count);
                    for &t in &self.triangles {
                        triangles::divide(t, &mut faces);
                    }
                    if faces.len() != count {
                        return Err("Panel triangle count changed during subdivision".into());
                    }
                    split = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                        label: Some("panel caster strips"),
                        contents: bytemuck::cast_slice(&faces),
                        usage: wgpu::BufferUsages::BLAS_INPUT,
                    });
                    (&split, size_of::<crate::world::Vec3>() as u64, None, None)
                };
                let size = wgpu::BlasTriangleGeometrySizeDescriptor {
                    vertex_format: wgpu::VertexFormat::Float32x3,
                    vertex_count: (vertices.size() / stride) as u32,
                    index_format: indices.map(|_| wgpu::IndexFormat::Uint32),
                    index_count,
                    flags: wgpu::AccelerationStructureGeometryFlags::OPAQUE,
                };
                let blas = gpu.device.create_blas(
                    &wgpu::CreateBlasDescriptor {
                        label: Some("caster triangles"),
                        flags: wgpu::AccelerationStructureFlags::PREFER_FAST_TRACE,
                        update_mode: wgpu::AccelerationStructureUpdateMode::Build,
                    },
                    wgpu::BlasGeometrySizeDescriptors::Triangles {
                        descriptors: vec![size.clone()],
                    },
                );
                let input = wgpu::BlasBuildEntry {
                    blas: &blas,
                    geometry: wgpu::BlasGeometries::TriangleGeometries(vec![wgpu::BlasTriangleGeometry {
                        size: &size,
                        vertex_buffer: vertices,
                        first_vertex: 0,
                        vertex_stride: stride,
                        index_buffer: indices,
                        first_index: Some(0),
                        transform_buffer: None,
                        transform_buffer_offset: None,
                    }]),
                };
                // A TLAS references this allocation indirectly. On Metal the first
                // exposure can miss a whole mesh if the BLAS is still building.
                // Fence only the initial mesh build, never a change of pose.
                let mut encoder = gpu.device.create_command_encoder(&Default::default());
                encoder.build_acceleration_structures([&input], []);
                let built = gpu.queue.submit([encoder.finish()]);
                gpu.device
                    .poll(wgpu::PollType::Wait {
                        submission_index: Some(built),
                        timeout: None,
                    })
                    .map_err(|error| format!("Building panel caster triangles: {error}"))?;
                Ok(blas)
            })
            .as_ref()
            .map_err(failure)
    }
}

/// A thing that can block a panel's light, posed by its row.
pub(super) struct Caster<'a> {
    row: &'a crate::layout::Instance,
    mesh: &'a Mesh,
    geometry: &'a Geometry,
}

/// One partition for sizing the atlas, building the index and drawing the shadow passes.
/// Keep row indices so a copied template still addresses the original run of GPU instances.
#[derive(Default)]
pub(super) struct PanelCasters {
    traced: Vec<usize>,
    pub(super) ray_bounds: Vec<crate::world::Matrix>,
    pub(super) mapped: Vec<usize>,
    /// None if even one mapped object has no conservative world bounds.
    pub(super) bounds: Option<Vec<crate::world::Matrix>>,
}

impl PanelCasters {
    pub(super) fn new(
        capacity: Capacity,
        exposure: &Exposure,
        meshes: &[Mesh],
        materials: &[crate::store::Material],
        programs: &[std::sync::Arc<super::program::Program>],
    ) -> Result<Self> {
        let (mut remaining, full) = capacity.budget();
        let mut plan = Self::default();
        if !exposure.world.area_lights.iter().any(|light| light.shadow) {
            return Ok(plan);
        }
        let mut mapped_bounds = Some(Vec::new());
        let mut surface_fallback = false;
        let mut ray_bounds = Vec::new();
        let mut exceeded = None;
        for (i, row) in exposure.instances.iter().enumerate() {
            if row.flags as u32 & CASTS_SHADOW == 0 {
                continue;
            }
            if row.mesh < 0.0 || row.skin != -1.0 || row.points >= 0.0 || row.copies >= 0.0 {
                mapped_bounds = None;
                plan.mapped.push(i);
                continue;
            }
            let caster = Caster::new(row, meshes)?;
            if caster.mesh.count == 0 {
                continue;
            }
            let coverage = caster.coverage(exposure, materials, programs)?;
            if matches!(coverage, Coverage::Deformed) {
                mapped_bounds = None;
                plan.mapped.push(i);
                continue;
            }
            // Test each placement before grouping boxes or charging a mesh for its copies.
            // Rest bounds cannot exclude deformed rows, handled above.
            let bounds = boxes::placed(&caster);
            if !exposure.world.area_lights.iter().any(|lamp| {
                lamp.shadow && super::area::reaches(lamp, &bounds)
            }) {
                continue;
            }
            if matches!(coverage, Coverage::Masked) {
                plan.mapped.push(i);
                if let Some(boxes) = &mut mapped_bounds {
                    boxes.push(bounds);
                }
            } else {
                // Proving a surface opaque adds a ray path. Its shadow pass
                // remains available if the device cannot trace the whole scene.
                surface_fallback |= matches!(coverage, Coverage::OpaqueSurface);
                ray_bounds.push(bounds);
                match caster.geometry.input.cost() {
                    Ok(cost) if cost <= remaining => remaining -= cost,
                    Ok(_) => exceeded = Some(full),
                    Err(reason) => exceeded = Some(reason),
                }
                plan.traced.push(i);
            }
        }
        if let Some(reason) = exceeded {
            if !surface_fallback && plan.mapped.is_empty() {
                return Err(failure(format!("{reason}. Reduce caster detail or turn off shadow on the panel")));
            }
            let mesh = |i: usize| exposure.instances[i].mesh as usize;
            let keep = capacity.admit(plan.traced.iter().map(|&i| {
                let caster = Caster::new(&exposure.instances[i], meshes)?;
                Ok((mesh(i), caster.geometry.input))
            }))?;
            let rows = std::mem::take(&mut plan.traced);
            let bounds = std::mem::take(&mut ray_bounds);
            for (i, placed) in rows.into_iter().zip(bounds) {
                if keep.contains(&mesh(i)) {
                    plan.traced.push(i);
                    ray_bounds.push(placed);
                } else {
                    plan.mapped.push(i);
                    if let Some(boxes) = &mut mapped_bounds {
                        boxes.push(placed);
                    }
                }
            }
            plan.mapped.sort_unstable();
        }
        plan.ray_bounds = boxes::grouped(ray_bounds);
        plan.bounds = mapped_bounds.map(boxes::grouped);
        Ok(plan)
    }

    pub(super) fn maps(&self, lamp: &crate::world::AreaLamp) -> bool {
        lamp.shadow && !self.mapped.is_empty()
            && self.bounds.as_ref().is_none_or(|boxes| boxes.iter().any(|b| super::area::reaches(lamp, b)))
    }

    pub(super) fn traced<'a>(&self, exposure: &'a Exposure, meshes: &'a [Mesh]) -> Result<Vec<Caster<'a>>> {
        self.traced.iter().map(|&i| Caster::new(&exposure.instances[i], meshes)).collect()
    }
}

/// What defines the shadow, independent of the device's tracing limits.
enum Coverage {
    Geometry,
    OpaqueSurface,
    Masked,
    Deformed,
}

impl<'a> Caster<'a> {
    fn coverage(
        &self,
        exposure: &Exposure,
        materials: &[crate::store::Material],
        programs: &[std::sync::Arc<super::program::Program>],
    ) -> Result<Coverage> {
        // Use the picture actually bound to the shadow pass, including for a shader.
        let shader = (self.row.shader as usize).checked_sub(1);
        let texture = if let Some(index) = shader {
            let call = exposure.world.shaders.get(index).ok_or_else(|| failure("missing shader call"))?;
            let Some(super::program::Pipeline::Surface(surface)) =
                programs.get(call.program as usize).map(|p| &p.pipeline)
            else {
                return Err(failure("expected a surface shader on a panel caster"));
            };
            if surface.moves {
                return Ok(Coverage::Deformed);
            }
            if surface.cuts {
                return Ok(Coverage::Masked);
            }
            call.texture
        } else {
            self.row.texture as i32
        };
        let reads_texture = self.geometry.reads_alpha && texture >= 0;
        // Only uploaded pictures have a proof of opacity. Frame textures may change.
        if self.geometry.cutout || (reads_texture && !materials.get(texture as usize).is_some_and(|m| m.opaque)) {
            Ok(Coverage::Masked)
        } else if reads_texture || shader.is_some() {
            Ok(Coverage::OpaqueSurface)
        } else {
            Ok(Coverage::Geometry)
        }
    }

    fn new(row: &'a crate::layout::Instance, meshes: &'a [Mesh]) -> Result<Self> {
        let mesh = meshes.get(row.mesh as usize).ok_or_else(|| failure("missing panel caster mesh"))?;
        let geometry = mesh.geometry.as_ref().ok_or_else(|| failure("missing panel geometry"))?;
        Ok(Self { row, mesh, geometry })
    }
}

#[derive(Clone)]
pub(crate) enum Index {
    Hardware(wgpu::Tlas),
    Portable(wgpu::Buffer),
}
impl Index {
    pub(super) fn new(gpu: &Gpu, casters: &[Caster]) -> Result<Self> {
        if casters.is_empty() {
            if let Some(empty) = gpu.empty_visibility.get() {
                return Ok(empty.clone());
            }
            let empty = if hardware(&gpu.device) {
                Self::instances(gpu, &[])?
            } else {
                Self::Portable(super::storage(&gpu.device, "empty visibility", &[], 48))
            };
            return Ok(gpu.empty_visibility.get_or_init(|| empty).clone());
        }
        if !hardware(&gpu.device) {
            return portable::build(&gpu.device, casters).map(Self::Portable);
        }
        Self::instances(gpu, casters)
    }

    fn instances(gpu: &Gpu, casters: &[Caster]) -> Result<Self> {
        let count = u32::try_from(casters.len()).map_err(failure)?;
        let mut tlas = gpu.device.create_tlas(&wgpu::CreateTlasDescriptor {
            label: Some("shadow casters"),
            max_instances: count.max(1),
            flags: wgpu::AccelerationStructureFlags::PREFER_FAST_TRACE,
            update_mode: wgpu::AccelerationStructureUpdateMode::Build,
        });
        for (i, Caster { row, mesh, geometry }) in casters.iter().enumerate() {
            let mut matrix = [0.0; 12];
            matrix.copy_from_slice([row.model_x, row.model_y, row.model_z].as_flattened());
            tlas[i] = Some(wgpu::TlasInstance::new(
                geometry.build(gpu, mesh)?,
                matrix,
                0,
                255,
            ));
        }
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        encoder.build_acceleration_structures([], [&tlas]);
        gpu.queue.submit([encoder.finish()]);
        Ok(Self::Hardware(tlas))
    }
    pub(super) fn entry(&self) -> wgpu::BindGroupEntry<'_> {
        wgpu::BindGroupEntry {
            binding: BINDING,
            resource: match self {
                Self::Hardware(tlas) => wgpu::BindingResource::AccelerationStructure(tlas),
                Self::Portable(buffer) => buffer.as_entire_binding(),
            },
        }
    }
}
