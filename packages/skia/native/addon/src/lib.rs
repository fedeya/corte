use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use napi::bindgen_prelude::{AsyncTask, Buffer, BufferSlice, Error, Result, ToNapiValue, TypeName, Uint8Array};
use napi::{Env, JsValue, Task, ValueType, sys};
use napi_derive::napi;
use video_skia::layer_filters::{DitherPattern, LayerFilter, Placement};
use video_skia::{Assets, Color, Picture, Rasterizer};

fn failure(error: anyhow::Error) -> Error {
    Error::from_reason(format!("{error:#}"))
}

static NEXT_ID: AtomicU64 = AtomicU64::new(1);
// Renderers closed since their surfaces were made; each worker thread drops its own when it next draws.
static CLOSED: Mutex<Vec<u64>> = Mutex::new(Vec::new());

const KEPT_SCRATCH_SURFACES: usize = 4;

thread_local! {
    // Frames draw on the libuv pool's threads. Each thread keeps a surface per renderer, so a
    // surface never crosses threads and several frames draw at once.
    static SURFACES: RefCell<HashMap<u64, Rasterizer>> = RefCell::new(HashMap::new());
    // Scratch surfaces for native layers drawn inside a frame, keyed by `(width, height)`, MRU last.
    static SCRATCH: RefCell<Vec<((i32, i32), Rasterizer)>> = const { RefCell::new(Vec::new()) };
}

struct Shared {
    id: u64,
    width: i32,
    height: i32,
    assets: RwLock<Assets>,
    closed: AtomicBool,
}

#[derive(Clone, Copy)]
enum Output {
    Rgba { background: Option<Color> },
    Png,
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
            BufferSlice::from_external(&env, ptr, len, (ptr, len, cap, bytes, mark), |env, (ptr, len, cap, bytes, mark)| {
                mark.set(true);
                drop(Vec::from_raw_parts(ptr, len, cap));
                let _ = env.adjust_external_memory(-bytes);
            })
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

/// A decoded built-in layer filter passed from JS to run directly inside `Render::compute`.
#[napi(object)]
pub struct NativeFilter {
    pub kind: String,
    pub amount: Option<f64>,
    pub size: Option<f64>,
    pub detail: Option<f64>,
    pub seed: Option<f64>,
    pub softness: Option<f64>,
    pub offset_x: Option<f64>,
    pub offset_y: Option<f64>,
    pub levels: Option<u32>,
    pub pattern: Option<String>,
    pub bias: Option<f64>,
    pub colors: Option<Vec<u32>>,
}

/// A layer whose filters are all built-in, drawn and filtered on the worker thread without
/// round-tripping 8 MiB RGBA buffers through JS.
#[napi(object)]
pub struct NativeLayer {
    pub href: String,
    pub svg: String,
    pub width: i32,
    pub height: i32,
    pub columns: u32,
    pub rows: u32,
    pub box_left: f64,
    pub box_top: f64,
    pub scale: f64,
    pub filters: Vec<NativeFilter>,
}

fn unpack_colors(packed: Option<&[u32]>) -> Vec<[u8; 3]> {
    packed
        .unwrap_or(&[])
        .iter()
        .map(|&rgb| [((rgb >> 16) & 0xff) as u8, ((rgb >> 8) & 0xff) as u8, (rgb & 0xff) as u8])
        .collect()
}

fn decode_filter(filter: &NativeFilter) -> Result<LayerFilter> {
    match filter.kind.as_str() {
        "Dither" => {
            let pattern = match filter.pattern.as_deref().unwrap_or("bayer4") {
                "none" => DitherPattern::None,
                "bayer2" => DitherPattern::Bayer2,
                "bayer4" => DitherPattern::Bayer4,
                "bayer8" => DitherPattern::Bayer8,
                other => return Err(Error::from_reason(format!("unknown dither pattern: {other}"))),
            };
            Ok(LayerFilter::Dither {
                palette: unpack_colors(filter.colors.as_deref()),
                pattern,
                bias: filter.bias.unwrap_or(0.0),
            })
        }
        "Grain" => Ok(LayerFilter::Grain {
            amount: filter.amount.unwrap_or(0.0),
            size: filter.size.unwrap_or(2.0),
            seed: filter.seed.unwrap_or(0.0),
        }),
        "Posterize" => Ok(LayerFilter::Posterize {
            levels: filter.levels.unwrap_or(2),
        }),
        "GradientMap" => Ok(LayerFilter::GradientMap {
            colors: unpack_colors(filter.colors.as_deref()),
        }),
        "Displace" => Ok(LayerFilter::Displace {
            amount: filter.amount.unwrap_or(0.0),
            size: filter.size.unwrap_or(1.0),
            detail: filter.detail.unwrap_or(2.0),
            seed: filter.seed.unwrap_or(0.0),
            offset_x: filter.offset_x.unwrap_or(0.0),
            offset_y: filter.offset_y.unwrap_or(0.0),
        }),
        "Holes" => Ok(LayerFilter::Holes {
            amount: filter.amount.unwrap_or(0.0),
            softness: filter.softness.unwrap_or(0.2),
            size: filter.size.unwrap_or(1.0),
            detail: filter.detail.unwrap_or(2.0),
            seed: filter.seed.unwrap_or(0.0),
            offset_x: filter.offset_x.unwrap_or(0.0),
            offset_y: filter.offset_y.unwrap_or(0.0),
        }),
        other => Err(Error::from_reason(format!("unknown native filter: {other}"))),
    }
}

fn with_scratch_surface<T>(
    width: i32,
    height: i32,
    draw: impl FnOnce(&mut Rasterizer) -> Result<T>,
) -> Result<T> {
    SCRATCH.with(|cell| {
        let mut scratch = cell.borrow_mut();
        let key = (width, height);
        let mut entry = if let Some(pos) = scratch.iter().position(|(k, _)| *k == key) {
            scratch.remove(pos)
        } else {
            (key, Rasterizer::cpu(width, height).map_err(failure)?)
        };
        let result = draw(&mut entry.1);
        scratch.push(entry);
        while scratch.len() > KEPT_SCRATCH_SURFACES {
            scratch.remove(0);
        }
        result
    })
}

pub struct Render {
    shared: Arc<Shared>,
    svg: String,
    pixels: Vec<Pixels>,
    layers: Vec<NativeLayer>,
    output: Output,
}

impl Task for Render {
    type Output = Vec<u8>;
    type JsValue = TrackedBuffer;

    fn compute(&mut self) -> Result<Vec<u8>> {
        let shared = &self.shared;
        if shared.closed.load(Ordering::Acquire) {
            return Err(Error::from_reason("Skia renderer is closed"));
        }
        let tree = {
            let assets = shared
                .assets
                .read()
                .map_err(|_| Error::from_reason("the Skia assets are unusable after a panic"))?;
            let pixels = &self.pixels;
            // Only draw native layers referenced by this frame's SVG or by another needed layer.
            let mut needed = vec![false; self.layers.len()];
            for i in (0..self.layers.len()).rev() {
                let href = &self.layers[i].href;
                if self.svg.contains(href)
                    || ((i + 1)..self.layers.len())
                        .any(|j| needed[j] && self.layers[j].svg.contains(href))
                {
                    needed[i] = true;
                }
            }
            let mut rendered_layers: HashMap<String, Picture> = HashMap::new();
            for (i, layer) in self.layers.iter().enumerate() {
                if !needed[i] {
                    continue;
                }
                let decoded_filters: Vec<LayerFilter> = layer
                    .filters
                    .iter()
                    .map(decode_filter)
                    .collect::<Result<_>>()?;
                let layer_tree = assets
                    .parse_with(&layer.svg, |href| {
                        if let Some(picture) = rendered_layers.get(href) {
                            return Some(Ok(picture.clone()));
                        }
                        pixels
                            .iter()
                            .find(|own| own.href == href)
                            .map(|own| Picture::pixels(&own.href, own.width, own.height, &own.rgba))
                    })
                    .map_err(failure)?;
                let placement = Placement {
                    box_left: layer.box_left,
                    box_top: layer.box_top,
                    scale: layer.scale,
                };
                let picture = with_scratch_surface(layer.width, layer.height, |surface| {
                    surface
                        .draw_layer(
                            &layer.href,
                            &layer_tree,
                            layer.columns,
                            layer.rows,
                            placement,
                            &decoded_filters,
                        )
                        .map_err(failure)
                })?;
                rendered_layers.insert(layer.href.clone(), picture);
            }
            assets
                .parse_with(&self.svg, |href| {
                    if let Some(picture) = rendered_layers.get(href) {
                        return Some(Ok(picture.clone()));
                    }
                    pixels
                        .iter()
                        .find(|own| own.href == href)
                        .map(|own| Picture::pixels(&own.href, own.width, own.height, &own.rgba))
                })
                .map_err(failure)?
        };
        SURFACES.with(|cell| {
            let mut surfaces = cell.borrow_mut();
            if let Ok(closed) = CLOSED.lock() {
                surfaces.retain(|id, _| !closed.contains(id));
            }
            if !surfaces.contains_key(&shared.id) {
                let surface = Rasterizer::cpu(shared.width, shared.height).map_err(failure)?;
                surfaces.insert(shared.id, surface);
            }
            let renderer = surfaces
                .get_mut(&shared.id)
                .ok_or_else(|| Error::from_reason("the Skia surface is missing"))?;
            match self.output {
                Output::Rgba { background } => {
                    // Each frame owns its bytes while FFmpeg's stdin is draining.
                    let mut pixels = vec![0; renderer.frame_bytes()];
                    renderer
                        .draw(&tree, &mut pixels, background)
                        .map_err(failure)?;
                    Ok(pixels)
                }
                Output::Png => renderer.png(&tree).map_err(failure),
            }
        })
    }

    fn resolve(&mut self, _env: Env, output: Vec<u8>) -> Result<TrackedBuffer> {
        Ok(TrackedBuffer(output))
    }
}

#[napi]
pub struct CpuRasterizer {
    shared: Arc<Shared>,
}

#[napi]
impl CpuRasterizer {
    /// `fonts` in fallback order, `family` the fallback's family; `images` decoded once, by href.
    #[napi(constructor)]
    pub fn new(
        width: i32,
        height: i32,
        fonts: Vec<Uint8Array>,
        family: String,
        hrefs: Vec<String>,
        images: Vec<Uint8Array>,
    ) -> Result<Self> {
        if width <= 0 || height <= 0 {
            return Err(Error::from_reason("empty surface"));
        }
        if hrefs.len() != images.len() {
            return Err(Error::from_reason("every image needs an href"));
        }
        let mut assets =
            Assets::new(fonts.iter().map(|font| font.to_vec()).collect(), family).map_err(failure)?;
        for (href, image) in hrefs.into_iter().zip(images.iter()) {
            assets.add_image(href, image).map_err(failure)?;
        }
        Ok(Self {
            shared: Arc::new(Shared {
                id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
                width,
                height,
                assets: RwLock::new(assets),
                closed: AtomicBool::new(false),
            }),
        })
    }

    fn assets(&self) -> Result<std::sync::RwLockWriteGuard<'_, Assets>> {
        if self.shared.closed.load(Ordering::Acquire) {
            return Err(Error::from_reason("Skia renderer is closed"));
        }
        self.shared
            .assets
            .write()
            .map_err(|_| Error::from_reason("the Skia assets are unusable after a panic"))
    }

    /// Decodes an image frames can show by `href`, such as a video frame. Frames drawing meanwhile
    /// wait only while it's filed, not while it's decoded.
    #[napi]
    pub fn add_image(&self, href: String, bytes: Uint8Array) -> Result<()> {
        let picture = Picture::decode(&href, &bytes).map_err(failure)?;
        self.assets()?.insert(href, picture);
        Ok(())
    }

    #[napi]
    pub fn remove_image(&self, href: String) -> Result<()> {
        self.assets()?.remove_image(&href);
        Ok(())
    }

    /// The frame's RGBA pixels, over `background`, a color as 0xRRGGBB, when given, over transparency
    /// otherwise. `pixels` are what it shows of its own, besides the images registered, and `layers`
    /// are layers whose built-in filters draw directly on the worker thread.
    #[napi]
    pub fn rgba(
        &self,
        svg: String,
        background: Option<u32>,
        pixels: Vec<Pixels>,
        layers: Option<Vec<NativeLayer>>,
    ) -> AsyncTask<Render> {
        let background = background.map(|rgb| Color::from_rgb((rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8));
        AsyncTask::new(Render {
            shared: Arc::clone(&self.shared),
            svg,
            pixels,
            layers: layers.unwrap_or_default(),
            output: Output::Rgba { background },
        })
    }

    #[napi]
    pub fn png(
        &self,
        svg: String,
        pixels: Vec<Pixels>,
        layers: Option<Vec<NativeLayer>>,
    ) -> AsyncTask<Render> {
        AsyncTask::new(Render {
            shared: Arc::clone(&self.shared),
            svg,
            pixels,
            layers: layers.unwrap_or_default(),
            output: Output::Png,
        })
    }

    #[napi]
    pub fn close(&self) {
        self.shared.closed.store(true, Ordering::Release);
        if let Ok(mut closed) = CLOSED.lock() {
            closed.push(self.shared.id);
        }
    }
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
            BufferStoreMut, YuvConversionMode, YuvPlanarImageMut, YuvRange, YuvStandardMatrix, rgba_to_yuv420,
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
    AsyncTask::new(ToYuv420 { rgba, width, height })
}

/// Runs built-in layer filters in place on `rgba` (`width × height` straight RGBA). Used when a
/// layer mixes built-in filters with a custom JS `Pixels.filter` so there is one filter
/// implementation in Rust and no duplicated TS math.
#[napi]
pub fn apply_layer_filters(
    mut rgba: Uint8Array,
    width: u32,
    height: u32,
    box_left: f64,
    box_top: f64,
    scale: f64,
    filters: Vec<NativeFilter>,
) -> Result<()> {
    let expected = (width as usize) * (height as usize) * 4;
    if rgba.len() != expected {
        return Err(Error::from_reason(format!(
            "a {width}×{height} layer needs {expected} bytes of RGBA, not {}",
            rgba.len()
        )));
    }
    let decoded: Vec<LayerFilter> = filters.iter().map(decode_filter).collect::<Result<_>>()?;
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
