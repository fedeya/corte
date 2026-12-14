//! What runs on the GPU before an exposure draws anything: its compute programs, in the order the
//! world lists them, then the clouds packed from columns. Every view, shadow map and reflection of
//! the exposure reads what they wrote, so each sees the same elements. Each run counts what its
//! elements got wrong (a number that isn't finite, a value outside the bounds the program declared,
//! a color below zero) into a little buffer of its own, which `Checks::read` reads back once the
//! frame is drawn: the frame fails with what to change, and nothing else is read back.

use super::program::{Program, WORKGROUP};
use crate::{
    attributes::Columns,
    failure,
    gpu::{Gpu, entry},
    store::Stage,
    world::World,
};
use napi::bindgen_prelude::Result;
use std::sync::Arc;
use wgpu::util::DeviceExt;

/// The pipeline that packs a cloud's points from columns, made once a process.
pub(crate) struct Pack {
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
}

impl Pack {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let buffer = |binding: u32, ty: wgpu::BufferBindingType| entry(binding, wgpu::ShaderStages::COMPUTE, wgpu::BindingType::Buffer { ty, has_dynamic_offset: false, min_binding_size: None });
        let read = wgpu::BufferBindingType::Storage { read_only: true };
        let write = wgpu::BufferBindingType::Storage { read_only: false };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("pack points"),
            entries: &[buffer(0, wgpu::BufferBindingType::Uniform), buffer(1, read), buffer(2, read), buffer(3, read), buffer(4, read), buffer(5, write), buffer(6, write)],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("pack points"), source: wgpu::ShaderSource::Wgsl(include_str!("pack.wgsl").into()) });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("pack points"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("pack points"),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some("main"),
            compilation_options: Default::default(),
            cache: None,
        });
        Pack { pipeline, layout }
    }
}

/// What a run counts, and how to say what its counts mean.
enum Counted {
    Program { name: String, outputs: Vec<String>, count: u32 },
    Cloud { label: String, count: u32 },
    Simulation { name: String, fields: Vec<String>, count: u32, step: u32, rate: u32 },
}

struct Check {
    buffer: wgpu::Buffer,
    counted: Counted,
}

/// The counts of a frame's runs, read back once it's drawn.
#[derive(Default)]
pub(crate) struct Checks(Vec<Check>);

impl Checks {
    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Counts a simulation's read wrote: two a field, values that aren't finite and values outside its bounds.
    pub(crate) fn simulation(&mut self, buffer: wgpu::Buffer, name: String, fields: Vec<String>, count: u32, step: u32, rate: u32) {
        self.0.push(Check { buffer, counted: Counted::Simulation { name, fields, count, step, rate } });
    }

    /// Reads every count back after the frame's work, and fails with the first that isn't zero.
    pub(crate) fn read(self, gpu: &Gpu) -> Result<()> {
        if self.0.is_empty() {
            return Ok(());
        }
        let total: u64 = self.0.iter().map(|check| check.buffer.size()).sum();
        let readback = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: Some("compute checks"), size: total, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let mut encoder = gpu.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("compute checks") });
        let mut offset = 0;
        for check in &self.0 {
            encoder.copy_buffer_to_buffer(&check.buffer, 0, &readback, offset, check.buffer.size());
            offset += check.buffer.size();
        }
        let submitted = gpu.queue.submit([encoder.finish()]);
        let slice = readback.slice(..);
        let (sender, receiver) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |result| {
            let _ = sender.send(result);
        });
        gpu.device.poll(wgpu::PollType::Wait { submission_index: Some(submitted), timeout: None }).map_err(failure)?;
        receiver.recv().map_err(failure)?.map_err(failure)?;
        let counts: Vec<u32> = bytemuck::cast_slice(&slice.get_mapped_range().map_err(failure)?).to_vec();
        readback.unmap();
        let mut at = 0;
        for check in &self.0 {
            let words = (check.buffer.size() / 4) as usize;
            if let Some(problem) = check.counted.problem(&counts[at..at + words]) {
                return Err(failure(problem));
            }
            at += words;
        }
        Ok(())
    }
}

impl Counted {
    fn problem(&self, counts: &[u32]) -> Option<String> {
        match self {
            Counted::Program { name, outputs, count } => outputs.iter().enumerate().find_map(|(j, output)| {
                let (wrong, outside) = (counts[2 * j], counts[2 * j + 1]);
                if wrong > 0 {
                    Some(format!("{name}: {wrong} of {count} elements wrote a {output} that isn't a finite number (NaN or infinity). Keep every component finite: guard divisions, square roots and logarithms"))
                } else if outside > 0 {
                    Some(format!("{name}: {outside} of {count} elements wrote a {output} outside the bounds the program declares for it. Widen outputs.{output}.bounds, or keep the values inside them: Space culls, sorts and fits shadows by them"))
                } else {
                    None
                }
            }),
            Counted::Simulation { name, fields, count, step, rate } => fields.iter().enumerate().find_map(|(j, field)| {
                let (wrong, outside) = (counts[2 * j], counts[2 * j + 1]);
                let seconds = f64::from(*step) / f64::from(*rate);
                if wrong > 0 {
                    Some(format!("{name}: {wrong} of {count} elements hold a {field} that isn't a finite number (NaN or infinity) at step {step}, {seconds} s into the simulation. Keep every component finite: guard divisions, square roots and logarithms, and shorten the step with a higher rate if the state blows up"))
                } else if outside > 0 {
                    Some(format!("{name}: {outside} of {count} elements hold a {field} outside the bounds the simulation declares for it at step {step}, {seconds} s into the simulation. Widen state.{field}.bounds, or keep the values inside them: Space culls, sorts and fits shadows by them"))
                } else {
                    None
                }
            }),
            Counted::Cloud { label, count } => {
                let [colors, diameters, opacities] = [counts[0], counts[1], counts[2]];
                if colors > 0 {
                    Some(format!("{label}: {colors} of {count} points have a color below 0: a color is linear light, 0 or more, where 1 is the material's own color"))
                } else if diameters > 0 {
                    Some(format!("{label}: {diameters} of {count} points have a diameter below 0: a diameter is 0 or more"))
                } else if opacities > 0 {
                    Some(format!("{label}: {opacities} of {count} points have an opacity outside 0 to 1: an opacity goes from 0, clear, to 1, whole"))
                } else {
                    None
                }
            }
        }
    }
}

/// Workgroups across, down and the elements a row of them covers, for `count` elements: rows of
/// workgroups when one row is wider than the GPU dispatches.
fn grid(gpu: &Gpu, count: u32) -> (u32, u32, u32) {
    let groups = count.div_ceil(WORKGROUP).max(1);
    let across = groups.min(gpu.device.limits().max_compute_workgroups_per_dimension);
    (across, groups.div_ceil(across), across * WORKGROUP)
}

fn counter(gpu: &Gpu, words: usize) -> wgpu::Buffer {
    gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("compute check"), contents: &vec![0; words.max(4) * 4], usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC })
}

/// The floats a column must hold for `count` elements of `size`.
fn expect(columns: &Columns, index: u32, count: u32, size: usize, what: impl FnOnce() -> String) -> Result<()> {
    let floats = columns.floats(index)?;
    if floats != u64::from(count) * size as u64 {
        return Err(failure(format!("{} holds {floats} floats for {count} elements of {size}", what())));
    }
    Ok(())
}

/// Records the exposure's computes and packs into `encoder`, before anything it draws.
pub(crate) fn record(stage: &Stage, gpu: &Gpu, world: &World, columns: &Columns, encoder: &mut wgpu::CommandEncoder, checks: &mut Checks) -> Result<()> {
    if world.computes.is_empty() && world.packs.is_empty() {
        return Ok(());
    }
    let mut runs: Vec<(Arc<Program>, wgpu::BindGroup, (u32, u32))> = Vec::with_capacity(world.computes.len());
    for call in &world.computes {
        let program = stage.compute_program(call.program)?;
        let name = &program.name;
        if call.count == 0 {
            return Err(failure(format!("{name}: a run needs at least one element")));
        }
        if call.params.len() != Stage::floats(&program) || call.attributes.len() != program.sizes.len() || call.outputs.len() != program.outputs.len() || call.bounds.len() != program.outputs.len() {
            return Err(failure(format!("{name}: the call disagrees with its program's declaration")));
        }
        for (column, size) in call.attributes.iter().zip(&program.sizes) {
            expect(columns, *column, call.count, *size, || format!("{name}: an attribute column"))?;
        }
        let (across, down, stride) = grid(gpu, call.count);
        let mut values = call.params.clone();
        let mut bounded = 0u32;
        let mut limits = Vec::with_capacity(program.outputs.len() * 8);
        for (j, ((output, size), bounds)) in program.outputs.iter().zip(&call.bounds).enumerate() {
            expect(columns, call.outputs[j], call.count, *size, || format!("{name}: the column of {output}"))?;
            let (mut low, mut high) = ([0f32; 4], [0f32; 4]);
            if !bounds.is_empty() {
                if bounds.len() != 2 * size {
                    return Err(failure(format!("{name}: bounds of {output} need {size} lowest and {size} highest values")));
                }
                // A value the GPU's own rounding puts a hair past its bound is inside: functions
                // such as cos are only exact to a few units in the last place.
                let slack = |x: f32| 1e-5 * x.abs().max(1.0);
                for k in 0..*size {
                    low[k] = bounds[k] - slack(bounds[k]);
                    high[k] = bounds[size + k] + slack(bounds[size + k]);
                }
                bounded |= 1 << j;
            }
            limits.extend_from_slice(&low);
            limits.extend_from_slice(&high);
        }
        values.extend_from_slice(&[call.count as f32, stride as f32, bounded as f32, 0.0]);
        values.extend_from_slice(&limits);
        let values = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("compute values"), contents: bytemuck::cast_slice(&values), usage: wgpu::BufferUsages::STORAGE });
        let check = counter(gpu, 2 * program.outputs.len());
        let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: values.as_entire_binding() }];
        for (i, column) in call.attributes.iter().chain(&call.outputs).enumerate() {
            entries.push(wgpu::BindGroupEntry { binding: 1 + i as u32, resource: columns.get(*column)? });
        }
        entries.push(wgpu::BindGroupEntry { binding: entries.len() as u32, resource: check.as_entire_binding() });
        let bindings = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some(name), layout: &program.layout, entries: &entries });
        checks.0.push(Check { buffer: check, counted: Counted::Program { name: name.clone(), outputs: program.outputs.iter().map(|(output, _)| output.clone()).collect(), count: call.count } });
        runs.push((program, bindings, (across, down)));
    }
    let pack = &gpu.passes.pack;
    let mut packs = Vec::with_capacity(world.packs.len());
    for cloud in &world.packs {
        if cloud.count == 0 {
            return Err(failure(format!("{}: a packed cloud needs at least one point", cloud.label)));
        }
        let (across, down, stride) = grid(gpu, cloud.count);
        expect(columns, cloud.positions, cloud.count, 3, || format!("{}: its positions", cloud.label))?;
        expect(columns, cloud.into, cloud.count, 8, || format!("{}: its points", cloud.label))?;
        let mut present = 0u32;
        let mut optional = |index: i32, size: usize, bit: u32, what: &str| -> Result<wgpu::BindingResource<'_>> {
            match u32::try_from(index) {
                Ok(column) => {
                    expect(columns, column, cloud.count, size, || format!("{}: its {what}", cloud.label))?;
                    present |= bit;
                    columns.get(column)
                }
                Err(_) => Ok(gpu.no_points.as_entire_binding()),
            }
        };
        let colors = optional(cloud.colors, 3, 1, "colors")?;
        let diameters = optional(cloud.diameters, 1, 2, "diameters")?;
        let opacities = optional(cloud.opacities, 1, 4, "opacities")?;
        let uniform = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("pack"), contents: bytemuck::cast_slice(&[cloud.count, stride, present, 0]), usage: wgpu::BufferUsages::UNIFORM });
        let check = counter(gpu, 3);
        let bindings = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("pack points"),
            layout: &pack.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: columns.get(cloud.positions)? },
                wgpu::BindGroupEntry { binding: 2, resource: colors },
                wgpu::BindGroupEntry { binding: 3, resource: diameters },
                wgpu::BindGroupEntry { binding: 4, resource: opacities },
                wgpu::BindGroupEntry { binding: 5, resource: columns.get(cloud.into)? },
                wgpu::BindGroupEntry { binding: 6, resource: check.as_entire_binding() },
            ],
        });
        checks.0.push(Check { buffer: check, counted: Counted::Cloud { label: cloud.label.clone(), count: cloud.count } });
        packs.push((bindings, (across, down)));
    }
    // One pass: wgpu orders the dispatches' writes before the reads of the next.
    let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("computes"), timestamp_writes: None });
    for (program, bindings, (across, down)) in &runs {
        if let super::program::Pipeline::Compute(pipeline) = &program.pipeline {
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, bindings, &[]);
            pass.dispatch_workgroups(*across, *down, 1);
        }
    }
    super::COUNTERS.dispatches.fetch_add((runs.len() + packs.len()) as u64, std::sync::atomic::Ordering::Relaxed);
    pass.set_pipeline(&pack.pipeline);
    for (bindings, (across, down)) in &packs {
        pass.set_bind_group(0, bindings, &[]);
        pass.dispatch_workgroups(*across, *down, 1);
    }
    Ok(())
}
