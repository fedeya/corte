//! What runs on the GPU before an exposure draws anything: its compute programs, in the order the
//! world lists them, then the clouds packed from columns and the copies placed from columns. Every view, shadow map and reflection of
//! the exposure reads what they wrote, so each sees the same elements. Each run counts what its
//! elements got wrong (a number that isn't finite, a value outside the bounds the program declared,
//! a color below zero) into a little buffer of its own, which `Checks::read` reads back once the
//! frame is drawn: the frame fails with what to change, and nothing else is read back.

use super::program::WORKGROUP;
use super::simulate::source::FIELDS;
use crate::{
    attributes::Columns,
    failure,
    gpu::{Gpu, entry},
    layout::{INSTANCE_FLOATS, INSTANCE_HEADER, Instance},
    store::{Material, Stage},
    world::World,
};
use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

/// A pipeline that packs rows from columns, and how its columns bind.
struct Packer {
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
}

impl Packer {
    /// From `source`, reading a uniform, then `reads` columns, then writing `writes`: a column, its
    /// checks and what else the source counts.
    fn new(device: &wgpu::Device, label: &str, source: &str, reads: u32, writes: u32) -> Self {
        let buffer = |binding: u32, ty: wgpu::BufferBindingType| entry(binding, wgpu::ShaderStages::COMPUTE, wgpu::BindingType::Buffer { ty, has_dynamic_offset: false, min_binding_size: None });
        let read = wgpu::BufferBindingType::Storage { read_only: true };
        let write = wgpu::BufferBindingType::Storage { read_only: false };
        let mut entries = vec![buffer(0, wgpu::BufferBindingType::Uniform)];
        entries.extend((1..=reads).map(|binding| buffer(binding, read)));
        entries.extend((reads + 1..=reads + writes).map(|binding| buffer(binding, write)));
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(label), entries: &entries });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(source.into()) });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some(label), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(label),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some("main"),
            compilation_options: Default::default(),
            cache: None,
        });
        Packer { pipeline, layout }
    }
}

/// The pipelines that pack a cloud's points and place copies from columns, made once a process.
pub(crate) struct Pack {
    points: Packer,
    copies: Packer,
}

impl Pack {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        Pack { points: Packer::new(device, "pack points", include_str!("pack.wgsl"), 4, 2), copies: Packer::new(device, "place copies", include_str!("copies.wgsl"), 5, 3) }
    }
}

/// Floats a copy's row takes on the GPU: an instance without its header.
pub(crate) const COPY_ROW_FLOATS: usize = INSTANCE_FLOATS - INSTANCE_HEADER;

/// The rows of the exposure's instances that are templates of the copies `pack`, in order.
pub(crate) fn templates(instances: &[Instance], pack: usize) -> impl Iterator<Item = &Instance> {
    instances.iter().filter(move |row| row.copies as i32 == pack as i32)
}

/// What a run counts, and how to say what its counts mean.
enum Counted {
    Program { name: String, densities: u32, outputs: Vec<String>, lists: Vec<Option<String>>, count: u32 },
    Cloud { label: String, count: u32 },
    Copies { label: String, count: u32 },
    Simulation { name: String, fields: Vec<String>, inputs: Vec<String>, count: u32, step: u32, rate: u32 },
    /// What a material's or an effect's fragments read past its lists' ends.
    Lists { name: String, lists: Vec<Option<String>> },
    /// What a simulation's steps read past an end, up to the step read.
    Steps { name: String, inputs: Vec<String>, issues: Vec<String>, step: u32, rate: u32 },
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
    pub(crate) fn simulation(&mut self, buffer: wgpu::Buffer, name: String, fields: Vec<String>, inputs: Vec<String>, count: u32, step: u32, rate: u32) {
        self.0.push(Check { buffer, counted: Counted::Simulation { name, fields, inputs, count, step, rate } });
    }

    /// What a material's or an effect's fragments counted of reads past each list's end.
    pub(crate) fn lists(&mut self, buffer: wgpu::Buffer, name: String, lists: Vec<Option<String>>) {
        self.0.push(Check { buffer, counted: Counted::Lists { name, lists } });
    }

    /// The first step a simulation's steps read past an end at, which fails a read of that step or a later one.
    pub(crate) fn simulation_steps(&mut self, buffer: wgpu::Buffer, name: String, inputs: Vec<String>, issues: Vec<String>, step: u32, rate: u32) {
        self.0.push(Check { buffer, counted: Counted::Steps { name, inputs, issues, step, rate } });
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
            Counted::Program { name, densities, outputs, lists, count } => outputs.iter().enumerate().find_map(|(j, output)| {
                let (wrong, outside) = (counts[2 * j], counts[2 * j + 1]);
                if densities & (1 << j) != 0 && (wrong > 0 || outside > 0) {
                    Some(format!("volume.density from {name}.{output}: {} of {count} samples are negative, non-finite or outside the declared bounds. Supply finite values of zero or more within bounds", wrong + outside))
                } else if wrong > 0 {
                    Some(format!("{name}: {wrong} of {count} elements wrote a {output} that isn't a finite number (NaN or infinity). Keep every component finite: guard divisions, square roots and logarithms"))
                } else if outside > 0 {
                    Some(format!("{name}: {outside} of {count} elements wrote a {output} outside the bounds the program declares for it. Widen outputs.{output}.bounds, or keep the values inside them: Space culls, sorts and fits shadows by them"))
                } else {
                    None
                }
            }).or_else(|| missed(name, lists, &counts[2 * outputs.len()..])),
            Counted::Lists { name, lists } => missed(name, lists, counts),
            Counted::Steps { name, inputs, issues, step, rate } => past(name, inputs, &counts[2 * FIELDS..], *step, *rate).or_else(|| {
                let (first_steps, first_rows) = counts[2 * FIELDS + 1 + inputs.len()..].split_at(issues.len());
                issues.iter().zip(first_steps).zip(first_rows).filter(|((_, first), _)| **first <= *step).min_by_key(|((_, first), _)| **first)
                    .map(|((message, first), row)| {
                        if *row == u32::MAX {
                            format!("{name}: at step {first}, {message}")
                        } else {
                            format!("{name}: at step {first}, particle {row}, {message}")
                        }
                    })
            }),
            Counted::Simulation { name, fields, inputs, count, step, rate } => fields.iter().enumerate().find_map(|(j, field)| {
                let (wrong, outside) = (counts[2 * j], counts[2 * j + 1]);
                let seconds = f64::from(*step) / f64::from(*rate);
                if wrong > 0 {
                    Some(format!("{name}: {wrong} of {count} elements hold a {field} that isn't a finite number (NaN or infinity) at step {step}, {seconds} s into the simulation. Keep every component finite: guard divisions, square roots and logarithms, and shorten the step with a higher rate if the state blows up"))
                } else if outside > 0 {
                    Some(format!("{name}: {outside} of {count} elements hold a {field} outside the bounds the simulation declares for it at step {step}, {seconds} s into the simulation. Widen state.{field}.bounds, or keep the values inside them: Space culls, sorts and fits shadows by them"))
                } else {
                    None
                }
            }).or_else(|| past(name, inputs, &counts[2 * FIELDS..], *step, *rate)),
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
            Counted::Copies { label, count } => {
                let [scales, tints, overflow] = [counts[0], counts[1], counts[2]];
                if scales > 0 {
                    Some(format!("{label}: {scales} of {count} copies have a scale below 0: a scale is 0 or more on every axis. To mirror the copies, mirror what they copy or the batch"))
                } else if tints > 0 {
                    Some(format!("{label}: {tints} of {count} copies have a tint below 0: a tint is linear light, 0 or more, where 1 keeps the color"))
                } else if overflow > 0 {
                    Some(format!("{label}: {overflow} of {count} copies are placed where their numbers overflow: keep positions and scales within reach of the camera"))
                } else {
                    None
                }
            }
        }
    }
}

/// What a simulation read past an end at or before `step`: its state's, then each input's, from
/// the first step each was read past, `u32::MAX` where none was.
fn past(name: &str, inputs: &[String], firsts: &[u32], step: u32, rate: u32) -> Option<String> {
    let at = |first: u32| (first <= step).then(|| (first, f64::from(first) / f64::from(rate)));
    if let Some((first, seconds)) = firsts.first().copied().and_then(at) {
        return Some(format!("{name}: at step {first}, {seconds} s into the simulation, an element read stateAt(i) past the last element. Read stateAt(i) for i below input.count"));
    }
    inputs.iter().zip(&firsts[1.min(firsts.len())..]).find_map(|(input, &first)| {
        let (first, seconds) = at(first)?;
        Some(format!("{name}: at step {first}, {seconds} s into the simulation, an element read {input} past its end. Read it at indexes below its count"))
    })
}

/// What a program read past the end of its lists, from a count an input: the first list read past.
pub(crate) fn missed(name: &str, lists: &[Option<String>], counts: &[u32]) -> Option<String> {
    lists.iter().zip(counts).find_map(|(list, &reads)| {
        let list = list.as_ref().filter(|_| reads > 0)?;
        Some(format!("{name}: {reads} reads of {list} went past its end. Read it at indexes below its count"))
    })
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
/// `draws` are each batch of copies' indirect draws, for the batches with levels of detail.
#[allow(clippy::too_many_arguments)]
pub(crate) fn record(stage: &Stage, gpu: &Gpu, world: &World, instances: &[Instance], materials: &[Material], frame: &[Material], columns: &Columns, draws: &[Option<wgpu::Buffer>], encoder: &mut wgpu::CommandEncoder, checks: &mut Checks) -> Result<()> {
    if world.computes.is_empty() && world.packs.is_empty() && world.copies.is_empty() {
        return Ok(());
    }
    let mut runs = Vec::with_capacity(world.computes.len());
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
        let mut densities = 0u32;
        let mut limits = Vec::with_capacity(program.outputs.len() * 8);
        for (j, ((output, size), bounds)) in program.outputs.iter().zip(&call.bounds).enumerate() {
            expect(columns, call.outputs[j], call.count, *size, || format!("{name}: the column of {output}"))?;
            let (mut low, mut high) = ([0f32; 4], [0f32; 4]);
            if !bounds.is_empty() {
                if bounds.len() != 2 * size {
                    return Err(failure(format!("{name}: bounds of {output} need {size} lowest and {size} highest values")));
                }
                low[..*size].copy_from_slice(&bounds[..*size]);
                high[..*size].copy_from_slice(&bounds[*size..]);
                bounded |= 1 << j;
            }
            if world.densities.contains(&call.outputs[j]) {
                if *size != 1 {
                    return Err(failure(format!("volume.density needs a scalar grid, got {name}.{output} with {size} components")));
                }
                // A density consumer must never widen the producer's bounds.
                low[0] = low[0].max(0.0);
                if bounds.is_empty() { high[0] = f32::MAX; }
                densities |= 1 << j;
                bounded |= 1 << j;
            }
            limits.extend_from_slice(&low);
            limits.extend_from_slice(&high);
        }
        values.extend_from_slice(&[call.count as f32, stride as f32, bounded as f32, 0.0]);
        values.extend_from_slice(&limits);
        let pictures = call.pictures.len();
        let packed = super::data::pack(name, &program.data, &call.data, values.len() as u64, pictures, |column| columns.floats(column))?;
        let (values, copies) = super::program::values(gpu, "compute values", &values, &packed, columns)?;
        let check = counter(gpu, 2 * program.outputs.len() + program.data.len());
        let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: values.as_entire_binding() }];
        for (i, column) in call.attributes.iter().chain(&call.outputs).enumerate() {
            entries.push(wgpu::BindGroupEntry { binding: 1 + i as u32, resource: columns.get(*column)? });
        }
        entries.push(wgpu::BindGroupEntry { binding: entries.len() as u32, resource: check.as_entire_binding() });
        let scratch;
        let indexed = if matches!(&program.pipeline, super::program::Pipeline::Compute(p) if p.index.is_some())
        {
            let rows = call
                .data
                .first()
                .ok_or_else(|| failure("missing list for spatial index"))?
                .cells[0];
            let words = call
                .count
                .checked_add(rows)
                .ok_or_else(|| failure("too many rows for spatial index"))?;
            let size = u64::from(words) * 4;
            if size > u64::from(gpu.device.limits().max_storage_buffer_binding_size) {
                return Err(failure(format!(
                    "{name}: index needs {size} bytes. Use fewer samples or particles"
                )));
            }
            scratch = gpu.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("ordered list index"),
                size,
                usage: wgpu::BufferUsages::STORAGE,
                mapped_at_creation: false,
            });
            entries.push(wgpu::BindGroupEntry {
                binding: entries.len() as u32,
                resource: scratch.as_entire_binding(),
            });
            Some([words, rows])
        } else {
            None
        };
        // A picture for each 2D grid of four floats: the call's next, or white where numbers fill it.
        let mut given = call.pictures.iter();
        let mut held = Vec::new();
        for _ in program.data.iter().filter(|input| input.pictured()) {
            let picture = match given.next().map(|&index| usize::try_from(index)) {
                None | Some(Err(_)) => &gpu.white,
                Some(Ok(j)) if j < materials.len() => &materials[j],
                Some(Ok(j)) => frame.get(j - materials.len()).ok_or_else(|| failure(format!("{name}: no picture {j}")))?,
            };
            held.push(picture);
        }
        for picture in &held {
            entries.push(wgpu::BindGroupEntry { binding: entries.len() as u32, resource: wgpu::BindingResource::TextureView(&picture.view) });
            entries.push(wgpu::BindGroupEntry { binding: entries.len() as u32, resource: wgpu::BindingResource::Sampler(&picture.sampler) });
        }
        let bindings = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some(name), layout: &program.layout, entries: &entries });
        let lists = program.data.iter().map(|input| input.counted().then(|| input.name().to_owned())).collect();
        checks.0.push(Check { buffer: check, counted: Counted::Program { densities, name: name.clone(), outputs: program.outputs.iter().map(|(output, _)| output.clone()).collect(), lists, count: call.count } });
        runs.push((program, bindings, (across, down), (values, copies), indexed));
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
            layout: &pack.points.layout,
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
    let mut placed = Vec::with_capacity(world.copies.len());
    for (index, batch) in world.copies.iter().enumerate() {
        let label = &batch.label;
        if batch.count == 0 {
            return Err(failure(format!("{label}: copies placed on the GPU need at least one copy")));
        }
        let rows: Vec<f32> = templates(instances, index).flat_map(|row| bytemuck::cast_slice::<Instance, f32>(std::slice::from_ref(row))[INSTANCE_HEADER..].to_vec()).collect();
        if rows.len() != batch.rows as usize * COPY_ROW_FLOATS || rows.is_empty() {
            return Err(failure(format!("{label}: the copies name {} rows to place, and the exposure has {}", batch.rows, rows.len() / COPY_ROW_FLOATS)));
        }
        let (across, down, stride) = grid(gpu, batch.count);
        // The columns hold every copy of the batch, and these are the ones from `first` on.
        let holds = |column: u32, size: usize, what: &str| -> Result<()> {
            let floats = columns.floats(column)?;
            if floats < (u64::from(batch.first) + u64::from(batch.count)) * size as u64 || floats % size as u64 != 0 {
                return Err(failure(format!("{label}: its {what} hold {floats} floats for copies {} to {}", batch.first, batch.first + batch.count)));
            }
            Ok(())
        };
        holds(batch.positions, 3, "positions")?;
        expect(columns, batch.into, batch.count * batch.rows * batch.views(), COPY_ROW_FLOATS, || format!("{label}: its rows"))?;
        let mut present = 0u32;
        let mut optional = |index: i32, size: usize, bit: u32, what: &str| -> Result<wgpu::BindingResource<'_>> {
            match u32::try_from(index) {
                Ok(column) => {
                    holds(column, size, what)?;
                    present |= bit;
                    columns.get(column)
                }
                Err(_) => Ok(gpu.no_points.as_entire_binding()),
            }
        };
        let rotations = optional(batch.rotations, 3, 1, "rotations")?;
        let scales = match batch.scale_size {
            1 => optional(batch.scales, 1, 2, "scales")?,
            3 => optional(batch.scales, 3, 2 | 4, "scales")?,
            size => return Err(failure(format!("{label}: a scale takes 1 or 3 numbers a copy, not {size}"))),
        };
        let tints = optional(batch.tints, 3, 8, "tints")?;
        // What chooses the levels follows the template rows, as copies.wgsl's `choice` reads it.
        let mut rows = rows;
        let (views, details) = match &batch.levels {
            Some(levels) => {
                let views = levels.views.len() / 12;
                let details = levels.details.len() / 16;
                if views == 0 || levels.views.len() % 12 != 0 || levels.details.len() % 16 != 0 || levels.rows.len() != batch.rows as usize * 4 || levels.entries.len() % 4 != 0 {
                    return Err(failure(format!("{label}: its levels of detail disagree with its {} rows", batch.rows)));
                }
                for part in [&levels.views, &levels.details, &levels.rows, &levels.entries] {
                    rows.extend_from_slice(part);
                }
                (views as u32, details as u32)
            }
            None => (0, 0),
        };
        let indirect = match draws.get(index) {
            Some(Some(buffer)) => buffer.clone(),
            _ => counter(gpu, 5),
        };
        let mut uniform: Vec<u32> = vec![batch.count, stride, batch.rows, present, batch.first, views, details, 0];
        uniform.extend(batch.outer.iter().map(|value| value.to_bits()));
        let uniform = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("place copies"), contents: bytemuck::cast_slice(&uniform), usage: wgpu::BufferUsages::UNIFORM });
        let templates = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("copied rows"), contents: bytemuck::cast_slice(&rows), usage: wgpu::BufferUsages::STORAGE });
        super::COUNTERS.uploaded.fetch_add(std::mem::size_of_val(rows.as_slice()) as u64, std::sync::atomic::Ordering::Relaxed);
        let check = counter(gpu, 3);
        let bindings = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("place copies"),
            layout: &pack.copies.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: templates.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: columns.get(batch.positions)? },
                wgpu::BindGroupEntry { binding: 3, resource: rotations },
                wgpu::BindGroupEntry { binding: 4, resource: scales },
                wgpu::BindGroupEntry { binding: 5, resource: tints },
                wgpu::BindGroupEntry { binding: 6, resource: columns.get(batch.into)? },
                wgpu::BindGroupEntry { binding: 7, resource: check.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 8, resource: indirect.as_entire_binding() },
            ],
        });
        checks.0.push(Check { buffer: check, counted: Counted::Copies { label: label.clone(), count: batch.count } });
        placed.push((bindings, (across, down)));
    }
    // As few passes as can be: wgpu orders the dispatches' writes before the reads of the next,
    // and a run whose grids or lists come from columns starts a pass after copying them, so it
    // reads what the runs before it wrote.
    let timed = crate::frame::timing::slot();
    let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("computes"), timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::compute) }).forget_lifetime();
    let mut dispatches = runs.len() + packs.len() + placed.len();
    for (program, bindings, (across, down), (values, copies), indexed) in &runs {
        if !copies.is_empty() {
            drop(pass);
            for (column, at, bytes) in copies {
                encoder.copy_buffer_to_buffer(column, 0, values, *at, *bytes);
            }
            let timed = crate::frame::timing::slot();
            pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("computes"), timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::compute) }).forget_lifetime();
        }
        if let super::program::Pipeline::Compute(pipeline) = &program.pipeline {
            pass.set_bind_group(0, bindings, &[]);
            if let (Some(stages), Some(counts)) = (&pipeline.index, indexed) {
                for (stage, count) in stages.iter().zip(counts) {
                    let (x, y, _) = grid(gpu, *count);
                    pass.set_pipeline(stage);
                    pass.dispatch_workgroups(x, y, 1);
                    dispatches += 1;
                }
            }
            pass.set_pipeline(&pipeline.main);
            pass.dispatch_workgroups(*across, *down, 1);
        }
    }
    super::COUNTERS
        .dispatches
        .fetch_add(dispatches as u64, std::sync::atomic::Ordering::Relaxed);
    for (packer, list) in [(&pack.points, &packs), (&pack.copies, &placed)] {
        if list.is_empty() {
            continue;
        }
        pass.set_pipeline(&packer.pipeline);
        for (bindings, (across, down)) in list {
            pass.set_bind_group(0, bindings, &[]);
            pass.dispatch_workgroups(*across, *down, 1);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::COPY_ROW_FLOATS;
    use crate::layout::{INSTANCE_HEADER, Instance};
    use wgpu::naga;

    fn validate(source: &str) {
        let module = naga::front::wgsl::parse_str(source).unwrap_or_else(|error| panic!("{}", error.emit_to_string(source)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
            .validate(&module)
            .unwrap_or_else(|error| panic!("{}", error.emit_to_string(source)));
    }

    #[test]
    fn the_packs_are_valid_wgsl() {
        validate(include_str!("pack.wgsl"));
        validate(include_str!("../isosurface/extract.wgsl"));
        validate(include_str!("copies.wgsl"));
    }

    #[test]
    fn a_placed_copy_writes_a_row_as_the_instance_buffer_reads_one() {
        // copies.wgsl writes nine vec4 a row, in the order of an instance after its header.
        assert_eq!(COPY_ROW_FLOATS, 9 * 4);
        let at = |name: &str| Instance::FIELDS.iter().find(|field| field.name == name).map(|field| field.offset / 4 - INSTANCE_HEADER);
        for (vec4, field) in [(0, "model_x"), (1, "model_y"), (2, "model_z"), (3, "normal_x"), (4, "normal_y"), (5, "normal_z"), (6, "color"), (7, "roughness"), (8, "skin")] {
            assert_eq!(at(field), Some(vec4 * 4), "{field}");
        }
        assert_eq!(at("finish"), Some(5 * 4 + 3));
        assert_eq!(at("opacity"), Some(6 * 4 + 3));
    }
}
