use std::collections::HashMap;
use std::io::Cursor;
use std::sync::Arc;

use anyhow::{Context, Result, ensure};
#[cfg(target_os = "macos")]
use fframes_skia_renderer::metal::SkiaMetalCtx;
use fframes_skia_renderer::{
    SkiaBackend, SkiaCpuCtx,
    render::{RenderCache, render_tree},
};
use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};
use skia_safe::{AlphaType, ColorType, ImageInfo, Surface, gpu::DirectContext};
use usvgr::{Options, PreloadedImageData, Tree, fontdb};

pub use skia_safe::Color;

pub struct Assets {
    fonts: fontdb::Database,
    font_family: String,
    images: HashMap<String, Arc<PreloadedImageData>>,
}

impl Assets {
    // The first font is the fallback; text picks the others by the family, weight and style the
    // SVG names. A film without text may declare no font, and then `font_family` is empty.
    pub fn new(fonts: Vec<Vec<u8>>, font_family: String) -> Result<Self> {
        let mut database = fontdb::Database::new();
        for font in fonts {
            let before = database.len();
            database.load_font_data(font);
            ensure!(database.len() > before, "no font face loaded from a declared font");
        }
        if !font_family.is_empty() {
            database.set_sans_serif_family(&font_family);
        }
        Ok(Self {
            fonts: database,
            font_family,
            images: HashMap::new(),
        })
    }

    // usvgr resolves raster images only through its preloaded image map, by href. Images are
    // decoded once, so frames that show them only look them up.
    pub fn add_image(&mut self, href: String, bytes: &[u8]) -> Result<()> {
        let picture = Picture::decode(&href, bytes)?;
        self.insert(href, picture);
        Ok(())
    }

    /// Shows `picture` by `href`. Making a picture takes the time; this takes none.
    pub fn insert(&mut self, href: String, picture: Picture) {
        self.images.insert(href, picture.0);
    }

    pub fn remove_image(&mut self, href: &str) {
        self.images.remove(href);
    }

    pub fn parse(&self, svg: &str) -> Result<Tree> {
        let options = Options {
            font_family: self.font_family.clone(),
            image_data: Some(&self.images),
            ..Options::default()
        };
        Tree::from_str(svg, &options, &self.fonts).context("could not parse the SVG")
    }
}

/// An image ready to show, made away from the assets so frames drawing meanwhile don't wait on it.
pub struct Picture(Arc<PreloadedImageData>);

impl Picture {
    /// An encoded image: PNG, JPEG, WebP or GIF.
    pub fn decode(href: &str, bytes: &[u8]) -> Result<Self> {
        let pixels = image::load_from_memory(bytes)
            .with_context(|| format!("could not decode the image {href}"))?
            .into_rgba8();
        Ok(Self(Arc::new(PreloadedImageData::new(href.to_owned(), pixels.width(), pixels.height(), &pixels))))
    }

    /// Straight RGBA drawn this frame, such as a layer's: nothing to decode.
    pub fn pixels(href: &str, width: u32, height: u32, rgba: &[u8]) -> Result<Self> {
        ensure!(
            width > 0 && height > 0 && rgba.len() == (width as usize) * (height as usize) * 4,
            "a {width}×{height} picture needs {} bytes; it has {}",
            (width as usize) * (height as usize) * 4,
            rgba.len()
        );
        Ok(Self(Arc::new(PreloadedImageData::new(href.to_owned(), width, height, rgba))))
    }
}

pub struct Rasterizer {
    // The cache and surface can hold GPU resources; drop them before the context.
    cache: RenderCache,
    surface: Surface,
    _gpu: Option<DirectContext>,
    rgba: ImageInfo,
}

impl Rasterizer {
    pub fn cpu(width: i32, height: i32) -> Result<Self> {
        ensure!(width > 0 && height > 0, "empty surface");
        Self::new(SkiaCpuCtx::new(width as usize, height as usize))
    }

    #[cfg(target_os = "macos")]
    pub fn metal(width: i32, height: i32) -> Result<Self> {
        ensure!(width > 0 && height > 0, "empty surface");
        Self::new(SkiaMetalCtx::new(width as usize, height as usize)?)
    }

    fn new(backend: impl SkiaBackend) -> Result<Self> {
        let (surface, gpu) = backend.create_skia_surface()?;
        let rgba = ImageInfo::new(
            (surface.width(), surface.height()),
            ColorType::RGBA8888,
            AlphaType::Unpremul,
            None,
        );
        Ok(Self {
            cache: RenderCache::new().for_backend(&backend),
            surface,
            _gpu: gpu,
            rgba,
        })
    }

    pub fn frame_bytes(&self) -> usize {
        self.rgba.compute_min_byte_size()
    }

    /// Draws over `background`, or over transparency for formats that keep alpha.
    pub fn draw(&mut self, tree: &Tree, pixels: &mut [u8], background: Option<Color>) -> Result<()> {
        ensure!(
            tree.size().width() == self.rgba.width() as f32
                && tree.size().height() == self.rgba.height() as f32,
            "SVG viewport does not match the surface"
        );
        let canvas = self.surface.canvas();
        canvas.clear(background.unwrap_or(Color::TRANSPARENT));
        render_tree(tree, canvas, &mut self.cache);
        // On Metal this synchronizes with the GPU before returning the pixels.
        ensure!(
            self.surface
                .read_pixels(&self.rgba, pixels, self.rgba.min_row_bytes(), (0, 0)),
            "failed to read pixels from the Skia surface"
        );
        Ok(())
    }

    /// The frame as a PNG, transparent where nothing is drawn.
    pub fn png(&mut self, tree: &Tree) -> Result<Vec<u8>> {
        let mut pixels = vec![0; self.frame_bytes()];
        self.draw(tree, &mut pixels, None)?;
        let mut png = Vec::new();
        PngEncoder::new(Cursor::new(&mut png))
            .write_image(
                &pixels,
                self.rgba.width() as u32,
                self.rgba.height() as u32,
                ExtendedColorType::Rgba8,
            )
            .context("could not encode the frame as PNG")?;
        Ok(png)
    }
}
