//! How long the GPU takes over each step of a frame, when a measure asks: each pass writes the time
//! it began and the time it ended, under the step it's part of, and once the frame is drawn the
//! steps are added up. Only the ends of passes can be timed on every GPU (Apple's write no time in
//! between), so a step's time is its passes' together, without the GPU's pauses between them.
//!
//! A GPU starts a pass before the one before it has finished, when the pass waits on what that one
//! draws, as a tiler starts the next pass's vertices during the last one's pixels: a pass is timed
//! from when it started or the pass before it ended, whichever was later, to when it ended. The
//! passes' times then add up to the time the GPU was busy, each moment counted once.
//!
//! Each world a frame shows is drawn apart, its shutter's samples together, on one thread from its
//! first pass to its last: the timer of the world being drawn lives on that thread, and each pass
//! asks it for a slot without being handed it. Each world drawn is told apart, with its samples.

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::failure;
use crate::gpu::Gpu;
use napi::Result;

/// The most passes a frame times: wgpu's limit on a set of queries, two each.
const MOST: u32 = wgpu::QUERY_SET_MAX_QUERIES / 2;

/// Whether frames drawn now are timed.
static MEASURING: AtomicBool = AtomicBool::new(false);
static COVERAGE: AtomicBool = AtomicBool::new(false);

/// What the worlds drawn since the last read took, each apart.
static MEASURED: Mutex<Measured> = Mutex::new(Measured { worlds: Vec::new(), untimed: 0 });

thread_local! {
    static TIMER: RefCell<Option<Timer>> = const { RefCell::new(None) };
}

/// A step of drawing a world on the GPU: its name, how long its passes took in all, and in how
/// many of the world's exposures it ran.
#[derive(Clone, Debug)]
pub(crate) struct Step {
    pub(crate) name: &'static str,
    pub(crate) nanoseconds: f64,
    pub(crate) exposures: u32,
}

/// A world drawn while timed: its exposures, its shutter's samples, and its steps in the order
/// each first ran.
#[derive(Clone, Debug, Default)]
pub(crate) struct World {
    pub(crate) exposures: u32,
    pub(crate) steps: Vec<Step>,
    pub(crate) work: Work,
}

#[derive(Clone, Debug, Default)]
pub(crate) struct Work {
    pub(crate) uploaded_bytes: u64,
    pub(crate) readback_bytes: u64,
    pub(crate) readback_wait_ms: f64,
    pub(crate) target_wait_ms: f64,
    pub(crate) target_hits: u32,
    pub(crate) target_misses: u32,
    pub(crate) column_hits: u32,
    pub(crate) column_misses: u32,
    pub(crate) pipeline_hits: u32,
    pub(crate) pipeline_misses: u32,
    pub(crate) covered_pixels: u32,
    pub(crate) transparent_layers: f64,
    pub(crate) peak_layers: f64,
}

/// The worlds drawn while timed, and how many of them a GPU drew that writes no times at the ends
/// of its passes.
#[derive(Clone, Debug, Default)]
pub(crate) struct Measured {
    pub(crate) worlds: Vec<World>,
    pub(crate) untimed: u32,
}

struct Timer {
    work: Work,
    coverage: Option<super::coverage::Read>,
    main: bool,
    set: wgpu::QuerySet,
    /// The step the passes now made are part of.
    step: &'static str,
    /// The exposure being drawn.
    exposure: u32,
    /// Each pass timed so far: its step and its exposure.
    passes: Vec<(&'static str, u32)>,
}

pub(crate) fn record(f: impl FnOnce(&mut Work)) {
    TIMER.with(|cell| {
        if let Some(timer) = cell.borrow_mut().as_mut() {
            f(&mut timer.work);
        }
    });
}

pub(super) fn main_view() {
    TIMER.with(|cell| {
        if let Some(timer) = cell.borrow_mut().as_mut() {
            timer.main = timer.exposure == 0 && COVERAGE.load(Ordering::Relaxed);
        }
    });
}

pub(super) fn counting() -> bool {
    TIMER.with(|cell| cell.borrow().as_ref().is_some_and(|t| t.main && t.exposure == 0))
}

pub(super) fn record_coverage(read: super::coverage::Read) {
    TIMER.with(|cell| {
        if let Some(timer) = cell.borrow_mut().as_mut() {
            timer.coverage = Some(read);
        }
    });
}

/// Times the frames drawn from now on, or stops.
pub(crate) fn measure(on: bool, coverage: bool) {
    COVERAGE.store(on && coverage, Ordering::Relaxed);
    MEASURING.store(on, Ordering::Relaxed);
}

/// What the worlds drawn while timed since the last call took, in the order they were drawn.
pub(crate) fn take() -> Measured {
    MEASURED.lock().map(|mut measured| std::mem::take(&mut *measured)).unwrap_or_default()
}

/// Starts timing a world on this thread, when worlds are timed and the GPU can.
pub(super) fn begin(gpu: &Gpu) {
    let measuring = MEASURING.load(Ordering::Relaxed);
    let timed = measuring && gpu.device.features().contains(wgpu::Features::TIMESTAMP_QUERY);
    if measuring && !timed {
        if let Ok(mut measured) = MEASURED.lock() {
            measured.untimed += 1;
        }
    }
    let timer = timed.then(|| Timer {
        set: gpu.device.create_query_set(&wgpu::QuerySetDescriptor { label: Some("timing"), ty: wgpu::QueryType::Timestamp, count: MOST * 2 }),
        work: Work::default(),
        coverage: None,
        main: false,
        step: "textures",
        exposure: 0,
        passes: Vec::new(),
    });
    TIMER.with(|cell| *cell.borrow_mut() = timer);
}

/// The step the passes made from now on are part of, in the exposure at `exposure`.
pub(super) fn step(name: &'static str, exposure: u32) {
    TIMER.with(|cell| {
        if let Some(timer) = cell.borrow_mut().as_mut() {
            (timer.step, timer.exposure) = (name, exposure);
        }
    });
}

/// The step the passes made from now on are part of, in the same exposure.
pub(super) fn within(name: &'static str) {
    TIMER.with(|cell| {
        if let Some(timer) = cell.borrow_mut().as_mut() {
            timer.step = name;
        }
    });
}

/// Where a pass writes the times it began and ended: none when the frame isn't timed, or has timed
/// as many passes as it can.
pub(crate) struct Slot {
    set: wgpu::QuerySet,
    first: u32,
}

impl Slot {
    pub(crate) fn render(&self) -> wgpu::RenderPassTimestampWrites<'_> {
        wgpu::RenderPassTimestampWrites { query_set: &self.set, beginning_of_pass_write_index: Some(self.first), end_of_pass_write_index: Some(self.first + 1) }
    }

    pub(crate) fn compute(&self) -> wgpu::ComputePassTimestampWrites<'_> {
        wgpu::ComputePassTimestampWrites { query_set: &self.set, beginning_of_pass_write_index: Some(self.first), end_of_pass_write_index: Some(self.first + 1) }
    }
}

/// A slot for the pass about to be made, under the current step.
pub(crate) fn slot() -> Option<Slot> {
    TIMER.with(|cell| {
        let mut held = cell.borrow_mut();
        let timer = held.as_mut()?;
        let index = u32::try_from(timer.passes.len()).ok().filter(|index| *index < MOST)?;
        timer.passes.push((timer.step, timer.exposure));
        Some(Slot { set: timer.set.clone(), first: index * 2 })
    })
}

/// Ends timing the world on this thread, drawn in `exposures`: reads the times its passes wrote,
/// once they're done, and adds them up by step for `take`.
pub(super) fn finish(gpu: &Gpu, exposures: u32) -> Result<()> {
    let Some(timer) = TIMER.with(|cell| cell.borrow_mut().take()) else { return Ok(()) };
    let count = u32::try_from(timer.passes.len()).map_err(|_| failure("too many passes to time"))? * 2;
    if count == 0 {
        return Ok(());
    }
    let size = u64::from(count) * 8;
    let device = &gpu.device;
    let resolved = device.create_buffer(&wgpu::BufferDescriptor { label: Some("timing"), size, usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
    let read = device.create_buffer(&wgpu::BufferDescriptor { label: Some("timing read"), size, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("timing") });
    encoder.resolve_query_set(&timer.set, 0..count, &resolved, 0);
    encoder.copy_buffer_to_buffer(&resolved, 0, &read, 0, size);
    let submitted = gpu.queue.submit([encoder.finish()]);
    let slice = read.slice(..);
    let (sender, receiver) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |mapped| {
        let _ = sender.send(mapped);
    });
    device.poll(wgpu::PollType::Wait { submission_index: Some(submitted), timeout: None }).map_err(failure)?;
    receiver.recv().map_err(failure)?.map_err(failure)?;
    let ticks: Vec<u64> = bytemuck::cast_slice(&slice.get_mapped_range().map_err(failure)?).to_vec();
    read.unmap();
    let period = f64::from(gpu.queue.get_timestamp_period());
    let mut steps: Vec<Step> = Vec::new();
    let mut seen: HashMap<&'static str, Vec<u32>> = HashMap::new();
    let mut before = 0;
    for (index, (name, exposure)) in timer.passes.iter().enumerate() {
        let (began, ended) = (ticks[index * 2], ticks[index * 2 + 1]);
        let nanoseconds = ended.saturating_sub(began.max(before)) as f64 * period;
        before = before.max(ended);
        let exposures = seen.entry(name).or_default();
        if !exposures.contains(exposure) {
            exposures.push(*exposure);
        }
        match steps.iter_mut().find(|step| step.name == *name) {
            Some(step) => step.nanoseconds += nanoseconds,
            None => steps.push(Step { name, nanoseconds, exposures: 0 }),
        }
    }
    for step in &mut steps {
        step.exposures = seen.get(step.name).map_or(0, |exposures| exposures.len() as u32);
    }
    let mut work = timer.work;
    if let Some(read) = timer.coverage {
        read.collect(gpu, &mut work)?;
    }
    MEASURED.lock().map_err(|_| failure("the timings are unusable after a panic"))?.worlds.push(World { exposures, steps, work });
    Ok(())
}
