//! Draws corte's laid geometry and parsed SVG trees on a shared Skia raster surface.

mod filter;
mod render;
pub mod scene;

use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Cursor;
use std::sync::{Arc, Mutex};

use anyhow::{Context, Result, ensure};
use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};
use skia_safe::{
    AlphaType, ColorType, Data, ImageInfo, Surface, image::CachingHint, images, surfaces,
};
use usvg::{ImageHrefResolver, ImageKind, Options, Tree, fontdb};

pub use skia_safe::Color;

/// A picture Skia draws, shared by the threads drawing frames.
#[derive(Clone)]
pub(crate) struct Shared(skia_safe::Image);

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
    let row = info.min_row_bytes();
    let straight = images::raster_from_data(&info, Data::new_copy(rgba), row)
        .context("Skia could not make an image of the pixels")?;
    // Skia draws premultiplied pixels in its own order fastest: converted once here, not per draw.
    let native = ImageInfo::new_n32_premul((width as i32, height as i32), None);
    let mut pixels = vec![0u8; native.compute_min_byte_size()];
    ensure!(
        straight.read_pixels(
            &native,
            &mut pixels,
            native.min_row_bytes(),
            (0, 0),
            CachingHint::Disallow
        ),
        "Skia could not convert the pixels"
    );
    images::raster_from_data(&native, Data::new_copy(&pixels), native.min_row_bytes())
        .map(Shared)
        .context("Skia could not make an image of the pixels")
}

pub(crate) fn decode(bytes: &[u8]) -> Result<Shared> {
    let pixels = image::load_from_memory(bytes)
        .context("could not decode the image")?
        .into_rgba8();
    let (width, height) = pixels.dimensions();
    raster(width, height, pixels.as_raw())
}

// What usvg reads in place of an image: a PNG's signature and header, which tell it the size to lay
// the image out at, and nothing to decode. The renderer knows the image by where this lives.
fn stand_in(width: u32, height: u32) -> Arc<Vec<u8>> {
    let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
    png.extend_from_slice(&width.to_be_bytes());
    png.extend_from_slice(&height.to_be_bytes());
    png.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
    Arc::new(png)
}

fn digest(bytes: &[u8]) -> u64 {
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    hasher.finish()
}

/// An image ready to show, made away from the assets so frames drawing meanwhile don't wait on it.
pub struct Picture {
    image: Shared,
    stand_in: Arc<Vec<u8>>,
    // An image named by a data URL is found by its bytes, which is all usvg hands over for those.
    content: Option<u64>,
}

impl Picture {
    /// An encoded image: PNG, JPEG, WebP or GIF.
    pub fn decode(href: &str, bytes: &[u8]) -> Result<Self> {
        let image = decode(bytes).with_context(|| format!("could not decode the image {href}"))?;
        Ok(Self::new(href, image, Some(bytes)))
    }

    /// Straight RGBA drawn this frame, such as a layer's: nothing to decode.
    pub fn pixels(href: &str, width: u32, height: u32, rgba: &[u8]) -> Result<Self> {
        ensure!(
            width > 0 && height > 0 && rgba.len() == (width as usize) * (height as usize) * 4,
            "a {width}×{height} picture needs {} bytes; it has {}",
            (width as usize) * (height as usize) * 4,
            rgba.len()
        );
        Ok(Self::new(href, raster(width, height, rgba)?, None))
    }

    fn new(href: &str, image: Shared, bytes: Option<&[u8]>) -> Self {
        let stand_in = stand_in(image.0.width() as u32, image.0.height() as u32);
        let content = bytes.filter(|_| href.starts_with("data:")).map(digest);
        Self {
            image,
            stand_in,
            content,
        }
    }
}

pub struct Assets {
    fonts: Arc<fontdb::Database>,
    font_family: String,
    images: HashMap<String, Picture>,
    contents: HashMap<u64, String>,
}

/// A frame read from its SVG, with the pictures it shows.
pub struct Frame {
    tree: Tree,
    images: HashMap<usize, Shared>,
}

/// The worker paints a laid scene directly or a tree imported from SVG onto the same surface.
pub enum Drawing<'a> {
    Scene(&'a scene::Node),
    Svg(&'a Frame),
}

impl Assets {
    // The first font is the fallback; text picks the others by the family, weight and style the
    // SVG names. A film without text may declare no font, and then `font_family` is empty.
    pub fn new(fonts: Vec<Vec<u8>>, font_family: String) -> Result<Self> {
        let mut database = fontdb::Database::new();
        for font in fonts {
            let before = database.len();
            database.load_font_data(font);
            ensure!(
                database.len() > before,
                "no font face loaded from a declared font"
            );
        }
        if !font_family.is_empty() {
            database.set_sans_serif_family(&font_family);
        }
        Ok(Self {
            fonts: Arc::new(database),
            font_family,
            images: HashMap::new(),
            contents: HashMap::new(),
        })
    }

    // Images are decoded once, so frames that show them only look them up.
    pub fn add_image(&mut self, href: String, bytes: &[u8]) -> Result<()> {
        let picture = Picture::decode(&href, bytes)?;
        self.insert(href, picture);
        Ok(())
    }

    /// Shows `picture` by `href`. Making a picture takes the time; this takes none.
    pub fn insert(&mut self, href: String, picture: Picture) {
        if let Some(content) = picture.content {
            self.contents.insert(content, href.clone());
        }
        if let Some(old) = self.images.insert(href, picture)
            && let Some(content) = old.content
        {
            self.contents.remove(&content);
        }
    }

    pub fn remove_image(&mut self, href: &str) {
        if let Some(content) = self.images.remove(href).and_then(|picture| picture.content) {
            self.contents.remove(&content);
        }
    }

    pub fn parse(&self, svg: &str) -> Result<Frame> {
        self.parse_with(svg, |_| None)
    }

    /// As `parse`, with pictures of this frame's own besides the registered ones: `own` makes the
    /// picture an href names, or `None` for an href that isn't one of them. It's asked only for
    /// what the frame shows, on the thread that parses, so a frame's pixels are made into pictures
    /// there and only when shown.
    pub fn parse_with(&self, svg: &str, own: impl Fn(&str) -> Option<Result<Picture>> + Sync) -> Result<Frame> {
        let failed: Mutex<Option<anyhow::Error>> = Mutex::new(None);
        let shown: Mutex<HashMap<usize, Shared>> = Mutex::new(HashMap::new());
        let show = |picture: &Picture| {
            if let Ok(mut shown) = shown.lock() {
                shown.insert(
                    Arc::as_ptr(&picture.stand_in) as usize,
                    picture.image.clone(),
                );
            }
            Some(ImageKind::PNG(Arc::clone(&picture.stand_in)))
        };
        let options = Options {
            font_family: self.font_family.clone(),
            fontdb: Arc::clone(&self.fonts),
            image_href_resolver: ImageHrefResolver {
                resolve_data: Box::new(|mime, data, options| {
                    match self
                        .contents
                        .get(&digest(&data))
                        .and_then(|href| self.images.get(href))
                    {
                        Some(picture) => show(picture),
                        None => (ImageHrefResolver::default_data_resolver())(mime, data, options),
                    }
                }),
                // Only images registered by href are shown: a frame never reads files.
                resolve_string: Box::new(|href, _| match own(href) {
                    Some(Ok(picture)) => show(&picture),
                    Some(Err(error)) => {
                        if let Ok(mut failed) = failed.lock() {
                            failed.get_or_insert(error);
                        }
                        None
                    }
                    None => self.images.get(href).and_then(show),
                }),
            },
            ..Options::default()
        };
        let tree = Tree::from_str(svg, &options).context("could not parse the SVG")?;
        drop(options);
        if let Some(error) = failed.into_inner().ok().flatten() {
            return Err(error);
        }
        let images = shown.into_inner().unwrap_or_default();
        Ok(Frame { tree, images })
    }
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

pub struct Rasterizer {
    surface: Surface,
    rgba: ImageInfo,
}

impl Rasterizer {
    pub fn cpu(width: i32, height: i32) -> Result<Self> {
        ensure!(width > 0 && height > 0, "empty surface");
        let surface = surfaces::raster_n32_premul((width, height))
            .context("Skia could not make a surface")?;
        let rgba = ImageInfo::new(
            (width, height),
            ColorType::RGBA8888,
            AlphaType::Unpremul,
            None,
        );
        Ok(Self { surface, rgba })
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
        let canvas = self.surface.canvas();
        canvas.restore_to_count(1);
        canvas.reset_matrix();
        canvas.clear(background.unwrap_or(Color::TRANSPARENT));
        match drawing {
            Drawing::Scene(root) => root.draw(canvas)?,
            Drawing::Svg(frame) => {
                let size = frame.tree.size();
                ensure!(
                    size.width() == self.rgba.width() as f32 && size.height() == self.rgba.height() as f32,
                    "SVG viewport does not match the surface"
                );
                render::tree(&frame.tree, canvas, &render::Context { images: &frame.images });
            }
        }
        // Over an opaque background every pixel is opaque, and its straight color is its
        // premultiplied one: read as is, the bytes only change order, with nothing to divide.
        let info = match background {
            Some(color) if color.a() == 255 => self.rgba.with_alpha_type(AlphaType::Premul),
            _ => self.rgba.clone(),
        };
        ensure!(
            self.surface
                .read_pixels(&info, pixels, info.min_row_bytes(), (0, 0)),
            "failed to read pixels from the Skia surface"
        );
        Ok(())
    }

    /// The frame as a PNG, transparent where nothing is drawn.
    pub fn png(&mut self, frame: Drawing<'_>) -> Result<Vec<u8>> {
        let mut pixels = vec![0; self.frame_bytes()];
        self.draw(frame, &mut pixels, None)?;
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
