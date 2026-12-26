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
mod portable;
mod triangles;

pub(super) use boxes::boxes;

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
    usage: wgpu::BufferUsages,
    cutout: bool,
    reads_alpha: bool,
    /// The low and high corners of the box round its vertices, in the mesh's own axes.
    bounds: [[f32; 3]; 2],
    triangles: Vec<triangles::Triangle>,
}
impl Geometry {
    pub(crate) fn new(
        device: &wgpu::Device,
        vertices: &[Vertex],
        indices: &[u32],
        cutoff: f32,
    ) -> Self {
        Self {
            reads_alpha: cutoff > 0.0,
            bounds: boxes::bounds(vertices.iter().map(|v| [v.position[0], v.position[1], v.position[2]])),
            // Regular hardware geometry uses the original GPU buffers. Only
            // the portable index and meshes that need strips read positions.
            triangles: if !hardware(device)
                || triangles::read(vertices, indices).any(triangles::thin)
            {
                triangles::read(vertices, indices).collect()
            } else {
                Vec::new()
            },
            blas: OnceLock::new(),
            usage: if hardware(device) {
                wgpu::BufferUsages::BLAS_INPUT
            } else {
                wgpu::BufferUsages::empty()
            },
            cutout: cutoff > 0.0 && vertices.iter().any(|v| v.color[3] < cutoff),
        }
    }
    pub(crate) fn usage(&self) -> wgpu::BufferUsages {
        self.usage
    }

    fn build(&self, gpu: &Gpu, mesh: &Mesh) -> Result<&wgpu::Blas> {
        self.blas
            .get_or_init(|| {
                let split;
                let (vertices, stride, indices, index_count) = if self.triangles.is_empty() {
                    (&mesh.vertices, VERTEX_FLOATS as u64 * 4, Some(&mesh.indices), Some(mesh.count))
                } else {
                    let mut faces = Vec::new();
                    let limits = gpu.device.limits();
                    let limit = (limits.max_buffer_size / size_of::<triangles::Triangle>() as u64)
                        .min(limits.max_blas_primitive_count as u64)
                        .min(u32::MAX as u64 / 3);
                    for &t in &self.triangles {
                        triangles::divide(t, &mut faces);
                        if faces.len() as u64 > limit {
                            return Err("Panel shadow triangles exceed this GPU's limit after splitting thin faces".into());
                        }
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
    pub(super) mapped: Vec<usize>,
    /// None if even one mapped object has no conservative world bounds.
    pub(super) bounds: Option<Vec<crate::world::Matrix>>,
}

impl PanelCasters {
    pub(super) fn new(
        exposure: &Exposure,
        meshes: &[Mesh],
        materials: &[crate::store::Material],
        programs: &[std::sync::Arc<super::program::Program>],
    ) -> Result<Self> {
        let mut plan = Self::default();
        if !exposure.world.area_lights.iter().any(|light| light.shadow) {
            return Ok(plan);
        }
        let mut fixed = Vec::new();
        for (i, row) in exposure.instances.iter().enumerate() {
            if row.flags as u32 & CASTS_SHADOW == 0 {
                continue;
            }
            if row.mesh < 0.0 || row.skin != -1.0 || row.points >= 0.0 || row.copies >= 0.0 {
                plan.mapped.push(i);
                continue;
            }
            let caster = Caster::new(row, meshes)?;
            if caster.mesh.count == 0 {
                continue;
            }
            // A surface-only program cannot change what the shadow pass draws.
            // Use the texture actually bound to that pass, including for a shader.
            let (cut, texture) = if let Some(index) = (row.shader as usize).checked_sub(1) {
                let call = exposure.world.shaders.get(index).ok_or_else(|| failure("missing shader call"))?;
                let Some(super::program::Pipeline::Surface(surface)) =
                    programs.get(call.program as usize).map(|p| &p.pipeline)
                else {
                    return Err(failure("expected a surface shader on a panel caster"));
                };
                if surface.moves {
                    plan.mapped.push(i);
                    continue;
                }
                (surface.cuts, call.texture)
            } else {
                (false, row.texture as i32)
            };
            // Only uploaded pictures have a proof of opacity. Frame textures may change.
            let alpha = caster.geometry.reads_alpha && texture >= 0
                && !materials.get(texture as usize).is_some_and(|m| m.opaque);
            if cut || caster.geometry.cutout || alpha {
                plan.mapped.push(i);
                fixed.push(caster);
            } else {
                plan.traced.push(i);
            }
        }
        if fixed.len() == plan.mapped.len() {
            plan.bounds = Some(boxes(&fixed));
        }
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

impl<'a> Caster<'a> {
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
            return Ok(Self::Portable(portable::build(
                &gpu.device,
                casters.iter().map(|caster| (caster.row, caster.geometry.triangles.as_slice())),
            )?));
        }
        let count = casters.len() as u32;
        if count > gpu.device.limits().max_tlas_instance_count {
            return Err(failure("Too many panel shadow casters for this GPU"));
        }
        if casters
            .iter()
            .any(|caster| caster.mesh.count / 3 > gpu.device.limits().max_blas_primitive_count)
        {
            return Err(failure(
                "Panel caster exceeds this GPU's triangle limit. Reduce mesh detail or turn off casting on that mesh",
            ));
        }
        Self::instances(gpu, casters)
    }

    fn instances(gpu: &Gpu, casters: &[Caster]) -> Result<Self> {
        let count = casters.len() as u32;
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
