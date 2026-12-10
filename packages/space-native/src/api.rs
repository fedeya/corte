//! What JavaScript calls: a stage's renderer, the task that draws a frame off the main thread, and
//! solid text. Each checks what it's given and hands it on.

use std::sync::Arc;

use napi::bindgen_prelude::{AsyncTask, Float32Array, Result, Uint32Array, Uint8Array};
use napi::{Env, Task};
use napi_derive::napi;

use crate::frame::Exposure;
use crate::layout::{INSTANCE_FLOATS, Instance};
use crate::store::Stage;
use crate::world::World;
use crate::{failure, gpu, text};

pub struct Render {
    frame: Frame,
    into: Uint8Array,
}

struct Frame {
    stage: Arc<Stage>,
    width: u32,
    height: u32,
    worlds: Vec<String>,
    instances: Vec<Vec<Instance>>,
    palettes: Vec<Vec<f32>>,
    textures: Vec<FrameTexture>,
}

impl Frame {
    fn exposures(&mut self) -> Result<Vec<Exposure>> {
        if self.worlds.is_empty() || self.worlds.len() != self.instances.len() || self.worlds.len() != self.palettes.len() {
            return Err(failure("every world needs its instances and its palette"));
        }
        self
            .worlds
            .iter()
            .zip(std::mem::take(&mut self.instances))
            .zip(std::mem::take(&mut self.palettes))
            .map(|((json, instances), palette)| {
                let world = serde_json::from_str::<World>(json).map_err(|error| failure(format!("A world the renderer can't read: {error}")))?;
                Ok(Exposure { world, instances, palette })
            })
            .collect()
    }
}

impl Task for Render {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        let exposures = self.frame.exposures()?;
        // SAFETY: `into` is the canvas the frame is drawn for, which JavaScript leaves alone until
        // this task settles; the task holds a reference to it, so it lives that long.
        let into = unsafe { self.into.as_mut() };
        self.frame.stage.render(self.frame.width, self.frame.height, &exposures, &self.frame.textures, into)
    }

    fn resolve(&mut self, _env: Env, _output: ()) -> Result<()> {
        Ok(())
    }
}

#[cfg(target_os = "macos")]
pub struct RenderTexture {
    frame: Frame,
    driver_key: String,
}

#[cfg(target_os = "macos")]
impl Task for RenderTexture {
    type Output = Option<crate::MetalImage>;
    type JsValue = Option<napi::bindgen_prelude::ExternalRef<Self::Output>>;

    fn compute(&mut self) -> Result<Self::Output> {
        let exposures = self.frame.exposures()?;
        self.frame.stage.render_texture(self.frame.width, self.frame.height, &exposures, &self.frame.textures, &self.driver_key)
    }

    fn resolve(&mut self, env: Env, image: Self::Output) -> Result<Self::JsValue> {
        image.map(|image| napi::bindgen_prelude::ExternalRef::new(&env, Some(image))).transpose()
    }
}

/// A texture of this frame: its size, its straight RGBA, whether it keeps its texels square, and
/// whether it holds colors, encoded as sRGB, or numbers read as they are, as a normal map's.
#[napi(object)]
pub struct FrameTexture {
    pub width: u32,
    pub height: u32,
    pub rgba: Uint8Array,
    pub pixelated: bool,
    pub color: bool,
}

/// The meshes and textures one source of 3D draws with, on the process's GPU.
#[napi]
pub struct Renderer {
    stage: Arc<Stage>,
}

#[napi]
impl Renderer {
    #[napi(constructor)]
    pub fn new() -> Result<Self> {
        gpu()?;
        Ok(Self { stage: Arc::new(Stage::new()) })
    }

    /// The GPU it draws on, and through what.
    #[napi]
    pub fn adapter(&self) -> Result<String> {
        Ok(gpu()?.adapter.clone())
    }

    /// A mesh: twenty-four floats a vertex (position, normal, texture coordinates, color, a pad,
    /// four joints, four weights and a tangent) and three indices a triangle, and the texture added
    /// before it that its roughness (green) and metalness (blue) are read from, or -1. With
    /// `make_tangents`, its tangents are made as MikkTSpace makes them, as normal maps are baked
    /// against, whatever the vertices say. Its number is the order it was added in.
    #[napi]
    pub fn add_mesh(&self, vertices: Float32Array, indices: Uint32Array, double_sided: bool, finish: i32, make_tangents: bool) -> Result<u32> {
        self.stage.add_mesh(&vertices, &indices, double_sided, finish, make_tangents)
    }

    /// A texture of straight RGBA, `pixelated` to keep its texels square up close: colors encoded
    /// as sRGB, or, not `color`, numbers read as they are, as a finish's.
    #[napi]
    pub fn add_texture(&self, width: u32, height: u32, rgba: Uint8Array, pixelated: bool, color: bool) -> Result<u32> {
        self.stage.add_texture(width, height, &rgba, pixelated, color)
    }

    /// A sky from a picture: an equirectangular panorama, `width` by `height`, of linear light,
    /// three floats a texel, row by row from the top. Its number is the order it was added in.
    #[napi]
    pub fn add_panorama(&self, width: u32, height: u32, rgb: Float32Array) -> Result<u32> {
        self.stage.add_panorama(width, height, &rgb)
    }

    /// Draws `worlds`, each the JSON of a frame with its instances and its skins' joints, averaged
    /// as exposures, into straight RGBA `width` by `height` in `into`, off the main thread. `textures`
    /// are this frame's own, numbered after the stage's.
    #[napi]
    pub fn render(
        &self,
        width: u32,
        height: u32,
        worlds: Vec<String>,
        instances: Vec<Float32Array>,
        palettes: Vec<Float32Array>,
        textures: Vec<FrameTexture>,
        into: Uint8Array,
    ) -> Result<AsyncTask<Render>> {
        if u64::from(width) * u64::from(height) != into.len() as u64 / 4 || into.len() % 4 != 0 {
            return Err(failure(format!("a {width}×{height} picture can't be drawn into {} bytes", into.len())));
        }
        let frame = self.frame(width, height, worlds, instances, palettes, textures)?;
        Ok(AsyncTask::new(Render { frame, into }))
    }
}

#[cfg(target_os = "macos")]
#[napi]
impl Renderer {
    /// Draws into a standalone Metal texture for the given compositor device, when it is ours.
    #[napi]
    pub fn render_texture(
        &self,
        width: u32,
        height: u32,
        worlds: Vec<String>,
        instances: Vec<Float32Array>,
        palettes: Vec<Float32Array>,
        textures: Vec<FrameTexture>,
        driver_key: String,
    ) -> Result<AsyncTask<RenderTexture>> {
        let frame = self.frame(width, height, worlds, instances, palettes, textures)?;
        Ok(AsyncTask::new(RenderTexture { frame, driver_key }))
    }
}

impl Renderer {
    fn frame(&self, width: u32, height: u32, worlds: Vec<String>, instances: Vec<Float32Array>, palettes: Vec<Float32Array>, textures: Vec<FrameTexture>) -> Result<Frame> {
        if width == 0 || height == 0 {
            return Err(failure("an empty picture"));
        }
        for texture in &textures {
            if texture.width == 0 || texture.height == 0 || u64::from(texture.width) * u64::from(texture.height) != texture.rgba.len() as u64 / 4 || texture.rgba.len() % 4 != 0 {
                return Err(failure(format!("a {}×{} frame texture with {} bytes", texture.width, texture.height, texture.rgba.len())));
            }
        }
        let instances = instances
            .iter()
            .map(|rows| {
                bytemuck::try_cast_slice::<f32, Instance>(rows)
                    .map(<[Instance]>::to_vec)
                    .map_err(|_| failure(format!("instances come {INSTANCE_FLOATS} floats a thing; a world has {}", rows.len())))
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(Frame {
            stage: Arc::clone(&self.stage),
            width,
            height,
            worlds,
            instances,
            palettes: palettes.iter().map(|rows| rows.to_vec()).collect(),
            textures,
        })
    }
}

/// Text made solid: the outlines of `text` in a font, filled front and back and walled round,
/// `depth` deep, one unit an em, its baseline at y = 0 and centered across.
#[napi(object)]
pub struct TextMesh {
    pub positions: Float32Array,
    pub normals: Float32Array,
    pub uvs: Float32Array,
    pub triangles: Uint32Array,
}

#[napi]
pub fn text_mesh(font: Uint8Array, text: String, depth: f64, tolerance: f64, spacing: f64) -> Result<TextMesh> {
    let built = text::mesh(&font, &text, depth as f32, tolerance as f32, spacing as f32).map_err(failure)?;
    Ok(TextMesh {
        positions: built.positions.into(),
        normals: built.normals.into(),
        uvs: built.uvs.into(),
        triangles: built.triangles.into(),
    })
}
