//! Draws corte's laid geometry and parsed SVG trees on a shared Skia raster surface.

mod filter;
mod gpu;
pub mod layer_filters;
mod lettering;
pub mod path_geometry;
mod render;
pub mod runtime_shader;
pub mod scene;

use std::collections::HashMap;
use std::mem::ManuallyDrop;
use std::sync::{Arc, Mutex};

use anyhow::{Context, Result, ensure};
use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};
use skia_safe::{AlphaType, ColorType, ImageInfo, Surface, surfaces};
use usvg::{ImageHrefResolver, ImageKind, Options, Tree, fontdb};

pub use gpu::{Context as GpuContext, Gpu};
pub use lettering::{TextMeasurement, TextRun};
pub use skia_safe::Color;

/// A picture Skia draws, shared by the threads drawing frames.
#[derive(Clone)]
pub struct Shared(skia_safe::Image);

// SAFETY: these are raster images, immutable once made, and Skia counts their references
// atomically, so threads may draw one at once and drop it from any of them.
unsafe impl Send for Shared {}
unsafe impl Sync for Shared {}

fn raster(width: u32, height: u32, rgba: &[u8]) -> Result<Shared> {
    let info = ImageInfo::new(
        (width as i32, height as i32),
        ColorType::RGBA8888,
        AlphaType::Unpremul,
        None,
    );
    let mut surface = surfaces::raster_n32_premul((width as i32, height as i32))
        .context("Skia could not allocate the image")?;
    ensure!(
        surface
            .canvas()
            .write_pixels(&info, rgba, info.min_row_bytes(), (0, 0)),
        "Skia could not convert the pixels"
    );
    Ok(Shared(surface.image_snapshot()))
}

pub(crate) fn decode(bytes: &[u8]) -> Result<Shared> {
    let pixels = image::load_from_memory(bytes)
        .context("could not decode the image")?
        .into_rgba8();
    let (width, height) = pixels.dimensions();
    raster(width, height, pixels.as_raw())
}

/// Resources shared by the workers of one prepared composition.
#[derive(Clone)]
pub struct Assets {
    fonts: Arc<[lettering::Face]>,
    pub images: HashMap<String, Arc<Picture>>,
}

pub enum Picture {
    Raster(Shared),
    Vector(skia_safe::Picture, skia_safe::Size),
}

impl Picture {
    pub fn decode(bytes: &[u8]) -> Result<Self> {
        Ok(Self::Raster(decode(bytes)?))
    }

    pub fn pixels(width: u32, height: u32, bytes: &[u8]) -> Result<Self> {
        ensure!(
            (width as usize)
                .checked_mul(height as usize)
                .and_then(|n| n.checked_mul(4))
                == Some(bytes.len()),
            "invalid RGBA image dimensions"
        );
        Ok(Self::Raster(raster(width, height, bytes)?))
    }

    /// Import a standalone vector drawing once. Resolve only embedded data and retain decoded
    /// images alongside the tree, so replay at another scale still draws the original vectors.
    pub fn vector(svg: &str, embedded: Vec<Vec<u8>>) -> Result<Self> {
        let mut images = HashMap::new();
        let mut kinds = Vec::with_capacity(embedded.len());
        for bytes in embedded {
            let data = Arc::new(bytes);
            images.insert(Arc::as_ptr(&data) as usize, decode(&data)?);
            kinds.push(match image::guess_format(&data)? {
                image::ImageFormat::Png => ImageKind::PNG(data),
                image::ImageFormat::Jpeg => ImageKind::JPEG(data),
                image::ImageFormat::WebP => ImageKind::WEBP(data),
                image::ImageFormat::Gif => ImageKind::GIF(data),
                _ => anyhow::bail!("unsupported picture in vector resource"),
            });
        }
        let options = Options {
            image_href_resolver: ImageHrefResolver {
                resolve_string: Box::new(|href, _| {
                    let index = href.strip_prefix("corte:picture:")?.parse::<usize>().ok()?;
                    kinds.get(index).cloned()
                }),
                resolve_data: ImageHrefResolver::default_data_resolver(),
            },
            ..Options::default()
        };
        let tree = Tree::from_str(svg, &options)?;
        drop(options);
        let size = skia_safe::Size::new(tree.size().width(), tree.size().height());
        let bounds = skia_safe::Rect::from_wh(size.width, size.height);
        let mut recorder = skia_safe::PictureRecorder::new();
        render::tree(
            &tree,
            recorder.begin_recording(bounds, true),
            &render::Context { images: &images },
        );
        let picture = recorder
            .finish_recording_as_picture(Some(&bounds))
            .context("could not record SVG artwork")?;
        Ok(Self::Vector(picture, size))
    }
}

impl Assets {
    pub fn new(fonts: Vec<Vec<u8>>) -> Result<Self> {
        let fonts = fonts
            .into_iter()
            .map(lettering::Face::new)
            .collect::<Result<Vec<_>>>()?;
        Ok(Self {
            fonts: fonts.into(),
            images: HashMap::new(),
        })
    }

    pub fn measure_text(
        &self,
        runs: &[TextRun<'_>],
        spacing: f32,
        inspect: bool,
    ) -> Result<TextMeasurement> {
        lettering::measure(&self.fonts, runs, spacing, inspect)
    }
}

pub struct Drawing<'a> {
    pub root: &'a scene::Node,
    pub assets: &'a Assets,
    pub layers: &'a HashMap<String, Picture>,
    /// Texture-backed images bound to this drawing's GPU context and worker thread.
    pub textures: &'a HashMap<String, skia_safe::Image>,
    /// Number of pixels in each intermediate bitmap allocated to composite a native layer.
    pub layer_pixels: &'a std::cell::RefCell<Vec<f64>>,
    pub sksl_gpu_layers: &'a std::cell::Cell<u32>,
    pub sksl_gpu_sources: &'a std::cell::Cell<u32>,
}

/// An SVG file as usvg reads it and writes it back plain: its CSS applied, its shapes and text as
/// paths, set in the fonts given and never the machine's.
pub struct Plain {
    pub svg: String,
    pub width: f32,
    pub height: f32,
    /// The pictures it links to, by URL or path, rather than holds as data: left out, as a film
    /// never reads files.
    pub linked: Vec<String>,
}

/// Reads an SVG file with these fonts, by path, and `family`, the face every family it names and
/// lacks falls back to; with none, it has no text to set.
pub fn plain(text: &str, font_files: &[String], family: Option<&str>) -> Result<Plain> {
    let linked: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let mut fonts = fontdb::Database::new();
    for file in font_files {
        fonts
            .load_font_file(file)
            .with_context(|| format!("could not read the font {file}"))?;
    }
    if let Some(family) = family {
        fonts.set_serif_family(family);
        fonts.set_sans_serif_family(family);
        fonts.set_monospace_family(family);
        fonts.set_cursive_family(family);
        fonts.set_fantasy_family(family);
    }
    let options = Options {
        font_family: family.map_or_else(|| Options::default().font_family, str::to_string),
        fontdb: Arc::new(fonts),
        image_href_resolver: ImageHrefResolver {
            resolve_data: ImageHrefResolver::default_data_resolver(),
            resolve_string: Box::new(|href, _| {
                if let Ok(mut linked) = linked.lock() {
                    linked.push(href.to_string());
                }
                None
            }),
        },
        ..Options::default()
    };
    let tree = Tree::from_str(text, &options).context("could not parse the SVG")?;
    drop(options);
    let size = tree.size();
    Ok(Plain {
        svg: pictures_in_place(&tree, tree.to_string(&usvg::WriteOptions::default())),
        width: size.width(),
        height: size.height(),
        linked: linked.into_inner().unwrap_or_default(),
    })
}

// usvg keeps a picture an feImage names by file or data at the origin, to be shown at the
// primitive's subregion, and writes it as an element the feImage names by id, which draws where
// it stands. Each is named instead through a group that moves it to its subregion, so the file
// written draws as the one read, whatever its ids are renamed to.
fn pictures_in_place(tree: &Tree, mut svg: String) -> String {
    let mut moved = String::new();
    for filter in tree.filters() {
        for primitive in filter.primitives() {
            let usvg::filter::Kind::Image(image) = primitive.kind() else {
                continue;
            };
            let [usvg::Node::Group(group)] = image.root().children() else {
                continue;
            };
            if !filter::is_picture(image.root()) {
                continue;
            }
            let id = group.id();
            let mut at = format!("{id}-at");
            while svg.contains(&format!("id=\"{at}\"")) || moved.contains(&format!("id=\"{at}\"")) {
                at.push('-');
            }
            let named = format!("xlink:href=\"#{id}\"");
            if !svg.contains(&named) {
                continue;
            }
            svg = svg.replace(&named, &format!("xlink:href=\"#{at}\""));
            let rect = primitive.rect();
            moved.push_str(&format!(
                "<g id=\"{at}\" transform=\"translate({} {})\"><use xlink:href=\"#{id}\"/></g>",
                rect.x(),
                rect.y()
            ));
        }
    }
    if moved.is_empty() {
        return svg;
    }
    match svg.find("<defs>") {
        Some(start) => {
            svg.insert_str(start + "<defs>".len(), &moved);
            svg
        }
        None => svg,
    }
}

/// Encode a decoded video frame only when requested as an image.
pub fn encode_picture(rgba: &[u8], width: u32, height: u32, alpha: bool) -> Result<Vec<u8>> {
    ensure!(
        (width as usize)
            .checked_mul(height as usize)
            .and_then(|n| n.checked_mul(4))
            == Some(rgba.len()),
        "invalid video frame dimensions"
    );
    let mut bytes = Vec::new();
    if alpha {
        PngEncoder::new(&mut bytes).write_image(rgba, width, height, ExtendedColorType::Rgba8)?;
    } else {
        let rgb: Vec<u8> = rgba
            .chunks_exact(4)
            .flat_map(|p| [p[0], p[1], p[2]])
            .collect();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 95).encode(
            &rgb,
            width,
            height,
            ExtendedColorType::Rgb8,
        )?;
    }
    Ok(bytes)
}

pub struct Rasterizer {
    surface: ManuallyDrop<Surface>,
    rgba: ImageInfo,
    gpu: Option<GpuContext>,
}

impl Drop for Rasterizer {
    fn drop(&mut self) {
        let mut drop_surface = || {
            // SAFETY: this is the sole drop of the surface, before its context is released.
            unsafe { ManuallyDrop::drop(&mut self.surface) };
        };
        if let Some(context) = &self.gpu {
            let _queue = context.gpu().queue();
            gpu::pooled(drop_surface);
        } else {
            drop_surface();
        }
    }
}

impl Rasterizer {
    pub fn cpu(width: i32, height: i32) -> Result<Self> {
        ensure!(width > 0 && height > 0, "empty surface");
        let surface = surfaces::raster_n32_premul((width, height))
            .context("Skia could not make a surface")?;
        Ok(Self::new(surface, None))
    }

    pub fn gpu(context: &GpuContext, width: i32, height: i32) -> Result<Self> {
        ensure!(width > 0 && height > 0, "empty surface");
        Ok(Self::new(
            context.surface(width, height)?,
            Some(context.clone()),
        ))
    }

    fn new(surface: Surface, gpu: Option<GpuContext>) -> Self {
        let rgba = ImageInfo::new(
            (surface.width(), surface.height()),
            ColorType::RGBA8888,
            AlphaType::Unpremul,
            None,
        );
        Self {
            surface: ManuallyDrop::new(surface),
            rgba,
            gpu,
        }
    }

    pub fn frame_bytes(&self) -> usize {
        self.rgba.compute_min_byte_size()
    }

    /// Draws over `background`, or over transparency for formats that keep alpha.
    pub fn draw(
        &mut self,
        drawing: Drawing<'_>,
        pixels: &mut [u8],
        background: Option<Color>,
    ) -> Result<()> {
        let draw =
            || Self::draw_surface(&mut self.surface, &self.rgba, drawing, pixels, background);
        if let Some(context) = &self.gpu {
            let _queue = context.gpu().queue();
            gpu::pooled(draw)
        } else {
            draw()
        }
    }

    fn draw_surface(
        surface: &mut Surface,
        rgba: &ImageInfo,
        drawing: Drawing<'_>,
        pixels: &mut [u8],
        background: Option<Color>,
    ) -> Result<()> {
        let canvas = surface.canvas();
        canvas.restore_to_count(1);
        canvas.reset_matrix();
        canvas.clear(background.unwrap_or(Color::TRANSPARENT));
        let gpu_canvas = canvas.recording_context().map(|_| canvas);
        drawing.root.draw(canvas, &drawing, gpu_canvas)?;
        // Over an opaque background every pixel is opaque, and its straight color is its
        // premultiplied one: read as is, the bytes only change order, with nothing to divide.
        let info = match background {
            Some(color) if color.a() == 255 => rgba.with_alpha_type(AlphaType::Premul),
            _ => rgba.clone(),
        };
        ensure!(
            surface.read_pixels(&info, pixels, info.min_row_bytes(), (0, 0)),
            "failed to read pixels from the Skia surface"
        );
        Ok(())
    }
}
