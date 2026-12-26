//! Extract once after simulation and compute. Only two counts per surface cross
//! back to the CPU, in one submission, so output allocation fits the actual cut.
use crate::{
    attributes::Columns,
    failure,
    gpu::{Gpu, entry},
    layout::VERTEX_FLOATS,
    store::{Cuts, Mesh},
    world::Isosurface,
};
use napi::bindgen_prelude::Result;
use wgpu::{Buffer, BufferUsages as Usage, Device, util::DeviceExt};

pub(super) struct Pipelines {
    layout: wgpu::BindGroupLayout,
    classify: wgpu::ComputePipeline,
    prefix: wgpu::ComputePipeline,
    emit: wgpu::ComputePipeline,
}

impl Pipelines {
    fn new(device: &Device) -> Self {
        let entries = [0, 1, 2, 3, 4, 5].map(|binding| {
            let ty = match binding {
                0 => wgpu::BufferBindingType::Uniform,
                _ => wgpu::BufferBindingType::Storage { read_only: binding == 1 },
            };
            entry(
                binding,
                wgpu::ShaderStages::COMPUTE,
                wgpu::BindingType::Buffer {
                    ty,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
            )
        });
        let label = Some("isosurface");
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label, entries: &entries });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label,
            source: wgpu::ShaderSource::Wgsl(include_str!("extract.wgsl").into()),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label,
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = |name| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label,
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(name),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        Self {
            layout,
            classify: pipeline("classify"),
            prefix: pipeline("prefix"),
            emit: pipeline("emit"),
        }
    }
}

struct Cut {
    uniform: Buffer,
    points: Buffer,
    groups: Buffer,
    across: u32,
    down: u32,
}

fn buffer(device: &Device, label: &str, size: u64, usage: Usage) -> Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(label),
        size,
        usage,
        mapped_at_creation: false,
    })
}

fn storage(device: &Device, label: &str, size: u64, usage: Usage, field: &Isosurface) -> Result<Buffer> {
    let limit = u64::from(device.limits().max_storage_buffer_binding_size).min(device.limits().max_buffer_size);
    if size > limit {
        return Err(failure(format!(
            "Space.isosurface: {:?} samples need {size} bytes for {label}, GPU limit {limit}. Use fewer cells or a smaller box",
            field.cells
        )));
    }
    Ok(buffer(device, label, size.max(4), Usage::STORAGE | usage))
}

impl Cut {
    fn new(device: &Device, field: &Isosurface, columns: &Columns) -> Result<Self> {
        let cells = field.cells;
        let count = cells.iter().try_fold(1u32, |n, &d| n.checked_mul(d)).filter(|&n| n <= u32::MAX / 36);
        let Some(n) = count else {
            return Err(failure(format!(
                "Space.isosurface: {:?} samples exceed 32-bit triangle offsets. Use fewer cells",
                cells
            )));
        };
        if cells.contains(&0) || cells.contains(&1) || columns.floats(field.column)? != u64::from(n) || !field.level.is_finite() {
            return Err(failure(
                "Space.isosurface needs a finite level and one scalar per sample, at least two on each axis",
            ));
        }
        let groups = n.div_ceil(128);
        let across = groups.min(device.limits().max_compute_workgroups_per_dimension);
        let mut params = [0u32; 12];
        params[3] = groups;
        params[7] = field.level.to_bits();
        params[11] = if field.above { -1.0f32 } else { 1.0f32 }.to_bits();
        for axis in 0..3 {
            let low = field.low[axis];
            let step = (field.high[axis] - low) / (cells[axis] - u32::from(!field.centers)) as f32;
            let origin = low + if field.centers { step * 0.5 } else { 0.0 };
            if !step.is_finite() || step <= 0.0 || !origin.is_finite() || origin + step == origin {
                return Err(failure(
                    "Space.isosurface needs distinct finite samples. Bring the field closer to the origin or increase the spacing",
                ));
            }
            params[axis] = cells[axis];
            params[4 + axis] = origin.to_bits();
            params[8 + axis] = step.to_bits();
        }
        let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("isosurface grid"),
            contents: bytemuck::cast_slice(&params),
            usage: Usage::UNIFORM,
        });
        Ok(Self {
            uniform,
            points: storage(device, "sample offsets", u64::from(n) * 12, Usage::empty(), field)?,
            groups: storage(device, "block offsets", u64::from(groups + 1) * 8, Usage::COPY_SRC, field)?,
            across,
            down: groups.div_ceil(across),
        })
    }

    fn bind(&self, device: &Device, pipelines: &Pipelines, field: wgpu::BindingResource<'_>, vertices: &Buffer, indices: &Buffer) -> wgpu::BindGroup {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("isosurface"),
            layout: &pipelines.layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.uniform.as_entire_binding(),
                },
                wgpu::BindGroupEntry { binding: 1, resource: field },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.points.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: self.groups.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: vertices.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: indices.as_entire_binding(),
                },
            ],
        })
    }
}

pub(super) fn extract(gpu: &Gpu, fields: &[Isosurface], columns: &Columns, meshes: &[Mesh], encoder: &mut wgpu::CommandEncoder) -> Result<Vec<Mesh>> {
    let device = &gpu.device;
    let pipelines = gpu.passes.surfaces.get_or_init(|| Pipelines::new(device));
    let counts = buffer(device, "surface sizes", fields.len() as u64 * 8, Usage::COPY_DST | Usage::MAP_READ);
    let dummy = || buffer(device, "count only", 4, Usage::STORAGE);
    let (vertices, indices) = (dummy(), dummy());
    let mut cuts = Vec::new();
    for (index, field) in fields.iter().enumerate() {
        let cut = Cut::new(device, field, columns)?;
        let bindings = cut.bind(device, pipelines, columns.get(field.column)?, &vertices, &indices);
        let timed = super::timing::slot();
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("count isosurface"),
            timestamp_writes: timed.as_ref().map(super::timing::Slot::compute),
        });
        pass.set_bind_group(0, &bindings, &[]);
        pass.set_pipeline(&pipelines.classify);
        pass.dispatch_workgroups(cut.across, cut.down, 1);
        pass.set_pipeline(&pipelines.prefix);
        pass.dispatch_workgroups(1, 1, 1);
        drop(pass);
        encoder.copy_buffer_to_buffer(&cut.groups, cut.groups.size() - 8, &counts, index as u64 * 8, 8);
        cuts.push(cut);
    }
    let next = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
        label: Some("draw isosurfaces"),
    });
    let waiting = std::time::Instant::now();
    let submitted = gpu.queue.submit([std::mem::replace(encoder, next).finish()]);
    let slice = counts.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |result| {
        let _ = tx.send(result);
    });
    device
        .poll(wgpu::PollType::Wait {
            submission_index: Some(submitted),
            timeout: None,
        })
        .map_err(failure)?;
    rx.recv().map_err(failure)?.map_err(failure)?;
    super::timing::record(|work| {
        work.readback_wait_ms += waiting.elapsed().as_secs_f64() * 1e3;
        work.readback_bytes += counts.size();
    });
    let data = slice.get_mapped_range().map_err(failure)?;
    let mut output = Vec::new();
    for ((field, cut), &[length, count]) in fields.iter().zip(cuts).zip(bytemuck::cast_slice::<u8, [u32; 2]>(&data)) {
        let template = meshes
            .get(field.template as usize)
            .ok_or_else(|| failure("missing isosurface template"))?;
        let vertices = storage(
            device,
            "vertices",
            u64::from(length) * VERTEX_FLOATS as u64 * 4,
            Usage::VERTEX | Usage::COPY_SRC,
            field,
        )?;
        let indices = storage(device, "indices", u64::from(count) * 4, Usage::INDEX | Usage::COPY_SRC, field)?;
        if count > 0 {
            let bindings = cut.bind(device, pipelines, columns.get(field.column)?, &vertices, &indices);
            let timed = super::timing::slot();
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("emit isosurface"),
                timestamp_writes: timed.as_ref().map(super::timing::Slot::compute),
            });
            pass.set_pipeline(&pipelines.emit);
            pass.set_bind_group(0, &bindings, &[]);
            pass.dispatch_workgroups(cut.across, cut.down, 1);
        }
        output.push(Mesh {
            geometry: None,
            // Its vertices are written on the GPU, their alpha with them.
            cuts: if template.cuts == Cuts::Never { Cuts::Never } else { Cuts::Always },
            vertices,
            indices,
            count,
            surface: template.surface.clone(),
        });
    }
    let dispatches = 2 * fields.len() + output.iter().filter(|mesh| mesh.count > 0).count();
    super::COUNTERS.dispatches.fetch_add(dispatches as u64, std::sync::atomic::Ordering::Relaxed);
    Ok(output)
}

#[cfg(test)]
mod tests;
