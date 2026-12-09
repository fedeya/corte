use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;

use napi::bindgen_prelude::{AsyncTask, Buffer, Error, Result, Uint8Array, Unknown};
use napi::{Env, Task};
use napi_derive::napi;
use video_skia::{Assets, Color, Drawing, Picture, Rasterizer, scene};

fn failure(error: anyhow::Error) -> Error {
    Error::from_reason(format!("{error:#}"))
}

thread_local! {
    // A worker draws one frame at a time. Keep a bounded set of recently used surface sizes.
    static SURFACES: RefCell<Vec<((i32, i32), Rasterizer)>> = const { RefCell::new(Vec::new()) };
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

pub struct Render {
    assets: Arc<Assets>,
    root: scene::Node,
    size: (i32, i32),
    pixels: Vec<Pixels>,
    encoded: Vec<EncodedImage>,
    output: Output,
}

#[napi(object)]
pub struct Rendered {
    pub bytes: Buffer,
    pub layer_pixels: Vec<f64>,
}

impl Task for Render {
    type Output = (Vec<u8>, Vec<f64>);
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
        let layer_pixels = RefCell::new(Vec::new());
        let drawing = Drawing {
            root: &self.root,
            assets: &self.assets,
            layers: &layers,
            layer_pixels: &layer_pixels,
        };
        let bytes = SURFACES.with(|cell| {
            let mut surfaces = cell.borrow_mut();
            let renderer = match surfaces.iter().position(|(size, _)| *size == self.size) {
                Some(index) => surfaces.remove(index).1,
                None => Rasterizer::cpu(self.size.0, self.size.1).map_err(failure)?,
            };
            if surfaces.len() == 4 {
                surfaces.remove(0);
            }
            let mut renderer = renderer;
            let output = match self.output {
                Output::Rgba { background } => {
                    // Each frame owns its bytes while FFmpeg's stdin is draining.
                    let mut pixels = vec![0; renderer.frame_bytes()];
                    renderer
                        .draw(drawing, &mut pixels, background)
                        .map_err(failure)?;
                    Ok(pixels)
                }
                Output::Png => renderer.png(drawing).map_err(failure),
            };
            // Limit retained pixel memory independently of the number of viewport sizes.
            const BUDGET: usize = 32 * 1024 * 1024;
            if renderer.frame_bytes() <= BUDGET {
                surfaces.push((self.size, renderer));
                while surfaces.iter().map(|(_, r)| r.frame_bytes()).sum::<usize>() > BUDGET {
                    surfaces.remove(0);
                }
            }
            output
        })?;
        Ok((bytes, layer_pixels.into_inner()))
    }

    fn resolve(&mut self, _env: Env, (bytes, layer_pixels): Self::Output) -> Result<Rendered> {
        Ok(Rendered {
            bytes: bytes.into(),
            layer_pixels,
        })
    }
}

#[napi]
pub struct CpuRasterizer {
    assets: Option<Arc<Assets>>,
}

#[napi]
impl CpuRasterizer {
    #[napi(constructor)]
    pub fn new(fonts: Vec<Uint8Array>) -> Result<Self> {
        let assets =
            Assets::new(fonts.iter().map(|font| font.to_vec()).collect()).map_err(failure)?;
        Ok(Self {
            assets: Some(Arc::new(assets)),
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
    ) -> Result<AsyncTask<Render>> {
        let root = env.from_js_value(root)?;
        Ok(AsyncTask::new(Render {
            assets: self
                .assets
                .clone()
                .ok_or_else(|| Error::from_reason("Skia renderer is closed"))?,
            root,
            size: (width, height),
            pixels,
            encoded,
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

pub struct EncodePicture {
    rgba: Uint8Array,
    width: u32,
    height: u32,
    alpha: bool,
}
impl Task for EncodePicture {
    type Output = Vec<u8>;
    type JsValue = Buffer;
    fn compute(&mut self) -> Result<Vec<u8>> {
        video_skia::encode_picture(&self.rgba, self.width, self.height, self.alpha).map_err(failure)
    }
    fn resolve(&mut self, _: Env, output: Vec<u8>) -> Result<Buffer> {
        Ok(output.into())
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

// A custom JS filter can request the pixels after one of the built-ins.
pub struct FilterPixels {
    pixels: Uint8Array,
    width: u32,
    height: u32,
    placement: scene::LayerGrid,
    filters: Vec<video_skia::layer_filters::LayerFilter>,
}
impl Task for FilterPixels {
    type Output = Vec<u8>;
    type JsValue = Buffer;
    fn compute(&mut self) -> Result<Vec<u8>> {
        let mut bytes = self.pixels.to_vec();
        if (self.width as usize)
            .checked_mul(self.height as usize)
            .and_then(|n| n.checked_mul(4))
            != Some(bytes.len())
        {
            return Err(Error::from_reason("invalid filter dimensions"));
        }
        video_skia::layer_filters::apply(
            &mut bytes,
            self.width,
            self.height,
            self.placement.placement(0, 0),
            &self.filters,
        );
        Ok(bytes)
    }
    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Buffer> {
        Ok(output.into())
    }
}
#[napi]
pub fn filter_pixels(
    env: Env,
    pixels: Uint8Array,
    width: u32,
    height: u32,
    placement: Unknown,
    filters: Unknown,
) -> Result<AsyncTask<FilterPixels>> {
    Ok(AsyncTask::new(FilterPixels {
        pixels,
        width,
        height,
        placement: env.from_js_value(placement)?,
        filters: env.from_js_value(filters)?,
    }))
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
    AsyncTask::new(ToYuv420 {
        rgba,
        width,
        height,
    })
}
