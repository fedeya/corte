//! A recording: frames drawn straight into their encoders. JavaScript describes
//! each frame the recording asks for and hears of it once it's with its encoder; the pixels stay
//! here, drawn, converted and written on threads of the recording's own.
//!
//! A recording is made of parts. Each writer feeds consecutive frames to a native encoder or
//! to a command on stdin. A few parts are encoded at once, so their frames are asked for
//! in turns, and each part's frames, drawn several at once, are written in order.

use std::collections::{BTreeMap, VecDeque};
use std::io::{Read, Write};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use napi::bindgen_prelude::{Buffer, Error, Float32Array, Object, Result, Uint8Array};
use napi::{Env, JsDeferred, Task};
use napi_derive::napi;
use video_skia::{Assets, Readback, scene};

use super::{
    Output, Pixels, PreparedSpace, Render, Size, SkiaRasterizer, SpaceDraw, TrackedBuffer,
    gpu_workers_at_least, prepared_spaces, rgba_into_yuv420, yuv420_bytes,
};

/// A video-only MP4 piece that can be encoded in this writer.
#[napi(object)]
pub struct H264 {
    pub file: String,
    pub num: i32,
    pub den: i32,
    pub threads: i32,
    pub preset: String,
    pub crf: String,
}

/// A run of consecutive frames and the command that encodes it.
#[napi(object)]
pub struct RecordPart {
    /// Its first frame, and how many it has.
    pub start: u32,
    pub frames: u32,
    /// The program and its arguments. It reads the frames on its standard input.
    pub command: Vec<String>,
    pub h264: Option<H264>,
}

#[napi(object)]
pub struct RecordOptions {
    pub width: i32,
    pub height: i32,
    /// Whether each process is fed planar YUV 4:2:0 (BT.709, limited range), or RGBA as drawn.
    pub yuv: bool,
    /// Drawn over it, as 0xRRGGBBAA, or left transparent without it.
    pub background: Option<u32>,
    pub parts: Vec<RecordPart>,
    /// How many parts are encoded at once.
    pub encoding: u32,
    /// How many frames are drawn at once.
    pub drawing: u32,
}

/// A frame recorded: drawn, and with its encoder's writer.
#[napi(object, object_from_js = false)]
pub struct RecordedFrame {
    pub frame: u32,
    pub raster_ms: f64,
    /// Its average colour, as 0xRRGGBB.
    pub color: u32,
    /// A small picture of it, straight RGBA, now and then.
    pub picture: Option<Buffer>,
    pub picture_width: u32,
    pub picture_height: u32,
    /// Its pixels, when they were asked to be kept.
    pub rgba: Option<TrackedBuffer>,
    pub layer_pixels: Vec<f64>,
    pub sksl_gpu_layers: u32,
    pub sksl_gpu_sources: u32,
    pub space_gpu: u32,
    pub space_cpu: u32,
    pub space_inputs_gpu: u32,
    pub space_inputs_cpu: u32,
}

/// How a part's process ended.
#[napi(object)]
pub struct EndedPart {
    /// Which part, by its place among them.
    pub part: u32,
    /// Its exit code, when it ran and ended by itself.
    pub code: Option<i32>,
    /// The signal that ended it, when one did.
    pub signal: Option<String>,
    /// Why it couldn't be started, when it couldn't.
    pub unavailable: Option<String>,
    /// The end of what it wrote to its standard error.
    pub stderr: String,
    /// It was written every frame of its part.
    pub whole: bool,
    /// The recording ended it, having failed elsewhere or been closed: it didn't end by itself.
    pub stopped: bool,
}

/// What a recording has to say since it was last asked.
#[napi(object, object_from_js = false)]
pub struct Turn {
    /// Frames it has room for, to be described and handed over.
    pub wanted: Vec<u32>,
    pub recorded: Vec<RecordedFrame>,
    pub ended: Vec<EndedPart>,
    /// Every frame is written and every process has ended.
    pub done: bool,
    /// Why it stopped, when a frame couldn't be drawn or a process failed.
    pub failure: Option<String>,
}

struct Recorded {
    frame: u32,
    raster_ms: f64,
    color: u32,
    picture: Option<(Vec<u8>, u32, u32)>,
    rgba: Option<Vec<u8>>,
    layer_pixels: Vec<f64>,
    counts: [u32; 6],
}

enum Source {
    Scene {
        json: String,
        pixels: Vec<Pixels>,
        fields: Vec<Float32Array>,
        spaces: Vec<PreparedSpace>,
        keep: bool,
    },
    Pixels(Uint8Array),
}

struct Job {
    frame: u32,
    part: usize,
    assets: Arc<Assets>,
    source: Source,
}

/// What JavaScript lent a frame, held only to be let go of on its own thread.
#[allow(dead_code)]
enum Lent {
    Layers(Vec<Pixels>, Vec<Float32Array>),
    Frame(Uint8Array),
}

struct Part {
    start: u32,
    end: u32,
    command: Vec<String>,
    #[cfg(libav)]
    h264: Option<H264>,
    /// The next frame to ask for, and the next to write.
    ask: u32,
    write: u32,
    /// Frames asked for and not yet written.
    in_works: usize,
    /// Frames drawn, waiting for the ones before them.
    ready: BTreeMap<u32, Vec<u8>>,
    /// Its process while it runs, where whoever stops the recording reaches it: its writer may be
    /// held by a write the process doesn't take, and only the process ending lets it go.
    process: Option<Arc<Mutex<Child>>>,
    running: bool,
    ended: bool,
}

#[derive(Default)]
struct State {
    parts: Vec<Part>,
    jobs: VecDeque<Job>,
    wanted: Vec<u32>,
    recorded: Vec<Recorded>,
    lent: Vec<Lent>,
    ended: Vec<EndedPart>,
    failure: Option<String>,
    closed: bool,
    /// Parts running, the next to start, and how many have ended.
    running: usize,
    next: usize,
    finished: usize,
    writers: Vec<JoinHandle<()>>,
    /// JavaScript waiting for something to be said: told where it happens, by whichever thread
    /// makes it so. No thread waits on its behalf.
    waiting: Option<Waiting>,
}

struct Shared {
    state: Mutex<State>,
    /// A job for a thread that draws; a frame for a writer.
    work: Condvar,
    ready: Condvar,
    size: Size,
    yuv: bool,
    background: Option<u32>,
    on_gpu: bool,
    encoding: usize,
    /// How many of a part's frames are in the works at once.
    room: usize,
    /// Buffers used before: of RGBA, and of what the processes are fed.
    drawn: Mutex<Vec<Vec<u8>>>,
    fed: Mutex<Vec<Vec<u8>>>,
    pictured: Mutex<Option<Instant>>,
}

/// A turn asked for and not yet answered. What answers it runs on JavaScript's thread.
type Waiting = JsDeferred<Turn, Box<dyn FnOnce(Env) -> Result<Turn> + Send>>;

// A picture of a frame this often at most, this wide at most.
const PICTURE_EVERY: Duration = Duration::from_millis(80);
const PICTURE_WIDTH: u32 = 192;

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn rgba_bytes(&self) -> usize {
        self.size.0 as usize * self.size.1 as usize * 4
    }

    fn take(pool: &Mutex<Vec<Vec<u8>>>) -> Vec<u8> {
        pool.lock().unwrap_or_else(PoisonError::into_inner).pop().unwrap_or_default()
    }

    fn give(pool: &Mutex<Vec<Vec<u8>>>, buffer: Vec<u8>, most: usize) {
        let mut pool = pool.lock().unwrap_or_else(PoisonError::into_inner);
        if pool.len() < most {
            pool.push(buffer);
        }
    }

    /// Stops the processes running: a writer held by one that doesn't take its frames, or doesn't
    /// end, is let go. Never waits on a process, so it can be called with the state held.
    fn kill(state: &State) {
        for process in state.parts.iter().filter_map(|part| part.process.as_ref()) {
            let _ = process.lock().unwrap_or_else(PoisonError::into_inner).kill();
        }
    }

    /// Answers the turn JavaScript waits on, once there's something to say. Called with the
    /// state held, wherever something may have come to be said.
    fn tell(&self, state: &mut State) {
        if state.waiting.is_none() {
            return;
        }
        let done = state.finished == state.parts.len();
        // A failure is told once every process has been heard of, so its log comes with it.
        let failed = state.failure.is_some() && state.running == 0;
        let news = !state.wanted.is_empty() || !state.recorded.is_empty() || !state.lent.is_empty();
        if !(done || failed || state.closed || (news && state.failure.is_none())) {
            return;
        }
        let turned = Turned {
            wanted: if state.failure.is_some() { Vec::new() } else { std::mem::take(&mut state.wanted) },
            recorded: std::mem::take(&mut state.recorded),
            lent: std::mem::take(&mut state.lent),
            ended: std::mem::take(&mut state.ended),
            done: done && state.failure.is_none(),
            failure: if failed || state.closed {
                Some(state.failure.clone().unwrap_or_else(|| "the recording was closed".to_owned()))
            } else {
                None
            },
        };
        if let Some(waiting) = state.waiting.take() {
            waiting.resolve(Box::new(move |_env| Ok(turned.told())));
        }
    }

    fn fail(&self, state: &mut State, why: String) {
        if state.failure.is_none() {
            state.failure = Some(why);
        }
        Self::kill(state);
        self.tell(state);
        self.work.notify_all();
        self.ready.notify_all();
    }
}

/// Starts the parts there's room for and asks for their frames, in turns. Called with the state held.
fn schedule(shared: &Arc<Shared>, state: &mut State) {
    if state.failure.is_some() || state.closed {
        return;
    }
    while state.running < shared.encoding && state.next < state.parts.len() {
        let at = state.next;
        state.next += 1;
        state.running += 1;
        state.parts[at].running = true;
        let shared = Arc::clone(shared);
        state.writers.push(std::thread::spawn(move || write_part(&shared, at)));
    }
    loop {
        let mut asked = false;
        for part in state.parts.iter_mut().filter(|part| part.running && !part.ended) {
            if part.in_works < shared.room && part.ask < part.end {
                state.wanted.push(part.ask);
                part.ask += 1;
                part.in_works += 1;
                asked = true;
            }
        }
        if !asked {
            break;
        }
    }
    shared.tell(state);
}

// How much of what a process says is kept: its end.
const SAID: usize = 8192;

/// Keeps the end of what a process writes to its standard error, as it's read.
fn tail(mut stderr: impl Read, said: &Mutex<Vec<u8>>) {
    let mut chunk = [0u8; 4096];
    while let Ok(read) = stderr.read(&mut chunk) {
        if read == 0 {
            break;
        }
        let mut said = said.lock().unwrap_or_else(PoisonError::into_inner);
        said.extend_from_slice(&chunk[..read]);
        if said.len() > 2 * SAID {
            let over = said.len() - SAID;
            said.drain(..over);
        }
    }
}

/// The signal that ended a process, by name where it has the same number everywhere.
#[cfg(unix)]
fn signal_of(status: ExitStatus) -> Option<String> {
    use std::os::unix::process::ExitStatusExt;
    status.signal().map(|signal| match signal {
        1 => "SIGHUP".to_owned(),
        2 => "SIGINT".to_owned(),
        3 => "SIGQUIT".to_owned(),
        4 => "SIGILL".to_owned(),
        6 => "SIGABRT".to_owned(),
        8 => "SIGFPE".to_owned(),
        9 => "SIGKILL".to_owned(),
        11 => "SIGSEGV".to_owned(),
        13 => "SIGPIPE".to_owned(),
        15 => "SIGTERM".to_owned(),
        other => format!("signal {other}"),
    })
}

/// Windows ends a process with an exit code, never a signal.
#[cfg(not(unix))]
fn signal_of(_status: ExitStatus) -> Option<String> {
    None
}

/// Feed either writer in order, returning false on cancellation. Only a successful
/// write gives a slot back to the scheduler, so neither path can run ahead.
fn feed_part<E>(
    shared: &Arc<Shared>,
    at: usize,
    mut write: impl FnMut(&[u8]) -> std::result::Result<(), E>,
) -> std::result::Result<bool, E> {
    loop {
        let frame = {
            let mut state = shared.lock();
            loop {
                if state.failure.is_some() || state.closed {
                    return Ok(false);
                }
                let part = &mut state.parts[at];
                if part.write == part.end {
                    return Ok(true);
                }
                let next = part.write;
                if let Some(frame) = part.ready.remove(&next) {
                    break frame;
                }
                state = shared.ready.wait(state).unwrap_or_else(PoisonError::into_inner);
            }
        };
        let wrote = write(&frame);
        Shared::give(&shared.fed, frame, 4 * shared.encoding * shared.room);
        wrote?;
        let mut state = shared.lock();
        let part = &mut state.parts[at];
        part.write += 1;
        part.in_works -= 1;
        schedule(shared, &mut state);
    }
}

/// Open a writer for the part, then feed it the frames in order as they are drawn.
fn write_part(shared: &Arc<Shared>, at: usize) {
    let end = |code: Option<i32>, signal: Option<String>, unavailable: Option<String>, stderr: String| {
        let mut state = shared.lock();
        let part = &mut state.parts[at];
        part.ended = true;
        part.running = false;
        part.process = None;
        let whole = part.write == part.end;
        part.ready.clear();
        // Encoded: written every frame, and exited well. Anything else ends the recording.
        let encoded = unavailable.is_none() && code == Some(0) && whole;
        let stopped = !encoded && (state.failure.is_some() || state.closed);
        state.running -= 1;
        state.finished += 1;
        state.ended.push(EndedPart {
            part: at as u32,
            code,
            signal,
            unavailable,
            stderr,
            whole,
            stopped,
        });
        if encoded {
            schedule(shared, &mut state);
        } else if !state.closed {
            shared.fail(&mut state, format!("the process of part {at} failed"));
        }
        shared.tell(&mut state);
    };
    #[cfg(libav)]
    {
        let spec = shared.lock().parts[at].h264.take();
        if let Some(opened) = spec.and_then(|spec| super::av::Encoder::try_open(shared.size, &spec)) {
            let result = opened.and_then(|mut encoder| {
                if feed_part(shared, at, |frame| encoder.write(frame))? {
                    encoder.finish()
                } else {
                    Err("encoding cancelled".into())
                }
            });
            return match result {
                Ok(()) => end(Some(0), None, None, String::new()),
                Err(reason) => end(Some(1), None, None, reason),
            };
        }
    }
    let command = shared.lock().parts[at].command.clone();
    let Some((program, arguments)) = command.split_first() else {
        return end(None, None, Some("no command".to_owned()), String::new());
    };
    let mut child = match Command::new(program)
        .args(arguments)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(child) => child,
        Err(error) => return end(None, None, Some(error.to_string()), String::new()),
    };
    let said = Arc::new(Mutex::new(Vec::new()));
    let reading = child.stderr.take().map(|stderr| {
        let said = Arc::clone(&said);
        std::thread::spawn(move || tail(stderr, &said))
    });
    let mut stdin = child.stdin.take();
    // From here the process is where a recording that stops can end it. This thread holds it only
    // for an instant at a time, never while it waits.
    let child = Arc::new(Mutex::new(child));
    shared.lock().parts[at].process = Some(Arc::clone(&child));
    let stopped = matches!(feed_part(shared, at, |frame| {
        stdin.as_mut().ok_or(())?.write_all(frame).map_err(|_| ())
    }), Ok(false));
    drop(stdin);
    if stopped {
        let _ = child.lock().unwrap_or_else(PoisonError::into_inner).kill();
    }
    // Its exit code, asked for rather than waited on: this thread never holds the process while
    // it waits, so stopping it is never kept out.
    let status = loop {
        match child.lock().unwrap_or_else(PoisonError::into_inner).try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => std::thread::sleep(Duration::from_millis(1)),
            Err(_) => break None,
        }
    };
    // What it said ends with it, unless a process of its own still holds its output: that one is
    // given a moment and no more, and what was read by then is what's told.
    let until = Instant::now() + Duration::from_millis(500);
    while reading.as_ref().is_some_and(|reading| !reading.is_finished()) && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(1));
    }
    let stderr = {
        let said = said.lock().unwrap_or_else(PoisonError::into_inner);
        String::from_utf8_lossy(&said[said.len().saturating_sub(SAID)..]).into_owned()
    };
    end(status.and_then(|s| s.code()), status.and_then(signal_of), None, stderr);
}

// Sample only what the progress view shows. Expanding a whole YUV frame here
// would undo the saving of reading just its three planes from the GPU.
fn preview_pixel(bytes: &[u8], width: usize, height: usize, x: usize, y: usize) -> [u8; 4] {
    let luma = width * height;
    let chroma = (y / 2) * (width / 2) + x / 2;
    let y = i32::from(bytes[y * width + x]) - 16;
    let u = i32::from(bytes[luma + chroma]) - 128;
    let v = i32::from(bytes[luma + luma / 4 + chroma]) - 128;
    // Inverse BT.709 limited, with eight fractional bits.
    let channel = |c: i32| ((298 * y + c + 128) >> 8).clamp(0, 255) as u8;
    [channel(459 * v), channel(-55 * u - 136 * v), channel(541 * u), 255]
}

/// A frame's average colour and, now and then, a small picture of it.
fn glance(shared: &Shared, bytes: &[u8], yuv: bool) -> (u32, Option<(Vec<u8>, u32, u32)>) {
    let (width, height) = (shared.size.0 as usize, shared.size.1 as usize);
    let pixel = |x, y| {
        if yuv {
            preview_pixel(bytes, width, height, x, y)
        } else {
            let at = (y * width + x) * 4;
            [bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]
        }
    };
    let step = (width.max(height) / 96).max(1);
    let (mut r, mut g, mut b, mut n) = (0u64, 0u64, 0u64, 0u64);
    for y in (0..height).step_by(step) {
        for x in (0..width).step_by(step) {
            let [red, green, blue, alpha] = pixel(x, y);
            // Over black, as a movie without transparency shows it.
            let a = u64::from(alpha);
            r += u64::from(red) * a / 255;
            g += u64::from(green) * a / 255;
            b += u64::from(blue) * a / 255;
            n += 1;
        }
    }
    let n = n.max(1);
    let color = ((r / n) as u32) << 16 | ((g / n) as u32) << 8 | (b / n) as u32;
    let due = {
        let mut pictured = shared.pictured.lock().unwrap_or_else(PoisonError::into_inner);
        let due = pictured.is_none_or(|at| at.elapsed() >= PICTURE_EVERY);
        if due {
            *pictured = Some(Instant::now());
        }
        due
    };
    if !due {
        return (color, None);
    }
    let small_width = (width as u32).min(PICTURE_WIDTH).max(1);
    let small_height = ((height as u64 * u64::from(small_width)) / width.max(1) as u64).max(1) as u32;
    let mut small = Vec::with_capacity(small_width as usize * small_height as usize * 4);
    for y in 0..small_height as usize {
        let from_y = y * height / small_height as usize;
        for x in 0..small_width as usize {
            small.extend_from_slice(&pixel(x * width / small_width as usize, from_y));
        }
    }
    (color, Some((small, small_width, small_height)))
}

/// Draws a frame, or takes its pixels, and makes of it what its process is fed.
fn record(shared: &Shared, job: Job) -> (std::result::Result<(Vec<u8>, Recorded), String>, Option<Lent>) {
    let Job { frame, assets, source, .. } = job;
    let (width, height) = (shared.size.0 as u32, shared.size.1 as u32);
    let started = Instant::now();
    let feed = |rgba: &[u8]| -> Result<Vec<u8>> {
        let mut fed = Shared::take(&shared.fed);
        if shared.yuv {
            fed.resize(yuv420_bytes(width, height), 0);
            rgba_into_yuv420(rgba, width, height, &mut fed)?;
        } else {
            fed.clear();
            fed.extend_from_slice(rgba);
        }
        Ok(fed)
    };
    match source {
        Source::Pixels(rgba) => {
            let made = if rgba.len() != shared.rgba_bytes() {
                Err(format!(
                    "frame {frame} is {} bytes of RGBA, not the {} of a {width}×{height} frame",
                    rgba.len(),
                    shared.rgba_bytes()
                ))
            } else {
                feed(&rgba).map_err(|error| format!("frame {frame}: {}", error.reason)).map(|fed| {
                    let (color, picture) = glance(shared, &rgba, false);
                    let recorded = Recorded {
                        frame,
                        raster_ms: started.elapsed().as_secs_f64() * 1000.,
                        color,
                        picture,
                        rgba: None,
                        layer_pixels: Vec::new(),
                        counts: [0; 6],
                    };
                    (fed, recorded)
                })
            };
            (made, Some(Lent::Frame(rgba)))
        }
        Source::Scene { json, pixels, fields, spaces, keep } => {
            let root: scene::Node = match serde_json::from_str(&json) {
                Ok(root) => root,
                Err(error) => {
                    return (Err(format!("frame {frame} can't be read: {error}")), Some(Lent::Layers(pixels, fields)));
                }
            };
            drop(json);
            // Kept frames must be reusable as straight RGBA. Skia's planar read
            // requires even dimensions and a GPU-backed opaque surface.
            let planar = shared.background.filter(|_| {
                shared.yuv && shared.on_gpu && !keep && width % 2 == 0 && height % 2 == 0
            });
            let mut render = Render {
                assets,
                root,
                size: shared.size,
                on_gpu: shared.on_gpu,
                pixels,
                fields,
                spaces,
                output: match planar {
                    Some(color) => Output::Pixels(Readback::Yuv420(super::background_color(color))),
                    None => Output::rgba(shared.background),
                },
                buffer: Shared::take(if planar.is_some() || (!shared.yuv && !keep) { &shared.fed } else { &shared.drawn }),
            };
            let drawn = render.compute();
            let lent = Lent::Layers(std::mem::take(&mut render.pixels), std::mem::take(&mut render.fields));
            drop(render);
            let made = drawn
                .and_then(|drawn| {
                    let raster_ms = started.elapsed().as_secs_f64() * 1000.;
                    let (color, picture) = glance(shared, &drawn.bytes, planar.is_some());
                    let (fed, rgba) = if planar.is_some() || (!shared.yuv && !keep) {
                        (drawn.bytes, None)
                    } else {
                        let fed = feed(&drawn.bytes)?;
                        if keep {
                            (fed, Some(drawn.bytes))
                        } else {
                            Shared::give(&shared.drawn, drawn.bytes, 2 * shared.encoding * shared.room);
                            (fed, None)
                        }
                    };
                    let recorded = Recorded {
                        frame,
                        raster_ms,
                        color,
                        picture,
                        rgba,
                        layer_pixels: drawn.layer_pixels,
                        counts: [
                            drawn.sksl_gpu_layers,
                            drawn.sksl_gpu_sources,
                            drawn.space_gpu,
                            drawn.space_cpu,
                            drawn.space_inputs_gpu,
                            drawn.space_inputs_cpu,
                        ],
                    };
                    Ok((fed, recorded))
                })
                .map_err(|error| format!("frame {frame}: {}", error.reason));
            (made, Some(lent))
        }
    }
}

/// A thread that draws: a job at a time, each handed to its part's writer.
fn draw(shared: &Arc<Shared>) {
    loop {
        let job = {
            let mut state = shared.lock();
            loop {
                if state.failure.is_some() || state.closed {
                    return;
                }
                if let Some(job) = state.jobs.pop_front() {
                    break job;
                }
                state = shared.work.wait(state).unwrap_or_else(PoisonError::into_inner);
            }
        };
        let (frame, part) = (job.frame, job.part);
        let (made, lent) = record(shared, job);
        let mut state = shared.lock();
        state.lent.extend(lent);
        match made {
            Ok((fed, recorded)) => {
                state.parts[part].ready.insert(frame, fed);
                state.recorded.push(recorded);
                shared.ready.notify_all();
                shared.tell(&mut state);
            }
            Err(why) => shared.fail(&mut state, why),
        }
    }
}

#[napi]
pub struct Recording {
    shared: Arc<Shared>,
    drawers: Mutex<Vec<JoinHandle<()>>>,
}

impl Recording {
    /// The part a frame belongs to, once it was asked for.
    fn part_of(state: &State, frame: u32) -> Result<usize> {
        state
            .parts
            .iter()
            .position(|part| (part.start..part.ask).contains(&frame))
            .ok_or_else(|| Error::from_reason(format!("frame {frame} wasn't asked for")))
    }

    fn hand(&self, frame: u32, assets: Arc<Assets>, source: Source) -> Result<()> {
        let mut state = self.shared.lock();
        // A recording that stopped takes no more: what it was lent is let go of here.
        if state.failure.is_some() || state.closed {
            return Ok(());
        }
        let part = Self::part_of(&state, frame)?;
        state.jobs.push_back(Job { frame, part, assets, source });
        self.shared.work.notify_one();
        Ok(())
    }

    // Through `&self`: a turn still waiting holds the recording, and closing has to end it.
    fn stop(&self) {
        let writers = {
            let mut state = self.shared.lock();
            state.closed = true;
            // Before its threads are waited for: a writer may be held by its process.
            Shared::kill(&state);
            self.shared.tell(&mut state);
            self.shared.work.notify_all();
            self.shared.ready.notify_all();
            std::mem::take(&mut state.writers)
        };
        let drawers = std::mem::take(&mut *self.drawers.lock().unwrap_or_else(PoisonError::into_inner));
        for thread in drawers.into_iter().chain(writers) {
            let _ = thread.join();
        }
        // Now that no thread holds any, what JavaScript lent is let go of on its thread.
        let mut state = self.shared.lock();
        state.jobs.clear();
        state.lent.clear();
        state.recorded.clear();
        for part in &mut state.parts {
            part.ready.clear();
        }
    }
}

impl Drop for Recording {
    fn drop(&mut self) {
        self.stop();
    }
}

/// What a recording has to say, as it leaves the threads that made it.
struct Turned {
    wanted: Vec<u32>,
    recorded: Vec<Recorded>,
    lent: Vec<Lent>,
    ended: Vec<EndedPart>,
    done: bool,
    failure: Option<String>,
}

impl Turned {
    /// As JavaScript takes it. On its thread: what it lent is let go of here.
    fn told(self) -> Turn {
        drop(self.lent);
        Turn {
            wanted: self.wanted,
            recorded: self
                .recorded
                .into_iter()
                .map(|recorded| {
                    let (picture, picture_width, picture_height) = match recorded.picture {
                        Some((picture, width, height)) => (Some(Buffer::from(picture)), width, height),
                        None => (None, 0, 0),
                    };
                    let [sksl_gpu_layers, sksl_gpu_sources, space_gpu, space_cpu, space_inputs_gpu, space_inputs_cpu] =
                        recorded.counts;
                    RecordedFrame {
                        frame: recorded.frame,
                        raster_ms: recorded.raster_ms,
                        color: recorded.color,
                        picture,
                        picture_width,
                        picture_height,
                        rgba: recorded.rgba.map(TrackedBuffer),
                        layer_pixels: recorded.layer_pixels,
                        sksl_gpu_layers,
                        sksl_gpu_sources,
                        space_gpu,
                        space_cpu,
                        space_inputs_gpu,
                        space_inputs_cpu,
                    }
                })
                .collect(),
            ended: self.ended,
            done: self.done,
            failure: self.failure,
        }
    }
}

#[napi]
impl Recording {
    /// What happened since it was last asked, once something has: the frames it wants, the ones
    /// it recorded, the processes that ended. One at a time.
    ///
    /// A promise settled by whichever thread makes something to say, not a task that waits for
    /// it: tasks run on the few threads every addon shares, a draw asked for while a frame is
    /// described among them, and recordings waiting there would leave none to draw on.
    #[napi(ts_return_type = "Promise<Turn>")]
    pub fn turn<'env>(&self, env: &'env Env) -> Result<Object<'env>> {
        let (waiting, promise) = env.create_deferred()?;
        let mut state = self.shared.lock();
        if state.waiting.is_some() {
            return Err(Error::from_reason("a recording is asked for one turn at a time"));
        }
        state.waiting = Some(waiting);
        self.shared.tell(&mut state);
        Ok(promise)
    }

    /// Hands over a frame it asked for, as JSON, to be drawn with `renderer`'s assets.
    #[napi]
    #[allow(clippy::too_many_arguments)]
    pub fn draw(
        &self,
        renderer: &SkiaRasterizer,
        frame: u32,
        json: String,
        pixels: Vec<Pixels>,
        stages: Option<Vec<&corte_space::Renderer>>,
        spaces: Option<Vec<SpaceDraw>>,
        keep: bool,
        fields: Vec<Float32Array>,
    ) -> Result<()> {
        let assets = renderer.assets()?;
        let spaces = prepared_spaces(stages, spaces)?;
        self.hand(frame, assets, Source::Scene { json, pixels, fields, spaces, keep })
    }

    /// Hands over a frame it asked for, already drawn: straight RGBA.
    #[napi]
    pub fn put(&self, renderer: &SkiaRasterizer, frame: u32, rgba: Uint8Array) -> Result<()> {
        let assets = renderer.assets()?;
        self.hand(frame, assets, Source::Pixels(rgba))
    }

    /// Stops it: a frame it asked for can't be described.
    #[napi]
    pub fn abandon(&self, why: String) {
        let mut state = self.shared.lock();
        self.shared.fail(&mut state, why);
    }

    /// Ends it, whatever it was doing: its processes are stopped and its threads joined.
    #[napi]
    pub fn close(&self) {
        self.stop();
    }
}

#[napi]
impl SkiaRasterizer {
    /// Starts recording frames into the processes of `options.parts`.
    #[napi]
    pub fn record(&self, options: RecordOptions) -> Result<Recording> {
        if options.width <= 0 || options.height <= 0 {
            return Err(Error::from_reason("a recording needs a size"));
        }
        // In the film's order and apart: a render that reuses some pieces records the rest, with
        // gaps where the ones it kept go.
        let mut next = 0;
        let mut parts = Vec::with_capacity(options.parts.len());
        for part in options.parts {
            let end = part.start.checked_add(part.frames);
            let Some(end) = end.filter(|_| part.start >= next && part.frames > 0 && !part.command.is_empty()) else {
                return Err(Error::from_reason(
                    "a recording's parts are in the film's order and don't overlap, and each has frames and a command",
                ));
            };
            next = end;
            parts.push(Part {
                start: part.start,
                end: next,
                command: part.command,
                #[cfg(libav)]
                h264: part.h264.filter(|_| options.yuv),
                ask: part.start,
                write: part.start,
                in_works: 0,
                ready: BTreeMap::new(),
                process: None,
                running: false,
                ended: false,
            });
        }
        if parts.is_empty() {
            return Err(Error::from_reason("a recording has at least one part"));
        }
        let drawing = options.drawing.clamp(1, 64) as usize;
        let encoding = (options.encoding.max(1) as usize).min(parts.len());
        if self.on_gpu {
            gpu_workers_at_least(drawing);
        }
        let shared = Arc::new(Shared {
            state: Mutex::new(State { parts, ..State::default() }),
            work: Condvar::new(),
            ready: Condvar::new(),
            size: (options.width, options.height),
            yuv: options.yuv,
            background: options.background,
            on_gpu: self.on_gpu,
            encoding,
            // Twice what's drawn at once, shared among the parts: a frame waiting for each drawing.
            room: (2 * drawing).div_ceil(encoding).max(2),
            drawn: Mutex::new(Vec::new()),
            fed: Mutex::new(Vec::new()),
            pictured: Mutex::new(None),
        });
        let drawers = (0..drawing)
            .map(|_| {
                let shared = Arc::clone(&shared);
                std::thread::spawn(move || draw(&shared))
            })
            .collect();
        schedule(&shared, &mut shared.lock());
        Ok(Recording { shared, drawers: Mutex::new(drawers) })
    }
}
