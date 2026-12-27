mod audio;
#[cfg(libav)]
mod av;
mod convolution;
mod font;
mod record;
mod region;

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError};

// The Space crate registers its Node-API exports in this addon.
use corte_space as _;

use corte_effects::{LayerFilter, Placement};
use napi::bindgen_prelude::{
    AsyncTask, Buffer, BufferSlice, Error, Float32Array, Result, ToNapiValue, TypeName, Uint8Array,
    Unknown,
};
use napi::{Env, JsValue, Task, ValueType, sys};
use napi_derive::napi;
use video_skia::runtime_shader;
use video_skia::{
    Assets, Color, Drawing, Gpu, GpuContext, Picture, Rasterizer, Readback, SpaceBridge, SpaceInputImage,
    scene,
};

fn failure(error: anyhow::Error) -> Error {
    Error::from_reason(format!("{error:#}"))
}

thread_local! {
    // A worker draws one frame at a time. Keep a bounded set of recently used surface sizes.
    static SURFACES: RefCell<Surfaces> = const { RefCell::new(Surfaces(Vec::new())) };
}

type OpenedGpu = (Arc<Gpu>, i32);
static GPU: OnceLock<std::result::Result<OpenedGpu, String>> = OnceLock::new();

fn gpu() -> Result<&'static OpenedGpu> {
    GPU.get_or_init(|| Gpu::open().map_err(|error| format!("{error:#}")))
        .as_ref()
        .map_err(|error| Error::from_reason(error.as_str()))
}

type Size = (i32, i32);

#[derive(Default)]
struct Surfaces(Vec<(Size, Rasterizer)>);

impl Surfaces {
    fn draw(
        &mut self,
        size: Size,
        make: impl FnOnce() -> anyhow::Result<Rasterizer>,
        drawing: Drawing<'_>,
        readback: Readback,
        mut pixels: Vec<u8>,
    ) -> Result<Vec<u8>> {
        let mut renderer = match self.0.iter().position(|(cached, _)| *cached == size) {
            Some(index) => self.0.remove(index).1,
            None => make().map_err(failure)?,
        };
        // Every pixel is read over: a buffer used before needs no clearing.
        let bytes = match readback {
            Readback::Rgba(_) => renderer.frame_bytes(),
            Readback::Yuv420(_) => yuv420_bytes(size.0 as u32, size.1 as u32),
        };
        pixels.resize(bytes, 0);
        renderer
            .draw(drawing, &mut pixels, readback)
            .map_err(failure)?;
        const BUDGET: usize = 32 * 1024 * 1024;
        if renderer.frame_bytes() <= BUDGET {
            self.0.push((size, renderer));
            while self.0.len() > 4
                || self.0.iter().map(|(_, r)| r.frame_bytes()).sum::<usize>() > BUDGET
            {
                self.0.remove(0);
            }
        }
        Ok(pixels)
    }
}

struct Worker {
    surfaces: Surfaces,
    context: GpuContext,
}

// SAFETY: the worker owns its context, surfaces and their references. The pool gives them all
// to one thread at a time, as required by the Metal and Vulkan contexts.
unsafe impl Send for Worker {}

struct Workers {
    idle: Vec<Worker>,
    count: usize,
}

static WORKERS: Mutex<Workers> = Mutex::new(Workers {
    idle: Vec::new(),
    count: 0,
});
static RETURNED: Condvar = Condvar::new();
// How many GPU contexts draw at once. Two serve frames asked for one by one, whose pixels go back
// to JavaScript; a recording, which draws on threads of its own, raises it to what it draws at once.
static GPU_WORKERS: AtomicUsize = AtomicUsize::new(2);
const GPU_WORKERS_MOST: usize = 8;

fn gpu_workers_at_least(count: usize) {
    GPU_WORKERS.fetch_max(count.min(GPU_WORKERS_MOST), Ordering::Relaxed);
}

struct Lent(Option<Worker>);

impl Drop for Lent {
    fn drop(&mut self) {
        if let Some(worker) = self.0.take() {
            let mut workers = WORKERS.lock().unwrap_or_else(PoisonError::into_inner);
            workers.idle.push(worker);
            RETURNED.notify_one();
        }
    }
}

fn lend(gpu: &Arc<Gpu>) -> Result<Lent> {
    let mut workers = WORKERS.lock().unwrap_or_else(PoisonError::into_inner);
    loop {
        if let Some(index) = workers
            .idle
            .iter()
            .position(|worker| worker.context.uses(gpu))
        {
            return Ok(Lent(Some(workers.idle.swap_remove(index))));
        }
        // A context per libuv thread would keep a separate texture and glyph cache on each.
        let limit = GPU_WORKERS.load(Ordering::Relaxed);
        if workers.count < limit || !workers.idle.is_empty() {
            let other = if workers.count < limit {
                workers.count += 1;
                None
            } else {
                workers.idle.pop()
            };
            drop(workers);
            drop(other);
            return match gpu.context().map_err(failure) {
                Ok(context) => Ok(Lent(Some(Worker {
                    surfaces: Surfaces::default(),
                    context,
                }))),
                Err(error) => {
                    let mut workers = WORKERS.lock().unwrap_or_else(PoisonError::into_inner);
                    workers.count -= 1;
                    RETURNED.notify_one();
                    Err(error)
                }
            };
        }
        workers = RETURNED
            .wait(workers)
            .unwrap_or_else(PoisonError::into_inner);
    }
}

#[cfg(target_os = "macos")]
fn shared_gpu(space_driver_key: &str) -> Result<Option<&'static Arc<Gpu>>> {
    let (default_gpu, _) = gpu()?;
    if default_gpu.driver_key() != space_driver_key {
        return Ok(None);
    }
    let Some((queue, driver_key)) = corte_space::metal_queue()? else {
        return Ok(None);
    };
    if driver_key != space_driver_key {
        return Ok(None);
    }
    static SHARED: OnceLock<std::result::Result<Arc<Gpu>, String>> = OnceLock::new();
    let gpu = SHARED
        .get_or_init(|| Gpu::from_metal_queue(&queue).map_err(|error| format!("{error:#}")))
        .as_ref()
        .map_err(|error| Error::from_reason(error.as_str()))?;
    if !gpu.shares_metal_queue(&queue) {
        return Err(Error::from_reason("the Space and Skia Metal queues differ"));
    }
    Ok(Some(gpu))
}

#[napi(object)]
pub struct GpuDevice {
    pub name: String,
    pub api: String,
    pub software: bool,
    pub driver_key: String,
    pub max_size: i32,
}

pub struct OpenGpu;

impl Task for OpenGpu {
    type Output = GpuDevice;
    type JsValue = GpuDevice;

    fn compute(&mut self) -> Result<GpuDevice> {
        let (gpu, max_size) = gpu()?;
        Ok(GpuDevice {
            name: gpu.name().to_owned(),
            api: gpu.api().to_owned(),
            software: gpu.is_software(),
            driver_key: gpu.driver_key(),
            max_size: *max_size,
        })
    }

    fn resolve(&mut self, _env: Env, output: GpuDevice) -> Result<GpuDevice> {
        Ok(output)
    }
}

#[napi]
pub fn open_gpu() -> AsyncTask<OpenGpu> {
    AsyncTask::new(OpenGpu)
}

#[derive(Clone, Copy)]
enum Output {
    Pixels(Readback),
    Png,
}

// CSS packs alpha last, Skia takes ARGB. Both readback formats use the same background.
fn background_color(rgba: u32) -> Color {
    Color::new(rgba.rotate_right(8))
}

impl Output {
    fn rgba(rgba: Option<u32>) -> Self {
        Self::Pixels(Readback::Rgba(rgba.map(background_color)))
    }
}

/// Pixels a frame shows by `href`, straight RGBA, such as a layer drawn for this frame. They are
/// made into a picture on the thread that draws the frame, and only if the frame shows them.
#[napi(object)]
pub struct Pixels {
    pub href: String,
    pub width: u32,
    pub height: u32,
    pub rgba: Uint8Array,
}

#[napi(object)]
pub struct SpaceWorldFrame {
    pub json: String,
    pub rows: Float32Array,
    pub palette: Float32Array,
    pub attributes: Option<Vec<Float32Array>>,
}

#[napi(object)]
pub struct SpaceDraw {
    pub stage: u32,
    pub frames: Vec<SpaceWorldFrame>,
}

struct PreparedSpace {
    stage: Arc<corte_space::Stage>,
    frames: Vec<corte_space::PreparedFrame>,
}

/// The 3D a frame draws, made ready on the thread that hands the frame over.
fn prepared_spaces(
    stages: Option<Vec<&corte_space::Renderer>>,
    spaces: Option<Vec<SpaceDraw>>,
) -> Result<Vec<PreparedSpace>> {
    let stages = stages.unwrap_or_default();
    spaces
        .unwrap_or_default()
        .into_iter()
        .map(|draw| {
            let stage = stages
                .get(draw.stage as usize)
                .ok_or_else(|| Error::from_reason(format!("missing Space stage {}", draw.stage)))?
                .stage();
            let frames = corte_space::prepare_frames(
                draw.frames
                    .iter()
                    .map(|frame| (frame.json.clone(), frame.rows.as_ref(), frame.palette.as_ref(), frame.attributes.iter().flatten().map(|v| v.as_ref()).collect()))
                    .collect(),
            )?;
            Ok(PreparedSpace { stage, frames })
        })
        .collect()
}

struct NativeSpaceBridge<'a> {
    spaces: &'a [PreparedSpace],
    #[cfg(target_os = "macos")]
    metal_driver_key: Option<String>,
}

enum ResolvedInput {
    Cpu {
        width: u32,
        height: u32,
        rgba: Vec<u8>,
        pixelated: bool,
        color: bool,
    },
    #[cfg(target_os = "macos")]
    Metal {
        input: Box<corte_space::MetalInput>,
        pixelated: bool,
        color: bool,
    },
}

fn resolve_space_inputs(inputs: Vec<SpaceInputImage>) -> anyhow::Result<Vec<ResolvedInput>> {
    inputs
        .into_iter()
        .map(|input| match input {
            SpaceInputImage::Cpu {
                width,
                height,
                rgba,
                pixelated,
                color,
            } => Ok(ResolvedInput::Cpu {
                width,
                height,
                rgba,
                pixelated,
                color,
            }),
            #[cfg(target_os = "macos")]
            SpaceInputImage::Metal {
                owner,
                pixelated,
                color,
            } => {
                let input = owner
                    .downcast::<corte_space::MetalInput>()
                    .map_err(|_| anyhow::anyhow!("invalid Metal input texture handle"))?;
                Ok(ResolvedInput::Metal {
                    input,
                    pixelated,
                    color,
                })
            }
        })
        .collect()
}

fn native_textures(inputs: &[ResolvedInput]) -> Vec<corte_space::NativeTexture<'_>> {
    inputs
        .iter()
        .map(|input| match input {
            ResolvedInput::Cpu {
                width,
                height,
                rgba,
                pixelated,
                color,
            } => corte_space::NativeTexture::Cpu {
                width: *width,
                height: *height,
                rgba,
                pixelated: *pixelated,
                color: *color,
            },
            #[cfg(target_os = "macos")]
            ResolvedInput::Metal {
                input,
                pixelated,
                color,
            } => corte_space::NativeTexture::Metal {
                input,
                pixelated: *pixelated,
                color: *color,
            },
        })
        .collect()
}

impl SpaceBridge for NativeSpaceBridge<'_> {
    #[cfg(target_os = "macos")]
    fn supports_metal(&self, driver_key: &str) -> bool {
        self.metal_driver_key.as_deref() == Some(driver_key)
    }

    #[cfg(target_os = "macos")]
    fn create_metal_input(
        &self,
        width: u32,
        height: u32,
    ) -> anyhow::Result<Option<video_skia::SpaceMetalInput>> {
        let Some(input) = corte_space::create_metal_input(width, height)
            .map_err(|error| anyhow::anyhow!("{error}"))?
        else {
            return Ok(None);
        };
        let texture = input.raw.clone();
        let queue = input.queue.clone();
        Ok(Some(video_skia::SpaceMetalInput {
            texture,
            queue,
            owner: Box::new(input),
        }))
    }

    #[cfg(target_os = "macos")]
    fn render_metal(
        &self,
        space: usize,
        width: u32,
        height: u32,
        inputs: Vec<SpaceInputImage>,
        linear: bool,
        driver_key: &str,
    ) -> anyhow::Result<Option<video_skia::SpaceMetalOutput>> {
        let prepared = self
            .spaces
            .get(space)
            .ok_or_else(|| anyhow::anyhow!("missing Space draw {space}"))?;
        let resolved = resolve_space_inputs(inputs)?;
        let textures = native_textures(&resolved);
        let Some(image) = prepared
            .stage
            .render_metal(width, height, &prepared.frames, &textures, driver_key, linear)
            .map_err(|error| anyhow::anyhow!("{error}"))?
        else {
            return Ok(None);
        };
        let texture = image.texture.clone();
        let queue = image.queue.clone();
        Ok(Some(video_skia::SpaceMetalOutput {
            texture,
            queue,
            owner: Box::new(image),
        }))
    }

    fn render_cpu(
        &self,
        space: usize,
        width: u32,
        height: u32,
        inputs: Vec<SpaceInputImage>,
        linear: bool,
    ) -> anyhow::Result<Vec<u8>> {
        let prepared = self
            .spaces
            .get(space)
            .ok_or_else(|| anyhow::anyhow!("missing Space draw {space}"))?;
        let resolved = resolve_space_inputs(inputs)?;
        let textures = native_textures(&resolved);
        prepared
            .stage
            .render_cpu(width, height, &prepared.frames, &textures, linear)
            .map_err(|error| anyhow::anyhow!("{error}"))
    }
}

pub struct Render {
    assets: Arc<Assets>,
    root: scene::Node,
    size: Size,
    on_gpu: bool,
    pixels: Vec<Pixels>,
    fields: Vec<Float32Array>,
    spaces: Vec<PreparedSpace>,
    output: Output,
    /// Where the frame's pixels are read into: one used before, or none, which makes one.
    buffer: Vec<u8>,
}

/// A `Vec<u8>` handed to JS as an external `Buffer` whose bytes are reported via
/// `napi_adjust_external_memory` on creation and subtracted on finalization, so Bun/JSC collects
/// dead 8 MiB frame buffers promptly instead of letting hundreds of them pile up in RSS.
pub struct TrackedBuffer(Vec<u8>);

impl TypeName for TrackedBuffer {
    fn type_name() -> &'static str {
        Buffer::type_name()
    }

    fn value_type() -> ValueType {
        Buffer::value_type()
    }
}

impl ToNapiValue for TrackedBuffer {
    unsafe fn to_napi_value(raw_env: sys::napi_env, mut val: Self) -> Result<sys::napi_value> {
        let len = val.0.len();
        if len == 0 {
            return unsafe { ToNapiValue::to_napi_value(raw_env, Buffer::from(val.0)) };
        }
        let env = Env::from_raw(raw_env);
        let bytes = len as i64;
        let _ = env.adjust_external_memory(bytes);
        let ptr = val.0.as_mut_ptr();
        let cap = val.0.capacity();
        let finalized = Rc::new(Cell::new(false));
        let mark = Rc::clone(&finalized);
        let slice = unsafe {
            BufferSlice::from_external(
                &env,
                ptr,
                len,
                (ptr, len, cap, bytes, mark),
                |env, (ptr, len, cap, bytes, mark)| {
                    mark.set(true);
                    drop(Vec::from_raw_parts(ptr, len, cap));
                    let _ = env.adjust_external_memory(-bytes);
                },
            )
        };
        match slice {
            Ok(slice) => {
                std::mem::forget(val.0);
                Ok(slice.raw())
            }
            Err(error) => {
                if finalized.get() {
                    std::mem::forget(val.0);
                } else {
                    let _ = env.adjust_external_memory(-bytes);
                }
                Err(error)
            }
        }
    }
}

#[napi(object, object_from_js = false)]
pub struct Rendered {
    pub bytes: TrackedBuffer,
    pub layer_pixels: Vec<f64>,
    pub sksl_gpu_layers: u32,
    pub sksl_gpu_sources: u32,
    pub space_gpu: u32,
    pub space_cpu: u32,
    pub space_inputs_gpu: u32,
    pub space_inputs_cpu: u32,
}

pub struct RenderOutput {
    bytes: Vec<u8>,
    layer_pixels: Vec<f64>,
    sksl_gpu_layers: u32,
    sksl_gpu_sources: u32,
    space_gpu: u32,
    space_cpu: u32,
    space_inputs_gpu: u32,
    space_inputs_cpu: u32,
}

impl Task for Render {
    type Output = RenderOutput;
    type JsValue = Rendered;

    fn compute(&mut self) -> Result<Self::Output> {
        let layers = self
            .pixels
            .iter()
            .map(|p| {
                Ok((
                    p.href.clone(),
                    Picture::pixels(p.width, p.height, &p.rgba).map_err(failure)?,
                ))
            })
            .collect::<Result<HashMap<_, _>>>()?;
        #[cfg(target_os = "macos")]
        let mut metal_driver_key: Option<String> = None;
        let mut lent = if self.on_gpu {
            let (device, _) = gpu()?;
            #[cfg(target_os = "macos")]
            let device = if !self.spaces.is_empty() {
                if let Some((_, space_key)) = corte_space::metal_queue()? {
                    if let Some(shared) = shared_gpu(&space_key)? {
                        metal_driver_key = Some(space_key);
                        shared
                    } else {
                        device
                    }
                } else {
                    device
                }
            } else {
                device
            };
            Some(lend(device)?)
        } else {
            None
        };
        let worker = lent.as_mut().and_then(|lent| lent.0.as_mut());
        let layer_pixels = RefCell::new(Vec::new());
        let sksl_gpu_layers = Cell::new(0);
        let sksl_gpu_sources = Cell::new(0);
        let space_gpu = Cell::new(0);
        let space_cpu = Cell::new(0);
        let space_inputs_gpu = Cell::new(0);
        let space_inputs_cpu = Cell::new(0);
        let bridge = NativeSpaceBridge {
            spaces: &self.spaces,
            #[cfg(target_os = "macos")]
            metal_driver_key,
        };
        let drawing = Drawing {
            antialias: true,
            linear: false,
            root: &self.root,
            assets: &self.assets,
            layers: &layers,
            fields: &runtime_shader::Fields::new(self.fields.iter().map(AsRef::as_ref)),
            layer_pixels: &layer_pixels,
            sksl_gpu_layers: &sksl_gpu_layers,
            sksl_gpu_sources: &sksl_gpu_sources,
            space: (!self.spaces.is_empty()).then_some(&bridge as &dyn SpaceBridge),
            space_gpu: &space_gpu,
            space_cpu: &space_cpu,
            space_inputs_gpu: &space_inputs_gpu,
            space_inputs_cpu: &space_inputs_cpu,
        };
        let (width, height) = self.size;
        let readback = match self.output {
            Output::Pixels(readback) => readback,
            Output::Png => Readback::Rgba(None),
        };
        let buffer = std::mem::take(&mut self.buffer);
        let pixels = if let Some(worker) = worker {
            worker.surfaces.draw(
                self.size,
                || Rasterizer::gpu(&worker.context, width, height),
                drawing,
                readback,
                buffer,
            )
        } else {
            SURFACES.with(|cell| {
                cell.borrow_mut().draw(
                    self.size,
                    || Rasterizer::cpu(width, height),
                    drawing,
                    readback,
                    buffer,
                )
            })
        }?;
        // Return the worker before CPU-only PNG encoding runs.
        drop(lent);
        let bytes = match self.output {
            Output::Pixels(_) => pixels,
            Output::Png => {
                video_skia::encode_png(&pixels, width as u32, height as u32).map_err(failure)?
            }
        };
        Ok(RenderOutput {
            bytes,
            layer_pixels: layer_pixels.into_inner(),
            sksl_gpu_layers: sksl_gpu_layers.get(),
            sksl_gpu_sources: sksl_gpu_sources.get(),
            space_gpu: space_gpu.get(),
            space_cpu: space_cpu.get(),
            space_inputs_gpu: space_inputs_gpu.get(),
            space_inputs_cpu: space_inputs_cpu.get(),
        })
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Rendered> {
        Ok(Rendered {
            bytes: TrackedBuffer(output.bytes),
            layer_pixels: output.layer_pixels,
            sksl_gpu_layers: output.sksl_gpu_layers,
            sksl_gpu_sources: output.sksl_gpu_sources,
            space_gpu: output.space_gpu,
            space_cpu: output.space_cpu,
            space_inputs_gpu: output.space_inputs_gpu,
            space_inputs_cpu: output.space_inputs_cpu,
        })
    }
}

#[napi]
pub struct SkiaText {
    assets: Assets,
}

#[napi(object, object_from_js = false)]
pub struct TextBounds {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

#[napi]
impl SkiaText {
    #[napi(constructor)]
    pub fn new(fonts: Vec<Uint8Array>, fallback_count: Option<u32>) -> Result<Self> {
        let count = fallback_count.map_or(fonts.len(), |n| n as usize);
        let assets =
            Assets::with_fallbacks(fonts.iter().map(|font| font.to_vec()).collect(), count)
                .map_err(failure)?;
        Ok(Self { assets })
    }

    /// Text laid out as a paragraph, as it's drawn: its lines, broken no wider than `width`, and
    /// each run's piece of each line, in bytes of the laid text. With `inspect`, each cluster and
    /// where each line puts ink; with `origins`, where each line starts on its baseline, each
    /// cluster and its outline there. Without either it gives no clusters: a paragraph is laid out
    /// for its lines many times a frame, and a cluster each is most of what that would cost.
    #[napi]
    pub fn lay(
        &self,
        runs: Vec<LayRun>,
        spacing: f64,
        width: Option<f64>,
        inspect: bool,
        origins: Option<Vec<Vec<f64>>>,
    ) -> Result<LaidText> {
        let laid_runs: Vec<_> = runs
            .iter()
            .map(|run| video_skia::paragraph::Run {
                text: &run.text,
                font: run.font as usize,
                size: run.size as f32,
                badge: run.badge.map(|width| width as f32),
            })
            .collect();
        let laid = self
            .assets
            .lay_text(&laid_runs, spacing as f32, width.map(|width| width as f32))
            .map_err(failure)?;
        let origins: Option<Vec<(f32, f32)>> = origins.map(|origins| {
            origins
                .iter()
                .map(|at| (at.first().copied().unwrap_or(0.) as f32, at.get(1).copied().unwrap_or(0.) as f32))
                .collect()
        });
        let sizes: Vec<f32> = runs.iter().map(|run| run.size as f32).collect();
        let detailed = inspect || origins.is_some();
        let detail = detailed.then(|| self.assets.text_detail(&laid, &sizes, origins.as_deref()));
        let lines = laid
            .lines
            .iter()
            .enumerate()
            .map(|(index, line)| {
                let detail = detail.as_ref().and_then(|detail| detail.get(index));
                LaidLine {
                    start: line.text.start as u32,
                    end: line.text.end as u32,
                    advance: f64::from(line.advance),
                    pieces: line
                        .pieces
                        .iter()
                        .map(|piece| LaidPiece {
                            run: piece.run as u32,
                            start: piece.text.start as u32,
                            end: piece.text.end as u32,
                            x: f64::from(piece.x),
                            width: f64::from(piece.width),
                            advance: f64::from(piece.advance),
                            ink: detail
                                .filter(|_| inspect)
                                .and_then(|detail| detail.by_run.get(&piece.run))
                                .map(|ink| TextBounds {
                                    left: f64::from(ink.left),
                                    top: f64::from(ink.top),
                                    right: f64::from(ink.right),
                                    bottom: f64::from(ink.bottom),
                                }),
                        })
                        .collect(),
                    clusters: line
                        .clusters
                        .iter()
                        .filter(|_| detailed)
                        .enumerate()
                        .map(|(at, cluster)| LaidCluster {
                            run: cluster.run as u32,
                            start: cluster.text.start as u32,
                            end: cluster.text.end as u32,
                            x: f64::from(cluster.x),
                            advance: f64::from(cluster.advance),
                            missing: cluster.missing,
                            outline: detail.and_then(|detail| detail.outlines.get(at).cloned()),
                        })
                        .collect(),
                    ink: inspect
                        .then(|| detail.and_then(|detail| detail.ink))
                        .flatten()
                        .map(|ink| TextBounds {
                            left: f64::from(ink.left),
                            top: f64::from(ink.top),
                            right: f64::from(ink.right),
                            bottom: f64::from(ink.bottom),
                        }),
                }
            })
            .collect();
        Ok(LaidText {
            text: laid.text.clone(),
            starts: laid.starts.iter().map(|&start| start as u32).collect(),
            lines,
        })
    }
}

#[napi(object)]
pub struct LayRun {
    pub font: u32,
    pub size: f64,
    pub text: String,
    /// A badge's width: the run is a box that wide on its line.
    pub badge: Option<f64>,
}

#[napi(object, object_from_js = false)]
pub struct LaidPiece {
    pub run: u32,
    /// Its stretch of the laid text, in bytes.
    pub start: u32,
    pub end: u32,
    pub x: f64,
    pub width: f64,
    pub advance: f64,
    pub ink: Option<TextBounds>,
}

#[napi(object, object_from_js = false)]
pub struct LaidCluster {
    pub run: u32,
    /// Its stretch of the laid text, in bytes.
    pub start: u32,
    pub end: u32,
    pub x: f64,
    pub advance: f64,
    pub missing: bool,
    pub outline: Option<String>,
}

#[napi(object, object_from_js = false)]
pub struct LaidLine {
    pub start: u32,
    pub end: u32,
    pub advance: f64,
    pub pieces: Vec<LaidPiece>,
    pub clusters: Vec<LaidCluster>,
    pub ink: Option<TextBounds>,
}

#[napi(object, object_from_js = false)]
pub struct LaidText {
    /// The runs' text joined, a badge as one object replacement character.
    pub text: String,
    pub starts: Vec<u32>,
    pub lines: Vec<LaidLine>,
}

#[napi]
pub struct SkiaRasterizer {
    // Behind a lock, so that every method takes `&self`: a frame still being drawn holds the
    // rasterizer until it's done, and closing it then mustn't fail, nor wait. The frame keeps the
    // assets it started with.
    assets: Mutex<Option<Arc<Assets>>>,
    on_gpu: bool,
}

#[napi]
impl SkiaRasterizer {
    #[napi(constructor)]
    pub fn new(fonts: Vec<Uint8Array>, on_gpu: bool) -> Result<Self> {
        let assets =
            Assets::new(fonts.iter().map(|font| font.to_vec()).collect()).map_err(failure)?;
        Ok(Self {
            assets: Mutex::new(Some(Arc::new(assets))),
            on_gpu,
        })
    }

    fn lock(&self) -> MutexGuard<'_, Option<Arc<Assets>>> {
        self.assets.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The assets as they are now, for a frame to draw with.
    pub(crate) fn assets(&self) -> Result<Arc<Assets>> {
        self.lock()
            .clone()
            .ok_or_else(|| Error::from_reason("Skia renderer is closed"))
    }

    // A frame being drawn keeps the assets it has: these are a copy from then on.
    fn set(&self, href: String, picture: Arc<Picture>) -> Result<()> {
        let mut assets = self.lock();
        let snapshot = assets
            .as_mut()
            .ok_or_else(|| Error::from_reason("Skia renderer is closed"))?;
        Arc::make_mut(snapshot).images.insert(href, picture);
        Ok(())
    }

    #[napi]
    pub fn use_fonts(&self, measured: &SkiaText) -> Result<()> {
        let mut assets = self.lock();
        let snapshot = assets
            .as_mut()
            .ok_or_else(|| Error::from_reason("Skia renderer is closed"))?;
        Arc::make_mut(snapshot).use_fonts(&measured.assets);
        Ok(())
    }

    #[napi]
    pub fn add_image(&self, href: String, bytes: Uint8Array) -> Result<()> {
        self.set(href, Arc::new(Picture::decode(&bytes).map_err(failure)?))
    }

    #[napi]
    pub fn add_vector(&self, href: String, svg: &PreparedSvg) -> Result<()> {
        self.set(href, Arc::clone(&svg.picture))
    }

    #[napi]
    pub fn add_animation(&self, href: String, lottie: &PreparedLottie) -> Result<()> {
        self.set(href, Arc::clone(&lottie.picture))
    }

    #[napi]
    #[allow(clippy::too_many_arguments)]
    pub fn draw_scene(
        &self,
        env: Env,
        root: Unknown,
        width: i32,
        height: i32,
        pixels: Vec<Pixels>,
        png: bool,
        background: Option<u32>,
        stages: Option<Vec<&corte_space::Renderer>>,
        spaces: Option<Vec<SpaceDraw>>,
        fields: Vec<Float32Array>,
    ) -> Result<AsyncTask<Render>> {
        let root = env.from_js_value(root)?;
        let spaces = prepared_spaces(stages, spaces)?;
        Ok(AsyncTask::new(Render {
            assets: self.assets()?,
            root,
            size: (width, height),
            on_gpu: self.on_gpu,
            pixels,
            fields,
            spaces,
            output: if png {
                Output::Png
            } else {
                Output::rgba(background)
            },
            buffer: Vec::new(),
        }))
    }

    /// Lets its assets go. A frame still being drawn finishes with them.
    #[napi]
    pub fn close(&self) {
        self.lock().take();
    }
}

// A frame of straight RGBA as planar YUV 4:2:0 for the encoder: BT.709's matrix in the limited
// range, each chroma sample the mean of its 2×2 block, alpha ignored. The Y plane, then U, then V,
// in one buffer, as FFmpeg's yuv420p reads them. It runs on the libuv pool, so frames convert in
// parallel while the main thread builds others.
fn yuv420_bytes(width: u32, height: u32) -> usize {
    width as usize * height as usize + 2 * (width.div_ceil(2) as usize * height.div_ceil(2) as usize)
}

fn rgba_into_yuv420(rgba: &[u8], width: u32, height: u32, planes: &mut [u8]) -> Result<()> {
    use yuvutils_rs::{
        BufferStoreMut, YuvConversionMode, YuvPlanarImageMut, YuvRange, YuvStandardMatrix,
        rgba_to_yuv420,
    };
    let expected = width as usize * height as usize * 4;
    if rgba.len() != expected {
        return Err(Error::from_reason(format!(
            "a {width}×{height} frame is {expected} bytes of RGBA, not {}",
            rgba.len()
        )));
    }
    let luma = width as usize * height as usize;
    let (chroma_width, chroma_height) = (width.div_ceil(2), height.div_ceil(2));
    let chroma = chroma_width as usize * chroma_height as usize;
    let (y, uv) = planes.split_at_mut(luma);
    let (u, v) = uv.split_at_mut(chroma);
    let mut image = YuvPlanarImageMut {
        y_plane: BufferStoreMut::Borrowed(y),
        y_stride: width,
        u_plane: BufferStoreMut::Borrowed(u),
        u_stride: chroma_width,
        v_plane: BufferStoreMut::Borrowed(v),
        v_stride: chroma_width,
        width,
        height,
    };
    // Professional rounds to nearest, as the formula does; Balanced rounds luma down.
    rgba_to_yuv420(
        &mut image,
        rgba,
        width * 4,
        YuvRange::Limited,
        YuvStandardMatrix::Bt709,
        YuvConversionMode::Professional,
    )
    .map_err(|error| Error::from_reason(format!("{error}")))
}

pub struct ToYuv420 {
    rgba: Uint8Array,
    width: u32,
    height: u32,
}

impl Task for ToYuv420 {
    type Output = Vec<u8>;
    type JsValue = TrackedBuffer;

    fn compute(&mut self) -> Result<Vec<u8>> {
        let mut planes = vec![0u8; yuv420_bytes(self.width, self.height)];
        rgba_into_yuv420(&self.rgba, self.width, self.height, &mut planes)?;
        Ok(planes)
    }

    fn resolve(&mut self, _env: Env, output: Vec<u8>) -> Result<TrackedBuffer> {
        Ok(TrackedBuffer(output))
    }
}

/// An imported SVG parsed once with usvg and recorded directly as a reusable Skia picture.
#[napi]
pub struct PreparedSvg {
    picture: Arc<Picture>,
    width: f64,
    height: f64,
    linked: Vec<String>,
    has_drawn: bool,
    image_error_kind: Option<String>,
    image_error_detail: Option<String>,
}

#[napi]
impl PreparedSvg {
    #[napi(getter)]
    pub fn width(&self) -> f64 {
        self.width
    }

    #[napi(getter)]
    pub fn height(&self) -> f64 {
        self.height
    }

    #[napi(getter)]
    pub fn linked(&self) -> Vec<String> {
        self.linked.clone()
    }

    #[napi(getter)]
    pub fn has_drawn(&self) -> bool {
        self.has_drawn
    }

    #[napi(getter)]
    pub fn image_error_kind(&self) -> Option<String> {
        self.image_error_kind.clone()
    }

    #[napi(getter)]
    pub fn image_error_detail(&self) -> Option<String> {
        self.image_error_detail.clone()
    }
}

/// Parses an SVG once with the film's fonts and records it directly as a Skia picture.
#[napi]
pub fn prepare_svg(
    text: String,
    font_files: Vec<String>,
    aliases: Vec<String>,
) -> Result<PreparedSvg> {
    let prepared = video_skia::prepare_svg(&text, &font_files, &aliases).map_err(failure)?;
    let (image_error_kind, image_error_detail) = match prepared.image_error {
        Some((kind, detail)) => (Some(kind), Some(detail)),
        None => (None, None),
    };
    Ok(PreparedSvg {
        picture: prepared.picture,
        width: f64::from(prepared.width),
        height: f64::from(prepared.height),
        linked: prepared.linked,
        has_drawn: prepared.has_drawn,
        image_error_kind,
        image_error_detail,
    })
}

/// A Lottie animation read once with velato: its size, its frame rate and the frames it plays.
#[napi]
pub struct PreparedLottie {
    picture: Arc<Picture>,
    width: f64,
    height: f64,
    frame_rate: f64,
    first_frame: f64,
    end_frame: f64,
}

#[napi]
impl PreparedLottie {
    #[napi(getter)]
    pub fn width(&self) -> f64 {
        self.width
    }

    #[napi(getter)]
    pub fn height(&self) -> f64 {
        self.height
    }

    #[napi(getter)]
    pub fn frame_rate(&self) -> f64 {
        self.frame_rate
    }

    #[napi(getter)]
    pub fn first_frame(&self) -> f64 {
        self.first_frame
    }

    #[napi(getter)]
    pub fn end_frame(&self) -> f64 {
        self.end_frame
    }

    /// The names of the layers it shows `seconds` after its in point, front first.
    #[napi]
    pub fn layers_at(&self, seconds: f64) -> Result<Vec<String>> {
        match self.picture.as_ref() {
            Picture::Animation(animation) => animation.layers_at(seconds).map_err(failure),
            _ => Err(Error::from_reason("not a Lottie animation")),
        }
    }
}

/// Reads a Lottie JSON with the pictures its image layers show, by their asset ids.
#[napi]
pub fn prepare_lottie(
    json: Uint8Array,
    image_ids: Vec<String>,
    image_bytes: Vec<Uint8Array>,
) -> Result<PreparedLottie> {
    if image_ids.len() != image_bytes.len() {
        return Err(Error::from_reason("each Lottie picture needs its id"));
    }
    let images = image_ids
        .into_iter()
        .zip(image_bytes.iter().map(|bytes| bytes.to_vec()))
        .collect();
    let prepared = video_skia::lottie::prepare(&json, images).map_err(failure)?;
    Ok(PreparedLottie {
        picture: Arc::new(Picture::Animation(prepared.animation)),
        width: prepared.width,
        height: prepared.height,
        frame_rate: prepared.frame_rate,
        first_frame: prepared.first_frame,
        end_frame: prepared.end_frame,
    })
}

/// Counts path shapes usvg produces for an SVG with no fonts loaded.
#[napi]
pub fn count_svg_paths(text: String) -> Result<u32> {
    video_skia::count_svg_paths(&text).map_err(failure)
}

#[napi]
pub fn rgba_to_yuv420(rgba: Uint8Array, width: u32, height: u32) -> AsyncTask<ToYuv420> {
    AsyncTask::new(ToYuv420 {
        rgba,
        width,
        height,
    })
}

/// Runs built-in layer filters in place on `rgba` (`width × height` straight RGBA). Used when a
/// layer mixes built-in filters with a custom JS `Pixels.filter` so there is one filter
/// implementation in Rust and no duplicated TS math.
#[napi]
pub fn apply_layer_filters(
    env: Env,
    mut rgba: Uint8Array,
    width: u32,
    height: u32,
    box_left: f64,
    box_top: f64,
    scale: f64,
    filters: Unknown,
) -> Result<()> {
    let expected = (width as usize) * (height as usize) * 4;
    if rgba.len() != expected {
        return Err(Error::from_reason(format!(
            "a {width}×{height} layer needs {expected} bytes of RGBA, not {}",
            rgba.len()
        )));
    }
    let decoded: Vec<LayerFilter> = env.from_js_value(filters)?;
    let placement = Placement {
        box_left,
        box_top,
        scale,
    };
    // SAFETY: synchronous N-API call on the JS thread; nothing else aliases `rgba` while this runs.
    let pixels = unsafe { rgba.as_mut() };
    corte_effects::apply(pixels, width, height, placement, &decoded);
    Ok(())
}

#[napi]
pub fn check_sksl(env: Env, source: String, params: Unknown, inputs: Vec<String>) -> Result<()> {
    let params: BTreeMap<String, String> = env.from_js_value(params)?;
    runtime_shader::check(&source, &params, &inputs).map_err(failure)
}

pub struct SkslRgba {
    rgba: Uint8Array,
    size: Size,
    grid: scene::LayerGrid,
    filter: runtime_shader::Program,
    inputs: Vec<SkslInput>,
    fields: Vec<Float32Array>,
}

impl Task for SkslRgba {
    type Output = Vec<u8>;
    type JsValue = TrackedBuffer;

    fn compute(&mut self) -> Result<Self::Output> {
        let images = self
            .inputs
            .iter()
            .map(|input| {
                Ok((
                    input.name.clone(),
                    runtime_shader::from_rgba(&input.rgba, (input.width, input.height))
                        .map_err(failure)?,
                ))
            })
            .collect::<Result<BTreeMap<_, _>>>()?;
        runtime_shader::rgba(
            &self.rgba,
            self.size,
            &self.grid,
            &self.filter,
            &images,
            &runtime_shader::Fields::new(self.fields.iter().map(AsRef::as_ref)),
        )
        .map_err(failure)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(TrackedBuffer(output))
    }
}

#[napi]
pub fn apply_sksl_filter(
    env: Env,
    rgba: Uint8Array,
    width: i32,
    height: i32,
    grid: Unknown,
    filter: Unknown,
    inputs: Vec<SkslInput>,
    fields: Vec<Float32Array>,
) -> Result<AsyncTask<SkslRgba>> {
    Ok(AsyncTask::new(SkslRgba {
        rgba,
        size: (width, height),
        grid: env.from_js_value(grid)?,
        filter: env.from_js_value(filter)?,
        inputs,
        fields,
    }))
}

#[napi(object)]
pub struct SkslInput {
    pub name: String,
    pub width: i32,
    pub height: i32,
    pub rgba: Uint8Array,
}

pub struct SkslSource {
    size: Size,
    shader: runtime_shader::Program,
    inputs: Vec<SkslInput>,
    fields: Vec<Float32Array>,
}

impl Task for SkslSource {
    type Output = Vec<u8>;
    type JsValue = TrackedBuffer;

    fn compute(&mut self) -> Result<Self::Output> {
        runtime_shader::source_rgba(
            self.size,
            &self.shader,
            &runtime_shader::Fields::new(self.fields.iter().map(AsRef::as_ref)),
            self.inputs.iter().map(|input| {
                (
                    input.name.clone(),
                    (input.width, input.height),
                    input.rgba.as_ref(),
                )
            }),
        )
        .map_err(failure)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(TrackedBuffer(output))
    }
}

#[napi]
pub fn draw_sksl_source(
    env: Env,
    width: i32,
    height: i32,
    shader: Unknown,
    inputs: Vec<SkslInput>,
    fields: Vec<Float32Array>,
) -> Result<AsyncTask<SkslSource>> {
    Ok(AsyncTask::new(SkslSource {
        size: (width, height),
        shader: env.from_js_value(shader)?,
        inputs,
        fields,
    }))
}
