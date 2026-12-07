//! corte's GPU renderer, through wgpu: worlds of meshes for `Space`, and shaders for `Pixels.shader` (`shader.rs`).
//!
//! TypeScript builds the meshes and places the things; this draws them. Meshes and textures
//! are uploaded once, a stage at a time. Each frame comes as settings in JSON (the camera, the
//! sun and the lights, the sky, fog, occlusion, focus, bloom, outlines, rays), a flat list of
//! instances, one row of floats a thing, and the joints of the things that have skins. It goes
//! back as straight RGBA. Several worlds in one call are exposures, averaged. Textures that change
//! every frame, such as a screen showing a scene, come with the call.

use std::sync::{Arc, Condvar, Mutex, OnceLock, RwLock};

use napi::bindgen_prelude::{AsyncTask, Error, Float32Array, Result, Uint32Array, Uint8Array};
use napi::{Env, Task};
use napi_derive::napi;
use serde::Deserialize;
use wgpu::util::DeviceExt;

mod shader;
mod sky;
mod tangents;
mod text;

const COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
const NORMAL: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
const DEPTH_VIEW: wgpu::TextureFormat = wgpu::TextureFormat::R32Float;
const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
const SINGLE: wgpu::TextureFormat = wgpu::TextureFormat::R16Float;
pub(crate) const OUT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
const SPOT_SIZE: u32 = 2048;
/// Where the sky's four bindings start in the frame's group, after the frame's own.
const FRAME_SKY: u32 = 7;
/// Samples a pixel where a world asks for smooth edges: each pixel is lit once, and its edges are
/// covered by four samples, as wgpu draws on every GPU.
const MSAA: u32 = 4;

/// Floats a vertex: position, normal, texture coordinates, color, a pad, joints, weights, and its
/// tangent: the way its texture's `u` grows, and in `w` which side its `v` goes.
const VERTEX_FLOATS: usize = 24;
/// Floats an instance row: mesh, texture, flags, normal map, then what the GPU reads.
const INSTANCE_FLOATS: usize = 40;
const INSTANCE_HEADER: usize = 4;
const CASTS_SHADOW: u32 = 1;
const MIRRORED: u32 = 2;
const CLEAR: u32 = 4;

pub(crate) fn failure(message: impl std::fmt::Display) -> Error {
    Error::from_reason(message.to_string())
}

// What a frame says, in JSON.

type Vec3 = [f32; 3];
type Matrix = [f32; 16];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct World {
    antialias: bool,
    view_proj: Matrix,
    view: Matrix,
    eye: Vec3,
    right: Vec3,
    up: Vec3,
    forward: Vec3,
    /// How view space projects: x scale, y scale, and 1 for perspective.
    projection: Vec3,
    light: Light,
    shadow: Option<Shadow>,
    lights: Vec<Lamp>,
    sky: Option<Sky>,
    picture: Option<PictureSky>,
    fog: Option<Fog>,
    occlusion: Option<Occlusion>,
    focus: Option<Focus>,
    background: Option<Vec3>,
    bloom: Option<Bloom>,
    outline: Option<Outline>,
    rays: Option<Rays>,
    /// The curve light goes through on its way to the picture: 0 none, 1 AgX, 2 Khronos PBR Neutral.
    tone: f32,
    /// Stops the light is brightened by before the curve: 1 doubles it.
    exposure: f32,
}

#[derive(Deserialize)]
struct Light {
    toward: Vec3,
    ambient: f32,
    sun: Vec3,
    sky: Vec3,
    ground: Vec3,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Shadow {
    view_proj: Matrix,
    texel: f32,
    radius: f32,
    size: u32,
    depth: f32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Lamp {
    spot: bool,
    position: Vec3,
    direction: Vec3,
    color: Vec3,
    range: f32,
    cos_outer: f32,
    cos_inner: f32,
    shadow: Option<Matrix>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Sky {
    zenith: Vec3,
    horizon: Vec3,
    below: Vec3,
    sun_radius: f32,
    glow: f32,
    /// Drawn where nothing covers; otherwise it only lights things.
    shown: bool,
}

/// A sky from one of the stage's pictures.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PictureSky {
    /// Which of the stage's skies, in the order they were added.
    index: u32,
    /// How bright its light is: 1 as the picture holds it.
    strength: f32,
    /// Turns a direction of the world into one of the picture: three rows.
    turn: [f32; 9],
    /// The angle a pixel of the frame covers at its middle, in radians: the picture is drawn from
    /// the level whose texels are as wide, so it doesn't shimmer when it's drawn smaller.
    pixel: f32,
    /// How blurred it's drawn, from 0 to 1.
    blur: f32,
    shown: bool,
}

#[derive(Deserialize)]
struct Fog {
    color: Vec3,
    near: f32,
    far: f32,
    base: f32,
    falloff: f32,
}

#[derive(Deserialize)]
struct Occlusion {
    radius: f32,
    strength: f32,
}

#[derive(Deserialize)]
struct Focus {
    distance: f32,
    /// In pixels of the picture: the blur of what's infinitely far, and the widest any gets.
    blur: f32,
    widest: f32,
}

#[derive(Deserialize)]
struct Bloom {
    strength: f32,
    threshold: f32,
    /// In pixels of the picture.
    radius: f32,
}

#[derive(Deserialize)]
struct Outline {
    color: Vec3,
    width: f32,
    depth: f32,
    normal: f32,
}

#[derive(Deserialize)]
struct Rays {
    strength: f32,
    decay: f32,
    sun: [f32; 2],
    visible: bool,
}

// The frame's uniform, as the shaders read it.

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct FrameUniform {
    view_proj: Matrix,
    view: Matrix,
    sun_view_proj: Matrix,
    eye: [f32; 4],
    right: [f32; 4],
    up: [f32; 4],
    forward: [f32; 4],
    size: [f32; 4],
    projection: [f32; 4],
    toward: [f32; 4],
    sun: [f32; 4],
    sky: [f32; 4],
    ground: [f32; 4],
    shadow: [f32; 4],
    counts: [f32; 4],
    zenith: [f32; 4],
    horizon: [f32; 4],
    below: [f32; 4],
    background: [f32; 4],
    fog: [f32; 4],
    fog_range: [f32; 4],
    occlusion: [f32; 4],
    focus: [f32; 4],
    bloom: [f32; 4],
    outline: [f32; 4],
    outline_edges: [f32; 4],
    rays: [f32; 4],
    rays_on: [f32; 4],
    look: [f32; 4],
    picture: [f32; 4],
    picture_x: [f32; 4],
    picture_y: [f32; 4],
    picture_z: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct LampUniform {
    position: [f32; 4],
    direction: [f32; 4],
    color: [f32; 4],
    extra: [f32; 4],
}

fn four(v: Vec3, w: f32) -> [f32; 4] {
    [v[0], v[1], v[2], w]
}

// The GPU, made once a process, shared by every stage.

struct Passes {
    occlusion: wgpu::RenderPipeline,
    smooth: wgpu::RenderPipeline,
    /// By samples a pixel: one, then `MSAA`.
    composite: [wgpu::RenderPipeline; 2],
    pick_normal: wgpu::RenderPipeline,
    pick_depth: wgpu::RenderPipeline,
    /// Each sample composited apart, for clear things drawn over it with several samples.
    composite_samples: wgpu::RenderPipeline,
    outline: wgpu::RenderPipeline,
    rays: wgpu::RenderPipeline,
    tiles: wgpu::RenderPipeline,
    dilate: wgpu::RenderPipeline,
    focus: wgpu::RenderPipeline,
    bright: wgpu::RenderPipeline,
    across: wgpu::RenderPipeline,
    down: wgpu::RenderPipeline,
    resolve: wgpu::RenderPipeline,
    straight: wgpu::RenderPipeline,
}

pub(crate) struct Gpu {
    pub(crate) device: wgpu::Device,
    pub(crate) queue: wgpu::Queue,
    adapter: String,
    frame_layout: wgpu::BindGroupLayout,
    cast_layout: wgpu::BindGroupLayout,
    material_layout: wgpu::BindGroupLayout,
    /// A sky from a picture: its reflected levels, the picture, how they're sampled, and its light
    /// from everywhere as harmonics.
    sky_layout: wgpu::BindGroupLayout,
    sky_sampler: wgpu::Sampler,
    /// What a world without a picture sky binds there.
    no_sky: SkyResources,
    /// Post layouts by how many textures they read.
    post_layouts: Vec<wgpu::BindGroupLayout>,
    /// The layouts of the passes that read samples: the composites', and the pick's.
    composite_many_layout: wgpu::BindGroupLayout,
    composite_samples_layout: wgpu::BindGroupLayout,
    pick_layout: wgpu::BindGroupLayout,
    /// Scene pipelines, solid and clear: by samples a pixel (one, then `MSAA`), culled or not, by
    /// winding (counterclockwise, then mirrored).
    solid: [[[wgpu::RenderPipeline; 2]; 2]; 2],
    clear: [[[wgpu::RenderPipeline; 2]; 2]; 2],
    shadow: wgpu::RenderPipeline,
    passes: Passes,
    smooth_sampler: wgpu::Sampler,
    pixelated_sampler: wgpu::Sampler,
    shadow_sampler: wgpu::Sampler,
    white: wgpu::BindGroup,
    /// The sets of targets frames draw on, each frame on one of its own, so one frame's textures go
    /// up and another's pixels come back while the GPU draws a third.
    targets: Pool,
}

/// Frames on the GPU at once. More only queue there: each waits longer, and a set of targets is
/// a hundred megabytes at 1080p with four samples a pixel.
const FRAMES_IN_FLIGHT: usize = 3;

/// The sets of targets: those no frame is drawing on, and how many there are in all.
struct Pool {
    state: Mutex<(Vec<Targets>, usize)>,
    freed: Condvar,
}

impl Pool {
    fn new() -> Self {
        Self { state: Mutex::new((Vec::new(), 0)), freed: Condvar::new() }
    }

    /// A set of this size: a free one, a new one while there are fewer than `FRAMES_IN_FLIGHT`, or
    /// the next one freed. A free set of another size makes room for one of this size.
    fn take(&self, device: &wgpu::Device, size: Size) -> Result<Targets> {
        let unusable = || failure("the GPU's targets are unusable after a panic");
        let mut state = self.state.lock().map_err(|_| unusable())?;
        loop {
            let (free, count) = &mut *state;
            if let Some(index) = free.iter().position(|targets| targets.size == size) {
                return Ok(free.swap_remove(index));
            }
            if *count < FRAMES_IN_FLIGHT || !free.is_empty() {
                if *count >= FRAMES_IN_FLIGHT {
                    free.remove(0);
                } else {
                    *count += 1;
                }
                drop(state);
                return Ok(Targets::new(device, size));
            }
            state = self.freed.wait(state).map_err(|_| unusable())?;
        }
    }

    /// Gives a set back for the next frame; a set that held a frame that failed is let go.
    fn give(&self, targets: Option<Targets>) {
        if let Ok(mut state) = self.state.lock() {
            match targets {
                Some(targets) => state.0.push(targets),
                None => state.1 -= 1,
            }
        }
        self.freed.notify_one();
    }
}

static GPU: OnceLock<std::result::Result<Gpu, String>> = OnceLock::new();

pub(crate) fn gpu() -> Result<&'static Gpu> {
    GPU.get_or_init(|| pollster::block_on(Gpu::new())).as_ref().map_err(failure)
}

fn entry(binding: u32, visibility: wgpu::ShaderStages, ty: wgpu::BindingType) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry { binding, visibility, ty, count: None }
}

fn uniform_entry(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    entry(binding, visibility, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None })
}

fn storage_entry(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    entry(binding, visibility, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None })
}

fn texture_entry(binding: u32, sample_type: wgpu::TextureSampleType, view_dimension: wgpu::TextureViewDimension) -> wgpu::BindGroupLayoutEntry {
    entry(binding, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Texture { sample_type, view_dimension, multisampled: false })
}

fn post_layout(device: &wgpu::Device, textures: u32) -> wgpu::BindGroupLayout {
    sampled_layout(device, &vec![false; textures as usize])
}

/// A post layout whose textures are read whole, or sample by sample where `multisampled`.
fn sampled_layout(device: &wgpu::Device, multisampled: &[bool]) -> wgpu::BindGroupLayout {
    let mut entries = vec![uniform_entry(0, wgpu::ShaderStages::FRAGMENT)];
    for (index, multisampled) in multisampled.iter().enumerate() {
        entries.push(entry(
            index as u32 + 1,
            wgpu::ShaderStages::FRAGMENT,
            wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: false },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: *multisampled,
            },
        ));
    }
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("post"), entries: &entries })
}

impl Gpu {
    async fn new() -> std::result::Result<Self, String> {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions { power_preference: wgpu::PowerPreference::HighPerformance, ..Default::default() })
            .await
            .map_err(|error| {
                format!("No GPU to draw 3D on ({error}). On Linux without one, a Vulkan driver such as Mesa's lavapipe draws on the CPU.")
            })?;
        let info = adapter.get_info();
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                label: Some("corte space"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits { max_texture_dimension_2d: 8192, ..wgpu::Limits::default() }.using_resolution(adapter.limits()),
                ..Default::default()
            })
            .await
            .map_err(|error| format!("The GPU {} won't draw: {error}", info.name))?;
        // Errors outside a frame's scope are reported, not fatal: a frame's own fail it.
        device.on_uncaptured_error(Arc::new(|error| eprintln!("corte space: {error}")));

        let both = wgpu::ShaderStages::VERTEX_FRAGMENT;
        let fragment = wgpu::ShaderStages::FRAGMENT;
        // A sky's reflected levels, its picture, how they're sampled, and its harmonics, from `first` on.
        let filtered = wgpu::TextureSampleType::Float { filterable: true };
        let sky_entries = |first: u32| {
            [
                texture_entry(first, filtered, wgpu::TextureViewDimension::D2),
                texture_entry(first + 1, filtered, wgpu::TextureViewDimension::D2),
                entry(first + 2, fragment, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
                uniform_entry(first + 3, fragment),
            ]
        };
        let mut frame_entries = vec![
            uniform_entry(0, both),
            texture_entry(1, wgpu::TextureSampleType::Depth, wgpu::TextureViewDimension::D2),
            entry(2, fragment, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison)),
            storage_entry(3, fragment),
            texture_entry(4, wgpu::TextureSampleType::Depth, wgpu::TextureViewDimension::D2Array),
            storage_entry(5, fragment),
            storage_entry(6, wgpu::ShaderStages::VERTEX),
        ];
        frame_entries.extend(sky_entries(FRAME_SKY));
        let frame_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("frame"), entries: &frame_entries });
        let cast_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("cast"),
            entries: &[uniform_entry(0, wgpu::ShaderStages::VERTEX), storage_entry(1, wgpu::ShaderStages::VERTEX)],
        });
        let material_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("material"),
            entries: &[
                texture_entry(0, wgpu::TextureSampleType::Float { filterable: true }, wgpu::TextureViewDimension::D2),
                entry(1, fragment, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
            ],
        });
        let sky_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("sky"), entries: &sky_entries(0) });
        let post_layouts = (0..=4).map(|textures| post_layout(&device, textures)).collect::<Vec<_>>();
        let composite_many_layout = sampled_layout(&device, &[true, true, true, false]);
        let composite_samples_layout = sampled_layout(&device, &[true, true, true, false, false, false]);
        let pick_layout = sampled_layout(&device, &[true, true]);

        // The sky's bindings, where each pipeline has room for them: after the frame's own in the
        // scene, in a group of their own after a composite's textures. Passes that never read the
        // sky leave them unbound.
        let common_at = |group: u32, first: u32| {
            let mut sky = include_str!("sky.wgsl").replace("SKY_GROUP", &group.to_string());
            for index in 0..4 {
                sky = sky.replace(&format!("SKY_BINDING_{index}"), &(first + index).to_string());
            }
            format!("{}\n{sky}", include_str!("common.wgsl"))
        };
        let skin = include_str!("skin.wgsl");
        let scene_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("scene"),
            source: wgpu::ShaderSource::Wgsl(format!("{}\n{skin}\n{}", common_at(0, FRAME_SKY), include_str!("scene.wgsl")).into()),
        });
        let shadow_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("shadow"),
            source: wgpu::ShaderSource::Wgsl(format!("{skin}\n{}", include_str!("shadow.wgsl")).into()),
        });
        let vertex_attributes = [
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 0, shader_location: 0 },
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 12, shader_location: 1 },
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x2, offset: 24, shader_location: 2 },
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 32, shader_location: 3 },
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x4, offset: 48, shader_location: 4 },
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x4, offset: 64, shader_location: 5 },
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x4, offset: 80, shader_location: 15 },
        ];
        let instance_attributes = wgpu::vertex_attr_array![
            6 => Float32x4, 7 => Float32x4, 8 => Float32x4, 9 => Float32x4, 10 => Float32x4,
            11 => Float32x4, 12 => Float32x4, 13 => Float32x4, 14 => Float32x4
        ];
        let buffers = [
            Some(wgpu::VertexBufferLayout {
                array_stride: (VERTEX_FLOATS * 4) as u64,
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: &vertex_attributes,
            }),
            Some(wgpu::VertexBufferLayout {
                array_stride: ((INSTANCE_FLOATS - INSTANCE_HEADER) * 4) as u64,
                step_mode: wgpu::VertexStepMode::Instance,
                attributes: &instance_attributes,
            }),
        ];
        let scene_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("scene"),
            // The thing's picture, its mesh's finish (roughness and metalness pixel by pixel), and
            // the normal map that tilts its normals pixel by pixel.
            bind_group_layouts: &[Some(&frame_layout), Some(&material_layout), Some(&material_layout), Some(&material_layout)],
            immediate_size: 0,
        });
        let premultiplied = wgpu::BlendState {
            color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha, operation: wgpu::BlendOperation::Add },
            alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha, operation: wgpu::BlendOperation::Add },
        };
        let scene_pipeline = |clear: bool, cull: bool, front_face: wgpu::FrontFace, samples: u32| {
            let solid_targets = [Some(COLOR.into()), Some(NORMAL.into()), Some(DEPTH_VIEW.into())];
            let clear_targets = [Some(wgpu::ColorTargetState { format: COLOR, blend: Some(premultiplied), write_mask: wgpu::ColorWrites::ALL })];
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(if clear { "clear" } else { "solid" }),
                layout: Some(&scene_layout),
                vertex: wgpu::VertexState { module: &scene_module, entry_point: Some("vs_scene"), compilation_options: Default::default(), buffers: &buffers },
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleList,
                    front_face,
                    cull_mode: cull.then_some(wgpu::Face::Back),
                    ..Default::default()
                },
                // Depth reversed: near is 1, far 0, for precision all the way out.
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: DEPTH,
                    depth_write_enabled: Some(!clear),
                    depth_compare: Some(wgpu::CompareFunction::Greater),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                // A cutout covers the samples its alpha does, when there are several.
                multisample: wgpu::MultisampleState { count: samples, mask: !0, alpha_to_coverage_enabled: !clear && samples > 1 },
                fragment: Some(wgpu::FragmentState {
                    module: &scene_module,
                    entry_point: Some(match (clear, samples > 1) {
                        (true, _) => "fs_clear",
                        (false, false) => "fs_scene",
                        (false, true) => "fs_scene_covered",
                    }),
                    compilation_options: Default::default(),
                    targets: if clear { &clear_targets } else { &solid_targets },
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        let set = |clear: bool| {
            [1, MSAA].map(|samples| {
                [
                    [scene_pipeline(clear, true, wgpu::FrontFace::Ccw, samples), scene_pipeline(clear, true, wgpu::FrontFace::Cw, samples)],
                    [scene_pipeline(clear, false, wgpu::FrontFace::Ccw, samples), scene_pipeline(clear, false, wgpu::FrontFace::Cw, samples)],
                ]
            })
        };
        let solid = set(false);
        let clear = set(true);
        let shadow_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("shadow"),
            // The finish and the normal map go unread, but are bound all the same, as the scene binds them.
            bind_group_layouts: &[Some(&cast_layout), Some(&material_layout), Some(&material_layout), Some(&material_layout)],
            immediate_size: 0,
        });
        let shadow = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("shadow"),
            layout: Some(&shadow_layout),
            vertex: wgpu::VertexState { module: &shadow_module, entry_point: Some("vs_shadow"), compilation_options: Default::default(), buffers: &buffers },
            primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleList, cull_mode: None, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState { module: &shadow_module, entry_point: Some("fs_shadow"), compilation_options: Default::default(), targets: &[] }),
            multiview_mask: None,
            cache: None,
        });

        let prelude = include_str!("post/prelude.wgsl");
        let common = common_at(1, 0);
        // A composite draws the sky where nothing covers: it binds the sky after its textures.
        let post_pipeline = |name: &str, source: &str, entry_point: &str, textures: &wgpu::BindGroupLayout, format: wgpu::TextureFormat, blend: Option<wgpu::BlendState>, samples: u32, sky: bool| {
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(name),
                source: wgpu::ShaderSource::Wgsl(format!("{common}\n{prelude}\n{source}").into()),
            });
            let groups = [Some(textures), Some(&sky_layout)];
            let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some(name),
                bind_group_layouts: if sky { &groups } else { &groups[..1] },
                immediate_size: 0,
            });
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(name),
                layout: Some(&layout),
                vertex: wgpu::VertexState { module: &module, entry_point: Some("vs_full"), compilation_options: Default::default(), buffers: &[] },
                primitive: Default::default(),
                depth_stencil: None,
                multisample: wgpu::MultisampleState { count: samples, ..Default::default() },
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some(entry_point),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState { format, blend, write_mask: wgpu::ColorWrites::ALL })],
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        let post_pass = |name: &str, source: &str, entry_point: &str, textures: usize, format: wgpu::TextureFormat, blend: Option<wgpu::BlendState>| {
            post_pipeline(name, source, entry_point, &post_layouts[textures], format, blend, 1, false)
        };
        let add = wgpu::BlendState {
            color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
            alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
        };
        let blur = include_str!("post/blur.wgsl");
        let composited = include_str!("post/composite.wgsl");
        let composite_one = &format!("{composited}\n{}", include_str!("post/composite_one.wgsl"));
        let composite_many = &format!("{composited}\n{}", include_str!("post/composite_many.wgsl"));
        let outline_edge = include_str!("post/outline_edge.wgsl");
        let composite_samples = &format!("{composited}\n{outline_edge}\n{}", include_str!("post/composite_samples.wgsl"));
        let pick = include_str!("post/pick.wgsl");
        let passes = Passes {
            occlusion: post_pass("occlusion", include_str!("post/occlusion.wgsl"), "fs_occlusion", 2, SINGLE, None),
            smooth: post_pass("smooth", include_str!("post/smooth.wgsl"), "fs_smooth", 3, SINGLE, None),
            composite: [
                post_pipeline("composite", composite_one, "fs_composite", &post_layouts[4], COLOR, None, 1, true),
                post_pipeline("composite", composite_many, "fs_composite", &composite_many_layout, COLOR, None, 1, true),
            ],
            pick_normal: post_pipeline("pick normal", pick, "fs_pick_normal", &pick_layout, NORMAL, None, 1, false),
            pick_depth: post_pipeline("pick depth", pick, "fs_pick_depth", &pick_layout, DEPTH_VIEW, None, 1, false),
            composite_samples: post_pipeline("composite samples", composite_samples, "fs_composite_sample", &composite_samples_layout, COLOR, None, MSAA, true),
            outline: post_pass("outline", &format!("{outline_edge}\n{}", include_str!("post/outline.wgsl")), "fs_outline", 3, COLOR, None),
            rays: post_pass("rays", include_str!("post/rays.wgsl"), "fs_rays", 2, COLOR, None),
            tiles: post_pass("tiles", include_str!("post/tiles.wgsl"), "fs_tiles", 2, SINGLE, None),
            dilate: post_pass("dilate", include_str!("post/dilate.wgsl"), "fs_dilate", 1, SINGLE, None),
            focus: post_pass("focus", include_str!("post/focus.wgsl"), "fs_focus", 4, COLOR, None),
            bright: post_pass("bright", include_str!("post/bright.wgsl"), "fs_bright", 1, COLOR, None),
            across: post_pass("across", blur, "fs_across", 1, COLOR, None),
            down: post_pass("down", blur, "fs_down", 1, COLOR, None),
            resolve: post_pass("resolve", include_str!("post/resolve.wgsl"), "fs_resolve", 2, COLOR, Some(add)),
            straight: post_pass("straight", include_str!("post/straight.wgsl"), "fs_straight", 1, OUT, None),
        };

        let sampler = |mag: wgpu::FilterMode, anisotropy: u16| {
            device.create_sampler(&wgpu::SamplerDescriptor {
                label: Some("material"),
                address_mode_u: wgpu::AddressMode::Repeat,
                address_mode_v: wgpu::AddressMode::Repeat,
                address_mode_w: wgpu::AddressMode::Repeat,
                mag_filter: mag,
                min_filter: wgpu::FilterMode::Linear,
                mipmap_filter: wgpu::MipmapFilterMode::Linear,
                anisotropy_clamp: anisotropy,
                ..Default::default()
            })
        };
        let smooth_sampler = sampler(wgpu::FilterMode::Linear, 8);
        let pixelated_sampler = sampler(wgpu::FilterMode::Nearest, 1);
        let shadow_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("shadow"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            compare: Some(wgpu::CompareFunction::LessEqual),
            ..Default::default()
        });
        let white_view = upload_texture(&device, &queue, 1, 1, &[255, 255, 255, 255], Holds::Data);
        let white = material(&device, &material_layout, &white_view, &smooth_sampler);
        // Round the horizon the picture goes on; at the poles it holds.
        let sky_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("sky"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });
        let dark = || [sky::Picture { width: 1, height: 1, rgb: vec![[0.0; 3]] }];
        let no_sky = SkyResources::new(&device, &queue, &sky_layout, &sky_sampler, &dark(), &dark(), &[[0.0; 4]; 9]);
        Ok(Self {
            adapter: format!("{} ({:?})", info.name, info.backend),
            device,
            queue,
            frame_layout,
            cast_layout,
            material_layout,
            sky_layout,
            sky_sampler,
            no_sky,
            post_layouts,
            composite_many_layout,
            composite_samples_layout,
            pick_layout,
            solid,
            clear,
            shadow,
            passes,
            smooth_sampler,
            pixelated_sampler,
            shadow_sampler,
            white,
            targets: Pool::new(),
        })
    }
}

/// What a texture holds: colors, encoded as sRGB and decoded when sampled, or numbers, as a
/// finish's roughness and metalness, read as they are.
#[derive(Clone, Copy, PartialEq)]
enum Holds {
    Color,
    Data,
}

/// An sRGB-encoded byte as linear light.
fn decode_srgb(byte: u8) -> f32 {
    let c = f32::from(byte) / 255.0;
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}

/// Linear light as an sRGB-encoded byte.
fn encode_srgb(linear: f32) -> u8 {
    let c = linear.clamp(0.0, 1.0);
    let encoded = if c <= 0.003_130_8 { c * 12.92 } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 };
    (encoded * 255.0).round() as u8
}

/// A texture with its mipmaps, each level the box-filtered half of the one before: colors averaged
/// as light, in linear, and their alpha and numbers as they are.
fn upload_texture(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32, rgba: &[u8], holds: Holds) -> wgpu::TextureView {
    let levels = 32 - width.max(height).leading_zeros();
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("texture"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: levels,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: if holds == Holds::Color { wgpu::TextureFormat::Rgba8UnormSrgb } else { wgpu::TextureFormat::Rgba8Unorm },
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let decoded: [f32; 256] = std::array::from_fn(|byte| decode_srgb(byte as u8));
    let (mut w, mut h) = (width, height);
    let mut level = rgba.to_vec();
    for mip in 0..levels {
        queue.write_texture(
            wgpu::TexelCopyTextureInfo { texture: &texture, mip_level: mip, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            &level,
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(4 * w), rows_per_image: Some(h) },
            wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        );
        if mip + 1 == levels {
            break;
        }
        let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
        let mut next = vec![0u8; (nw * nh * 4) as usize];
        for y in 0..nh {
            for x in 0..nw {
                for channel in 0..4 {
                    let texels = [(0, 0), (1, 0), (0, 1), (1, 1)].map(|(dx, dy)| {
                        let (sx, sy) = ((x * 2 + dx).min(w - 1), (y * 2 + dy).min(h - 1));
                        level[((sy * w + sx) * 4 + channel) as usize]
                    });
                    next[((y * nw + x) * 4 + channel) as usize] = if holds == Holds::Color && channel < 3 {
                        encode_srgb(texels.iter().map(|&byte| decoded[usize::from(byte)]).sum::<f32>() / 4.0)
                    } else {
                        (texels.iter().map(|&byte| u32::from(byte)).sum::<u32>() / 4) as u8
                    };
                }
            }
        }
        level = next;
        (w, h) = (nw, nh);
    }
    texture.create_view(&Default::default())
}

/// Half-float levels of a picture, widest first, as one texture.
fn upload_levels(device: &wgpu::Device, queue: &wgpu::Queue, label: &str, levels: &[sky::Picture]) -> wgpu::TextureView {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width: levels[0].width as u32, height: levels[0].height as u32, depth_or_array_layers: 1 },
        mip_level_count: levels.len() as u32,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    for (mip, level) in levels.iter().enumerate() {
        let (w, h) = (level.width as u32, level.height as u32);
        queue.write_texture(
            wgpu::TexelCopyTextureInfo { texture: &texture, mip_level: mip as u32, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            bytemuck::cast_slice(&sky::halves(level)),
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(8 * w), rows_per_image: Some(h) },
            wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        );
    }
    texture.create_view(&Default::default())
}

/// A sky on the GPU: its reflected levels, the picture drawn where nothing covers, and its light
/// from everywhere, bound in the frame's group for the scene and in a group of their own for a
/// composite.
struct SkyResources {
    reflected: wgpu::TextureView,
    picture: wgpu::TextureView,
    harmonics: wgpu::Buffer,
    group: wgpu::BindGroup,
}

impl SkyResources {
    fn new(gpu_device: &wgpu::Device, queue: &wgpu::Queue, layout: &wgpu::BindGroupLayout, sampler: &wgpu::Sampler, reflected: &[sky::Picture], picture: &[sky::Picture], harmonics: &[[f32; 4]; 9]) -> Self {
        let reflected = upload_levels(gpu_device, queue, "sky reflected", reflected);
        let picture = upload_levels(gpu_device, queue, "sky picture", picture);
        let harmonics = gpu_device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("sky light"),
            contents: bytemuck::cast_slice(harmonics),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let group = gpu_device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("sky"),
            layout,
            entries: &sky_bindings(0, &reflected, &picture, sampler, &harmonics),
        });
        Self { reflected, picture, harmonics, group }
    }

    /// Its bindings from `first` on.
    fn bindings<'a>(&'a self, first: u32, sampler: &'a wgpu::Sampler) -> [wgpu::BindGroupEntry<'a>; 4] {
        sky_bindings(first, &self.reflected, &self.picture, sampler, &self.harmonics)
    }
}

fn sky_bindings<'a>(first: u32, reflected: &'a wgpu::TextureView, picture: &'a wgpu::TextureView, sampler: &'a wgpu::Sampler, harmonics: &'a wgpu::Buffer) -> [wgpu::BindGroupEntry<'a>; 4] {
    [
        wgpu::BindGroupEntry { binding: first, resource: wgpu::BindingResource::TextureView(reflected) },
        wgpu::BindGroupEntry { binding: first + 1, resource: wgpu::BindingResource::TextureView(picture) },
        wgpu::BindGroupEntry { binding: first + 2, resource: wgpu::BindingResource::Sampler(sampler) },
        wgpu::BindGroupEntry { binding: first + 3, resource: harmonics.as_entire_binding() },
    ]
}

fn material(device: &wgpu::Device, layout: &wgpu::BindGroupLayout, view: &wgpu::TextureView, sampler: &wgpu::Sampler) -> wgpu::BindGroup {
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("material"),
        layout,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(view) },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(sampler) },
        ],
    })
}

// What a frame draws into, made for its size and kept for the next frame of that size.

#[derive(PartialEq, Clone, Copy)]
struct Size {
    width: u32,
    height: u32,
    samples: u32,
    shadow: u32,
    spots: u32,
}

struct Targets {
    size: Size,
    /// What the solid things draw: their color, normals and depths, with `size.samples` samples a
    /// pixel, and the depth they're tested against.
    color: wgpu::TextureView,
    drawn_normal: wgpu::TextureView,
    drawn_depth: wgpu::TextureView,
    depth: wgpu::TextureView,
    /// A normal and a depth a pixel, for the passes that read their neighbours: those drawn, or
    /// picked from the samples where there are several.
    normal: wgpu::TextureView,
    depth_view: wgpu::TextureView,
    /// Where clear things are drawn over the image with several samples a pixel.
    clear: Option<wgpu::TextureView>,
    occlusion_raw: wgpu::TextureView,
    occlusion: wgpu::TextureView,
    /// Two images the passes after the composite take turns drawing from and into.
    images: [wgpu::TextureView; 2],
    tiles: wgpu::TextureView,
    reach: wgpu::TextureView,
    glow: [wgpu::TextureView; 2],
    picture: wgpu::TextureView,
    out: wgpu::Texture,
    out_view: wgpu::TextureView,
    sun: wgpu::TextureView,
    spots: wgpu::TextureView,
    spot_layers: Vec<wgpu::TextureView>,
    readback: wgpu::Buffer,
    row: u32,
}

impl Targets {
    fn new(device: &wgpu::Device, size: Size) -> Self {
        let (w, h) = (size.width, size.height);
        let sampled = |label: &str, format: wgpu::TextureFormat, usage: wgpu::TextureUsages| {
            device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: size.samples,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage,
                view_formats: &[],
            })
        };
        let target = |label: &str, width: u32, height: u32, layers: u32, format: wgpu::TextureFormat, usage: wgpu::TextureUsages| {
            device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: layers },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage,
                view_formats: &[],
            })
        };
        let drawn = wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING;
        let view = |texture: wgpu::Texture| texture.create_view(&Default::default());
        let (tiles_w, tiles_h) = (w.div_ceil(16), h.div_ceil(16));
        let (glow_w, glow_h) = (w.div_ceil(4), h.div_ceil(4));
        let out = target("out", size.width, size.height, 1, OUT, wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC);
        let row = (size.width * 4).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        // An array texture of one layer is read as a plain one: always keep two.
        let spot_count = size.spots.max(2);
        let spot_size = if size.spots == 0 { 1 } else { SPOT_SIZE };
        let spots = target("spots", spot_size, spot_size, spot_count, DEPTH, drawn);
        let spot_layers = (0..spot_count)
            .map(|layer| {
                spots.create_view(&wgpu::TextureViewDescriptor {
                    dimension: Some(wgpu::TextureViewDimension::D2),
                    base_array_layer: layer,
                    array_layer_count: Some(1),
                    ..Default::default()
                })
            })
            .collect();
        let many = size.samples > 1;
        let drawn_normal = view(sampled("normal samples", NORMAL, drawn));
        let drawn_depth = view(sampled("depth samples", DEPTH_VIEW, drawn));
        let (normal, depth_view) = if many {
            (view(target("normal", w, h, 1, NORMAL, drawn)), view(target("depth view", w, h, 1, DEPTH_VIEW, drawn)))
        } else {
            (drawn_normal.clone(), drawn_depth.clone())
        };
        Self {
            size,
            color: view(sampled("color", COLOR, drawn)),
            drawn_normal,
            drawn_depth,
            depth: view(sampled("depth", DEPTH, wgpu::TextureUsages::RENDER_ATTACHMENT)),
            normal,
            depth_view,
            clear: many.then(|| view(sampled("clear samples", COLOR, wgpu::TextureUsages::RENDER_ATTACHMENT))),
            occlusion_raw: view(target("occlusion raw", w, h, 1, SINGLE, drawn)),
            occlusion: view(target("occlusion", w, h, 1, SINGLE, drawn)),
            images: [view(target("image a", w, h, 1, COLOR, drawn)), view(target("image b", w, h, 1, COLOR, drawn))],
            tiles: view(target("tiles", tiles_w, tiles_h, 1, SINGLE, drawn)),
            reach: view(target("reach", tiles_w, tiles_h, 1, SINGLE, drawn)),
            glow: [view(target("glow a", glow_w, glow_h, 1, COLOR, drawn)), view(target("glow b", glow_w, glow_h, 1, COLOR, drawn))],
            picture: view(target("picture", size.width, size.height, 1, COLOR, drawn)),
            out_view: out.create_view(&Default::default()),
            out,
            sun: view(target("sun", size.shadow, size.shadow, 1, DEPTH, drawn)),
            spots: spots.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default() }),
            spot_layers,
            readback: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("readback"),
                size: u64::from(row) * u64::from(size.height),
                usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }),
            row,
        }
    }
}

// A stage: the meshes and textures one source draws with.

struct Mesh {
    vertices: wgpu::Buffer,
    indices: wgpu::Buffer,
    count: u32,
    double_sided: bool,
    /// The texture its roughness (green) and metalness (blue) are read from, pixel by pixel, or -1.
    finish: i32,
}

struct Stage {
    meshes: RwLock<Vec<Mesh>>,
    materials: RwLock<Vec<wgpu::BindGroup>>,
    skies: RwLock<Vec<StagedSky>>,
}

/// A sky from a picture, on the GPU.
struct StagedSky {
    resources: SkyResources,
    /// How wide the picture it draws is, and how many levels it has.
    width: u32,
    levels: u32,
    /// How many reflected levels, a mirror's to chalk's.
    reflected: u32,
}

/// One run of things that share a mesh, a texture, a normal map and a way of being drawn.
struct Batch {
    mesh: usize,
    texture: i32,
    normal_map: i32,
    mirrored: bool,
    first: u32,
    count: u32,
}

/// Instances sorted into batches, or kept in order when `ordered`, and their rows as the GPU reads them.
fn batches(instances: &[f32], keep: impl Fn(u32) -> bool, ordered: bool) -> (Vec<Batch>, Vec<f32>) {
    let mut rows: Vec<&[f32]> = instances.chunks_exact(INSTANCE_FLOATS).filter(|row| keep(row[2] as u32)).collect();
    if !ordered {
        rows.sort_by(|a, b| {
            (a[0], a[1], a[3], a[2] as u32 & MIRRORED).partial_cmp(&(b[0], b[1], b[3], b[2] as u32 & MIRRORED)).unwrap_or(std::cmp::Ordering::Equal)
        });
    }
    let mut batches: Vec<Batch> = Vec::new();
    let mut data = Vec::with_capacity(rows.len() * (INSTANCE_FLOATS - INSTANCE_HEADER));
    for (index, row) in rows.iter().enumerate() {
        let (mesh, texture, normal_map, mirrored) = (row[0] as usize, row[1] as i32, row[3] as i32, row[2] as u32 & MIRRORED != 0);
        data.extend_from_slice(&row[INSTANCE_HEADER..]);
        match batches.last_mut() {
            Some(last) if last.mesh == mesh && last.texture == texture && last.normal_map == normal_map && last.mirrored == mirrored => last.count += 1,
            _ => batches.push(Batch { mesh, texture, normal_map, mirrored, first: index as u32, count: 1 }),
        }
    }
    (batches, data)
}

pub(crate) fn pass<'a>(encoder: &'a mut wgpu::CommandEncoder, label: &str, target: &'a wgpu::TextureView, load: wgpu::LoadOp<wgpu::Color>) -> wgpu::RenderPass<'a> {
    encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some(label),
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view: target,
            depth_slice: None,
            resolve_target: None,
            ops: wgpu::Operations { load, store: wgpu::StoreOp::Store },
        })],
        depth_stencil_attachment: None,
        timestamp_writes: None,
        occlusion_query_set: None,
        multiview_mask: None,
    })
}

fn depth_pass<'a>(encoder: &'a mut wgpu::CommandEncoder, label: &str, target: &'a wgpu::TextureView) -> wgpu::RenderPass<'a> {
    encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some(label),
        color_attachments: &[],
        depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
            view: target,
            depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }),
            stencil_ops: None,
        }),
        timestamp_writes: None,
        occlusion_query_set: None,
        multiview_mask: None,
    })
}

fn storage(device: &wgpu::Device, label: &str, contents: &[u8], least: usize) -> wgpu::Buffer {
    let mut bytes = contents.to_vec();
    if bytes.len() < least {
        bytes.resize(least, 0);
    }
    device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents: &bytes, usage: wgpu::BufferUsages::STORAGE })
}

/// One exposure: the world, its instances, and the joints of its skins.
struct Exposure {
    world: World,
    instances: Vec<f32>,
    palette: Vec<f32>,
}

impl Stage {
    /// Draws one world into the picture, added to it with the weight of one exposure of `exposures`.
    fn expose(&self, gpu: &'static Gpu, targets: &Targets, exposure: &Exposure, frame_materials: &[wgpu::BindGroup], first: bool, exposures: u32) -> Result<()> {
        let device = &gpu.device;
        let world = &exposure.world;
        let instances = &exposure.instances;
        let meshes = self.meshes.read().map_err(|_| failure("the meshes are unusable after a panic"))?;
        let materials = self.materials.read().map_err(|_| failure("the textures are unusable after a panic"))?;
        let size = targets.size;
        let many = usize::from(size.samples > 1);
        // Every pass after the solid things works in the picture's pixels.
        let samples = 1.0;
        let (w, h) = (size.width as f32, size.height as f32);
        let shadow = world.shadow.as_ref();
        let shadowed_spots: Vec<&Matrix> = world.lights.iter().filter_map(|lamp| lamp.shadow.as_ref()).collect();
        let mut spot_index = 0.0;
        let lamps: Vec<LampUniform> = world
            .lights
            .iter()
            .map(|lamp| {
                let layer = if lamp.shadow.is_some() {
                    spot_index += 1.0;
                    spot_index - 1.0
                } else {
                    -1.0
                };
                LampUniform {
                    position: four(lamp.position, if lamp.spot { 1.0 } else { 0.0 }),
                    direction: four(lamp.direction, lamp.cos_outer),
                    color: four(lamp.color, lamp.range),
                    extra: [lamp.cos_inner, layer, 0.0, 0.0],
                }
            })
            .collect();
        let sky = world.sky.as_ref();
        let skies = self.skies.read().map_err(|_| failure("the skies are unusable after a panic"))?;
        let picture = match world.picture.as_ref() {
            Some(picture) => {
                let staged = skies.get(picture.index as usize).ok_or_else(|| failure(format!("no sky {}", picture.index)))?;
                Some((picture, staged))
            }
            None => None,
        };
        let sky_resources = picture.map_or(&gpu.no_sky, |(_, staged)| &staged.resources);
        let sky_group = &sky_resources.group;
        // 0 no sky, the light's sky and ground colors instead; 1 a drawn sky; 2 one from a picture.
        let sky_kind = if picture.is_some() { 2.0 } else if sky.is_some() { 1.0 } else { 0.0 };
        let shown = picture.map_or(sky.is_some_and(|sky| sky.shown), |(picture, _)| picture.shown);
        let picture_values = picture.map_or([0.0; 4], |(picture, staged)| {
            // The level whose texels are as wide as the frame's pixels, so it doesn't shimmer.
            let texel = std::f32::consts::TAU / staged.width as f32;
            let level = (picture.pixel / texel).log2().clamp(0.0, (staged.levels - 1) as f32);
            [picture.strength, level, picture.blur, (staged.reflected - 1) as f32]
        });
        let turn = picture.map_or([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0], |(picture, _)| picture.turn);
        let frame = FrameUniform {
            view_proj: world.view_proj,
            view: world.view,
            sun_view_proj: shadow.map_or([0.0; 16], |shadow| shadow.view_proj),
            eye: four(world.eye, world.projection[2]),
            right: four(world.right, 0.0),
            up: four(world.up, 0.0),
            forward: four(world.forward, 0.0),
            size: [w, h, samples, 1.0 / exposures as f32],
            projection: four(world.projection, 0.0),
            toward: four(world.light.toward, world.light.ambient),
            sun: four(world.light.sun, if shadow.is_some() { 1.0 } else { 0.0 }),
            sky: four(world.light.sky, sky_kind),
            ground: four(world.light.ground, if shown { 1.0 } else { 0.0 }),
            shadow: shadow.map_or([0.0; 4], |shadow| [shadow.texel, shadow.radius, shadow.size as f32, shadow.depth]),
            counts: [lamps.len() as f32, shadowed_spots.len() as f32, 0.0, 0.0],
            zenith: sky.map_or([0.0; 4], |sky| four(sky.zenith, sky.sun_radius)),
            horizon: sky.map_or([0.0; 4], |sky| four(sky.horizon, sky.glow)),
            below: sky.map_or([0.0; 4], |sky| four(sky.below, 0.0)),
            background: world.background.map_or([0.0; 4], |color| four(color, 1.0)),
            fog: world.fog.as_ref().map_or([0.0; 4], |fog| four(fog.color, 1.0)),
            fog_range: world.fog.as_ref().map_or([0.0; 4], |fog| [fog.near, fog.far, fog.base, fog.falloff]),
            occlusion: world.occlusion.as_ref().map_or([0.0; 4], |o| [o.radius, o.strength, 1.0, 0.0]),
            focus: world.focus.as_ref().map_or([0.0; 4], |focus| [focus.distance, focus.blur * samples, focus.widest * samples, 1.0]),
            bloom: world.bloom.as_ref().map_or([0.0; 4], |bloom| [bloom.strength, bloom.threshold, bloom.radius * samples / 4.0, 1.0]),
            outline: world.outline.as_ref().map_or([0.0; 4], |outline| four(outline.color, outline.width * samples)),
            outline_edges: world.outline.as_ref().map_or([0.0; 4], |outline| [outline.depth, outline.normal, 0.0, 0.0]),
            rays: world.rays.as_ref().map_or([0.0; 4], |rays| [rays.strength, rays.decay, rays.sun[0], rays.sun[1]]),
            rays_on: world.rays.as_ref().map_or([0.0; 4], |rays| [1.0, 0.0, if rays.visible { 1.0 } else { 0.0 }, 0.0]),
            look: [world.tone, world.exposure, 0.0, 0.0],
            picture: picture_values,
            picture_x: [turn[0], turn[1], turn[2], 0.0],
            picture_y: [turn[3], turn[4], turn[5], 0.0],
            picture_z: [turn[6], turn[7], turn[8], 0.0],
        };
        let frame_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("frame"),
            contents: bytemuck::bytes_of(&frame),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let palette = storage(device, "palette", bytemuck::cast_slice(&exposure.palette), 64);
        let lights = storage(device, "lights", bytemuck::cast_slice(&lamps), 64);
        let spot_matrices: Vec<f32> = shadowed_spots.iter().flat_map(|matrix| matrix.iter().copied()).collect();
        let spot_buffer = storage(device, "spot matrices", bytemuck::cast_slice(&spot_matrices), 64);

        let statics = materials.len() as i32;
        let material_of = |texture: i32| -> Result<&wgpu::BindGroup> {
            if texture < 0 {
                return Ok(&gpu.white);
            }
            if texture < statics {
                return materials.get(texture as usize).ok_or_else(|| failure(format!("no texture {texture}")));
            }
            frame_materials.get((texture - statics) as usize).ok_or_else(|| failure(format!("no frame texture {texture}")))
        };
        let instance_buffer = |data: &[f32]| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("instances"),
                contents: if data.is_empty() { &[0; 16] } else { bytemuck::cast_slice(data) },
                usage: wgpu::BufferUsages::VERTEX,
            })
        };
        let draw = |pass: &mut wgpu::RenderPass<'_>, batches: &[Batch], instances: &wgpu::Buffer, pick: &dyn Fn(&Batch, &Mesh) -> Option<&'static wgpu::RenderPipeline>| -> Result<()> {
            pass.set_vertex_buffer(1, instances.slice(..));
            for batch in batches {
                let mesh = meshes.get(batch.mesh).ok_or_else(|| failure(format!("no mesh {}", batch.mesh)))?;
                if let Some(pipeline) = pick(batch, mesh) {
                    pass.set_pipeline(pipeline);
                }
                pass.set_bind_group(1, material_of(batch.texture)?, &[]);
                pass.set_bind_group(2, material_of(mesh.finish)?, &[]);
                pass.set_bind_group(3, material_of(batch.normal_map)?, &[]);
                pass.set_vertex_buffer(0, mesh.vertices.slice(..));
                pass.set_index_buffer(mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
                pass.draw_indexed(0..mesh.count, 0, batch.first..batch.first + batch.count);
            }
            Ok(())
        };

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("world") });

        // Shadow maps, from the sun and from each spot that casts shadows: depth only.
        let (casters, caster_data) = batches(instances, |flags| flags & CASTS_SHADOW != 0, false);
        let caster_buffer = instance_buffer(&caster_data);
        let cast = |encoder: &mut wgpu::CommandEncoder, view_proj: &Matrix, target: &wgpu::TextureView| -> Result<()> {
            let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("cast"),
                contents: bytemuck::cast_slice(view_proj),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("cast"),
                layout: &gpu.cast_layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: palette.as_entire_binding() },
                ],
            });
            let mut pass = depth_pass(encoder, "shadow", target);
            pass.set_pipeline(&gpu.shadow);
            pass.set_bind_group(0, &group, &[]);
            draw(&mut pass, &casters, &caster_buffer, &|_, _| None)
        };
        if let Some(shadow) = shadow {
            cast(&mut encoder, &shadow.view_proj, &targets.sun)?;
        }
        for (layer, matrix) in shadowed_spots.iter().enumerate() {
            let target = targets.spot_layers.get(layer).ok_or_else(|| failure("no spot shadow layer"))?;
            cast(&mut encoder, matrix, target)?;
        }

        let mut frame_entries = vec![
            wgpu::BindGroupEntry { binding: 0, resource: frame_buffer.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&targets.sun) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&gpu.shadow_sampler) },
            wgpu::BindGroupEntry { binding: 3, resource: lights.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&targets.spots) },
            wgpu::BindGroupEntry { binding: 5, resource: spot_buffer.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 6, resource: palette.as_entire_binding() },
        ];
        frame_entries.extend(sky_resources.bindings(FRAME_SKY, &gpu.sky_sampler));
        let frame_group = device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("frame"), layout: &gpu.frame_layout, entries: &frame_entries });

        // The solid things, lit, into samples: color, normal and depth.
        let (solids, solid_data) = batches(instances, |flags| flags & CLEAR == 0, false);
        let solid_buffer = instance_buffer(&solid_data);
        {
            let clear = |view| {
                Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
                })
            };
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("solid"),
                color_attachments: &[clear(&targets.color), clear(&targets.drawn_normal), clear(&targets.drawn_depth)],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &targets.depth,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Store }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(0, &frame_group, &[]);
            draw(&mut pass, &solids, &solid_buffer, &|batch, mesh| Some(&gpu.solid[many][usize::from(mesh.double_sided)][usize::from(batch.mirrored)]))?;
        }

        let post_group = |layout: &wgpu::BindGroupLayout, textures: &[&wgpu::TextureView]| {
            let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: frame_buffer.as_entire_binding() }];
            for (index, view) in textures.iter().enumerate() {
                entries.push(wgpu::BindGroupEntry { binding: index as u32 + 1, resource: wgpu::BindingResource::TextureView(view) });
            }
            device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("post"), layout, entries: &entries })
        };
        // A composite also binds the sky, which it draws where nothing covers.
        let run_in = |encoder: &mut wgpu::CommandEncoder, label: &str, pipeline: &wgpu::RenderPipeline, layout: &wgpu::BindGroupLayout, target: &wgpu::TextureView, textures: &[&wgpu::TextureView], load: wgpu::LoadOp<wgpu::Color>, composite: bool| {
            let group = post_group(layout, textures);
            let mut pass = pass(encoder, label, target, load);
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &group, &[]);
            if composite {
                pass.set_bind_group(1, sky_group, &[]);
            }
            pass.draw(0..3, 0..1);
        };
        let run = |encoder: &mut wgpu::CommandEncoder, label: &str, pipeline: &wgpu::RenderPipeline, target: &wgpu::TextureView, textures: &[&wgpu::TextureView], load: wgpu::LoadOp<wgpu::Color>| {
            run_in(encoder, label, pipeline, &gpu.post_layouts[textures.len()], target, textures, load, false);
        };
        let clear = wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT);
        if many == 1 {
            let samples = [&targets.drawn_depth, &targets.drawn_normal];
            run_in(&mut encoder, "pick normal", &gpu.passes.pick_normal, &gpu.pick_layout, &targets.normal, &samples, clear, false);
            run_in(&mut encoder, "pick depth", &gpu.passes.pick_depth, &gpu.pick_layout, &targets.depth_view, &samples, clear, false);
        }
        if world.occlusion.is_some() {
            run(&mut encoder, "occlusion", &gpu.passes.occlusion, &targets.occlusion_raw, &[&targets.depth_view, &targets.normal], clear);
            run(&mut encoder, "smooth", &gpu.passes.smooth, &targets.occlusion, &[&targets.depth_view, &targets.normal, &targets.occlusion_raw], clear);
        }
        // Clear things, back to front, over the image.
        let (clears, clear_data) = batches(instances, |flags| flags & CLEAR != 0, true);
        // With several samples a pixel and clear things to draw over them, each sample is
        // composited and outlined on its own, the clear things drawn over it sample by sample and
        // the samples averaged into the image: a clear thing behind an edge veils only the samples
        // the edge leaves to it. Otherwise the image is composited and outlined a pixel at a time.
        let clear_samples = targets.clear.as_ref().filter(|_| !clears.is_empty());
        // From here on, each pass draws the image from one target into the other.
        let mut current = 0;
        match clear_samples {
            Some(samples) => run_in(
                &mut encoder,
                "composite samples",
                &gpu.passes.composite_samples,
                &gpu.composite_samples_layout,
                samples,
                &[&targets.color, &targets.drawn_depth, &targets.drawn_normal, &targets.occlusion, &targets.depth_view, &targets.normal],
                clear,
                true,
            ),
            None => {
                let composite_layout = if many == 1 { &gpu.composite_many_layout } else { &gpu.post_layouts[4] };
                run_in(
                    &mut encoder,
                    "composite",
                    &gpu.passes.composite[many],
                    composite_layout,
                    &targets.images[0],
                    &[&targets.color, &targets.drawn_depth, &targets.drawn_normal, &targets.occlusion],
                    clear,
                    true,
                );
                if world.outline.is_some() {
                    run(&mut encoder, "outline", &gpu.passes.outline, &targets.images[1 - current], &[&targets.images[current], &targets.depth_view, &targets.normal], clear);
                    current = 1 - current;
                }
            }
        }
        if !clears.is_empty() {
            let clear_buffer = instance_buffer(&clear_data);
            let (view, resolve_target) = match clear_samples {
                Some(samples) => (samples, Some(&targets.images[current])),
                None => (&targets.images[current], None),
            };
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("clear"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &targets.depth,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(0, &frame_group, &[]);
            draw(&mut pass, &clears, &clear_buffer, &|batch, mesh| Some(&gpu.clear[many][usize::from(mesh.double_sided)][usize::from(batch.mirrored)]))?;
        }
        if world.rays.is_some() {
            run(&mut encoder, "rays", &gpu.passes.rays, &targets.images[1 - current], &[&targets.images[current], &targets.normal], clear);
            current = 1 - current;
        }
        if world.focus.is_some() {
            run(&mut encoder, "tiles", &gpu.passes.tiles, &targets.tiles, &[&targets.depth_view, &targets.normal], clear);
            run(&mut encoder, "dilate", &gpu.passes.dilate, &targets.reach, &[&targets.tiles], clear);
            run(&mut encoder, "focus", &gpu.passes.focus, &targets.images[1 - current], &[&targets.images[current], &targets.depth_view, &targets.normal, &targets.reach], clear);
            current = 1 - current;
        }
        if world.bloom.is_some() {
            run(&mut encoder, "bright", &gpu.passes.bright, &targets.glow[0], &[&targets.images[current]], clear);
            run(&mut encoder, "across", &gpu.passes.across, &targets.glow[1], &[&targets.glow[0]], clear);
            run(&mut encoder, "down", &gpu.passes.down, &targets.glow[0], &[&targets.glow[1]], clear);
        }
        run(&mut encoder, "resolve", &gpu.passes.resolve, &targets.picture, &[&targets.images[current], &targets.glow[0]], if first { clear } else { wgpu::LoadOp::Load });
        gpu.queue.submit([encoder.finish()]);
        Ok(())
    }

    fn render(&self, width: u32, height: u32, exposures: &[Exposure], frame_textures: &[FrameTexture], into: &mut [u8]) -> Result<()> {
        let gpu = gpu()?;
        let device = &gpu.device;
        // Smooth edges, from `MSAA` samples a pixel, or hard ones.
        let samples = if exposures.first().is_some_and(|exposure| exposure.world.antialias) { MSAA } else { 1 };
        let shadow = exposures.iter().filter_map(|exposure| exposure.world.shadow.as_ref().map(|shadow| shadow.size)).max().unwrap_or(1);
        let spots = exposures
            .iter()
            .map(|exposure| exposure.world.lights.iter().filter(|lamp| lamp.shadow.is_some()).count() as u32)
            .max()
            .unwrap_or(0);
        let size = Size { width, height, samples, shadow, spots };
        if width > 8192 || height > 8192 {
            return Err(failure(format!("{width}×{height} is wider than the GPU draws")));
        }
        let targets = gpu.targets.take(device, size)?;
        let drawn = self.draw(gpu, &targets, width, height, exposures, frame_textures, into);
        gpu.targets.give(drawn.is_ok().then_some(targets));
        drawn
    }

    fn draw(&self, gpu: &'static Gpu, targets: &Targets, width: u32, height: u32, exposures: &[Exposure], frame_textures: &[FrameTexture], into: &mut [u8]) -> Result<()> {
        let device = &gpu.device;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        // Textures of this frame, such as screens showing scenes: uploaded for this call only.
        let frame_materials: Vec<wgpu::BindGroup> = frame_textures
            .iter()
            .map(|texture| {
                let holds = if texture.color { Holds::Color } else { Holds::Data };
                let view = upload_texture(device, &gpu.queue, texture.width, texture.height, &texture.rgba, holds);
                material(device, &gpu.material_layout, &view, if texture.pixelated { &gpu.pixelated_sampler } else { &gpu.smooth_sampler })
            })
            .collect();
        for (index, exposure) in exposures.iter().enumerate() {
            self.expose(gpu, targets, exposure, &frame_materials, index == 0, exposures.len() as u32)?;
        }
        // To straight RGBA, and back from the GPU.
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("out") });
        {
            let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("straight"),
                contents: bytemuck::bytes_of(&FrameUniform {
                    size: [width as f32, height as f32, 1.0, 1.0],
                    // The curve and exposure the worlds ask for: a shutter's all ask for the same.
                    look: exposures.first().map_or([0.0; 4], |exposure| [exposure.world.tone, exposure.world.exposure, 0.0, 0.0]),
                    ..bytemuck::Zeroable::zeroed()
                }),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("straight"),
                layout: &gpu.post_layouts[1],
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&targets.picture) },
                ],
            });
            let mut pass = pass(&mut encoder, "straight", &targets.out_view, wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT));
            pass.set_pipeline(&gpu.passes.straight);
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo { texture: &targets.out, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            wgpu::TexelCopyBufferInfo {
                buffer: &targets.readback,
                layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(targets.row), rows_per_image: Some(height) },
            },
            wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        );
        let submitted = gpu.queue.submit([encoder.finish()]);
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(failure(format!("The GPU refused a frame: {error}")));
        }
        let slice = targets.readback.slice(..);
        let (sender, receiver) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |result| {
            let _ = sender.send(result);
        });
        // Waits for this frame only: others may be drawing behind it.
        device.poll(wgpu::PollType::Wait { submission_index: Some(submitted), timeout: None }).map_err(failure)?;
        receiver.recv().map_err(failure)?.map_err(failure)?;
        {
            let mapped = slice.get_mapped_range().map_err(failure)?;
            let row = (width * 4) as usize;
            for y in 0..height as usize {
                let from = y * targets.row as usize;
                into[y * row..(y + 1) * row].copy_from_slice(&mapped[from..from + row]);
            }
        }
        targets.readback.unmap();
        Ok(())
    }
}

pub struct Render {
    stage: Arc<Stage>,
    width: u32,
    height: u32,
    worlds: Vec<String>,
    instances: Vec<Vec<f32>>,
    palettes: Vec<Vec<f32>>,
    textures: Vec<FrameTexture>,
    into: Uint8Array,
}

impl Task for Render {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        if self.worlds.is_empty() || self.worlds.len() != self.instances.len() || self.worlds.len() != self.palettes.len() {
            return Err(failure("every world needs its instances and its palette"));
        }
        let exposures = self
            .worlds
            .iter()
            .zip(std::mem::take(&mut self.instances))
            .zip(std::mem::take(&mut self.palettes))
            .map(|((json, instances), palette)| {
                let world = serde_json::from_str::<World>(json).map_err(|error| failure(format!("A world the renderer can't read: {error}")))?;
                Ok(Exposure { world, instances, palette })
            })
            .collect::<Result<Vec<_>>>()?;
        // SAFETY: `into` is the canvas the frame is drawn for, which JavaScript leaves alone until
        // this task settles; the task holds a reference to it, so it lives that long.
        let into = unsafe { self.into.as_mut() };
        self.stage.render(self.width, self.height, &exposures, &self.textures, into)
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
        Ok(Self { stage: Arc::new(Stage { meshes: RwLock::new(Vec::new()), materials: RwLock::new(Vec::new()), skies: RwLock::new(Vec::new()) }) })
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
        let gpu = gpu()?;
        if vertices.len() % VERTEX_FLOATS != 0 || indices.len() % 3 != 0 {
            return Err(failure("a mesh needs twenty-four floats a vertex and three indices a triangle"));
        }
        if let Some(corner) = indices.iter().find(|&&corner| corner as usize >= vertices.len() / VERTEX_FLOATS) {
            return Err(failure(format!("a triangle names vertex {corner}, and there are {}", vertices.len() / VERTEX_FLOATS)));
        }
        let (vertices, indices) = if make_tangents { tangents::made(&vertices, &indices) } else { (vertices.to_vec(), indices.to_vec()) };
        let textures = self.stage.materials.read().map_err(|_| failure("the textures are unusable after a panic"))?.len();
        if finish < -1 || finish >= textures as i32 {
            return Err(failure(format!("no texture {finish} to read a mesh's finish from; there are {textures}")));
        }
        let vertices = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("vertices"),
            contents: if vertices.is_empty() { &[0; VERTEX_FLOATS * 4] } else { bytemuck::cast_slice(&vertices) },
            usage: wgpu::BufferUsages::VERTEX,
        });
        let count = indices.len() as u32;
        let indices = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("indices"),
            contents: if indices.is_empty() { &[0; 12] } else { bytemuck::cast_slice(&indices) },
            usage: wgpu::BufferUsages::INDEX,
        });
        let mut meshes = self.stage.meshes.write().map_err(|_| failure("the meshes are unusable after a panic"))?;
        meshes.push(Mesh { vertices, indices, count, double_sided, finish });
        Ok(meshes.len() as u32 - 1)
    }

    /// A texture of straight RGBA, `pixelated` to keep its texels square up close: colors encoded
    /// as sRGB, or, not `color`, numbers read as they are, as a finish's.
    #[napi]
    pub fn add_texture(&self, width: u32, height: u32, rgba: Uint8Array, pixelated: bool, color: bool) -> Result<u32> {
        let gpu = gpu()?;
        if width == 0 || height == 0 || rgba.len() != (width * height * 4) as usize {
            return Err(failure(format!("a {width}×{height} texture needs {} bytes; it has {}", width * height * 4, rgba.len())));
        }
        let view = upload_texture(&gpu.device, &gpu.queue, width, height, &rgba, if color { Holds::Color } else { Holds::Data });
        let sampler = if pixelated { &gpu.pixelated_sampler } else { &gpu.smooth_sampler };
        let group = material(&gpu.device, &gpu.material_layout, &view, sampler);
        let mut materials = self.stage.materials.write().map_err(|_| failure("the textures are unusable after a panic"))?;
        materials.push(group);
        Ok(materials.len() as u32 - 1)
    }

    /// A sky from a picture: an equirectangular panorama, `width` by `height`, of linear light,
    /// three floats a texel, row by row from the top. Its number is the order it was added in.
    #[napi]
    pub fn add_panorama(&self, width: u32, height: u32, rgb: Float32Array) -> Result<u32> {
        let gpu = gpu()?;
        if width == 0 || height == 0 || rgb.len() != (width * height * 3) as usize {
            return Err(failure(format!("a {width}×{height} sky needs {} floats; it has {}", width * height * 3, rgb.len())));
        }
        let picture = sky::Picture {
            width: width as usize,
            height: height as usize,
            rgb: rgb.chunks_exact(3).map(|texel| [texel[0], texel[1], texel[2]].map(|c| if c.is_finite() { c.max(0.0) } else { 0.0 })).collect(),
        };
        let prepared = sky::prepare(&picture);
        // As wide as the GPU takes, drawn sharp from a level as wide as the frame's pixels.
        let drawn = sky::mipmaps(sky::fitted(picture, 8192));
        let staged = StagedSky {
            width: drawn[0].width as u32,
            levels: drawn.len() as u32,
            reflected: prepared.reflected.len() as u32,
            resources: SkyResources::new(&gpu.device, &gpu.queue, &gpu.sky_layout, &gpu.sky_sampler, &prepared.reflected, &drawn, &prepared.harmonics),
        };
        let mut skies = self.stage.skies.write().map_err(|_| failure("the skies are unusable after a panic"))?;
        skies.push(staged);
        Ok(skies.len() as u32 - 1)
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
        if width == 0 || height == 0 {
            return Err(failure("an empty picture"));
        }
        if into.len() != (width * height * 4) as usize {
            return Err(failure(format!("a {width}×{height} picture can't be drawn into {} bytes", into.len())));
        }
        for texture in &textures {
            if texture.width == 0 || texture.height == 0 || texture.rgba.len() != (texture.width * texture.height * 4) as usize {
                return Err(failure(format!("a {}×{} frame texture with {} bytes", texture.width, texture.height, texture.rgba.len())));
            }
        }
        Ok(AsyncTask::new(Render {
            stage: Arc::clone(&self.stage),
            width,
            height,
            worlds,
            instances: instances.iter().map(|rows| rows.to_vec()).collect(),
            palettes: palettes.iter().map(|rows| rows.to_vec()).collect(),
            textures,
            into,
        }))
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
