//! Draws corte's laid geometry and parsed SVG trees on a shared Skia raster surface.

mod filter;
mod gpu;
mod lettering;
mod linear;
pub mod lottie;
pub mod paragraph;
mod render;
pub mod runtime_shader;
pub mod scene;

use std::any::Any;
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::mem::ManuallyDrop;
use std::sync::{Arc, Mutex};

use anyhow::{Context, Result, ensure};
use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};
#[cfg(target_os = "macos")]
use objc2::{rc::Retained, runtime::ProtocolObject};
#[cfg(target_os = "macos")]
use objc2_metal::{MTLCommandQueue, MTLTexture};
use skia_safe::{AlphaType, ColorType, ImageInfo, Surface, surfaces};
use usvg::{ImageHrefResolver, ImageKind, Options, Tree, fontdb};

pub use gpu::{Context as GpuContext, Gpu};
pub use lettering::LineDetail;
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
    /// The same fonts laid out with, for measuring text and drawing it alike.
    paragraphs: Arc<paragraph::Engine>,
    pub images: HashMap<String, Arc<Picture>>,
}

pub enum Picture {
    Raster(Shared),
    Vector(skia_safe::Picture, skia_safe::Size),
    /// A Lottie animation, drawn at the time its node asks for.
    Animation(lottie::Animation),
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
}

impl Assets {
    pub fn new(fonts: Vec<Vec<u8>>) -> Result<Self> {
        let count = fonts.len();
        Self::with_fallbacks(fonts, count)
    }

    pub fn with_fallbacks(fonts: Vec<Vec<u8>>, fallback_count: usize) -> Result<Self> {
        let paragraphs = Arc::new(paragraph::Engine::new(&fonts, fallback_count)?);
        let fonts = fonts
            .iter()
            .map(|bytes| lettering::Face::new(bytes))
            .collect::<Result<Vec<_>>>()?;
        Ok(Self {
            fonts: fonts.into(),
            paragraphs,
            images: HashMap::new(),
        })
    }

    /// Adopt the exact faces and shaper used for measurement, preserving registered pictures.
    pub fn use_fonts(&mut self, measured: &Self) {
        self.fonts = Arc::clone(&measured.fonts);
        self.paragraphs = Arc::clone(&measured.paragraphs);
    }

    /// Lays text out as a paragraph: its lines, glyphs and clusters, as it's drawn.
    pub fn lay_text(
        &self,
        runs: &[paragraph::Run<'_>],
        spacing: f32,
        width: Option<f32>,
    ) -> Result<Arc<paragraph::Paragraph>> {
        paragraph::lay(&self.paragraphs, runs, spacing, width)
    }

    /// Where a laid paragraph's lines put ink, and, given where each line starts on its baseline,
    /// each cluster's outline there.
    pub fn text_detail(
        &self,
        laid: &paragraph::Paragraph,
        sizes: &[f32],
        origins: Option<&[(f32, f32)]>,
    ) -> Vec<lettering::LineDetail> {
        lettering::paragraph_detail(&self.fonts, laid, sizes, origins)
    }

}

#[cfg(target_os = "macos")]
pub struct SpaceMetalInput {
    pub texture: Retained<ProtocolObject<dyn MTLTexture>>,
    pub queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    /// Opaque texture owner handed back to `SpaceBridge::render_metal`.
    pub owner: Box<dyn Any>,
}

#[cfg(target_os = "macos")]
pub struct SpaceMetalOutput {
    pub texture: Retained<ProtocolObject<dyn MTLTexture>>,
    pub queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    /// Opaque texture owner kept alive until after top-level `draw_surface` finishes.
    pub owner: Box<dyn Any>,
}

/// An input texture drawn by Skia for a `Node::Space` pass.
pub enum SpaceInputImage {
    Cpu {
        width: u32,
        height: u32,
        rgba: Vec<u8>,
        pixelated: bool,
        color: bool,
    },
    #[cfg(target_os = "macos")]
    Metal {
        owner: Box<dyn Any>,
        pixelated: bool,
        color: bool,
    },
}

/// Native bridge from `video-skia`'s render graph into `corte-space`, avoiding CPU round trips
/// whenever Skia and Space share a Metal command queue.
pub trait SpaceBridge {
    #[cfg(target_os = "macos")]
    fn supports_metal(&self, driver_key: &str) -> bool;

    #[cfg(target_os = "macos")]
    fn create_metal_input(&self, width: u32, height: u32) -> Result<Option<SpaceMetalInput>>;

    #[cfg(target_os = "macos")]
    fn render_metal(
        &self,
        space: usize,
        width: u32,
        height: u32,
        inputs: Vec<SpaceInputImage>,
        linear: bool,
        driver_key: &str,
    ) -> Result<Option<SpaceMetalOutput>>;

    fn render_cpu(
        &self,
        space: usize,
        width: u32,
        height: u32,
        inputs: Vec<SpaceInputImage>,
        linear: bool,
    ) -> Result<Vec<u8>>;
}

pub struct Drawing<'a> {
    /// Coverage at geometry edges on the current raster.
    pub antialias: bool,
    pub linear: bool,
    pub root: &'a scene::Node,
    pub assets: &'a Assets,
    pub layers: &'a HashMap<String, Picture>,
    pub fields: &'a runtime_shader::Fields<'a>,
    /// Number of pixels in each intermediate bitmap allocated to composite a native layer.
    pub layer_pixels: &'a RefCell<Vec<f64>>,
    pub sksl_gpu_layers: &'a Cell<u32>,
    pub sksl_gpu_sources: &'a Cell<u32>,
    pub space: Option<&'a dyn SpaceBridge>,
    pub space_gpu: &'a Cell<u32>,
    pub space_cpu: &'a Cell<u32>,
    pub space_inputs_gpu: &'a Cell<u32>,
    pub space_inputs_cpu: &'a Cell<u32>,
}

/// An imported SVG parsed once with usvg and recorded directly into a reusable Skia picture.
pub struct PreparedSvg {
    pub picture: Arc<Picture>,
    pub width: f32,
    pub height: f32,
    /// The pictures it links to, by URL or path, rather than holds as data: left out, as a film
    /// never reads files.
    pub linked: Vec<String>,
    /// Whether the parsed tree contains at least one visible drawable node.
    pub has_drawn: bool,
    /// First embedded picture problem encountered while resolving `data:` URIs, as `(kind, detail)`.
    pub image_error: Option<(String, String)>,
}

fn group_has_drawn(group: &usvg::Group) -> bool {
    group.children().iter().any(|node| match node {
        usvg::Node::Path(path) => path.is_visible(),
        usvg::Node::Image(image) => image.is_visible(),
        usvg::Node::Text(text) => group_has_drawn(text.flattened()),
        usvg::Node::Group(inner) => group_has_drawn(inner),
    })
}

fn count_paint_paths(paint: &usvg::Paint, seen: &mut HashSet<usize>) -> u32 {
    match paint {
        usvg::Paint::Pattern(pattern) => count_group_paths(pattern.root(), seen),
        _ => 0,
    }
}

fn count_clip_paths(clip: &usvg::ClipPath, seen: &mut HashSet<usize>) -> u32 {
    let mut total = count_group_paths(clip.root(), seen);
    if let Some(inner) = clip.clip_path() {
        total += count_clip_paths(inner, seen);
    }
    total
}

fn count_mask_paths(mask: &usvg::Mask, seen: &mut HashSet<usize>) -> u32 {
    let mut total = count_group_paths(mask.root(), seen);
    if let Some(inner) = mask.mask() {
        total += count_mask_paths(inner, seen);
    }
    total
}

fn count_group_paths(group: &usvg::Group, seen: &mut HashSet<usize>) -> u32 {
    if !seen.insert(std::ptr::from_ref(group) as usize) {
        return 0;
    }
    let mut total = 0;
    if let Some(clip) = group.clip_path() {
        total += count_clip_paths(clip, seen);
    }
    if let Some(mask) = group.mask() {
        total += count_mask_paths(mask, seen);
    }
    for filter in group.filters() {
        for primitive in filter.primitives() {
            if let usvg::filter::Kind::Image(image) = primitive.kind() {
                total += count_group_paths(image.root(), seen);
            }
        }
    }
    for node in group.children() {
        total += match node {
            usvg::Node::Path(path) => {
                let mut count = 1;
                if let Some(fill) = path.fill() {
                    count += count_paint_paths(fill.paint(), seen);
                }
                if let Some(stroke) = path.stroke() {
                    count += count_paint_paths(stroke.paint(), seen);
                }
                count
            }
            usvg::Node::Text(text) => count_group_paths(text.flattened(), seen),
            usvg::Node::Group(inner) => count_group_paths(inner, seen),
            usvg::Node::Image(image) => match image.kind() {
                usvg::ImageKind::SVG(tree) => count_group_paths(tree.root(), seen),
                _ => 0,
            },
        };
    }
    total
}

/// Counts path shapes usvg produces for an SVG with no fonts loaded, including referenced
/// patterns, masks, clip paths, and filter images.
pub fn count_svg_paths(text: &str) -> Result<u32> {
    let tree = Tree::from_str(text, &Options::default()).context("could not parse the SVG")?;
    Ok(count_group_paths(tree.root(), &mut HashSet::new()))
}

/// Parses an SVG once with the film's fonts and records it directly as a Skia picture.
pub fn prepare_svg(text: &str, font_files: &[String], aliases: &[String]) -> Result<PreparedSvg> {
    let linked: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let image_error: Mutex<Option<(String, String)>> = Mutex::new(None);
    let images: Mutex<HashMap<usize, Shared>> = Mutex::new(HashMap::new());
    let mut fonts = fontdb::Database::new();
    ensure!(
        font_files.len() == aliases.len(),
        "each SVG font needs an alias"
    );
    for (file, alias) in font_files.iter().zip(aliases) {
        let mut source = fontdb::Database::new();
        source
            .load_font_file(file)
            .with_context(|| format!("could not read the font {file}"))?;
        for mut face in source.faces().cloned() {
            if let Some((_, language)) = face.families.first() {
                face.families.push((alias.clone(), *language));
            }
            fonts.push_face_info(face);
        }
    }
    let family = aliases.first().map(String::as_str);
    if let Some(family) = family {
        fonts.set_serif_family(family);
        fonts.set_sans_serif_family(family);
        fonts.set_monospace_family(family);
        fonts.set_cursive_family(family);
        fonts.set_fantasy_family(family);
    }
    let default_data = ImageHrefResolver::default_data_resolver();
    let options = Options {
        font_family: family.map_or_else(|| Options::default().font_family, str::to_string),
        fontdb: Arc::new(fonts),
        image_href_resolver: ImageHrefResolver {
            resolve_data: Box::new(|mime, data, opts| {
                let record_error = |kind: &str, detail: String| {
                    if let Ok(mut slot) = image_error.lock()
                        && slot.is_none()
                    {
                        *slot = Some((kind.to_owned(), detail));
                    }
                };
                match mime {
                    "image/svg+xml" => {
                        let resolved = default_data(mime, data, opts);
                        if resolved.is_none() {
                            record_error(
                                "unreadable",
                                "it embeds an SVG picture that can't be read".to_owned(),
                            );
                        }
                        resolved
                    }
                    "image/png" | "image/jpeg" | "image/jpg" | "image/gif" | "image/webp" => {
                        match decode(&data) {
                            Ok(shared) => {
                                let ptr = Arc::as_ptr(&data) as usize;
                                if let Ok(mut map) = images.lock() {
                                    map.insert(ptr, shared);
                                }
                                match mime {
                                    "image/png" => Some(ImageKind::PNG(data)),
                                    "image/jpeg" | "image/jpg" => Some(ImageKind::JPEG(data)),
                                    "image/gif" => Some(ImageKind::GIF(data)),
                                    "image/webp" => Some(ImageKind::WEBP(data)),
                                    _ => None,
                                }
                            }
                            Err(_) => {
                                record_error(
                                    "unreadable",
                                    "it embeds a picture that can't be decoded: embed it again as a PNG or a JPEG".to_owned(),
                                );
                                None
                            }
                        }
                    }
                    other => {
                        record_error(
                            "unsupported",
                            format!("it embeds a {other} picture: a PNG, JPEG, GIF, WebP or SVG is drawn"),
                        );
                        None
                    }
                }
            }),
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
    let has_drawn = group_has_drawn(tree.root());
    let decoded = images.into_inner().unwrap_or_default();
    let bounds = skia_safe::Rect::from_wh(size.width(), size.height());
    let mut recorder = skia_safe::PictureRecorder::new();
    render::tree(
        &tree,
        recorder.begin_recording(bounds, true),
        &render::Context { images: &decoded },
    );
    let picture = recorder
        .finish_recording_as_picture(Some(&bounds))
        .context("could not record SVG artwork")?;
    Ok(PreparedSvg {
        picture: Arc::new(Picture::Vector(
            picture,
            skia_safe::Size::new(size.width(), size.height()),
        )),
        width: size.width(),
        height: size.height(),
        linked: linked.into_inner().unwrap_or_default(),
        has_drawn,
        image_error: image_error.into_inner().unwrap_or_default(),
    })
}

/// Encode straight RGBA pixels as a PNG.
pub fn encode_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>> {
    ensure!(
        (width as usize)
            .checked_mul(height as usize)
            .and_then(|n| n.checked_mul(4))
            == Some(rgba.len()),
        "invalid RGBA dimensions"
    );
    let mut bytes = Vec::new();
    PngEncoder::new(&mut bytes).write_image(rgba, width, height, ExtendedColorType::Rgba8)?;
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

/// The pixels needed by the caller. Encoders can take opaque, even-sized GPU
/// frames directly in their own format.
#[derive(Clone, Copy)]
pub enum Readback {
    Rgba(Option<Color>),
    Yuv420(Color),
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
        readback: Readback,
    ) -> Result<()> {
        let gpu = self.gpu.as_ref();
        let draw = || {
            Self::draw_surface(
                &mut self.surface,
                &self.rgba,
                drawing,
                gpu,
                pixels,
                readback,
            )
        };
        if let Some(context) = gpu {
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
        gpu_context: Option<&GpuContext>,
        pixels: &mut [u8],
        readback: Readback,
    ) -> Result<()> {
        let retained: RefCell<Vec<Box<dyn Any>>> = RefCell::new(Vec::new());
        let canvas = surface.canvas();
        canvas.restore_to_count(1);
        canvas.reset_matrix();
        let background = match readback {
            Readback::Rgba(background) => background,
            Readback::Yuv420(color) => Some(color),
        };
        canvas.clear(background.unwrap_or(Color::TRANSPARENT));
        let gpu_canvas = canvas.recording_context().map(|_| canvas);
        drawing
            .root
            .draw(canvas, &drawing, gpu_canvas, gpu_context, &retained)?;
        if let Readback::Yuv420(_) = readback {
            ensure!(surface.width() % 2 == 0 && surface.height() % 2 == 0, "YUV needs an even surface size");
            ensure!(pixels.len() == rgba.compute_min_byte_size() / 8 * 3, "wrong YUV buffer size");
            return gpu_context.context("YUV read needs a GPU surface")?.read_yuv420(surface, pixels);
        }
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
        // Drop any GPU texture owners retained by Space nodes only after `read_pixels` completes.
        drop(retained);
        Ok(())
    }
}
