//! A world made ready to draw, a camera's view of it, and what the passes that draw its things,
//! the shadows', the solid and the clear, are made with: the scene's shaders and how they read a
//! vertex and an instance.

mod boundary;
pub(super) mod contact;
pub(super) use contact::Contacts;
pub(super) use boundary::{Builder, Payload};

use std::borrow::Cow;
use std::sync::Arc;

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use super::program::{Bound, Sources};
use super::{Exposure, storage, uniform};
use crate::failure;
use crate::gpu::{AMBIENT_BINDING, CAPTURES_BINDING, COLOR, DEPTH, DEPTH_VIEW, FRAME_SKY, Gpu, LAYER_DEPTHS, Layouts, MSAA, NORMAL, common, sky_lighting};
use crate::layout::{CASTS_SHADOW, CLEAR, DOUBLE_SIDED, TRANSMITS, VOLUME, FrameUniform, LampUniform, INSTANCE_FLOATS, INSTANCE_HEADER, Instance, MIRRORED, VERTEX_FLOATS, instance_attributes, vertex_attributes, wgsl_constants};
use crate::store::{Cuts, Material, Mesh, SkyResources};
use crate::targets::Targets;
use crate::world::World;

/// How a vertex and an instance are read and bent by their joints, as the scene and the shadow
/// maps read them.
pub(super) const SKIN: &str = include_str!("skin.wgsl");

/// The scene's shaders: the solid and the clear things'.
pub(crate) fn scene_source() -> String {
    format!("{}const PATCHES: u32 = {}u;\n{}\n{SKIN}\n{}\n{}\n{}", wgsl_constants(), super::capture::PATCHES, common(0, FRAME_SKY), concat!(
            include_str!("scene.wgsl"), "\n",
            include_str!("layers.wgsl"), "\n",
            include_str!("anisotropy.wgsl"), "\n",
            include_str!("iridescence.wgsl"), "\n",
            include_str!("sheen.wgsl"), "\n",
            include_str!("../scatter/light.wgsl"), "\n",
            include_str!("boundary.wgsl"), "\n", include_str!("trace.wgsl"), "\n", include_str!("contact.wgsl"), "\n",
            include_str!("density.wgsl"), "\n",
            include_str!("volume.wgsl"), "\n",
            include_str!("transmission.wgsl"), "\n",
            include_str!("dispersion.wgsl"),
        ), super::area::SOURCE, super::visibility::PORTABLE)
}

/// How a pipeline that draws things reads a vertex and an instance, from the attributes given.
pub(super) fn buffers<'a>(vertex: &'a [wgpu::VertexAttribute], instance: &'a [wgpu::VertexAttribute]) -> [Option<wgpu::VertexBufferLayout<'a>>; 2] {
    [
        Some(wgpu::VertexBufferLayout { array_stride: (VERTEX_FLOATS * 4) as u64, step_mode: wgpu::VertexStepMode::Vertex, attributes: vertex }),
        Some(wgpu::VertexBufferLayout { array_stride: ((INSTANCE_FLOATS - INSTANCE_HEADER) * 4) as u64, step_mode: wgpu::VertexStepMode::Instance, attributes: instance }),
    ]
}

/// What makes the pipelines that draw things: the scene's shaders, compiled once, and the layouts
/// they bind by. Making a pipeline compiles its shaders for the GPU, a tenth of a second or more
/// each, and a world draws in few of the ways there are (glass, fog, both sides, mirrored, several
/// samples), so each is made the first time a frame draws that way, then kept.
struct Maker {
    device: wgpu::Device,
    vs: wgpu::ShaderModule,
    fs: wgpu::ShaderModule,
    frame: wgpu::PipelineLayout,
    transmission: wgpu::PipelineLayout,
    volume: wgpu::PipelineLayout,
    boundary: wgpu::PipelineLayout,
    record: wgpu::PipelineLayout,
    contact: wgpu::PipelineLayout,
}

/// A pipeline made the first time it's asked for.
type Made = std::sync::OnceLock<wgpu::RenderPipeline>;

/// Pipelines that draw things lit, in `mode`, one for each `Way`, and each again to count layers.
pub(super) struct Lit {
    maker: Arc<Maker>,
    mode: Mode,
    made: [[Made; Way::ALL]; 2],
}

/// How a run of things is drawn, which its pipeline is made for.
#[derive(Clone, Copy)]
pub(super) struct Way {
    /// `MSAA` samples a pixel, and not one.
    pub(super) many: bool,
    pub(super) double_sided: bool,
    /// Wound the other way round.
    pub(super) mirrored: bool,
    /// Whether a panel's shadow is traced. A shader that holds a ray query costs several times one
    /// that doesn't, even where it traces none.
    pub(super) traces: bool,
    /// Whether a pixel or a sample of it can be cut away. A shader that can throw a pixel away
    /// makes the GPU light what's hidden behind it too, rays included.
    pub(super) cuts: bool,
}

impl Way {
    const ALL: usize = 32;

    fn index(self) -> usize {
        [self.many, self.double_sided, self.mirrored, self.traces, self.cuts]
            .into_iter()
            .fold(0, |index, bit| index * 2 + usize::from(bit))
    }
}

impl Lit {
    /// The pipeline that draws in `way`, made now if no frame has drawn this way yet.
    pub(super) fn get(&self, way: Way) -> &wgpu::RenderPipeline {
        let counted = matches!(self.mode, Mode::Blend | Mode::Transmission | Mode::Volume { .. }) && super::timing::counting();
        // What's clear is blended whole or not at all, and never hides what it's drawn over.
        let way = Way { cuts: way.cuts || self.mode != Mode::Solid, ..way };
        let slot = &self.made[usize::from(counted)][way.index()];
        super::timing::record(|work| {
            if slot.get().is_some() { work.pipeline_hits += 1; } else { work.pipeline_misses += 1; }
        });
        slot.get_or_init(|| self.maker.pipeline(self.mode, way, counted))
    }
}

/// Pipelines that draw at one sample a pixel in `mode`, on both sides or one, by winding: the depth of clear things, and the faces turned away where one-sided things end.
pub(super) struct Pane {
    maker: Arc<Maker>,
    mode: Mode,
    made: [[Made; 2]; 2],
}

impl Pane {
    pub(super) fn get(&self, double_sided: bool, mirrored: bool) -> &wgpu::RenderPipeline {
        self.made[usize::from(double_sided)][usize::from(mirrored)].get_or_init(|| self.maker.pipeline(self.mode, Way { many: false, double_sided, mirrored, traces: true, cuts: true }, false))
    }
}

/// Pipelines that draw what occlusion reads, one sample a pixel: the nearest surfaces, on both
/// sides or one, by winding; and the faces turned away where one-sided things end, by winding.
pub(super) struct Layers {
    front: Pane,
    back: Pane,
}

impl Layers {
    pub(super) fn front(&self, double_sided: bool, mirrored: bool) -> &wgpu::RenderPipeline {
        self.front.get(double_sided, mirrored)
    }

    /// One-sided things only: the back pipeline culls the faces toward the camera.
    pub(super) fn back(&self, mirrored: bool) -> &wgpu::RenderPipeline {
        self.back.get(false, mirrored)
    }
}

fn winding(mirrored: bool) -> wgpu::FrontFace {
    if mirrored { wgpu::FrontFace::Cw } else { wgpu::FrontFace::Ccw }
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Mode {
    Solid,
    Blend,
    Transmission,
    Boundary,
    Record,
    Contact,
    Launch,
    /// The depths of a volume's first surface at each sample, which `Volume` then draws.
    First,
    Volume { fog: bool, density: bool },
    ClearDepth,
    Front,
    Back,
}

/// What the solid and the clear things' pipelines are made with: the scene's shaders, compiled
/// once for all of them, and the layouts they bind by. Each set of pipelines it hands out makes
/// its own as frames ask for them.
pub(super) struct Things {
    maker: Arc<Maker>,
}

impl Things {
    pub(super) fn new(device: &wgpu::Device, layouts: &Layouts) -> Self {
        Self::with_source(device, layouts, Sources::shared(scene_source()), &layouts.material)
    }

    pub(super) fn with_source(device: &wgpu::Device, layouts: &Layouts, source: Sources, material: &wgpu::BindGroupLayout) -> Self {
        let (vs, fs) = source.compile(device, "scene");
        let layout = |frame: &wgpu::BindGroupLayout| {
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("scene"),
                bind_group_layouts: &[Some(frame), Some(material), Some(&layouts.surface), Some(&layouts.material)],
                immediate_size: 0,
            })
        };
        let maker = Maker { device: device.clone(), vs, fs, frame: layout(&layouts.frame), transmission: layout(&layouts.transmission), volume: layout(&layouts.volume), boundary: layout(&layouts.boundary), record: layout(&layouts.record), contact: layout(&layouts.contact) };
        Things { maker: Arc::new(maker) }
    }

    pub(super) fn lit(&self, mode: Mode) -> Lit {
        Lit { maker: self.maker.clone(), mode, made: Default::default() }
    }

    pub(super) fn pane(&self, mode: Mode) -> Pane {
        Pane { maker: self.maker.clone(), mode, made: Default::default() }
    }

    pub(super) fn contacts(&self) -> Contacts {
        Contacts { record: self.pane(Mode::Record), shade: self.lit(Mode::Contact) }
    }

    pub(super) fn volume(&self) -> Volume {
        Volume { launch: self.lit(Mode::Launch), boundary: self.pane(Mode::Boundary), first: self.lit(Mode::First), transmission: [false, true].map(|density| [false, true].map(|fog| self.lit(Mode::Volume { fog, density }))) }
    }

    pub(super) fn layers(&self) -> Layers {
        Layers { front: self.pane(Mode::Front), back: self.pane(Mode::Back) }
    }
}

pub(super) struct Volume {
    pub(super) launch: Lit,
    boundary: Pane,
    pub(super) first: Lit,
    pub(super) transmission: [[Lit; 2]; 2],
}

impl Maker {
    fn pipeline(&self, mode: Mode, way: Way, counted: bool) -> wgpu::RenderPipeline {
        let samples = if way.many { MSAA } else { 1 };
        let layout = match mode {
            Mode::Transmission => &self.transmission,
            Mode::First | Mode::Launch | Mode::Volume { .. } => &self.volume,
            Mode::Boundary => &self.boundary,
            Mode::Record => &self.record,
            Mode::Contact => &self.contact,
            _ => &self.frame,
        };
        super::COUNTERS.pipelines.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let clear = matches!(mode, Mode::Blend | Mode::Transmission | Mode::Volume { .. });
        let premultiplied = wgpu::BlendState {
            color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha, operation: wgpu::BlendOperation::Add },
            alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha, operation: wgpu::BlendOperation::Add },
        };
        let rays = [const { Some(wgpu::ColorTargetState { format: DEPTH_VIEW, blend: None, write_mask: wgpu::ColorWrites::ALL }) }; 8];
        let boundary_targets = [Some(wgpu::TextureFormat::Rgba32Float.into())];
        let solid_targets = [Some(COLOR.into()), Some(NORMAL.into()), Some(DEPTH_VIEW.into())];
        let clear_depth_targets = [Some(DEPTH_VIEW.into()), Some(NORMAL.into())];
        let clear_targets = [Some(wgpu::ColorTargetState { format: COLOR, blend: (mode == Mode::Blend).then_some(premultiplied), write_mask: wgpu::ColorWrites::ALL })];
        let add = wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add };
        let counted_targets = [clear_targets[0].clone(), Some(wgpu::ColorTargetState {
            format: crate::gpu::SINGLE, blend: Some(wgpu::BlendState { color: add, alpha: add }), write_mask: wgpu::ColorWrites::RED,
        })];
        let layer = |write_mask| Some(wgpu::ColorTargetState { format: LAYER_DEPTHS, blend: None, write_mask });
        let front_targets = [Some(NORMAL.into()), layer(wgpu::ColorWrites::RED)];
        let back_targets = [layer(wgpu::ColorWrites::GREEN)];
        // The faces where a one-sided thing ends are those turned away from the camera.
        let cull_mode = match mode {
            Mode::Back => Some(wgpu::Face::Front),
            _ => (!way.double_sided).then_some(wgpu::Face::Back),
        };
        let (vertex, instance) = (vertex_attributes(), instance_attributes());
        let points = matches!(mode, Mode::Boundary | Mode::Record);
        let inputs = buffers(&vertex, &instance);
        self.device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(match mode {
                Mode::Front | Mode::Back => "occlusion layer",
                Mode::First => "volume's first surface",
                _ if clear => "clear",
                _ => "solid",
            }),
            layout: Some(layout),
            vertex: wgpu::VertexState { module: &self.vs, entry_point: Some(match mode { Mode::Boundary => "vs_boundary", Mode::Record => "vs_record", Mode::Contact => "vs_contact", Mode::First | Mode::Launch | Mode::Volume { .. } => "vs_volume", _ => "vs_scene" }), compilation_options: Default::default(), buffers: if mode == Mode::Contact { &[] } else { &inputs } },
            primitive: wgpu::PrimitiveState { topology: if points { wgpu::PrimitiveTopology::PointList } else { wgpu::PrimitiveTopology::TriangleList }, front_face: winding(way.mirrored), cull_mode, ..Default::default() },
            // Depth reversed: near is 1, far 0, for precision all the way out.
            depth_stencil: (!points).then_some(wgpu::DepthStencilState {
                format: DEPTH,
                depth_write_enabled: Some(!clear),
                depth_compare: Some(if mode == Mode::Contact { wgpu::CompareFunction::Less } else if matches!(mode, Mode::Volume { .. }) { wgpu::CompareFunction::Equal } else { wgpu::CompareFunction::Greater }),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            // A cutout covers the samples its alpha does, when there are several.
            multisample: wgpu::MultisampleState { count: samples, mask: !0, alpha_to_coverage_enabled: mode == Mode::Solid && way.many && way.cuts },
            fragment: Some(wgpu::FragmentState {
                module: &self.fs,
                entry_point: Some(match mode {
                    Mode::Front => "fs_front",
                    Mode::Back => "fs_back",
                    Mode::Boundary => "fs_boundary",
                    Mode::Record => "fs_record",
                    Mode::Contact => "fs_contact",
                    Mode::Launch => "fs_launch",
                    Mode::First => "fs_first",
                    Mode::Volume { .. } if counted => "fs_count_volume",
                    Mode::Volume { .. } => "fs_filled",
                    Mode::Transmission if counted => "fs_count_transmission",
                    Mode::Blend if counted => "fs_count_clear",
                    Mode::Transmission => "fs_transmission",
                    Mode::ClearDepth => "fs_clear_depth",
                    Mode::Blend => "fs_clear",
                    Mode::Solid if way.many => "fs_scene_covered",
                    Mode::Solid => "fs_scene",
                }),
                compilation_options: wgpu::PipelineCompilationOptions {
                    constants: &[
                        super::area::rays(way.traces),
                        ("CUTS", f64::from(way.cuts)),
                        ("MULTISAMPLED", f64::from(way.many)),
                        ("REFRACTED_FOG", f64::from(matches!(mode, Mode::Volume { fog: true, .. }))),
                        ("SAMPLED_DENSITY", f64::from(matches!(mode, Mode::Volume { density: true, .. }))),
                    ],
                    ..Default::default()
                },
                targets: match mode {
                    Mode::Boundary | Mode::Record | Mode::Contact => &boundary_targets,
                    Mode::Launch => &rays,
                    Mode::First => &[],
                    Mode::ClearDepth => &clear_depth_targets,
                    Mode::Front => &front_targets,
                    Mode::Back => &back_targets,
                    _ if counted => &counted_targets,
                    _ if clear => &clear_targets,
                    _ => &solid_targets,
                },
            }),
            multiview_mask: None,
            cache: None,
        })
    }
}

/// One run of things that share a mesh, a texture, a normal map and a way of being drawn: mirrored
/// or not, and on both sides or one.
pub(super) struct Batch {
    mesh: i32,
    /// The exposure's column of points its cards are moved to, or -1.
    points: i32,
    shader: usize,
    layer: u32,
    /// The views that draw it, as its rows' `views` say: 0 for all.
    views: u32,
    texture: i32,
    normal_map: i32,
    pub(super) mirrored: bool,
    pub(super) double_sided: bool,
    pub(super) transmits: bool,
    pub(super) volume: bool,
    optics: f32,
    /// Whether any of its rows reads its vertices from the palette, as a morph's, alpha included.
    morphs: bool,
    /// The copies placed on the GPU whose rows it draws, or none for the instance buffer's.
    copies: Option<usize>,
    /// For a template row inside levels of detail, which row of how many: each view draws the
    /// copies that chose its level, as many as the GPU counted into the view's indirect draw.
    chosen: Option<(u32, u32)>,
    first: u32,
    pub(super) count: u32,
}

#[derive(Clone, Copy)]
enum Draw { Mesh, Vertices, Contact }
/// Whether a row's vertices are rows of the palette, as skin.wgsl's `place` reads them.
fn morphs(row: &Instance) -> bool {
    row.skin < -1.5
}

/// Where a template row's copies are drawn from: the copies it belongs to, and the run of their rows.
#[derive(Clone, Copy)]
struct Copied {
    copies: usize,
    first: u32,
    count: u32,
    chosen: Option<(u32, u32)>,
}

/// Instances sorted into batches, or kept in order when `ordered`, and their rows as the GPU reads them.
/// A row that's a template of copies placed on the GPU is a batch of its own, of the rows they wrote.
fn batches(rows: Vec<(&Instance, Option<Copied>)>, ordered: bool) -> (Vec<Batch>, Vec<f32>) {
    let (copied, mut rows): (Vec<_>, Vec<_>) = rows.into_iter().partition(|(_, copied)| copied.is_some());
    let mut rows: Vec<&Instance> = rows.drain(..).map(|(row, _)| row).collect();
    if !ordered {
        let key = |row: &Instance| (row.shader, row.mesh, row.points, row.texture, row.normal_map, row.unlit as u32 / 4, row.views as u32, row.flags as u32 & (MIRRORED | DOUBLE_SIDED));
        rows.sort_by(|a, b| key(a).partial_cmp(&key(b)).unwrap_or(std::cmp::Ordering::Equal));
    }
    let mut batches: Vec<Batch> = Vec::new();
    let mut data = Vec::with_capacity(rows.len() * (INSTANCE_FLOATS - INSTANCE_HEADER));
    for (index, row) in rows.iter().enumerate() {
        let shader = row.shader as usize;
        let layer = row.unlit as u32 / 4;
        let views = row.views as u32;
        let (mesh, points, texture, normal_map) = (row.mesh as i32, row.points as i32, row.texture as i32, row.normal_map as i32);
        let (mirrored, double_sided) = (row.flags as u32 & MIRRORED != 0, row.flags as u32 & DOUBLE_SIDED != 0);
        data.extend_from_slice(&bytemuck::cast_slice::<Instance, f32>(std::slice::from_ref(*row))[INSTANCE_HEADER..]);
        // Each pane reads the accumulated image behind it. Even copies of one mesh
        // need separate draws so the next pane sees the preceding one.
        let transmits = ordered && row.flags as u32 & TRANSMITS != 0;
        let volume = transmits && row.flags as u32 & VOLUME != 0;
        match batches.last_mut() {
            Some(last) if !transmits && !last.transmits && last.layer == layer && last.views == views && last.shader == shader && last.mesh == mesh && last.points == points && last.texture == texture && last.normal_map == normal_map && last.mirrored == mirrored && last.double_sided == double_sided => {
                last.count += 1;
                last.morphs |= morphs(row);
            }
            _ => batches.push(Batch { optics: row.optics, volume, mesh, points, shader, layer, views, transmits, morphs: morphs(row), texture, normal_map, mirrored, double_sided, copies: None, chosen: None, first: index as u32, count: 1 }),
        }
    }
    for (row, copied) in copied {
        let Some(Copied { copies, first, count, chosen }) = copied else { continue };
        batches.push(Batch {
            mesh: row.mesh as i32,
            points: row.points as i32,
            shader: row.shader as usize,
            layer: row.unlit as u32 / 4,
            views: row.views as u32,
            transmits: false,
            volume: false,
            optics: row.optics,
            morphs: morphs(row),
            texture: row.texture as i32,
            normal_map: row.normal_map as i32,
            mirrored: row.flags as u32 & MIRRORED != 0,
            double_sided: row.flags as u32 & DOUBLE_SIDED != 0,
            copies: Some(copies),
            chosen,
            first,
            count,
        });
    }
    (batches, data)
}

/// Where the captures' rows start in the exposure's palette, a matrix a row: after its own.
pub(super) fn capture_base(exposure: &Exposure) -> usize {
    exposure.palette.len().div_ceil(16)
}

/// The row of the palette where each capture's patches start, for those that light their things
/// with what they see: after the captures' rows, `PATCHES` rows each, in the captures' order.
pub(super) fn patch_rows(exposure: &Exposure) -> Vec<Option<usize>> {
    let mut next = capture_base(exposure) + exposure.world.captures.len();
    exposure.world.captures.iter().map(|capture| capture.bounce.then(|| {
        let first = next;
        next += super::capture::PATCHES;
        first
    })).collect()
}

/// The exposure's palette, and after it a matrix for each capture, as scene.wgsl's `surroundings`
/// and `bounced` read it: its middle and its last level, the roughest; then the row its patches
/// start at, or -1 when its things aren't lit by what it sees. The patches' rows follow, zeros
/// until the capture's gather writes them on the GPU.
fn captured_palette(exposure: &Exposure) -> Cow<'_, [f32]> {
    if exposure.world.captures.is_empty() {
        return Cow::Borrowed(&exposure.palette);
    }
    let base = capture_base(exposure) * 16;
    let rows = patch_rows(exposure);
    let patches = rows.iter().flatten().count() * super::capture::PATCHES;
    let mut palette = Vec::with_capacity(base + (exposure.world.captures.len() + patches) * 16);
    palette.extend_from_slice(&exposure.palette);
    palette.resize(base, 0.0);
    let last = exposure.world.capture_size.max(1).ilog2() as f32;
    for (capture, first) in exposure.world.captures.iter().zip(&rows) {
        let [x, y, z] = capture.center;
        palette.extend_from_slice(&[x, y, z, last]);
        palette.extend_from_slice(&[first.map_or(-1.0, |row| row as f32), 0.0, 0.0, 0.0]);
        palette.extend_from_slice(&[0.0; 8]);
    }
    palette.resize(palette.len() + patches * 16, 0.0);
    Cow::Owned(palette)
}

/// Some of a world's things in batches, and their rows on the GPU as a vertex buffer.
pub(super) struct Instances {
    pub(super) batches: Vec<Batch>,
    buffer: wgpu::Buffer,
}

impl Instances {
    /// The things whose flags `keep`, sorted into batches, or kept in order when `ordered`.
    fn new(gpu: &Gpu, instances: &[Instance], copied: &[Option<Copied>], keep: impl Fn(&Instance) -> bool, ordered: bool) -> Self {
        let rows = instances.iter().zip(copied).filter(|(row, _)| keep(row)).map(|(row, copied)| (row, *copied)).collect();
        Self::from_rows(gpu, rows, ordered)
    }

    fn from_rows(gpu: &Gpu, rows: Vec<(&Instance, Option<Copied>)>, ordered: bool) -> Self {
        let (batches, data) = batches(rows, ordered);
        let buffer = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("instances"),
            contents: if data.is_empty() { &[0; 16] } else { bytemuck::cast_slice(&data) },
            usage: wgpu::BufferUsages::VERTEX,
        });
        Instances { batches, buffer }
    }
}

/// A world made ready to draw, once an exposure: the stage's meshes and textures and the frame's
/// own, its things in batches on the GPU, its lamps, the joints of its skins, and its sky. Its
/// shadow maps are cast once; it's drawn from any camera, into any targets.
pub(super) struct Scene<'a> {
    pub(super) gpu: &'static Gpu,
    pub(super) world: &'a World,
    pub(super) calls: &'a [Bound],
    meshes: &'a [Mesh],
    extracted: Vec<Mesh>,
    materials: &'a [Material],
    frame_materials: &'a [Material],
    pub(super) sky: &'a SkyResources,
    /// The surfaces of the exposure's clouds, by the column of points each draws.
    clouds: Vec<(i32, wgpu::BindGroup)>,
    /// The rows each of the exposure's copies placed on the GPU are written to.
    copies: Vec<wgpu::Buffer>,
    /// Each batch of copies' indirect draws, one a view a template row, for those with levels of
    /// detail: the GPU counts the copies that chose each row into its draw as it places them.
    copy_draws: Vec<Option<wgpu::Buffer>>,
    pub(super) palette: wgpu::Buffer,
    /// The palette's row where each capture's patches start, for those that light their things.
    pub(super) patches: Vec<Option<usize>>,
    lights: wgpu::Buffer,
    visibility: super::visibility::Index,
    /// Whether any panel's shadow is traced: only then do its shaders carry rays.
    pub(super) traces: bool,
    pub(super) panel_views: Vec<crate::world::Matrix>,
    lamp_matrices: wgpu::Buffer,
    /// What casts shadows, what's solid, and what's clear, back to front.
    pub(super) casters: Instances,
    pub(super) panel_casters: Option<Instances>,
    pub(super) solids: Instances,
    pub(super) clears: Instances,
    /// Transparent rows paired with their posed centers, only for secondary views.
    palette_words: &'a [f32],
    clear_rows: Vec<&'a Instance>,
}

/// A world seen from a camera: the frame's uniform for it, bound with the lamps, the shadow maps,
/// the joints and the sky as the things' shaders read them.
pub(super) struct View {
    pub(super) uniform: FrameUniform,
    pub(super) frame: wgpu::Buffer,
    pub(super) group: wgpu::BindGroup,
    pub(super) mirrored: bool,
    pub(super) clears: Option<Instances>,
    excluded: Vec<u32>,
    readers: Vec<u32>,
    /// Its bit in a row's `views`: the camera's, 1, unless it's a pass's.
    bit: u32,
}

fn visible(bit: u32, excluded: &[u32], readers: &[u32], views: u32, layer: u32, shader: u32) -> bool {
    (views == 0 || views & bit != 0) && !excluded.contains(&layer) && !readers.contains(&shader)
}

impl View {
    pub(super) fn sees(&self, batch: &Batch) -> bool {
        visible(self.bit, &self.excluded, &self.readers, batch.views, batch.layer, batch.shader as u32)
    }
}

/// The camera's bit in a row's `views`. What casts shadows is what it chose: a row only another
/// view draws comes without `CASTS_SHADOW`.
const CAMERA: u32 = 1;

impl<'a> Scene<'a> {
    pub(super) fn new(gpu: &'static Gpu, exposure: &'a Exposure, plan: &super::visibility::PanelCasters, meshes: &'a [Mesh], materials: &'a [Material], frame_materials: &'a [Material], sky: &'a SkyResources, calls: &'a [Bound], targets: &Targets) -> Result<Self> {
        let columns = &targets.attributes;
        let device = &gpu.device;
        let (world, instances) = (&exposure.world, &exposure.instances);
        let mut clear_rows = Vec::with_capacity(world.clear_centers.len());
        let mut clouds: Vec<(i32, wgpu::BindGroup)> = Vec::new();
        for row in instances {
            if !world.clear_centers.is_empty() && row.flags as u32 & CLEAR != 0 {
                clear_rows.push(row);
            }
            let column = row.points as i32;
            if column >= 0 && !clouds.iter().any(|(known, _)| *known == column) {
                clouds.push((column, crate::store::cloud_group(gpu, columns.get(column as u32)?)));
            }
        }
        if clear_rows.len() != world.clear_centers.len() {
            return Err(failure("expected one center per transparent surface for secondary views"));
        }
        // Each template row's run among the rows its copies wrote: its copies together, in order.
        let mut next = vec![0u32; world.copies.len()];
        let mut copied = Vec::with_capacity(instances.len());
        for row in instances {
            copied.push(match usize::try_from(row.copies as i32) {
                Ok(index) => {
                    let batch = world.copies.get(index).ok_or_else(|| failure(format!("no copies {index}")))?;
                    if row.flags as u32 & CLEAR != 0 {
                        return Err(failure(format!("{}: copies placed on the GPU can't be sorted back to front", batch.label)));
                    }
                    let slot = &mut next[index];
                    let row = *slot;
                    let first = row * batch.count;
                    *slot += 1;
                    let chosen = batch.levels.as_ref().and_then(|levels| (levels.rows.get(row as usize * 4).is_some_and(|held| *held > 0.0)).then_some((row, batch.rows)));
                    Some(Copied { copies: index, first, count: batch.count, chosen })
                }
                Err(_) => None,
            });
        }
        let copies = world.copies.iter().map(|batch| columns.buffer(batch.into)).collect::<Result<Vec<_>>>()?;
        // Each view's draw of each template row: its mesh's indices, and no copies until the GPU counts them.
        let copy_draws = world
            .copies
            .iter()
            .enumerate()
            .map(|(index, batch)| {
                let Some(_) = batch.levels else { return Ok(None) };
                let indices = super::compute::templates(instances, index)
                    // Dynamic meshes receive their index counts in extract, after the sizing pass.
                    .map(|row| if row.mesh < 0.0 { Ok(0) } else {
                        meshes.get(row.mesh as usize).map(|mesh| mesh.count).ok_or_else(|| failure(format!("no mesh {}", row.mesh)))
                    })
                    .collect::<Result<Vec<u32>>>()?;
                let words: Vec<u32> = (0..batch.views()).flat_map(|_| indices.iter().flat_map(|&count| [count, 0, 0, 0, 0])).collect();
                Ok(Some(device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("copies' draws"),
                    contents: bytemuck::cast_slice(&words),
                    usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::INDIRECT | wgpu::BufferUsages::COPY_DST,
                })))
            })
            .collect::<Result<Vec<_>>>()?;
        let views = world.lights.iter().filter_map(|lamp| lamp.shadow.as_ref()).flat_map(|s| &s.views);
        let first = views.clone().count();
        let ordinary = world.shadow.is_some() || first > 0;
        let mut blockers = plan.traced(exposure, meshes)?;
        let (panels, panel_views) = super::area::lights(world, plan, targets.size.lamp_size, first);
        // Five vec4s per panel precede the matrices. All view and box indices stay
        // relative to the first matrix (see lamp_matrix in area.wgsl).
        let mut lamp_matrices: Vec<f32> = bytemuck::cast_slice(&panels).to_vec();
        lamp_matrices.extend(views.flatten());
        lamp_matrices.extend(plan.ray_bounds.iter().flatten());
        let panel_casters = (!panel_views.is_empty()).then(|| {
            lamp_matrices.extend(plan.bounds.as_deref().unwrap_or_default().iter().flatten());
            lamp_matrices.extend(panel_views.iter().flatten());
            let rows = plan.mapped.iter().map(|&i| (&instances[i], copied[i])).collect();
            Instances::from_rows(gpu, rows, false)
        });
        let traces = panels.iter().any(|panel| panel.ray_count > 0.0);
        if !traces {
            blockers.clear();
        }
        Ok(Scene {
            palette_words: &exposure.palette,
            gpu,
            world,
            meshes,
            extracted: Vec::new(),
            calls,
            materials,
            frame_materials,
            sky,
            clouds,
            copies,
            copy_draws,
            palette: storage(device, "palette", bytemuck::cast_slice(&captured_palette(exposure)), 64),
            patches: patch_rows(exposure),
            lights: storage(device, "lights", bytemuck::cast_slice(&uniform::lamps(world, targets.size.lamp_size)), std::mem::size_of::<LampUniform>()),
            visibility: super::visibility::Index::new(gpu, &blockers)?,
            traces,
            panel_casters,
            panel_views,
            lamp_matrices: storage(device, "lamp matrices", bytemuck::cast_slice(&lamp_matrices), 64),
            casters: Instances::new(gpu, instances, &copied, |row| ordinary && row.flags as u32 & CASTS_SHADOW != 0, false),
            solids: Instances::new(gpu, instances, &copied, |row| row.flags as u32 & CLEAR == 0, false),
            clears: Instances::new(gpu, instances, &copied, |row| row.flags as u32 & CLEAR != 0, true),
            clear_rows,
        })
    }

    /// The world seen as `frame` says, lit by the shadow maps cast into `shadows`.
    pub(super) fn view(&self, uniform: &FrameUniform, shadows: &Targets) -> View {
        let gpu = self.gpu;
        let frame = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("frame"), contents: bytemuck::bytes_of(uniform), usage: wgpu::BufferUsages::UNIFORM });
        let group = self.frame_group(&frame, shadows, None, None);
        View { uniform: *uniform, frame, group, mirrored: false, clears: None, excluded: Vec::new(), readers: Vec::new(), bit: CAMERA }
    }

    /// The world seen from a face of a capture's cube, as `frame` says, lit by the shadow maps cast
    /// into `shadows`: a cube's faces turn the other way round from a camera's, as a mirror does.
    pub(super) fn reflected(&self, uniform: &FrameUniform, shadows: &Targets) -> View {
        let mut view = self.view(uniform, shadows);
        view.mirrored = true;
        view
    }

    /// `view` seen `margin` pixels farther round each side, as occlusion reads it: the same things.
    pub(super) fn widened(&self, view: &View, margin: [u32; 2], targets: &Targets) -> View {
        let mut wide = self.view(&uniform::widened(&view.uniform, margin), targets);
        wide.mirrored = view.mirrored;
        wide.excluded.clone_from(&view.excluded);
        wide.readers.clone_from(&view.readers);
        wide.bit = view.bit;
        wide
    }

    // The eighth word after the optics block is the column plus one, or zero.
    pub(super) fn density(&self, batch: &Batch) -> Result<Option<u32>> {
        let row = (-batch.optics - 1.0) as usize;
        let volume = self.palette_words.as_chunks::<16>().0.get(row)
            .ok_or_else(|| failure("missing volume coefficients"))?;
        Ok((volume[7] as u32).checked_sub(1))
    }

    pub(super) fn frame_group(&self, frame: &wgpu::Buffer, shadows: &Targets, behind: Option<(&wgpu::TextureView, &wgpu::TextureView)>, volume: Option<&wgpu::TextureView>) -> wgpu::BindGroup {
        self.bind_frame(frame, shadows, behind, volume, None, None)
    }

    pub(super) fn bind_frame(&self, frame: &wgpu::Buffer, shadows: &Targets, behind: Option<(&wgpu::TextureView, &wgpu::TextureView)>, volume: Option<&wgpu::TextureView>, boundary: Option<&wgpu::Buffer>, contacts: Option<&wgpu::TextureView>) -> wgpu::BindGroup {
        let gpu = self.gpu;
        let mut entries = vec![
            self.visibility.entry(),
            wgpu::BindGroupEntry { binding: 0, resource: frame.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&shadows.sun) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&gpu.shadow_sampler) },
            wgpu::BindGroupEntry { binding: 3, resource: self.lights.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&shadows.lamp_maps) },
            wgpu::BindGroupEntry { binding: 5, resource: self.lamp_matrices.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 6, resource: self.palette.as_entire_binding() },
            wgpu::BindGroupEntry { binding: super::area::TABLE_BINDING, resource: gpu.area_table.as_entire_binding() },
        ];
        entries.extend(sky_lighting(self.sky.bindings(FRAME_SKY, &gpu.sky_sampler)));
        let captures = shadows.captures.as_ref().map_or(&gpu.no_captures, |captures| &captures.view);
        entries.push(wgpu::BindGroupEntry { binding: CAPTURES_BINDING, resource: wgpu::BindingResource::TextureView(captures) });
        let depth;
        let layout = if let Some((color, auxiliary)) = behind {
            depth = shadows.depth_view.texture().create_view(&wgpu::TextureViewDescriptor {
                dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default()
            });
            let depths = contacts.unwrap_or(&depth);
            for (binding, view) in [(11, color), (12, depths), (13, auxiliary)] {
                entries.push(wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(view) });
            }
            if let Some(tree) = boundary {
                entries.push(wgpu::BindGroupEntry { binding: 18, resource: tree.as_entire_binding() });
                &gpu.layouts.volume
            } else {
                &gpu.layouts.transmission
            }
        } else if let (Some(tree), Some(rays)) = (boundary, contacts) {
            entries.push(wgpu::BindGroupEntry { binding: 18, resource: tree.as_entire_binding() });
            entries.push(wgpu::BindGroupEntry { binding: 20, resource: wgpu::BindingResource::TextureView(rays) });
            &gpu.layouts.contact
        } else {
            entries.push(wgpu::BindGroupEntry { binding: AMBIENT_BINDING, resource: wgpu::BindingResource::TextureView(volume.unwrap_or(&shadows.occlusion)) });
            &gpu.layouts.frame
        };
        gpu.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("frame"), layout, entries: &entries })
    }

    /// Back to front along the view axis. The eye would subtract the same depth from
    /// every center. Keep the main view's order on ties and reuse its buffer when possible.
    pub(super) fn ordered_clears(&self, forward: [f32; 3]) -> Option<Instances> {
        if self.clear_rows.len() < 2 {
            return None;
        }
        let [x, y, z] = forward.map(f64::from);
        let mut order: Vec<_> = self.clear_rows.iter().copied().zip(&self.world.clear_centers)
            .map(|(row, [a, b, c])| (row, a * x + b * y + c * z))
            .collect();
        if order.is_sorted_by(|a, b| a.1 >= b.1) {
            return None;
        }
        order.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        let rows = order.into_iter().map(|(row, _)| (row, None)).collect();
        Some(Instances::from_rows(self.gpu, rows, true))
    }

    pub(super) fn camera(&self, frame: &FrameUniform, targets: &Targets, camera: &crate::world::CameraPass) -> View {
        let mut view = self.view(frame, targets);
        view.mirrored = camera.mirrored;
        view.excluded.clone_from(&camera.exclude);
        view.readers.clone_from(&camera.readers);
        view.bit = camera.views;
        view.clears = self.ordered_clears(frame.forward);
        view
    }

    /// The texture numbered `texture`: the stage's, then the frame's own, or white for -1.
    fn material(&self, texture: i32) -> Result<&Material> {
        let statics = self.materials.len() as i32;
        if texture < 0 {
            return Ok(&self.gpu.white);
        }
        if texture < statics {
            return self.materials.get(texture as usize).ok_or_else(|| failure(format!("no texture {texture}")));
        }
        self.frame_materials.get((texture - statics) as usize).ok_or_else(|| failure(format!("no frame texture {texture}")))
    }

    /// Each batch of copies' indirect draws, for those with levels of detail, which their placing fills.
    fn mesh(&self, index: i32) -> Result<&Mesh> {
        let mesh = if index < 0 { self.extracted.get(!index as usize) } else { self.meshes.get(index as usize) };
        mesh.ok_or_else(|| failure(format!("no mesh {index}")))
    }

    pub(super) fn extract(&mut self, instances: &[Instance], columns: &crate::attributes::Columns, encoder: &mut wgpu::CommandEncoder) -> Result<()> {
        self.extracted = super::isosurface::extract(self.gpu, &self.world.isosurfaces, columns, self.meshes, encoder)?;
        // The compute pass has already counted copies at each detail level. Only the
        // index count changes now that this exposure's meshes have been sized.
        for (index, draws) in self.copy_draws.iter().enumerate() {
            let Some(draws) = draws else { continue };
            let batch = &self.world.copies[index];
            for (row, instance) in super::compute::templates(instances, index).enumerate() {
                if instance.mesh >= 0.0 { continue; }
                let count = self.mesh(instance.mesh as i32)?.count;
                for view in 0..batch.views() {
                    let draw = view * batch.rows + row as u32;
                    self.gpu.queue.write_buffer(draws, u64::from(draw) * 20, &count.to_le_bytes());
                }
            }
        }
        Ok(())
    }

    pub(super) fn copy_draws(&self) -> &[Option<wgpu::Buffer>] {
        &self.copy_draws
    }

    /// How `batch` is drawn through `view`, with several samples a pixel when `many`. It can be cut
    /// by the view's clip plane, its points' round cards, its shader, a morph's alpha, its mesh's or
    /// its picture's.
    pub(super) fn way(&self, view: &View, batch: &Batch, shader: Option<&super::program::Surface>, many: bool) -> Way {
        Way {
            many,
            double_sided: batch.double_sided,
            mirrored: batch.mirrored != view.mirrored,
            traces: self.traces,
            cuts: view.uniform.clip != [0.0; 4]
                || batch.points >= 0
                || shader.is_some_and(|shader| shader.cuts)
                || match self.mesh(batch.mesh).map_or(Cuts::Always, |mesh| mesh.cuts) {
                    Cuts::Never => false,
                    Cuts::ByPicture => batch.morphs || !self.material(batch.texture).is_ok_and(|picture| picture.opaque),
                    Cuts::Always => true,
                },
        }
    }

    /// Select a pipeline and bindings for every run, including switches back to plain materials.
    pub(super) fn draw<'p>(&'p self, pass: &mut wgpu::RenderPass<'_>, instances: &Instances, view: Option<&View>, pick: impl Fn(&Batch, Option<&'p super::program::Surface>) -> &'p wgpu::RenderPipeline) -> Result<()> {
        self.draw_batches(pass, instances, &instances.batches, view, pick)
    }

    pub(super) fn draw_batches<'b, 'p>(&'p self, pass: &mut wgpu::RenderPass<'_>, instances: &Instances, batches: impl IntoIterator<Item = &'b Batch>, view: Option<&View>, pick: impl Fn(&Batch, Option<&'p super::program::Surface>) -> &'p wgpu::RenderPipeline) -> Result<()> {
        self.draw_geometry(pass, instances, batches, view, Draw::Mesh, pick)
    }

    fn draw_geometry<'b, 'p>(&'p self, pass: &mut wgpu::RenderPass<'_>, instances: &Instances, batches: impl IntoIterator<Item = &'b Batch>, view: Option<&View>, draw: Draw, pick: impl Fn(&Batch, Option<&'p super::program::Surface>) -> &'p wgpu::RenderPipeline) -> Result<()> {
        let mut bound: Option<Option<usize>> = None;
        for batch in batches {
            if view.is_some_and(|v| !v.sees(batch)) {
                continue;
            }
            if !matches!(draw, Draw::Contact) && bound != Some(batch.copies) {
                let rows = match batch.copies {
                    Some(index) => self.copies.get(index).ok_or_else(|| failure(format!("no copies {index}")))?.slice(..),
                    None => instances.buffer.slice(..),
                };
                pass.set_vertex_buffer(1, rows);
                bound = Some(batch.copies);
            }
            let mesh = self.mesh(batch.mesh)?;
            let call = batch.shader.checked_sub(1).map(|i| self.calls.get(i).ok_or_else(|| failure("missing shader call"))).transpose()?;
            let surface = match call.map(|c| &c.program.pipeline) {
                Some(super::program::Pipeline::Surface(surface)) => Some(surface.as_ref()),
                Some(super::program::Pipeline::Post(..)) => return Err(failure("A post effect belongs on the world")),
                Some(super::program::Pipeline::Compute(_) | super::program::Pipeline::Simulation(_)) => return Err(failure("A compute program draws nothing: give its outputs to a cloud or a shader")),
                None => None,
            };
            if batch.transmits && surface.is_some_and(|s| s.transmission.is_none()) {
                return Err(failure("Too many shader textures for glass on this GPU. Remove inputs to leave three slots for the camera."));
            }
            pass.set_pipeline(pick(batch, surface));
            let paint = match call {
                Some(call) => &call.bindings,
                None => &self.material(batch.texture)?.group,
            };
            pass.set_bind_group(1, paint, &[]);
            let surface = if batch.points < 0 {
                &mesh.surface
            } else {
                self.clouds.iter().find(|(column, _)| *column == batch.points).map(|(_, group)| group).ok_or_else(|| failure(format!("no column of points {}", batch.points)))?
            };
            pass.set_bind_group(2, surface, &[]);
            pass.set_bind_group(3, &self.material(batch.normal_map)?.group, &[]);
            if matches!(draw, Draw::Contact) {
                pass.draw(0..3, 0..1);
                super::COUNTERS.draws.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                continue;
            }
            pass.set_vertex_buffer(0, mesh.vertices.slice(..));
            pass.set_index_buffer(mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
            match (batch.copies, batch.chosen) {

                (Some(index), Some((row, rows))) => {
                    // The view's run of this row's copies, as many as chose it: a shadow casts what
                    // the camera chose, as rows' levels do.
                    let views = self.world.copies.get(index).map_or(1, |copies| copies.views());
                    let view = view.map_or(0, |v| v.bit.trailing_zeros()).min(views - 1);
                    let draw_kind = draw;
                    let draw = u64::from(view * rows + row);
                    let row_bytes = (super::compute::COPY_ROW_FLOATS * 4) as u64;
                    let buffer = self.copies.get(index).ok_or_else(|| failure(format!("no copies {index}")))?;
                    let draws = self.copy_draws.get(index).and_then(Option::as_ref).ok_or_else(|| failure(format!("no draws for copies {index}")))?;
                    pass.set_vertex_buffer(1, buffer.slice(draw * u64::from(batch.count) * row_bytes..));
                    bound = None;
                    if matches!(draw_kind, Draw::Vertices) {
                        pass.draw(0..boundary::vertex_count(mesh), 0..batch.count);
                    } else {
                        pass.draw_indexed_indirect(draws, draw * 20);
                    }
                }
                _ if matches!(draw, Draw::Vertices) => pass.draw(0..boundary::vertex_count(mesh), batch.first..batch.first + batch.count),
                _ => pass.draw_indexed(0..mesh.count, 0, batch.first..batch.first + batch.count),
            }
            super::COUNTERS.draws.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        }
        Ok(())
    }
}
