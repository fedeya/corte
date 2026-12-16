//! Simulations: state an element carries from one fixed step to the next, stepped on the GPU when
//! an exposure reads it.
//!
//! State n of a run is `update` applied n times to `init`, with nothing else entering: its program,
//! its table of parameters, its count, its rate and its attributes. So state n is the same bits
//! whichever way it's reached: from `init`, from a saved state or from the last one stepped. A
//! frame reads it at its own moment, alone, out of order, on any thread, in any shutter sample.
//!
//! The process keeps each run once, keyed by its program's source and its own identity, whichever
//! stage reads it: two sources of the same rain, or a stage that replaced another, step it once.
//! A run holds its attributes and parameters, two working states that each step reads from and
//! writes to in turn, the states it saved every `every` steps and a ring of the states it read
//! last. To read step n it starts from the nearest state at or before n, steps forward and copies
//! the state at the moment into the exposure's columns, all under the run's lock and in
//! submissions of its own, before the exposure's own work: later steps move only the run's
//! buffers. Saved states across the process share one budget. Each prepared source leases its
//! runs across stage rotations. A run is freed when its last source lets go.

pub(crate) mod source;

use crate::{failure, gpu::{Gpu, entry}};
use napi::bindgen_prelude::Result;
use source::{FIELDS, FIRST_ATTRIBUTE, MISSES, Shape};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::{Arc, Mutex, OnceLock};
use wgpu::util::DeviceExt;

use super::program::WORKGROUP;
use crate::attributes::Columns;
use crate::world::SimulationCall;

/// The bytes of saved states one run keeps at most.
const PER_RUN: u64 = 128 << 20;
/// The states one run saves at most, however small: a seek back steps at most its steps over this.
const SAVES: u64 = 256;
/// The bytes of saved states the whole process keeps at most.
const BUDGET: u64 = 1 << 30;
/// The bytes of recently read states one run keeps at most.
const RECENT: u64 = 64 << 20;
/// Steps a submission records at most, and element-steps: a long or large run is stepped in
/// several submissions, each short enough for the GPU's watchdog.
const TICKS: u32 = 1024;
const ELEMENT_STEPS: u64 = 1 << 24;

/// What simulations have asked of the GPU, for benchmarks: steps run, and bytes held now.
pub(crate) static STEPS: AtomicU64 = AtomicU64::new(0);
pub(crate) static RESIDENT: AtomicU64 = AtomicU64::new(0);
static SAVED: AtomicU64 = AtomicU64::new(0);

/// A simulation program's pipelines, compiled once a process for each source text.
pub(crate) struct Pipelines {
    pub(crate) name: String,
    layout: wgpu::BindGroupLayout,
    init: wgpu::ComputePipeline,
    update: wgpu::ComputePipeline,
    passes: Vec<(wgpu::ComputePipeline, Option<u32>)>,
    temporary: (u32, u32),
    checks: Vec<String>,
    read: wgpu::ComputePipeline,
    pub(crate) state: Vec<(String, usize)>,
    pub(crate) attributes: Vec<usize>,
    /// What it reads by position, after its table.
    inputs: Vec<super::data::Input>,
    /// vec4s of parameters in a row of the table.
    pub(crate) params: usize,
    stride: usize,
    /// Its source, which names a run's program across the process.
    identity: String,
}

static PIPELINES: OnceLock<Mutex<HashMap<String, Arc<Pipelines>>>> = OnceLock::new();

/// The pipelines of a simulation, compiled the first time the process sees its source.
pub(crate) fn compile(gpu: &Gpu, shape: &Shape<'_>) -> Result<Arc<Pipelines>> {
    if shape.state.is_empty() || shape.state.len() > FIELDS {
        return Err(failure(format!("{}: give a simulation one to {FIELDS} state fields", shape.name)));
    }
    let device = &gpu.device;
    let storages = 5 + shape.attributes.len();
    let most = device.limits().max_storage_buffers_per_shader_stage as usize;
    if storages > most {
        return Err(failure(format!("{}: this GPU binds {most} storage buffers a program, room for {} attributes", shape.name, most.saturating_sub(5))));
    }
    let source = source::source(shape)?;
    let mut known = PIPELINES.get_or_init(Mutex::default).lock().map_err(|_| failure("the simulations are unusable after a panic"))?;
    if let Some(made) = known.get(&source) {
        return Ok(Arc::clone(made));
    }
    let buffer = |binding: u32, ty: wgpu::BufferBindingType, dynamic: bool| {
        entry(binding, wgpu::ShaderStages::COMPUTE, wgpu::BindingType::Buffer { ty, has_dynamic_offset: dynamic, min_binding_size: None })
    };
    let read = wgpu::BufferBindingType::Storage { read_only: true };
    let write = wgpu::BufferBindingType::Storage { read_only: false };
    let mut entries = vec![buffer(0, wgpu::BufferBindingType::Uniform, false), buffer(1, wgpu::BufferBindingType::Uniform, true), buffer(2, read, false)];
    let after = FIRST_ATTRIBUTE + shape.attributes.len() as u32;
    for binding in FIRST_ATTRIBUTE..after + 2 {
        entries.push(buffer(binding, if binding == after + 1 && shape.graph.is_some() { write } else { read }, false));
    }
    entries.push(buffer(after + 2, write, false));
    entries.push(buffer(after + 3, write, false));
    let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(shape.name), entries: &entries });
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(shape.name), source: wgpu::ShaderSource::Wgsl(source.as_str().into()) });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some(shape.name), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
    let pipeline = |entry: &str| {
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(shape.name),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            cache: None,
        })
    };
    let (init, update, read) = (pipeline("filmInit"), pipeline("filmUpdate"), pipeline("filmRead"));
    let passes = shape.graph.map(|graph| graph.passes.iter().enumerate().map(|(i, call)| (pipeline(&format!("filmPass{i}")), call.count)).collect()).unwrap_or_default();
    if let Some(error) = pollster::block_on(scope.pop()) {
        return Err(failure(format!("{}: {error}", shape.name)));
    }
    let made = Arc::new(Pipelines {
        name: shape.name.to_owned(),
        layout,
        init,
        update,
        passes,
        temporary: shape.graph.map_or((0, 0), |g| (g.fixed, g.stride)),
        checks: shape.graph.map(|g| g.checks.clone()).unwrap_or_default(),
        read,
        state: shape.state.to_vec(),
        attributes: shape.attributes.iter().map(|(_, size)| *size).collect(),
        inputs: shape.inputs.to_vec(),
        params: crate::frame::params::slots(shape.params).max(1),
        stride: source::stride(shape.state),
        identity: source.clone(),
    });
    known.insert(source, Arc::clone(&made));
    Ok(made)
}

/// The step numbers 0 to `TICKS - 1`, each at an offset of its own, as `filmTick` reads them.
struct Ticks {
    buffer: wgpu::Buffer,
    align: u32,
}

static TICKS_BUFFER: OnceLock<Ticks> = OnceLock::new();

fn ticks(gpu: &Gpu) -> &'static Ticks {
    TICKS_BUFFER.get_or_init(|| {
        let align = gpu.device.limits().min_uniform_buffer_offset_alignment.max(16);
        let mut words = vec![0u32; (TICKS * align / 4) as usize];
        for tick in 0..TICKS {
            words[(tick * align / 4) as usize] = tick;
        }
        let buffer = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("simulation ticks"), contents: bytemuck::cast_slice(&words), usage: wgpu::BufferUsages::UNIFORM });
        Ticks { buffer, align }
    })
}

/// The pipeline that copies a field of a state into a column, made once a process.
struct Unpack {
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
}

static UNPACK: OnceLock<Unpack> = OnceLock::new();

fn unpack(gpu: &Gpu) -> &'static Unpack {
    UNPACK.get_or_init(|| {
        let device = &gpu.device;
        let buffer = |binding: u32, ty: wgpu::BufferBindingType| entry(binding, wgpu::ShaderStages::COMPUTE, wgpu::BindingType::Buffer { ty, has_dynamic_offset: false, min_binding_size: None });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("unpack state"),
            entries: &[buffer(0, wgpu::BufferBindingType::Uniform), buffer(1, wgpu::BufferBindingType::Storage { read_only: true }), buffer(2, wgpu::BufferBindingType::Storage { read_only: false })],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("unpack state"), source: wgpu::ShaderSource::Wgsl(include_str!("unpack.wgsl").into()) });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("unpack state"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("unpack state"),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some("main"),
            compilation_options: Default::default(),
            cache: None,
        });
        Unpack { pipeline, layout }
    })
}

/// Workgroups across and down, and the elements a row of them covers, for `count` elements.
fn grid(gpu: &Gpu, count: u32) -> (u32, u32, u32) {
    let groups = count.div_ceil(WORKGROUP).max(1);
    let across = groups.min(gpu.device.limits().max_compute_workgroups_per_dimension);
    (across, groups.div_ceil(across), across * WORKGROUP)
}

fn state_buffer(gpu: &Gpu, label: &str, bytes: u64) -> wgpu::Buffer {
    gpu.device.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size: bytes, usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false })
}

/// A run's checks: two counts a field from zero, then the first step that read past the end of
/// its state and of each input, from `u32::MAX`, none.
fn counts(gpu: &Gpu, label: &str, inputs: usize) -> wgpu::Buffer {
    let mut words = vec![0u32; MISSES];
    words.resize(MISSES + 1 + inputs, u32::MAX);
    words.resize(words.len().max(4), 0);
    gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents: bytemuck::cast_slice(&words), usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC })
}

fn reserve(bytes: u64) -> bool {
    SAVED.try_update(Relaxed, Relaxed, |held| (held + bytes <= BUDGET).then_some(held + bytes)).is_ok()
}

/// Where a step starts from.
#[derive(Clone, Copy)]
enum From {
    Init,
    Working(usize),
    Saved(u32),
    Recent(usize),
}

/// What a submission of steps records, in order.
enum Op {
    Init(usize),
    Copy(wgpu::Buffer, usize),
    Step { from: usize, tick: u32 },
    Save(usize, wgpu::Buffer),
}

/// One run: its inputs and its states on the GPU.
pub(crate) struct Entry {
    pipelines: Arc<Pipelines>,
    count: u32,
    rate: u32,
    rows: u32,
    /// Bytes of one state.
    bytes: u64,
    table: wgpu::Buffer,
    attributes: Vec<wgpu::Buffer>,
    working: [wgpu::Buffer; 2],
    held: [Option<u32>; 2],
    cur: usize,
    scratch: wgpu::Buffer,
    /// What its steps checked, across every step it ran: their counts of fields go unread, and
    /// the first step that read past an end fails the frames that read it or a later step.
    steps: wgpu::Buffer,
    every: u32,
    most: usize,
    saved: BTreeMap<u32, wgpu::Buffer>,
    recent: VecDeque<(u32, wgpu::Buffer)>,
    recent_most: usize,
    chunk: u32,
    reserved: u64,
    resident: u64,
}

impl Drop for Entry {
    fn drop(&mut self) {
        SAVED.fetch_sub(self.reserved, Relaxed);
        RESIDENT.fetch_sub(self.resident + self.reserved, Relaxed);
    }
}

impl Entry {
    fn new(gpu: &Gpu, pipelines: Arc<Pipelines>, call: &SimulationCall, data: &[Arc<[f32]>]) -> Result<Self> {
        let name = &pipelines.name;
        let held = |index: u32, what: &str| {
            data.get(index as usize).filter(|values| !values.is_empty()).ok_or_else(|| failure(format!("{name}: no array for its {what}")))
        };
        let row = pipelines.params * 4;
        let table = held(call.params, "parameters")?;
        if table.len() % row != 0 {
            return Err(failure(format!("{name}: its table of parameters holds {} floats, not rows of {row}", table.len())));
        }
        // Its inputs follow the table, read once for the whole run.
        let packed = super::data::pack(name, &pipelines.inputs, &call.data, table.len() as u64, 0, |column| Ok(held(column, "inputs")?.len() as u64))?;
        let mut values: Vec<f32> = Vec::with_capacity(packed.floats as usize);
        values.extend_from_slice(table);
        values.extend_from_slice(&packed.headers);
        values.resize(packed.floats as usize, 0.0);
        for (column, at, floats) in &packed.copies {
            let numbers = held(*column, "inputs")?;
            values[*at as usize..(*at + *floats) as usize].copy_from_slice(numbers);
        }
        if call.attributes.len() != pipelines.attributes.len() {
            return Err(failure(format!("{name}: the call disagrees with its program's attributes")));
        }
        let mut attributes = Vec::with_capacity(call.attributes.len());
        for (index, size) in call.attributes.iter().zip(&pipelines.attributes) {
            let values = held(*index, "attributes")?;
            if values.len() as u64 != u64::from(call.count) * *size as u64 {
                return Err(failure(format!("{name}: an attribute holds {} floats for {} elements of {size}", values.len(), call.count)));
            }
            attributes.push(gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("simulation attribute"), contents: bytemuck::cast_slice(values), usage: wgpu::BufferUsages::STORAGE }));
        }
        let stride = pipelines.stride as u64 * 4;
        let bytes = u64::from(call.count) * stride;
        let limits = gpu.device.limits();
        let most = u64::from(limits.max_storage_buffer_binding_size).min(limits.max_buffer_size);
        if bytes > most {
            return Err(failure(format!(
                "{name}: its state takes {} MiB for {} elements, and this GPU holds at most {} MiB in one: give it at most {} elements, or fewer floats of state",
                bytes >> 20, call.count, most >> 20, most / stride
            )));
        }
        let saved = (PER_RUN / bytes).min(SAVES) as u32;
        let every = if saved == 0 { u32::MAX } else { call.steps.div_ceil(saved).max(1) };
        let (fixed, per_element) = pipelines.temporary;
        let temporary = (u64::from(fixed) + u64::from(per_element) * u64::from(call.count)).saturating_mul(4);
        if temporary > most {
            return Err(failure(format!("{name}: intermediate columns need {temporary} bytes, this GPU holds {most}. Reduce count or keep fewer columns live together")));
        }
        let scratch = bytes.max(temporary);
        let work = pipelines.passes.iter().map(|(_, count)| u64::from(count.unwrap_or(call.count))).sum::<u64>() + u64::from(call.count);
        let resident = values.len() as u64 * 4 + attributes.iter().map(wgpu::Buffer::size).sum::<u64>() + 2 * bytes + scratch;
        RESIDENT.fetch_add(resident, Relaxed);
        Ok(Entry {
            count: call.count,
            rate: call.rate,
            rows: (table.len() / row) as u32,
            bytes,
            table: gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("simulation parameters"), contents: bytemuck::cast_slice(&values), usage: wgpu::BufferUsages::STORAGE }),
            attributes,
            working: [state_buffer(gpu, "simulation state", bytes), state_buffer(gpu, "simulation state", bytes)],
            held: [None, None],
            cur: 0,
            scratch: state_buffer(gpu, "simulation read", scratch),
            steps: counts(gpu, "simulation steps", pipelines.inputs.len() + pipelines.checks.len()),
            every,
            most: saved as usize,
            saved: BTreeMap::new(),
            recent: VecDeque::new(),
            recent_most: (RECENT / bytes).min(8) as usize,
            chunk: (ELEMENT_STEPS / work.max(1)).clamp(1, u64::from(TICKS)) as u32,
            reserved: 0,
            resident,
            pipelines,
        })
    }

    /// The header the program reads: how many elements, the step a submission starts at, and,
    /// for a read, how far toward the next step and the bounds of each field.
    fn header(&self, gpu: &Gpu, base: u32, toward: f32, bounds: &[Vec<f32>]) -> Result<wgpu::Buffer> {
        let (_, _, grid) = grid(gpu, self.count);
        // The header: eight words, then each field's lowest and highest values, a vec4 each.
        let mut words = [0u32; 8 + 8 * FIELDS];
        words[..4].copy_from_slice(&[self.count, grid, self.rows, base]);
        words[4] = (self.rate as f32).to_bits();
        words[5] = toward.to_bits();
        let mut bounded = 0u32;
        for (j, ((_, size), box_)) in self.pipelines.state.iter().zip(bounds).enumerate() {
            if box_.is_empty() {
                continue;
            }
            if box_.len() != 2 * size {
                return Err(failure(format!("{}: bounds of {} need {size} lowest and {size} highest values", self.pipelines.name, self.pipelines.state[j].0)));
            }
            // A value the GPU's rounding puts a hair past its bound is inside, as compute's are.
            let slack = |x: f32| 1e-5 * x.abs().max(1.0);
            for k in 0..*size {
                words[8 + 4 * j + k] = (box_[k] - slack(box_[k])).to_bits();
                words[8 + 4 * FIELDS + 4 * j + k] = (box_[size + k] + slack(box_[size + k])).to_bits();
            }
            bounded |= 1 << j;
        }
        words[6] = bounded;
        Ok(gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("simulation header"), contents: bytemuck::cast_slice(&words), usage: wgpu::BufferUsages::UNIFORM }))
    }

    fn group(&self, gpu: &Gpu, header: &wgpu::Buffer, a: &wgpu::Buffer, b: &wgpu::Buffer, out: &wgpu::Buffer, status: &wgpu::Buffer) -> wgpu::BindGroup {
        let ticks = ticks(gpu);
        let mut entries = vec![
            wgpu::BindGroupEntry { binding: 0, resource: header.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding { buffer: &ticks.buffer, offset: 0, size: wgpu::BufferSize::new(16) }) },
            wgpu::BindGroupEntry { binding: 2, resource: self.table.as_entire_binding() },
        ];
        for (i, attribute) in self.attributes.iter().enumerate() {
            entries.push(wgpu::BindGroupEntry { binding: FIRST_ATTRIBUTE + i as u32, resource: attribute.as_entire_binding() });
        }
        let after = FIRST_ATTRIBUTE + self.attributes.len() as u32;
        for (i, buffer) in [a, b, out, status].into_iter().enumerate() {
            entries.push(wgpu::BindGroupEntry { binding: after + i as u32, resource: buffer.as_entire_binding() });
        }
        gpu.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some(&self.pipelines.name), layout: &self.pipelines.layout, entries: &entries })
    }

    /// The nearest state at or before `n` the run holds, and where it is.
    fn nearest(&self, n: u32) -> (u32, From) {
        let mut best = (0, From::Init);
        let consider = |step: u32, from: From, best: &mut (u32, From)| {
            if step <= n && (matches!(best.1, From::Init) || step > best.0) {
                *best = (step, from);
            }
        };
        if let Some((step, _)) = self.saved.range(..=n).next_back() {
            consider(*step, From::Saved(*step), &mut best);
        }
        for (i, (step, _)) in self.recent.iter().enumerate() {
            consider(*step, From::Recent(i), &mut best);
        }
        // A working state wins a tie: it needs no copy.
        for i in 0..2 {
            if let Some(step) = self.held[i] {
                if step <= n && (matches!(best.1, From::Init) || step >= best.0) {
                    best = (step, From::Working(i));
                }
            }
        }
        best
    }

    /// Steps the run until a working state holds step `n`, saving states on the way.
    fn reach(&mut self, gpu: &Gpu, n: u32) -> Result<()> {
        let (at, from) = self.nearest(n);
        // A copy or `init` goes into the working state holding the earlier step, keeping the other.
        let spare = match self.held {
            [Some(a), Some(b)] => usize::from(a > b),
            [None, _] => 0,
            [_, None] => 1,
        };
        let mut ops = Vec::new();
        match from {
            From::Working(i) => self.cur = i,
            From::Init => {
                ops.push(Op::Init(spare));
                self.cur = spare;
            }
            From::Saved(step) => {
                ops.push(Op::Copy(self.saved[&step].clone(), spare));
                self.cur = spare;
            }
            From::Recent(i) => {
                ops.push(Op::Copy(self.recent[i].1.clone(), spare));
                self.cur = spare;
            }
        }
        self.held[self.cur] = Some(at);
        self.forward(gpu, ops, n)
    }

    /// Steps on from the current working state, after `ops`, until it holds step `n`.
    fn forward(&mut self, gpu: &Gpu, mut ops: Vec<Op>, n: u32) -> Result<()> {
        let mut at = self.held[self.cur].ok_or_else(|| failure("a simulation stepped from no state"))?;
        let mut base = at + 1;
        loop {
            let ticks = (n - at).min(self.chunk);
            for tick in 0..ticks {
                let step = base + tick;
                let from = self.cur;
                ops.push(Op::Step { from, tick });
                self.cur = 1 - from;
                self.held[self.cur] = Some(step);
                if step % self.every == 0 && !self.saved.contains_key(&step) && self.saved.len() < self.most && reserve(self.bytes) {
                    let into = state_buffer(gpu, "simulation saved state", self.bytes);
                    self.reserved += self.bytes;
                    RESIDENT.fetch_add(self.bytes, Relaxed);
                    self.saved.insert(step, into.clone());
                    ops.push(Op::Save(self.cur, into));
                }
            }
            self.submit(gpu, base, std::mem::take(&mut ops))?;
            STEPS.fetch_add(u64::from(ticks), Relaxed);
            at += ticks;
            base = at + 1;
            if at >= n {
                return Ok(());
            }
        }
    }

    fn submit(&self, gpu: &Gpu, base: u32, ops: Vec<Op>) -> Result<()> {
        if ops.is_empty() {
            return Ok(());
        }
        let (across, down, _) = grid(gpu, self.count);
        let header = self.header(gpu, base, 0.0, &[])?;
        let [a, b] = &self.working;
        // From working state 0 into 1, and from 1 into 0; `init` writes either, reading nothing.
        let groups = [self.group(gpu, &header, a, &self.scratch, b, &self.steps), self.group(gpu, &header, b, &self.scratch, a, &self.steps)];
        let init = |into: usize| if into == 0 { &groups[1] } else { &groups[0] };
        let align = ticks(gpu).align;
        let mut encoder = gpu.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("simulation steps") });
        let mut ops = ops.into_iter().peekable();
        while let Some(op) = ops.next() {
            match op {
                Op::Copy(from, into) => encoder.copy_buffer_to_buffer(&from, 0, &self.working[into], 0, self.bytes),
                Op::Save(from, into) => encoder.copy_buffer_to_buffer(&self.working[from], 0, &into, 0, self.bytes),
                first @ (Op::Init(_) | Op::Step { .. }) => {
                    // Dispatches in one pass: wgpu orders each one's writes before the next one's reads.
                    let timed = crate::frame::timing::slot();
                    let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("simulation steps"), timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::compute) });
                    let mut next = Some(first);
                    while let Some(op) = next.take() {
                        match op {
                            Op::Init(into) => {
                                pass.set_pipeline(&self.pipelines.init);
                                pass.set_bind_group(0, init(into), &[0]);
                            }
                            Op::Step { from, tick } => {
                                pass.set_bind_group(0, &groups[from], &[tick * align]);
                                for (pipeline, count) in &self.pipelines.passes {
                                    let (x, y, _) = grid(gpu, count.unwrap_or(self.count));
                                    pass.set_pipeline(pipeline);
                                    pass.dispatch_workgroups(x, y, 1);
                                }
                                pass.set_pipeline(&self.pipelines.update);
                            }
                            _ => unreachable!("only dispatches are recorded in a pass"),
                        }
                        pass.dispatch_workgroups(across, down, 1);
                        if matches!(ops.peek(), Some(Op::Init(_) | Op::Step { .. })) {
                            next = ops.next();
                        }
                    }
                }
            }
        }
        super::COUNTERS.dispatches.fetch_add(1, Relaxed);
        gpu.queue.submit([encoder.finish()]);
        Ok(())
    }

    /// Keeps the state at `step`, in working state `from`, among the ones read last.
    fn remember(&mut self, gpu: &Gpu, encoder: &mut wgpu::CommandEncoder, step: u32, from: usize) {
        if self.recent_most == 0 || self.saved.contains_key(&step) || self.recent.iter().any(|(at, _)| *at == step) {
            return;
        }
        let slot = if self.recent.len() < self.recent_most && reserve(self.bytes) {
            self.reserved += self.bytes;
            RESIDENT.fetch_add(self.bytes, Relaxed);
            state_buffer(gpu, "simulation recent state", self.bytes)
        } else if let Some((_, oldest)) = self.recent.pop_front() {
            oldest
        } else {
            return;
        };
        encoder.copy_buffer_to_buffer(&self.working[from], 0, &slot, 0, self.bytes);
        self.recent.push_back((step, slot));
    }

    /// The state at the call's moment in each column it names, and a count of what's wrong with it.
    fn read(&mut self, gpu: &Gpu, call: &SimulationCall, columns: &Columns, checks: &mut super::compute::Checks) -> Result<()> {
        // The cache shares a trajectory, but each caller supplies its own endpoint.
        let n = call.step.min(call.steps);
        let blend = call.toward > 0.0 && n < call.steps;
        if blend {
            // State n and the step after it, each in a working state: from n, one step, so that
            // nothing copied in on the way can take n's place.
            match self.held {
                [Some(a), Some(b)] if a == n && b == n + 1 => self.cur = 1,
                [Some(a), Some(b)] if a == n + 1 && b == n => self.cur = 0,
                _ => {
                    self.reach(gpu, n)?;
                    self.forward(gpu, Vec::new(), n + 1)?;
                }
            }
        } else {
            self.reach(gpu, n)?;
        }
        let before = if blend { 1 - self.cur } else { self.cur };
        let (across, down, grid) = grid(gpu, self.count);
        let header = self.header(gpu, n, if blend { call.toward } else { 0.0 }, &call.bounds)?;
        let status = counts(gpu, "simulation check", self.pipelines.inputs.len());
        let group = self.group(gpu, &header, &self.working[before], &self.working[1 - before], &self.scratch, &status);
        let mut encoder = gpu.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("simulation read") });
        {
            let timed = crate::frame::timing::slot();
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("simulation read"), timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::compute) });
            pass.set_pipeline(&self.pipelines.read);
            pass.set_bind_group(0, &group, &[0]);
            pass.dispatch_workgroups(across, down, 1);
            let unpack = unpack(gpu);
            pass.set_pipeline(&unpack.pipeline);
            let mut offset = 0;
            for ((_, size), column) in self.pipelines.state.iter().zip(&call.outputs) {
                if let Ok(column) = u32::try_from(*column) {
                    let floats = columns.floats(column)?;
                    if floats != u64::from(self.count) * *size as u64 {
                        return Err(failure(format!("{}: a column of its state holds {floats} floats for {} elements of {size}", self.pipelines.name, self.count)));
                    }
                    let uniform = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                        label: Some("unpack state"),
                        contents: bytemuck::cast_slice(&[self.count, grid, self.pipelines.stride as u32, offset as u32, *size as u32, 0, 0, 0]),
                        usage: wgpu::BufferUsages::UNIFORM,
                    });
                    let bindings = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
                        label: Some("unpack state"),
                        layout: &unpack.layout,
                        entries: &[
                            wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
                            wgpu::BindGroupEntry { binding: 1, resource: self.scratch.as_entire_binding() },
                            wgpu::BindGroupEntry { binding: 2, resource: columns.get(column)? },
                        ],
                    });
                    pass.set_bind_group(0, &bindings, &[]);
                    pass.dispatch_workgroups(across, down, 1);
                }
                offset += size;
            }
        }
        self.remember(gpu, &mut encoder, n, before);
        super::COUNTERS.dispatches.fetch_add(1, Relaxed);
        gpu.queue.submit([encoder.finish()]);
        let lists = self.pipelines.inputs.iter().map(|input| input.name().to_owned()).collect::<Vec<_>>();
        checks.simulation(status, self.pipelines.name.clone(), self.pipelines.state.iter().map(|(name, _)| name.clone()).collect(), lists.clone(), self.count, n, self.rate);
        checks.simulation_steps(self.steps.clone(), self.pipelines.name.clone(), lists, self.pipelines.checks.clone(), if blend { n + 1 } else { n }, self.rate);
        Ok(())
    }
}

struct Slot {
    leases: HashSet<u64>,
    entry: Arc<Mutex<Entry>>,
}

static CACHE: OnceLock<Mutex<HashMap<String, Slot>>> = OnceLock::new();

fn cache() -> Result<std::sync::MutexGuard<'static, HashMap<String, Slot>>> {
    CACHE.get_or_init(Mutex::default).lock().map_err(|_| failure("the simulations are unusable after a panic"))
}

/// Gives up `lease`'s hold on every run, freeing the runs no other source holds.
pub(crate) fn release(lease: u64) {
    if let Ok(mut runs) = cache() {
        runs.retain(|_, slot| {
            slot.leases.remove(&lease);
            !slot.leases.is_empty()
        });
    }
}

/// Runs the exposure's simulation reads, each into its columns, before anything else of it.
pub(crate) fn record(stage: &crate::store::Stage, gpu: &Gpu, calls: &[SimulationCall], data: &[Arc<[f32]>], columns: &Columns, checks: &mut super::compute::Checks) -> Result<()> {
    for call in calls {
        let pipelines = stage.simulation_program(call.program)?;
        if call.count == 0 {
            return Err(failure(format!("{}: a run needs at least one element", pipelines.name)));
        }
        if call.outputs.len() != pipelines.state.len() || call.bounds.len() != pipelines.state.len() {
            return Err(failure(format!("{}: the call disagrees with its program's state", pipelines.name)));
        }
        let key = format!("{}\u{0}{}", pipelines.identity, call.key);
        let entry = {
            let mut runs = cache()?;
            let slot = match runs.get_mut(&key) {
                Some(slot) => slot,
                None => {
                    let made = Entry::new(gpu, Arc::clone(&pipelines), call, data)?;
                    runs.entry(key).or_insert(Slot { leases: HashSet::new(), entry: Arc::new(Mutex::new(made)) })
                }
            };
            slot.leases.insert(stage.lease.0);
            Arc::clone(&slot.entry)
        };
        let mut entry = entry.lock().map_err(|_| failure("a simulation is unusable after a panic"))?;
        entry.read(gpu, call, columns, checks)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_run_saves_states_within_its_budget() {
        // 200,000 drops of six floats: 4.8 MB a state, 27 saved within 128 MiB, every 36 of 960 steps.
        let bytes = 200_000u64 * 6 * 4;
        let saved = (PER_RUN / bytes).min(SAVES) as u32;
        assert_eq!(saved, 27);
        assert_eq!(960u32.div_ceil(saved), 36);
        // A state over the run's budget saves none: a seek back steps from `init`.
        assert_eq!(PER_RUN / (PER_RUN + 1), 0);
    }
}
