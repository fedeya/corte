mod font;

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;
use std::sync::{Arc, Condvar, Mutex, OnceLock, PoisonError};

// The Space crate registers its Node-API exports in this addon.
use corte_space as _;

use napi::bindgen_prelude::{
    AsyncTask, Buffer, BufferSlice, Error, Result, ToNapiValue, TypeName, Uint8Array, Unknown,
};
use napi::{Env, JsValue, Task, ValueType, sys};
use napi_derive::napi;
use video_skia::layer_filters::{LayerFilter, Placement};
use video_skia::path_geometry;
use video_skia::runtime_shader;
use video_skia::{Assets, Color, Drawing, Gpu, GpuContext, Picture, Rasterizer, scene};

fn failure(error: anyhow::Error) -> Error {
    Error::from_reason(format!("{error:#}"))
}

#[napi]
pub fn path_region(d: String, even_odd: bool) -> Result<String> {
    path_geometry::region(&d, even_odd).map_err(failure)
}

#[napi]
pub fn combine_path_regions(left: String, right: String, operation: String) -> Result<String> {
    path_geometry::combine(&left, &right, &operation).map_err(failure)
}

#[napi]
pub fn offset_path_region(d: String, distance: f64, join: String) -> Result<String> {
    path_geometry::offset(&d, distance, &join).map_err(failure)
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
        background: Option<Color>,
    ) -> Result<Vec<u8>> {
        let mut renderer = match self.0.iter().position(|(cached, _)| *cached == size) {
            Some(index) => self.0.remove(index).1,
            None => make().map_err(failure)?,
        };
        let mut pixels = vec![0; renderer.frame_bytes()];
        renderer
            .draw(drawing, &mut pixels, background)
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
const GPU_WORKERS: usize = 2;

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
        if workers.count < GPU_WORKERS || !workers.idle.is_empty() {
            let other = if workers.count < GPU_WORKERS {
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
fn shared_gpu(image: &corte_space::MetalImage) -> Result<&'static Arc<Gpu>> {
    static SHARED: OnceLock<std::result::Result<Arc<Gpu>, String>> = OnceLock::new();
    let gpu = SHARED
        .get_or_init(|| Gpu::from_metal_queue(&image.queue).map_err(|error| format!("{error:#}")))
        .as_ref()
        .map_err(|error| Error::from_reason(error.as_str()))?;
    if !gpu.shares_metal_queue(&image.queue) {
        return Err(Error::from_reason("the Space and Skia Metal queues differ"));
    }
    Ok(gpu)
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
    Rgba { background: Option<Color> },
    Png,
}

impl Output {
    fn rgba(rgb: Option<u32>) -> Self {
        Self::Rgba {
            background: rgb.map(|c| Color::from_rgb((c >> 16) as u8, (c >> 8) as u8, c as u8)),
        }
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
pub struct EncodedImage {
    pub href: String,
    pub bytes: Uint8Array,
}

#[napi(object)]
pub struct SharedImage<'env> {
    pub href: String,
    pub image: Unknown<'env>,
}

pub struct Render {
    assets: Arc<Assets>,
    root: scene::Node,
    size: Size,
    on_gpu: bool,
    pixels: Vec<Pixels>,
    encoded: Vec<EncodedImage>,
    output: Output,
    #[cfg(target_os = "macos")]
    shared: Vec<(String, corte_space::MetalImage)>,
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
}

impl Task for Render {
    type Output = (Vec<u8>, Vec<f64>, u32, u32);
    type JsValue = Rendered;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut layers = self
            .pixels
            .iter()
            .map(|p| {
                Ok((
                    p.href.clone(),
                    Picture::pixels(p.width, p.height, &p.rgba).map_err(failure)?,
                ))
            })
            .collect::<Result<HashMap<_, _>>>()?;
        for image in &self.encoded {
            layers.insert(
                image.href.clone(),
                Picture::decode(&image.bytes).map_err(failure)?,
            );
        }
        let mut lent = if self.on_gpu {
            let (device, _) = gpu()?;
            #[cfg(target_os = "macos")]
            let device = if let Some((_, image)) = self.shared.first() {
                shared_gpu(image)?
            } else {
                device
            };
            Some(lend(device)?)
        } else {
            None
        };
        let worker = lent.as_mut().and_then(|lent| lent.0.as_mut());
        #[cfg(target_os = "macos")]
        let textures = if let Some(worker) = &worker {
            self.shared
                .drain(..)
                .map(|(href, image)| {
                    Ok((
                        href,
                        worker
                            .context
                            .borrow_metal_image(&image.texture, &image.queue)
                            .map_err(failure)?,
                    ))
                })
                .collect::<Result<HashMap<_, _>>>()?
        } else {
            HashMap::new()
        };
        #[cfg(not(target_os = "macos"))]
        let textures = HashMap::new();
        let layer_pixels = RefCell::new(Vec::new());
        let sksl_gpu_layers = Cell::new(0);
        let sksl_gpu_sources = Cell::new(0);
        let drawing = Drawing {
            root: &self.root,
            assets: &self.assets,
            layers: &layers,
            textures: &textures,
            layer_pixels: &layer_pixels,
            sksl_gpu_layers: &sksl_gpu_layers,
            sksl_gpu_sources: &sksl_gpu_sources,
        };
        let (width, height) = self.size;
        let background = match self.output {
            Output::Rgba { background } => background,
            Output::Png => None,
        };
        let pixels = if let Some(worker) = worker {
            worker.surfaces.draw(
                self.size,
                || Rasterizer::gpu(&worker.context, width, height),
                drawing,
                background,
            )
        } else {
            SURFACES.with(|cell| {
                cell.borrow_mut().draw(
                    self.size,
                    || Rasterizer::cpu(width, height),
                    drawing,
                    background,
                )
            })
        }?;
        // A texture-backed image belongs to its Ganesh context. Drop these before returning the
        // worker to the pool and leave the CPU-only encoding to run without the GPU slot.
        drop(textures);
        drop(lent);
        let bytes = match self.output {
            Output::Rgba { .. } => pixels,
            Output::Png => video_skia::encode_picture(&pixels, width as u32, height as u32, true)
                .map_err(failure)?,
        };
        Ok((
            bytes,
            layer_pixels.into_inner(),
            sksl_gpu_layers.get(),
            sksl_gpu_sources.get(),
        ))
    }

    fn resolve(
        &mut self,
        _env: Env,
        (bytes, layer_pixels, sksl_gpu_layers, sksl_gpu_sources): Self::Output,
    ) -> Result<Rendered> {
        Ok(Rendered {
            bytes: TrackedBuffer(bytes),
            layer_pixels,
            sksl_gpu_layers,
            sksl_gpu_sources,
        })
    }
}

#[napi]
pub struct SkiaText {
    assets: Assets,
}

#[napi(object)]
pub struct TextRun {
    pub font: u32,
    pub size: f64,
    pub text: String,
}

#[napi(object, object_from_js = false)]
pub struct TextBounds {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

#[napi(object, object_from_js = false)]
pub struct MeasuredText {
    pub width: f64,
    pub ink: Option<TextBounds>,
    pub missing: String,
}

#[napi]
impl SkiaText {
    #[napi(constructor)]
    pub fn new(fonts: Vec<Uint8Array>) -> Result<Self> {
        let assets =
            Assets::new(fonts.iter().map(|font| font.to_vec()).collect()).map_err(failure)?;
        Ok(Self { assets })
    }

    #[napi]
    pub fn measure(&self, runs: Vec<TextRun>, spacing: f64, inspect: bool) -> Result<MeasuredText> {
        let runs: Vec<_> = runs
            .iter()
            .map(|run| video_skia::TextRun {
                font: run.font as usize,
                size: run.size as f32,
                text: &run.text,
            })
            .collect();
        let measured = self
            .assets
            .measure_text(&runs, spacing as f32, inspect)
            .map_err(failure)?;
        Ok(MeasuredText {
            width: f64::from(measured.width),
            ink: measured.ink.map(|ink| TextBounds {
                left: f64::from(ink.left),
                top: f64::from(ink.top),
                right: f64::from(ink.right),
                bottom: f64::from(ink.bottom),
            }),
            missing: measured.missing.into_iter().collect(),
        })
    }
}

#[napi]
pub struct SkiaRasterizer {
    assets: Option<Arc<Assets>>,
    on_gpu: bool,
}

#[napi]
impl SkiaRasterizer {
    #[napi(constructor)]
    pub fn new(fonts: Vec<Uint8Array>, on_gpu: bool) -> Result<Self> {
        let assets =
            Assets::new(fonts.iter().map(|font| font.to_vec()).collect()).map_err(failure)?;
        Ok(Self {
            assets: Some(Arc::new(assets)),
            on_gpu,
        })
    }

    fn set(&mut self, href: String, picture: Picture) -> Result<()> {
        let snapshot = self
            .assets
            .as_mut()
            .ok_or_else(|| Error::from_reason("Skia renderer is closed"))?;
        let assets = Arc::make_mut(snapshot);
        assets.images.insert(href, Arc::new(picture));
        Ok(())
    }

    #[napi]
    pub fn add_image(&mut self, href: String, bytes: Uint8Array) -> Result<()> {
        self.set(href, Picture::decode(&bytes).map_err(failure)?)
    }

    #[napi]
    pub fn add_vector(
        &mut self,
        href: String,
        svg: String,
        embedded: Vec<Uint8Array>,
    ) -> Result<()> {
        self.set(
            href,
            Picture::vector(&svg, embedded.iter().map(|b| b.to_vec()).collect())
                .map_err(failure)?,
        )
    }

    #[napi]
    pub fn draw_scene(
        &self,
        env: Env,
        root: Unknown,
        width: i32,
        height: i32,
        pixels: Vec<Pixels>,
        encoded: Vec<EncodedImage>,
        png: bool,
        background: Option<u32>,
        shared: Option<Vec<SharedImage>>,
    ) -> Result<AsyncTask<Render>> {
        let root = env.from_js_value(root)?;
        let shared = shared.unwrap_or_default();
        if !shared.is_empty() && (!self.on_gpu || !cfg!(target_os = "macos")) {
            return Err(Error::from_reason(
                "shared Space images require GPU Skia on Metal",
            ));
        }
        #[cfg(target_os = "macos")]
        let shared = shared
            .into_iter()
            .map(|SharedImage { href, image }| {
                if image.get_type()? != ValueType::External {
                    return Err(Error::from_reason("expected a Space Metal image"));
                }
                // SAFETY: the handle lives in this call's Node-API scope. ExternalRef checks the
                // payload's type and acquires an exclusive borrow before we take the image.
                let mut handle = unsafe {
                    image.cast::<napi::bindgen_prelude::ExternalRef<Option<corte_space::MetalImage>>>()
                }?;
                let texture = handle.take().ok_or_else(|| Error::from_reason("the Metal image was already passed to Skia"))?;
                Ok((href, texture))
            })
            .collect::<Result<_>>()?;
        Ok(AsyncTask::new(Render {
            assets: self
                .assets
                .clone()
                .ok_or_else(|| Error::from_reason("Skia renderer is closed"))?,
            root,
            size: (width, height),
            on_gpu: self.on_gpu,
            pixels,
            encoded,
            #[cfg(target_os = "macos")]
            shared,
            output: if png {
                Output::Png
            } else {
                Output::rgba(background)
            },
        }))
    }

    #[napi]
    pub fn close(&mut self) {
        self.assets.take();
    }
}

#[cfg(target_os = "macos")]
#[napi]
impl SkiaRasterizer {
    #[napi]
    pub fn metal_device(&self) -> Result<Option<String>> {
        self.on_gpu
            .then(|| gpu().map(|(gpu, _)| gpu.driver_key()))
            .transpose()
    }
}

pub struct EncodePicture {
    rgba: Uint8Array,
    width: u32,
    height: u32,
    alpha: bool,
}
impl Task for EncodePicture {
    type Output = Vec<u8>;
    type JsValue = TrackedBuffer;
    fn compute(&mut self) -> Result<Vec<u8>> {
        video_skia::encode_picture(&self.rgba, self.width, self.height, self.alpha).map_err(failure)
    }
    fn resolve(&mut self, _: Env, output: Vec<u8>) -> Result<TrackedBuffer> {
        Ok(TrackedBuffer(output))
    }
}
#[napi]
pub fn encode_picture(
    rgba: Uint8Array,
    width: u32,
    height: u32,
    alpha: bool,
) -> AsyncTask<EncodePicture> {
    AsyncTask::new(EncodePicture {
        rgba,
        width,
        height,
        alpha,
    })
}

// A frame of straight RGBA as planar YUV 4:2:0 for the encoder: BT.709's matrix in the limited
// range, each chroma sample the mean of its 2×2 block, alpha ignored. The Y plane, then U, then V,
// in one buffer, as FFmpeg's yuv420p reads them. It runs on the libuv pool, so frames convert in
// parallel while the main thread builds others.
pub struct ToYuv420 {
    rgba: Uint8Array,
    width: u32,
    height: u32,
}

impl Task for ToYuv420 {
    type Output = Vec<u8>;
    type JsValue = TrackedBuffer;

    fn compute(&mut self) -> Result<Vec<u8>> {
        use yuvutils_rs::{
            BufferStoreMut, YuvConversionMode, YuvPlanarImageMut, YuvRange, YuvStandardMatrix,
            rgba_to_yuv420,
        };
        let (width, height) = (self.width, self.height);
        let expected = width as usize * height as usize * 4;
        if self.rgba.len() != expected {
            return Err(Error::from_reason(format!(
                "a {width}×{height} frame is {expected} bytes of RGBA, not {}",
                self.rgba.len()
            )));
        }
        let luma = width as usize * height as usize;
        let (chroma_width, chroma_height) = (width.div_ceil(2), height.div_ceil(2));
        let chroma = chroma_width as usize * chroma_height as usize;
        let mut planes = vec![0u8; luma + 2 * chroma];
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
            &self.rgba,
            width * 4,
            YuvRange::Limited,
            YuvStandardMatrix::Bt709,
            YuvConversionMode::Professional,
        )
        .map_err(|error| Error::from_reason(format!("{error}")))?;
        Ok(planes)
    }

    fn resolve(&mut self, _env: Env, output: Vec<u8>) -> Result<TrackedBuffer> {
        Ok(TrackedBuffer(output))
    }
}

/// An SVG file as usvg writes it back plain, its size, and the pictures it links to.
#[napi(object)]
pub struct PlainSvg {
    pub svg: String,
    pub width: f64,
    pub height: f64,
    pub linked: Vec<String>,
}

/// Reads an SVG file as a film draws it: with the film's fonts, by path, and `family`, the face a
/// family it names and lacks falls back to. Fails with why usvg can't read it.
#[napi]
pub fn read_svg(text: String, font_files: Vec<String>, family: Option<String>) -> Result<PlainSvg> {
    let plain = video_skia::plain(&text, &font_files, family.as_deref()).map_err(failure)?;
    Ok(PlainSvg {
        svg: plain.svg,
        width: f64::from(plain.width),
        height: f64::from(plain.height),
        linked: plain.linked,
    })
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
    video_skia::layer_filters::apply(pixels, width, height, placement, &decoded);
    Ok(())
}

#[napi]
pub fn check_sksl(
    env: Env,
    source: String,
    params: Unknown,
    inputs: Option<Vec<String>>,
) -> Result<()> {
    let params: BTreeMap<String, usize> = env.from_js_value(params)?;
    runtime_shader::check(&source, &params, inputs.as_deref()).map_err(failure)
}

pub struct SkslRgba {
    rgba: Uint8Array,
    size: Size,
    grid: scene::LayerGrid,
    filter: runtime_shader::Program,
}

impl Task for SkslRgba {
    type Output = Vec<u8>;
    type JsValue = TrackedBuffer;

    fn compute(&mut self) -> Result<Self::Output> {
        runtime_shader::rgba(&self.rgba, self.size, &self.grid, &self.filter).map_err(failure)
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
) -> Result<AsyncTask<SkslRgba>> {
    Ok(AsyncTask::new(SkslRgba {
        rgba,
        size: (width, height),
        grid: env.from_js_value(grid)?,
        filter: env.from_js_value(filter)?,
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
}

impl Task for SkslSource {
    type Output = Vec<u8>;
    type JsValue = TrackedBuffer;

    fn compute(&mut self) -> Result<Self::Output> {
        runtime_shader::source_rgba(
            self.size,
            &self.shader,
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
) -> Result<AsyncTask<SkslSource>> {
    Ok(AsyncTask::new(SkslSource {
        size: (width, height),
        shader: env.from_js_value(shader)?,
        inputs,
    }))
}
