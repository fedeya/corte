use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use napi::bindgen_prelude::{AsyncTask, Buffer, Error, Result, Uint8Array, Unknown};
use napi::{Env, Task};
use napi_derive::napi;
use video_skia::{Assets, Color, Drawing, Picture, Rasterizer, scene};

fn failure(error: anyhow::Error) -> Error {
    Error::from_reason(format!("{error:#}"))
}

static NEXT_ID: AtomicU64 = AtomicU64::new(1);
// Renderers closed since their surfaces were made; each worker thread drops its own when it next draws.
static CLOSED: Mutex<Vec<u64>> = Mutex::new(Vec::new());

thread_local! {
    // Frames draw on the libuv pool's threads. Each thread keeps a surface per renderer, so a
    // surface never crosses threads and several frames draw at once.
    static SURFACES: RefCell<HashMap<u64, Rasterizer>> = RefCell::new(HashMap::new());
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

enum Input {
    Svg(String),
    Scene(scene::Node),
}

pub struct Render {
    shared: Arc<Shared>,
    input: Input,
    pixels: Vec<Pixels>,
    output: Output,
}

impl Task for Render {
    type Output = Vec<u8>;
    type JsValue = Buffer;

    fn compute(&mut self) -> Result<Vec<u8>> {
        let shared = &self.shared;
        if shared.closed.load(Ordering::Acquire) {
            return Err(Error::from_reason("Skia renderer is closed"));
        }
        let tree;
        let drawing = match &self.input {
            Input::Scene(root) => Drawing::Scene(root),
            Input::Svg(svg) => {
                let assets = shared
                    .assets
                    .read()
                    .map_err(|_| Error::from_reason("the Skia assets are unusable after a panic"))?;
                tree = assets
                    .parse_with(svg, |href| {
                        self.pixels
                            .iter()
                            .find(|own| own.href == href)
                            .map(|own| Picture::pixels(&own.href, own.width, own.height, &own.rgba))
                    })
                    .map_err(failure)?;
                Drawing::Svg(&tree)
            }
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
                        .draw(drawing, &mut pixels, background)
                        .map_err(failure)?;
                    Ok(pixels)
                }
                Output::Png => renderer.png(drawing).map_err(failure),
            }
        })
    }

    fn resolve(&mut self, _env: Env, output: Vec<u8>) -> Result<Buffer> {
        Ok(output.into())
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
    /// otherwise. `pixels` are what it shows of its own, besides the images registered.
    #[napi]
    pub fn rgba(&self, svg: String, background: Option<u32>, pixels: Vec<Pixels>) -> AsyncTask<Render> {
        AsyncTask::new(Render {
            shared: Arc::clone(&self.shared),
            input: Input::Svg(svg),
            pixels,
            output: Output::rgba(background),
        })
    }

    #[napi]
    pub fn png(&self, svg: String, pixels: Vec<Pixels>) -> AsyncTask<Render> {
        AsyncTask::new(Render {
            shared: Arc::clone(&self.shared),
            input: Input::Svg(svg),
            pixels,
            output: Output::Png,
        })
    }

    /// Takes ownership of the laid geometry before dispatching to the worker.
    #[napi]
    pub fn draw_scene(&self, env: Env, root: Unknown, png: bool, background: Option<u32>) -> Result<AsyncTask<Render>> {
        let root = env.from_js_value(root)?;
        Ok(AsyncTask::new(Render {
            shared: Arc::clone(&self.shared),
            input: Input::Scene(root),
            pixels: Vec::new(),
            output: if png { Output::Png } else { Output::rgba(background) },
        }))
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
    type JsValue = Buffer;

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

    fn resolve(&mut self, _env: Env, output: Vec<u8>) -> Result<Buffer> {
        Ok(output.into())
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
