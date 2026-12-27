//! What a frame says, in JSON: the camera, the sun and the lights, the sky, and the looks.
//!
//! TypeScript writes it to the types `typescript.rs` makes from these, and a setting this doesn't
//! know fails the frame rather than being dropped.

use serde::Deserialize;

pub(crate) type Vec3 = [f32; 3];
pub(crate) type Matrix = [f32; 16];

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub(crate) struct World {
    pub(crate) antialias: bool,
    pub(crate) view_proj: Matrix,
    pub(crate) view: Matrix,
    pub(crate) eye: Vec3,
    pub(crate) right: Vec3,
    pub(crate) up: Vec3,
    pub(crate) forward: Vec3,
    /// How view space projects: x scale, y scale, and 1 for perspective.
    pub(crate) projection: Vec3,
    pub(crate) light: Light,
    pub(crate) shadow: Option<Shadow>,
    pub(crate) lights: Vec<Lamp>,
    /// Lit rectangles, each lighting surfaces and a fog that scatters from its face.
    pub(crate) area_lights: Vec<AreaLamp>,
    #[serde(default)]
    pub(crate) shaders: Vec<ShaderCall>,
    /// Programs run on the GPU before anything is drawn, in order: each writes columns that later
    /// calls, clouds and shaders read. Every view, shadow and reflection of the exposure reads
    /// what they wrote.
    #[serde(default)]
    pub(crate) computes: Vec<ComputeCall>,
    /// Simulations read at the exposure's moment, before its computes: each writes the columns of
    /// its state that the computes, clouds and shaders read.
    #[serde(default)]
    pub(crate) simulations: Vec<SimulationCall>,
    /// Clouds whose points are packed on the GPU from columns, after the computes.
    #[serde(default)]
    pub(crate) packs: Vec<PointPack>,
    /// Scalar columns used as volume densities. Validate at the producer, including unseen corners.
    #[serde(default)]
    pub(crate) densities: Vec<u32>,
    /// Indexed meshes extracted once per exposure, shared by every view and pass.
    #[serde(default)]
    pub(crate) isosurfaces: Vec<Isosurface>,
    /// Copies of things placed on the GPU from columns, after the computes: each instance row
    /// that names one is drawn once a copy, from the rows the pack writes.
    #[serde(default)]
    pub(crate) copies: Vec<CopyPack>,
    #[serde(default)]
    pub(crate) passes: Vec<CameraPass>,
    /// Centers of transparent rows in main view order, for sorting secondary views.
    #[serde(default)]
    pub(crate) clear_centers: Vec<[f64; 3]>,
    pub(crate) sky: Option<Sky>,
    pub(crate) picture: Option<PictureSky>,
    pub(crate) fog: Option<Fog>,
    pub(crate) occlusion: Option<Occlusion>,
    pub(crate) focus: Option<Focus>,
    pub(crate) background: Option<Vec3>,
    pub(crate) bloom: Option<Bloom>,
    pub(crate) outline: Option<Outline>,
    pub(crate) rays: Option<Rays>,
    /// What the groups that reflect what's round them see, in the order their rows name them.
    #[serde(default)]
    pub(crate) captures: Vec<Capture>,
    /// Texels on a side of each face of each capture: a power of two.
    #[serde(default)]
    pub(crate) capture_size: u32,
    /// The curve light goes through on its way to the picture: 0 none, 1 AgX, 2 Khronos PBR Neutral.
    pub(crate) tone: f32,
    /// Stops the light is brightened by before the curve: 1 doubles it.
    pub(crate) exposure: f32,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct Isosurface {
    pub(crate) template: u32,
    pub(crate) column: u32,
    pub(crate) cells: [u32; 3],
    pub(crate) low: Vec3,
    pub(crate) high: Vec3,
    pub(crate) centers: bool,
    pub(crate) level: f32,
    pub(crate) above: bool,
}

impl World {
    /// Whether its fog scatters the light that crosses it.
    pub(crate) fn scatters(&self) -> bool {
        self.fog.as_ref().is_some_and(|fog| fog.scatter > 0.0)
    }
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct ShaderCall {
    pub(crate) program: u32,
    #[serde(default)]
    pub(crate) attributes: Vec<u32>,
    pub(crate) params: Vec<f32>,
    /// The pictures it samples: its camera reads that aren't masks, then the pictures its grids hold.
    pub(crate) inputs: Vec<i32>,
    pub(crate) texture: i32,
    /// What it reads by position, in its program's order.
    pub(crate) data: Vec<DataCall>,
}

/// What a call gives one input its program reads by position: the column holding a grid's or a
/// list's numbers, or, at -1, a picture, the next of the call's pictures, which fills a 2D grid
/// over its picture space. `cells` holds a grid's cells on each axis, then ones, or a list's
/// entries, then ones. `low` and `high` hold a grid's box, then zeros and ones: a picture's is
/// 0 to 1. `edge` says how a grid reads past its edges: 0 holds the edge, 1 repeats, 2 reads zero.
#[derive(Deserialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct DataCall {
    pub(crate) column: i32,
    pub(crate) cells: [u32; 3],
    pub(crate) low: [f32; 3],
    pub(crate) high: [f32; 3],
    pub(crate) edge: u32,
    /// For grids read by index, each grid, as a grid's call; for anything else, none.
    pub(crate) parts: Vec<DataCall>,
}

/// A run of a compute program over `count` elements. `params` holds a vec4 a parameter, as a
/// shader's do. `attributes` and `outputs` name the exposure's columns it reads and writes, in the
/// program's order. `bounds` holds, for each output, nothing, or its lower then upper check limits
/// per component, already adjusted for GPU rounding.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct ComputeCall {
    pub(crate) program: u32,
    pub(crate) params: Vec<f32>,
    pub(crate) count: u32,
    pub(crate) attributes: Vec<u32>,
    pub(crate) outputs: Vec<u32>,
    pub(crate) bounds: Vec<Vec<f32>>,
    /// What it reads by position, in its program's order.
    pub(crate) data: Vec<DataCall>,
    /// The pictures its grids hold, in order.
    pub(crate) pictures: Vec<i32>,
}

/// A simulation read at a moment: its program, its run's identity (`key`, everything but the
/// moment, which with the program's source names the run across the process), how many elements,
/// its steps a second and its last step, the step at or before the moment and how far toward the
/// next (0 at a step). `params` names the column holding its table of parameters, a row of
/// vec4s a step, and `attributes` the columns of its attributes: both are read once, when the
/// process first meets the run. `outputs` names, for each field of its state, the column it's
/// copied into, or -1 where no one reads it. `bounds` holds check limits as in `ComputeCall`.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct SimulationCall {
    pub(crate) key: String,
    pub(crate) program: u32,
    pub(crate) count: u32,
    pub(crate) rate: u32,
    pub(crate) steps: u32,
    pub(crate) step: u32,
    pub(crate) toward: f32,
    pub(crate) params: u32,
    pub(crate) attributes: Vec<u32>,
    pub(crate) outputs: Vec<i32>,
    pub(crate) bounds: Vec<Vec<f32>>,
    /// What it reads by position, in its program's order: columns read once, with its attributes.
    pub(crate) data: Vec<DataCall>,
}

/// A cloud's points packed as the cards read them, eight floats a point, into the column `into`:
/// positions from a column, and colors, diameters and opacities from columns or, at -1, white,
/// 1 and 1.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct PointPack {
    /// Where the cloud is in the world, for what a failed check says.
    pub(crate) label: String,
    pub(crate) count: u32,
    pub(crate) positions: u32,
    pub(crate) colors: i32,
    pub(crate) diameters: i32,
    pub(crate) opacities: i32,
    pub(crate) into: u32,
}

/// `count` copies of the instance rows that name it, `rows` of them in the order the exposure lists
/// them, placed on the GPU into the column `into`: a row a copy after another, each row's own
/// copies together. They're the columns' elements from `first` on: a batch with more copies than
/// one column of rows holds is placed in several. Copy `i` is moved by `positions`, turned by `rotations` (degrees, z then y
/// then x, as a placement turns), sized by `scales` (one number a copy, or three when
/// `scale_size` is 3) and tinted by `tints` (linear light), each a column or, at -1, none; then
/// placed by `outer`, the rows of the matrix of the batch round them all. A row's `finish` below
/// zero takes the copy's index, which its shader's instance attributes are read by.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CopyPack {
    /// Where the batch is in the world, for what a failed check says.
    pub(crate) label: String,
    pub(crate) first: u32,
    pub(crate) count: u32,
    pub(crate) rows: u32,
    pub(crate) outer: [f32; 12],
    pub(crate) positions: u32,
    pub(crate) rotations: i32,
    pub(crate) scales: i32,
    pub(crate) scale_size: u32,
    pub(crate) tints: i32,
    pub(crate) into: u32,
    /// The levels of detail among the copies, which each copy chooses for itself, or none.
    pub(crate) levels: Option<CopyLevels>,
}

/// Levels of detail among copies placed on the GPU: each copy chooses, for each view, the level of
/// each h.detail in it, and a template row inside levels is written into that view's run of it,
/// `into` holding `views` runs of every row. Laid out as copies.wgsl's `choice` reads them, a vec4
/// a slot: `views`, three slots a view; `details`, four each; `rows`, one a template row; then the
/// `entries` those point at, one a slot.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct CopyLevels {
    pub(crate) views: Vec<f32>,
    pub(crate) details: Vec<f32>,
    pub(crate) rows: Vec<f32>,
    pub(crate) entries: Vec<f32>,
}

impl CopyPack {
    /// How many views choose levels: 1 without levels, when every row is written once.
    pub(crate) fn views(&self) -> u32 {
        self.levels.as_ref().map_or(1, |levels| (levels.views.len() / 12) as u32)
    }
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct Light {
    pub(crate) toward: Vec3,
    pub(crate) ambient: f32,
    pub(crate) sun: Vec3,
    pub(crate) sky: Vec3,
    pub(crate) ground: Vec3,
    /// How much of the sun's light a fog that scatters shows: 1 as much as the fog's own strength.
    pub(crate) scatter: f32,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Shadow {
    pub(crate) view_proj: Matrix,
    pub(crate) texel: f32,
    pub(crate) radius: f32,
    pub(crate) size: u32,
    pub(crate) depth: f32,
    pub(crate) intensity: f32,
    pub(crate) bias: f32,
    pub(crate) normal_bias: f32,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LampShadow {
    pub(crate) views: Vec<Matrix>,
    pub(crate) size: u32,
    pub(crate) intensity: f32,
    pub(crate) softness: Option<f32>,
    pub(crate) bias: f32,
    pub(crate) normal_bias: Option<f32>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Lamp {
    pub(crate) spot: bool,
    pub(crate) directional: bool,
    pub(crate) photometric: bool,
    pub(crate) position: Vec3,
    pub(crate) direction: Vec3,
    pub(crate) color: Vec3,
    pub(crate) range: f32,
    pub(crate) cos_outer: f32,
    pub(crate) cos_inner: f32,
    pub(crate) shadow: Option<LampShadow>,
    /// How much of its light a fog that scatters shows: 1 as much as the fog's own strength.
    pub(crate) scatter: f32,
}

/// A lit rectangle: a face that sends the same light from each of its points, toward the side
/// `right` × `top` points to.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AreaLamp {
    pub(crate) shadow: bool,
    /// Its middle, in the world.
    pub(crate) center: Vec3,
    /// Half its width, along its right edge.
    pub(crate) right: Vec3,
    /// Half its height, along its top edge.
    pub(crate) top: Vec3,
    /// The light each point of its face sends: its color times its intensity, linear.
    pub(crate) color: Vec3,
    /// How much of its light a fog that scatters shows: 1 as much as the fog's own strength.
    pub(crate) scatter: f32,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Sky {
    pub(crate) zenith: Vec3,
    pub(crate) horizon: Vec3,
    pub(crate) below: Vec3,
    pub(crate) sun_radius: f32,
    pub(crate) glow: f32,
    /// Drawn where nothing covers; otherwise it only lights things.
    pub(crate) shown: bool,
}

/// A sky from one of the stage's pictures.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PictureSky {
    /// Which of the stage's skies, in the order they were added.
    pub(crate) index: u32,
    /// How bright its light is: 1 as the picture holds it.
    pub(crate) strength: f32,
    /// Turns a direction of the world into one of the picture: three rows.
    pub(crate) turn: [f32; 9],
    /// The angle a pixel of the frame covers at its middle, in radians: the picture is drawn from
    /// the level whose texels are as wide, so it doesn't shimmer when it's drawn smaller.
    pub(crate) pixel: f32,
    /// How blurred it's drawn, from 0 to 1.
    pub(crate) blur: f32,
    pub(crate) shown: bool,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct Fog {
    pub(crate) color: Vec3,
    pub(crate) near: f32,
    pub(crate) far: f32,
    pub(crate) base: f32,
    pub(crate) falloff: f32,
    /// How bright the lamps' and the sun's light shows in it: 0 not at all, 1 as bright as a white
    /// wall the light falls on square, where the fog is whole.
    pub(crate) scatter: f32,
    /// How much more it scatters ahead, along the light, than aside: Henyey and Greenstein's `g`.
    pub(crate) forward: f32,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct Occlusion {
    pub(crate) radius: f32,
    pub(crate) strength: f32,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct Focus {
    pub(crate) distance: f32,
    /// In pixels of the picture: the blur of what's infinitely far, and the widest any gets.
    pub(crate) blur: f32,
    pub(crate) widest: f32,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct Bloom {
    pub(crate) strength: f32,
    pub(crate) threshold: f32,
    /// In pixels of the picture.
    pub(crate) radius: f32,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct Outline {
    pub(crate) color: Vec3,
    pub(crate) width: f32,
    pub(crate) depth: f32,
    pub(crate) normal: f32,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct Rays {
    pub(crate) strength: f32,
    pub(crate) decay: f32,
    pub(crate) sun: [f32; 2],
    pub(crate) visible: bool,
}

/// What a group that reflects what's round it, or is lit by it, sees: the world all round
/// `center`, the middle of its things, but for the things of the captures `hides` runs from and
/// to, its own and those of the groups inside it. `reflects` when its things reflect it, blurred
/// level by level for rough ones; `bounce` when they're lit by it, gathered into patches.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct Capture {
    pub(crate) near: f32,
    pub(crate) center: Vec3,
    pub(crate) hides: [u32; 2],
    pub(crate) reflects: bool,
    pub(crate) bounce: bool,
}

/// One more view of the same posed meshes. Outputs address frame-local GPU textures.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct CameraPass {
    pub(crate) name: String,
    pub(crate) view_proj: Matrix,
    pub(crate) view: Matrix,
    pub(crate) eye: Vec3,
    pub(crate) right: Vec3,
    pub(crate) up: Vec3,
    pub(crate) forward: Vec3,
    pub(crate) projection: Vec3,
    pub(crate) clip: [f32; 4],
    pub(crate) mirrored: bool,
    pub(crate) planar: bool,
    /// Its bit in an instance's `views`: the rows of a level of detail it didn't choose carry
    /// others, and it leaves them out.
    pub(crate) views: u32,
    pub(crate) exclude: Vec<u32>,
    pub(crate) readers: Vec<u32>,
    pub(crate) outputs: Vec<PassOutput>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(crate) struct PassOutput {
    pub(crate) slot: u32,
    pub(crate) channel: String,
    pub(crate) layer: u32,
}
