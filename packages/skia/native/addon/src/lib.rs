use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use napi::bindgen_prelude::{AsyncTask, Buffer, Error, Result, Uint8Array};
use napi::{Env, Task};
use napi_derive::napi;
use video_skia::{Assets, Color, Picture, Rasterizer};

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
    Rgba { opaque: bool },
    Png,
}

pub struct Render {
    shared: Arc<Shared>,
    svg: String,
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
        let tree = {
            let assets = shared
                .assets
                .read()
                .map_err(|_| Error::from_reason("the Skia assets are unusable after a panic"))?;
            assets.parse(&self.svg).map_err(failure)?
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
                Output::Rgba { opaque } => {
                    // Each frame owns its bytes while FFmpeg's stdin is draining.
                    let mut pixels = vec![0; renderer.frame_bytes()];
                    renderer
                        .draw(&tree, &mut pixels, opaque.then_some(Color::BLACK))
                        .map_err(failure)?;
                    Ok(pixels)
                }
                Output::Png => renderer.png(&tree).map_err(failure),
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

    /// Straight RGBA frames can show by `href`, such as a layer drawn this frame.
    #[napi]
    pub fn add_pixels(&self, href: String, width: u32, height: u32, rgba: Uint8Array) -> Result<()> {
        let picture = Picture::pixels(&href, width, height, &rgba).map_err(failure)?;
        self.assets()?.insert(href, picture);
        Ok(())
    }

    #[napi]
    pub fn remove_image(&self, href: String) -> Result<()> {
        self.assets()?.remove_image(&href);
        Ok(())
    }

    /// The frame's RGBA pixels, over black when `opaque`, over transparency otherwise.
    #[napi]
    pub fn rgba(&self, svg: String, opaque: bool) -> AsyncTask<Render> {
        AsyncTask::new(Render { shared: Arc::clone(&self.shared), svg, output: Output::Rgba { opaque } })
    }

    #[napi]
    pub fn png(&self, svg: String) -> AsyncTask<Render> {
        AsyncTask::new(Render { shared: Arc::clone(&self.shared), svg, output: Output::Png })
    }

    #[napi]
    pub fn close(&self) {
        self.shared.closed.store(true, Ordering::Release);
        if let Ok(mut closed) = CLOSED.lock() {
            closed.push(self.shared.id);
        }
    }
}
