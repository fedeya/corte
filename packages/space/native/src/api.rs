//! What JavaScript calls: a stage's renderer, the task that draws a frame off the main thread, and
//! solid text. Each checks what it's given and hands it on.

use std::sync::Arc;

use napi::bindgen_prelude::{AsyncTask, Float32Array, Float64Array, Result, Uint32Array, Uint8Array};
use napi::{Env, Task};
use napi_derive::napi;

use crate::frame::Exposure;
use crate::layout::{INSTANCE_FLOATS, Instance};
use crate::store::{Lease, Stage, Surface};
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
    attributes: Vec<Vec<Arc<[f32]>>>,
    textures: Vec<FrameTexture>,
}

impl Frame {
    fn exposures(&mut self) -> Result<Vec<Exposure>> {
        if self.worlds.is_empty() || self.worlds.len() != self.instances.len() || self.worlds.len() != self.palettes.len() || self.worlds.len() != self.attributes.len() {
            return Err(failure("every world needs its instances and its palette"));
        }
        self
            .worlds
            .iter()
            .zip(std::mem::take(&mut self.instances))
            .zip(std::mem::take(&mut self.palettes))
            .zip(std::mem::take(&mut self.attributes))
            .map(|(((json, instances), palette), attributes)| {
                let world = serde_json::from_str::<World>(json).map_err(|error| failure(format!("A world the renderer can't read: {error}")))?;
                Ok(Exposure { world, instances, palette, attributes })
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

/// What a mesh's surface holds of its own: the textures added before it that it reads pixel by
/// pixel, each -1 without one (its roughness in green and metalness in blue, the colors it glows
/// in), and its layer maps, from `add_layers`, or -1; the color it glows
/// in, linear, which its glow map scales, or none to glow in its own color; the alpha below which
/// its picture cuts it out, 0 to read no alpha; and whether that alpha is how much light it lets
/// through instead, which the cutoff only cuts its shadow by.
#[napi(object)]
pub struct MeshSurface {
    pub finish: i32,
    pub glow_map: i32,
    pub layers: i32,
    pub glow: Option<Vec<f64>>,
    pub cutoff: f64,
    pub blend: bool,
}

/// An immutable hierarchy owned by the snapshot that staged its surfaces.
#[napi]
pub struct PlacementTree {
    tree: crate::placement::Tree,
}

#[napi]
impl PlacementTree {
    #[napi(constructor)]
    pub fn new(nodes: Float64Array) -> Result<Self> {
        Ok(Self { tree: crate::placement::Tree::new(&nodes).map_err(failure)? })
    }

    #[napi]
    pub fn place(&self, rows: Float32Array, changes: Float64Array) -> Result<Float32Array> {
        let mut data = rows.to_vec();
        let instances = bytemuck::try_cast_slice_mut::<f32, Instance>(&mut data).map_err(|_| failure("incomplete instance rows"))?;
        self.tree.place(instances, &changes).map_err(failure)?;
        Ok(data.into())
    }
}

/// One prepared source's hold on simulation states. This never owns a renderer.
#[napi]
pub struct SimulationLease {
    inner: Arc<Lease>,
}

#[napi]
impl SimulationLease {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self { inner: Arc::new(Lease::new()) }
    }

    /// Release promptly at scope close, even if a frame still holds a stage.
    #[napi]
    pub fn release(&self) {
        crate::frame::simulate::release(self.inner.0);
    }
}

/// The meshes and textures one source of 3D draws with, on the process's GPU.
#[napi]
pub struct Renderer {
    stage: Arc<Stage>,
}

#[napi]
impl Renderer {
    #[napi(constructor)]
    pub fn new(lease: &SimulationLease) -> Result<Self> {
        gpu()?;
        Ok(Self { stage: Arc::new(Stage::new(Arc::clone(&lease.inner))) })
    }

    /// The GPU it draws on, and through what.
    #[napi]
    pub fn adapter(&self) -> Result<String> {
        Ok(gpu()?.adapter.clone())
    }

    /// Compile one film-defined material on this stage, shared by its frames and instances.
    #[napi]
    pub fn add_shader(&self, json: String) -> Result<u32> {
        self.stage.add_shader(&json)
    }

    /// A mesh: twenty-five floats a vertex (position and its index, normal, texture coordinates,
    /// color and alpha, four joints, four weights and a tangent) and three indices a triangle, and what its surface
    /// holds of its own: textures added before it, its glow and where its alpha cuts it out. With
    /// `make_tangents`, its tangents are made as MikkTSpace makes them, as normal maps are baked
    /// against, whatever the vertices say. Its number is the order it was added in. Which of its
    /// sides are drawn is each thing's, in its instance's flags.
    #[napi]
    pub fn add_mesh(&self, vertices: Float32Array, indices: Uint32Array, surface: MeshSurface, make_tangents: bool) -> Result<u32> {
        let glow = match surface.glow.as_deref() {
            None => None,
            Some(&[r, g, b]) if [r, g, b].iter().all(|c| c.is_finite() && *c >= 0.0) => Some([r as f32, g as f32, b as f32]),
            Some(given) => return Err(failure(format!("a surface glows in three numbers of 0 or more; it has {given:?}"))),
        };
        if !(0.0..=1.0).contains(&surface.cutoff) {
            return Err(failure(format!("a surface's alpha cuts it out from 0 to 1; it has {}", surface.cutoff)));
        }
        let surface = Surface {
            finish: surface.finish,
            glow_map: surface.glow_map,
            layers: surface.layers,
            glow,
            cutoff: surface.cutoff as f32,
            blend: surface.blend,
        };
        self.stage.add_mesh(&vertices, &indices, &surface, make_tangents)
    }

    /// A texture of straight RGBA, `pixelated` to keep its texels square up close: colors encoded
    /// as sRGB, or, not `color`, numbers read as they are, as a finish's.
    #[napi]
    pub fn add_texture(&self, width: u32, height: u32, rgba: Uint8Array, pixelated: bool, color: bool) -> Result<u32> {
        self.stage.add_texture(width, height, &rgba, pixelated, color)
    }

    /// A mesh's layer maps: four pictures of numbers, `width` by `height`, of straight RGBA one
    /// after another: its coat's strength (red) and roughness (green) and its thin film's strength
    /// (blue) and thickness (alpha); its anisotropy's direction (red and green) and strength (blue);
    /// its sheen's color, encoded as sRGB, and roughness (alpha); how much light it lets through
    /// (red) and how thick it is (green). Numbered apart from textures.
    #[napi]
    pub fn add_layers(&self, width: u32, height: u32, rgba: Uint8Array) -> Result<u32> {
        self.stage.add_layers(width, height, &rgba)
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
        attributes: Option<Vec<Vec<Float32Array>>>,
    ) -> Result<AsyncTask<Render>> {
        if u64::from(width) * u64::from(height) != into.len() as u64 / 4 || into.len() % 4 != 0 {
            return Err(failure(format!("a {width}×{height} picture can't be drawn into {} bytes", into.len())));
        }
        let mut frame = self.frame(width, height, worlds, instances, palettes, textures)?;
        if let Some(columns) = attributes {
            frame.attributes = columns.iter().map(|row| row.iter().map(|v| Arc::from(v.as_ref())).collect()).collect();
        }
        Ok(AsyncTask::new(Render { frame, into }))
    }
}

impl Renderer {
    /// Returns a shared handle to the underlying GPU stage for native render-graph integration.
    pub fn stage(&self) -> Arc<Stage> {
        Arc::clone(&self.stage)
    }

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
            attributes: vec![Vec::new(); worlds.len()],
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

/// What this process's Space frames have asked of the GPU so far, for benchmarks: bytes handed to
/// it (columns that changed, instance rows, palettes), draw calls, compute dispatches, the
/// bytes of columns the last exposure held on its target, the steps simulations ran, the
/// bytes simulations hold now, saved states included, and the pipelines made to draw things.
#[napi(object)]
pub struct SpaceCounters {
    pub uploaded_bytes: f64,
    pub draws: f64,
    pub dispatches: f64,
    pub column_bytes: f64,
    pub simulation_steps: f64,
    pub simulation_bytes: f64,
    pub pipelines: f64,
}

#[napi]
pub fn space_counters() -> SpaceCounters {
    use std::sync::atomic::Ordering::Relaxed;
    let counters = &crate::frame::COUNTERS;
    SpaceCounters {
        uploaded_bytes: counters.uploaded.load(Relaxed) as f64,
        draws: counters.draws.load(Relaxed) as f64,
        dispatches: counters.dispatches.load(Relaxed) as f64,
        column_bytes: counters.columns.load(Relaxed) as f64,
        simulation_steps: crate::frame::simulate::STEPS.load(Relaxed) as f64,
        simulation_bytes: crate::frame::simulate::RESIDENT.load(Relaxed) as f64,
        pipelines: counters.pipelines.load(Relaxed) as f64,
    }
}

/// Times each step of drawing 3D on the GPU, for the worlds drawn from now on, or stops. Only a
/// GPU that writes times at the ends of passes is timed; the worlds others draw are counted.
#[napi]
pub fn space_measure(on: bool, coverage: Option<bool>) {
    crate::frame::timing::measure(on, coverage.unwrap_or(false));
}

/// A step of drawing a world: what it draws, the milliseconds its passes took on the GPU in all,
/// and in how many of the world's samples it ran.
#[napi(object)]
pub struct SpaceStepTime {
    pub step: String,
    pub ms: f64,
    pub samples: u32,
}

/// Resource activity during one measured world. Overdraw counts the first main view.
#[napi(object)]
pub struct SpaceWork {
    pub uploaded_bytes: f64,
    pub readback_bytes: f64,
    pub readback_wait_ms: f64,
    pub target_wait_ms: f64,
    pub target_hits: u32,
    pub target_misses: u32,
    pub column_hits: u32,
    pub column_misses: u32,
    pub pipeline_hits: u32,
    pub pipeline_misses: u32,
    pub covered_pixels: u32,
    pub transparent_layers: f64,
    pub peak_layers: f64,
}

/// A world drawn while timed: its shutter's samples, 1 without one, and its steps in the order
/// each first ran.
#[napi(object)]
pub struct SpaceWorldTime {
    pub samples: u32,
    pub steps: Vec<SpaceStepTime>,
    pub work: SpaceWork,
}

/// The worlds drawn while timed, in the order they were drawn, and how many more a GPU drew that
/// writes no times at the ends of its passes.
#[napi(object)]
pub struct SpaceMeasured {
    pub worlds: Vec<SpaceWorldTime>,
    pub untimed: u32,
}

/// What the worlds drawn while timed since the last call took on the GPU; and forgets it.
#[napi]
pub fn space_measured() -> SpaceMeasured {
    let measured = crate::frame::timing::take();
    SpaceMeasured {
        worlds: measured
            .worlds
            .into_iter()
            .map(|world| SpaceWorldTime {
                samples: world.exposures,
                work: SpaceWork {
                    uploaded_bytes: world.work.uploaded_bytes as f64,
                    readback_bytes: world.work.readback_bytes as f64,
                    readback_wait_ms: world.work.readback_wait_ms,
                    target_wait_ms: world.work.target_wait_ms,
                    target_hits: world.work.target_hits,
                    target_misses: world.work.target_misses,
                    column_hits: world.work.column_hits,
                    column_misses: world.work.column_misses,
                    pipeline_hits: world.work.pipeline_hits,
                    pipeline_misses: world.work.pipeline_misses,
                    covered_pixels: world.work.covered_pixels,
                    transparent_layers: world.work.transparent_layers,
                    peak_layers: world.work.peak_layers,
                },
                steps: world
                    .steps
                    .into_iter()
                    .map(|step| SpaceStepTime { step: step.name.to_owned(), ms: step.nanoseconds / 1e6, samples: step.exposures })
                    .collect(),
            })
            .collect(),
        untimed: measured.untimed,
    }
}
