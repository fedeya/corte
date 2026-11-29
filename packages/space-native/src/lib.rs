//! corte's 3D renderer: a world of meshes drawn on the GPU through wgpu, for `Space`.
//!
//! TypeScript builds the meshes and places the things; this draws them. Meshes and textures
//! are uploaded once, a stage at a time. Each frame comes as settings in JSON (the camera's
//! matrices, the light, fog, occlusion, focus) and a flat list of instances, one row of floats a
//! thing, and goes back as straight RGBA. Several worlds in one call are exposures, averaged.

use std::sync::{Arc, Mutex, OnceLock, RwLock};

use napi::bindgen_prelude::{AsyncTask, Buffer, Error, Float32Array, Result, Uint32Array, Uint8Array};
use napi::{Env, Task};
use napi_derive::napi;
use serde::Deserialize;
use wgpu::util::DeviceExt;

const COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
const NORMAL: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
const DEPTH_VIEW: wgpu::TextureFormat = wgpu::TextureFormat::R32Float;
const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
const SINGLE: wgpu::TextureFormat = wgpu::TextureFormat::R16Float;
const OUT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

/// Floats a vertex: position, normal, texture coordinates, color, and one to pad.
const VERTEX_FLOATS: usize = 12;
/// Floats an instance row: mesh, texture, flags, a pad, then what the GPU reads.
const INSTANCE_FLOATS: usize = 32;
const INSTANCE_HEADER: usize = 4;
const CASTS_SHADOW: u32 = 1;
const MIRRORED: u32 = 2;

fn failure(message: impl std::fmt::Display) -> Error {
    Error::from_reason(message.to_string())
}

// What a frame says, in JSON.

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct World {
    samples: u32,
    view_proj: [f32; 16],
    view: [f32; 16],
    /// How view space projects: x scale, y scale, and 1 for perspective.
    projection: [f32; 3],
    light: Light,
    shadow: Option<Shadow>,
    fog: Option<Fog>,
    occlusion: Option<Occlusion>,
    focus: Option<Focus>,
    background: Option<[f32; 3]>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Light {
    toward: [f32; 3],
    ambient: f32,
    sun: [f32; 3],
    sky: [f32; 3],
    ground: [f32; 3],
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Shadow {
    view_proj: [f32; 16],
    /// World units a texel, the edge's spread in texels, the map's size, and its depth range.
    texel: f32,
    radius: f32,
    size: u32,
    depth: f32,
}

#[derive(Deserialize)]
struct Fog {
    color: [f32; 3],
    near: f32,
    far: f32,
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

// Uniforms, as the shaders read them.

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct FrameUniform {
    view_proj: [f32; 16],
    view: [f32; 16],
    light_view_proj: [f32; 16],
    toward: [f32; 4],
    sun: [f32; 4],
    sky: [f32; 4],
    ground: [f32; 4],
    shadow: [f32; 4],
    shadow_depth: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct PostUniform {
    size: [f32; 4],
    projection: [f32; 4],
    occlusion: [f32; 4],
    fog: [f32; 4],
    fog_range: [f32; 4],
    background: [f32; 4],
    focus: [f32; 4],
}

// The GPU, made once a process, shared by every stage.

struct Passes {
    occlusion: wgpu::RenderPipeline,
    smooth: wgpu::RenderPipeline,
    composite: wgpu::RenderPipeline,
    tiles: wgpu::RenderPipeline,
    dilate: wgpu::RenderPipeline,
    focus: wgpu::RenderPipeline,
    resolve: wgpu::RenderPipeline,
    straight: wgpu::RenderPipeline,
}

struct Gpu {
    device: wgpu::Device,
    queue: wgpu::Queue,
    adapter: String,
    frame_layout: wgpu::BindGroupLayout,
    shadow_frame_layout: wgpu::BindGroupLayout,
    material_layout: wgpu::BindGroupLayout,
    /// Post layouts by how many textures they read.
    post_layouts: Vec<wgpu::BindGroupLayout>,
    /// Scene pipelines: culled or not, by winding (counterclockwise, then mirrored).
    scene: [[wgpu::RenderPipeline; 2]; 2],
    shadow: wgpu::RenderPipeline,
    passes: Passes,
    smooth_sampler: wgpu::Sampler,
    pixelated_sampler: wgpu::Sampler,
    shadow_sampler: wgpu::Sampler,
    white: wgpu::BindGroup,
    /// One frame on the GPU at a time: the targets are shared.
    targets: Mutex<Option<Targets>>,
}

static GPU: OnceLock<std::result::Result<Gpu, String>> = OnceLock::new();

fn gpu() -> Result<&'static Gpu> {
    GPU.get_or_init(|| pollster::block_on(Gpu::new())).as_ref().map_err(failure)
}

fn post_layout(device: &wgpu::Device, textures: u32) -> wgpu::BindGroupLayout {
    let mut entries = vec![wgpu::BindGroupLayoutEntry {
        binding: 0,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None },
        count: None,
    }];
    for binding in 1..=textures {
        entries.push(wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: false },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        });
    }
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("post"), entries: &entries })
}

impl Gpu {
    async fn new() -> std::result::Result<Self, String> {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                ..Default::default()
            })
            .await
            .map_err(|error| {
                format!("No GPU to draw 3D on ({error}). On Linux without one, a Vulkan driver such as Mesa's lavapipe draws on the CPU.")
            })?;
        let info = adapter.get_info();
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                label: Some("corte space"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits { max_texture_dimension_2d: 8192, ..wgpu::Limits::default() }
                    .using_resolution(adapter.limits()),
                ..Default::default()
            })
            .await
            .map_err(|error| format!("The GPU {} won't draw: {error}", info.name))?;
        // Errors outside a frame's scope are reported, not fatal: a frame's own fail it.
        device.on_uncaptured_error(Arc::new(|error| eprintln!("corte space: {error}")));

        let frame_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("frame"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison),
                    count: None,
                },
            ],
        });
        let shadow_frame_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("shadow frame"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None },
                count: None,
            }],
        });
        let material_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("material"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let post_layouts = (0..=4).map(|textures| post_layout(&device, textures)).collect::<Vec<_>>();

        let scene_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("scene"),
            source: wgpu::ShaderSource::Wgsl(include_str!("scene.wgsl").into()),
        });
        let vertex_attributes = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x2, 3 => Float32x3];
        let instance_attributes = wgpu::vertex_attr_array![
            4 => Float32x4, 5 => Float32x4, 6 => Float32x4, 7 => Float32x4, 8 => Float32x4, 9 => Float32x4, 10 => Float32x4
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
            bind_group_layouts: &[Some(&frame_layout), Some(&material_layout)],
            immediate_size: 0,
        });
        let scene_pipeline = |cull: bool, front_face: wgpu::FrontFace| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("scene"),
                layout: Some(&scene_layout),
                vertex: wgpu::VertexState {
                    module: &scene_module,
                    entry_point: Some("vs_scene"),
                    compilation_options: Default::default(),
                    buffers: &buffers,
                },
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleList,
                    front_face,
                    cull_mode: cull.then_some(wgpu::Face::Back),
                    ..Default::default()
                },
                // Depth reversed: near is 1, far 0, for precision all the way out.
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: DEPTH,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::Greater),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &scene_module,
                    entry_point: Some("fs_scene"),
                    compilation_options: Default::default(),
                    targets: &[Some(COLOR.into()), Some(NORMAL.into()), Some(DEPTH_VIEW.into())],
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        let scene = [
            [scene_pipeline(true, wgpu::FrontFace::Ccw), scene_pipeline(true, wgpu::FrontFace::Cw)],
            [scene_pipeline(false, wgpu::FrontFace::Ccw), scene_pipeline(false, wgpu::FrontFace::Cw)],
        ];
        let shadow_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("shadow"),
            bind_group_layouts: &[Some(&shadow_frame_layout), Some(&material_layout)],
            immediate_size: 0,
        });
        let shadow = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("shadow"),
            layout: Some(&shadow_layout),
            vertex: wgpu::VertexState {
                module: &scene_module,
                entry_point: Some("vs_shadow"),
                compilation_options: Default::default(),
                buffers: &buffers,
            },
            primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleList, cull_mode: None, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &scene_module,
                entry_point: Some("fs_shadow"),
                compilation_options: Default::default(),
                targets: &[],
            }),
            multiview_mask: None,
            cache: None,
        });

        let prelude = include_str!("post/prelude.wgsl");
        let post_pass = |name: &str, source: &str, textures: usize, format: wgpu::TextureFormat, blend: Option<wgpu::BlendState>| {
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(name),
                source: wgpu::ShaderSource::Wgsl(format!("{prelude}\n{source}").into()),
            });
            let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some(name),
                bind_group_layouts: &[Some(&post_layouts[textures])],
                immediate_size: 0,
            });
            let entry = format!("fs_{name}");
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(name),
                layout: Some(&layout),
                vertex: wgpu::VertexState { module: &module, entry_point: Some("vs_full"), compilation_options: Default::default(), buffers: &[] },
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some(&entry),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState { format, blend, write_mask: wgpu::ColorWrites::ALL })],
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        let add = wgpu::BlendState {
            color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
            alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
        };
        let passes = Passes {
            occlusion: post_pass("occlusion", include_str!("post/occlusion.wgsl"), 2, SINGLE, None),
            smooth: post_pass("smooth", include_str!("post/smooth.wgsl"), 3, SINGLE, None),
            composite: post_pass("composite", include_str!("post/composite.wgsl"), 4, COLOR, None),
            tiles: post_pass("tiles", include_str!("post/tiles.wgsl"), 2, SINGLE, None),
            dilate: post_pass("dilate", include_str!("post/dilate.wgsl"), 1, SINGLE, None),
            focus: post_pass("focus", include_str!("post/focus.wgsl"), 4, COLOR, None),
            resolve: post_pass("resolve", include_str!("post/resolve.wgsl"), 1, COLOR, Some(add)),
            straight: post_pass("straight", include_str!("post/straight.wgsl"), 1, OUT, None),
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
        let white_view = upload_texture(&device, &queue, 1, 1, &[255, 255, 255, 255]);
        let white = material(&device, &material_layout, &white_view, &smooth_sampler);
        Ok(Self {
            adapter: format!("{} ({:?})", info.name, info.backend),
            device,
            queue,
            frame_layout,
            shadow_frame_layout,
            material_layout,
            post_layouts,
            scene,
            shadow,
            passes,
            smooth_sampler,
            pixelated_sampler,
            shadow_sampler,
            white,
            targets: Mutex::new(None),
        })
    }
}

/// A texture with its mipmaps, each level the box-filtered half of the one before.
fn upload_texture(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32, rgba: &[u8]) -> wgpu::TextureView {
    let levels = 32 - width.max(height).leading_zeros();
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("texture"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: levels,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let (mut w, mut h) = (width, height);
    let mut level = rgba.to_vec();
    for mip in 0..levels {
        queue.write_texture(
            wgpu::TexelCopyTextureInfo { texture: &texture, mip_level: mip, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            &level,
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(4 * w), rows_per_image: Some(h) },
            wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        );
        let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
        let mut next = vec![0u8; (nw * nh * 4) as usize];
        for y in 0..nh {
            for x in 0..nw {
                for channel in 0..4 {
                    let mut sum = 0u32;
                    for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                        let (sx, sy) = ((x * 2 + dx).min(w - 1), (y * 2 + dy).min(h - 1));
                        sum += u32::from(level[((sy * w + sx) * 4 + channel) as usize]);
                    }
                    next[((y * nw + x) * 4 + channel) as usize] = (sum / 4) as u8;
                }
            }
        }
        level = next;
        (w, h) = (nw, nh);
    }
    texture.create_view(&Default::default())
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
}

struct Targets {
    size: Size,
    color: wgpu::TextureView,
    normal: wgpu::TextureView,
    depth_view: wgpu::TextureView,
    depth: wgpu::TextureView,
    occlusion_raw: wgpu::TextureView,
    occlusion: wgpu::TextureView,
    composite: wgpu::TextureView,
    tiles: wgpu::TextureView,
    reach: wgpu::TextureView,
    focused: wgpu::TextureView,
    picture: wgpu::TextureView,
    out: wgpu::Texture,
    out_view: wgpu::TextureView,
    shadow: wgpu::TextureView,
    readback: wgpu::Buffer,
    row: u32,
}

impl Targets {
    fn new(device: &wgpu::Device, size: Size) -> Self {
        let (w, h) = (size.width * size.samples, size.height * size.samples);
        let target = |label: &str, width: u32, height: u32, format: wgpu::TextureFormat, usage: wgpu::TextureUsages| {
            device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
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
        let out = target("out", size.width, size.height, OUT, wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC);
        let row = (size.width * 4).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        Self {
            size,
            color: view(target("color", w, h, COLOR, drawn)),
            normal: view(target("normal", w, h, NORMAL, drawn)),
            depth_view: view(target("depth view", w, h, DEPTH_VIEW, drawn)),
            depth: view(target("depth", w, h, DEPTH, wgpu::TextureUsages::RENDER_ATTACHMENT)),
            occlusion_raw: view(target("occlusion raw", w, h, SINGLE, drawn)),
            occlusion: view(target("occlusion", w, h, SINGLE, drawn)),
            composite: view(target("composite", w, h, COLOR, drawn)),
            tiles: view(target("tiles", tiles_w, tiles_h, SINGLE, drawn)),
            reach: view(target("reach", tiles_w, tiles_h, SINGLE, drawn)),
            focused: view(target("focused", w, h, COLOR, drawn)),
            picture: view(target("picture", size.width, size.height, COLOR, drawn)),
            out_view: out.create_view(&Default::default()),
            out,
            shadow: view(target("shadow", size.shadow, size.shadow, DEPTH, drawn)),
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
}

struct Stage {
    meshes: RwLock<Vec<Mesh>>,
    materials: RwLock<Vec<wgpu::BindGroup>>,
}

/// One run of things that share a mesh, a texture and a way of being drawn.
struct Batch {
    mesh: usize,
    texture: i32,
    mirrored: bool,
    first: u32,
    count: u32,
}

/// Instances sorted into batches, and their rows as the GPU reads them.
fn batches(instances: &[f32], keep: impl Fn(u32) -> bool) -> (Vec<Batch>, Vec<f32>) {
    let mut rows: Vec<&[f32]> = instances
        .chunks_exact(INSTANCE_FLOATS)
        .filter(|row| keep(row[2] as u32))
        .collect();
    rows.sort_by(|a, b| (a[0], a[1], a[2] as u32 & MIRRORED).partial_cmp(&(b[0], b[1], b[2] as u32 & MIRRORED)).unwrap_or(std::cmp::Ordering::Equal));
    let mut batches: Vec<Batch> = Vec::new();
    let mut data = Vec::with_capacity(rows.len() * (INSTANCE_FLOATS - INSTANCE_HEADER));
    for (index, row) in rows.iter().enumerate() {
        let (mesh, texture, mirrored) = (row[0] as usize, row[1] as i32, row[2] as u32 & MIRRORED != 0);
        data.extend_from_slice(&row[INSTANCE_HEADER..]);
        match batches.last_mut() {
            Some(last) if last.mesh == mesh && last.texture == texture && last.mirrored == mirrored => last.count += 1,
            _ => batches.push(Batch { mesh, texture, mirrored, first: index as u32, count: 1 }),
        }
    }
    (batches, data)
}

fn pass<'a>(encoder: &'a mut wgpu::CommandEncoder, label: &str, target: &'a wgpu::TextureView, load: wgpu::LoadOp<wgpu::Color>) -> wgpu::RenderPass<'a> {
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

impl Stage {
    /// Draws one world into the picture, added to it with the weight of one exposure of `exposures`.
    fn expose(&self, gpu: &'static Gpu, targets: &Targets, world: &World, instances: &[f32], first: bool, exposures: u32) -> Result<()> {
        let device = &gpu.device;
        let meshes = self.meshes.read().map_err(|_| failure("the meshes are unusable after a panic"))?;
        let materials = self.materials.read().map_err(|_| failure("the textures are unusable after a panic"))?;
        let size = targets.size;
        let (w, h) = ((size.width * size.samples) as f32, (size.height * size.samples) as f32);
        let samples = size.samples as f32;
        let shadow = world.shadow.as_ref();
        let frame = FrameUniform {
            view_proj: world.view_proj,
            view: world.view,
            light_view_proj: shadow.map_or([0.0; 16], |shadow| shadow.view_proj),
            toward: [world.light.toward[0], world.light.toward[1], world.light.toward[2], world.light.ambient],
            sun: [world.light.sun[0], world.light.sun[1], world.light.sun[2], 1.0],
            sky: [world.light.sky[0], world.light.sky[1], world.light.sky[2], 1.0],
            ground: [world.light.ground[0], world.light.ground[1], world.light.ground[2], 1.0],
            shadow: shadow.map_or([0.0; 4], |shadow| [1.0, shadow.texel, shadow.radius, shadow.size as f32]),
            shadow_depth: [shadow.map_or(1.0, |shadow| shadow.depth), 0.0, 0.0, 0.0],
        };
        let post = PostUniform {
            size: [w, h, samples, 1.0 / exposures as f32],
            projection: [world.projection[0], world.projection[1], world.projection[2], 0.0],
            occlusion: world.occlusion.as_ref().map_or([0.0; 4], |o| [o.radius, o.strength, 1.0, 0.0]),
            fog: world.fog.as_ref().map_or([0.0; 4], |fog| [fog.color[0], fog.color[1], fog.color[2], 1.0]),
            fog_range: world.fog.as_ref().map_or([0.0; 4], |fog| [fog.near, fog.far, 0.0, 0.0]),
            background: world.background.map_or([0.0; 4], |color| [color[0], color[1], color[2], 1.0]),
            focus: world.focus.as_ref().map_or([0.0; 4], |focus| [focus.distance, focus.blur * samples, focus.widest * samples, 1.0]),
        };
        let frame_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("frame"),
            contents: bytemuck::bytes_of(&frame),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let post_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("post"),
            contents: bytemuck::bytes_of(&post),
            usage: wgpu::BufferUsages::UNIFORM,
        });

        let material_of = |texture: i32| -> Result<&wgpu::BindGroup> {
            if texture < 0 {
                return Ok(&gpu.white);
            }
            materials.get(texture as usize).ok_or_else(|| failure(format!("no texture {texture}")))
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
                pass.set_vertex_buffer(0, mesh.vertices.slice(..));
                pass.set_index_buffer(mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
                pass.draw_indexed(0..mesh.count, 0, batch.first..batch.first + batch.count);
            }
            Ok(())
        };

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("world") });

        // The shadow map, from the light: what casts shadows, depth only.
        let (casters, caster_data) = batches(instances, |flags| flags & CASTS_SHADOW != 0);
        let caster_buffer = instance_buffer(&caster_data);
        if shadow.is_some() {
            let shadow_frame = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("shadow frame"),
                layout: &gpu.shadow_frame_layout,
                entries: &[wgpu::BindGroupEntry { binding: 0, resource: frame_buffer.as_entire_binding() }],
            });
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("shadow"),
                color_attachments: &[],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &targets.shadow,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&gpu.shadow);
            pass.set_bind_group(0, &shadow_frame, &[]);
            draw(&mut pass, &casters, &caster_buffer, &|_, _| None)?;
        }

        // The things, lit, into samples: color, normal and depth.
        let (things, thing_data) = batches(instances, |_| true);
        let thing_buffer = instance_buffer(&thing_data);
        let frame_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("frame"),
            layout: &gpu.frame_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: frame_buffer.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&targets.shadow) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&gpu.shadow_sampler) },
            ],
        });
        {
            let clear = |view| Some(wgpu::RenderPassColorAttachment {
                view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
            });
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("scene"),
                color_attachments: &[clear(&targets.color), clear(&targets.normal), clear(&targets.depth_view)],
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
            draw(&mut pass, &things, &thing_buffer, &|batch, mesh| {
                Some(&gpu.scene[usize::from(mesh.double_sided)][usize::from(batch.mirrored)])
            })?;
        }

        let post_group = |textures: &[&wgpu::TextureView]| {
            let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: post_buffer.as_entire_binding() }];
            for (index, view) in textures.iter().enumerate() {
                entries.push(wgpu::BindGroupEntry { binding: index as u32 + 1, resource: wgpu::BindingResource::TextureView(view) });
            }
            device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("post"), layout: &gpu.post_layouts[textures.len()], entries: &entries })
        };
        let run = |encoder: &mut wgpu::CommandEncoder, label: &str, pipeline: &wgpu::RenderPipeline, target: &wgpu::TextureView, textures: &[&wgpu::TextureView], load: wgpu::LoadOp<wgpu::Color>| {
            let group = post_group(textures);
            let mut pass = pass(encoder, label, target, load);
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        };
        let clear = wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT);
        if world.occlusion.is_some() {
            run(&mut encoder, "occlusion", &gpu.passes.occlusion, &targets.occlusion_raw, &[&targets.depth_view, &targets.normal], clear);
            run(&mut encoder, "smooth", &gpu.passes.smooth, &targets.occlusion, &[&targets.depth_view, &targets.normal, &targets.occlusion_raw], clear);
        }
        run(&mut encoder, "composite", &gpu.passes.composite, &targets.composite, &[&targets.color, &targets.depth_view, &targets.normal, &targets.occlusion], clear);
        let image = if world.focus.is_some() {
            run(&mut encoder, "tiles", &gpu.passes.tiles, &targets.tiles, &[&targets.depth_view, &targets.normal], clear);
            run(&mut encoder, "dilate", &gpu.passes.dilate, &targets.reach, &[&targets.tiles], clear);
            run(&mut encoder, "focus", &gpu.passes.focus, &targets.focused, &[&targets.composite, &targets.depth_view, &targets.normal, &targets.reach], clear);
            &targets.focused
        } else {
            &targets.composite
        };
        run(&mut encoder, "resolve", &gpu.passes.resolve, &targets.picture, &[image], if first { clear } else { wgpu::LoadOp::Load });
        gpu.queue.submit([encoder.finish()]);
        Ok(())
    }

    fn render(&self, width: u32, height: u32, worlds: &[World], instances: &[Vec<f32>]) -> Result<Vec<u8>> {
        let gpu = gpu()?;
        let device = &gpu.device;
        let samples = worlds.first().map_or(1, |world| world.samples.clamp(1, 4));
        let shadow = worlds.iter().filter_map(|world| world.shadow.as_ref().map(|shadow| shadow.size)).max().unwrap_or(1);
        let size = Size { width, height, samples, shadow };
        if width * samples > 8192 || height * samples > 8192 {
            return Err(failure(format!("{width}×{height} at {samples} samples a side is wider than the GPU draws")));
        }
        let mut held = gpu.targets.lock().map_err(|_| failure("the GPU's targets are unusable after a panic"))?;
        if held.as_ref().is_none_or(|targets| targets.size != size) {
            *held = Some(Targets::new(device, size));
        }
        let targets = held.as_ref().ok_or_else(|| failure("no targets"))?;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        for (index, (world, rows)) in worlds.iter().zip(instances).enumerate() {
            self.expose(gpu, targets, world, rows, index == 0, worlds.len() as u32)?;
        }
        // To straight RGBA, and back from the GPU.
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("out") });
        {
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("straight"),
                layout: &gpu.post_layouts[1],
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                            buffer: &device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                                label: Some("post"),
                                contents: bytemuck::bytes_of(&PostUniform::zeroed_with_size(width, height)),
                                usage: wgpu::BufferUsages::UNIFORM,
                            }),
                            offset: 0,
                            size: None,
                        }),
                    },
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
        gpu.queue.submit([encoder.finish()]);
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(failure(format!("The GPU refused a frame: {error}")));
        }
        let slice = targets.readback.slice(..);
        let (sender, receiver) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |result| {
            let _ = sender.send(result);
        });
        device.poll(wgpu::PollType::wait_indefinitely()).map_err(failure)?;
        receiver.recv().map_err(failure)?.map_err(failure)?;
        let mut pixels = vec![0u8; (width * height * 4) as usize];
        {
            let mapped = slice.get_mapped_range().map_err(failure)?;
            let row = (width * 4) as usize;
            for y in 0..height as usize {
                let from = y * targets.row as usize;
                pixels[y * row..(y + 1) * row].copy_from_slice(&mapped[from..from + row]);
            }
        }
        targets.readback.unmap();
        Ok(pixels)
    }
}

impl PostUniform {
    fn zeroed_with_size(width: u32, height: u32) -> Self {
        Self { size: [width as f32, height as f32, 1.0, 1.0], ..bytemuck::Zeroable::zeroed() }
    }
}

pub struct Render {
    stage: Arc<Stage>,
    width: u32,
    height: u32,
    worlds: Vec<String>,
    instances: Vec<Vec<f32>>,
}

impl Task for Render {
    type Output = Vec<u8>;
    type JsValue = Buffer;

    fn compute(&mut self) -> Result<Vec<u8>> {
        let worlds = self
            .worlds
            .iter()
            .map(|json| serde_json::from_str::<World>(json).map_err(|error| failure(format!("A world the renderer can't read: {error}"))))
            .collect::<Result<Vec<_>>>()?;
        if worlds.is_empty() || worlds.len() != self.instances.len() {
            return Err(failure("every world needs its instances"));
        }
        self.stage.render(self.width, self.height, &worlds, &self.instances)
    }

    fn resolve(&mut self, _env: Env, output: Vec<u8>) -> Result<Buffer> {
        Ok(output.into())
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
    pub fn new() -> Result<Self> {
        gpu()?;
        Ok(Self { stage: Arc::new(Stage { meshes: RwLock::new(Vec::new()), materials: RwLock::new(Vec::new()) }) })
    }

    /// The GPU it draws on, and through what.
    #[napi]
    pub fn adapter(&self) -> Result<String> {
        Ok(gpu()?.adapter.clone())
    }

    /// A mesh: twelve floats a vertex (position, normal, texture coordinates, color, a pad) and
    /// three indices a triangle. Its number is the order it was added in.
    #[napi]
    pub fn add_mesh(&self, vertices: Float32Array, indices: Uint32Array, double_sided: bool) -> Result<u32> {
        let gpu = gpu()?;
        if vertices.len() % VERTEX_FLOATS != 0 || indices.len() % 3 != 0 {
            return Err(failure("a mesh needs twelve floats a vertex and three indices a triangle"));
        }
        let vertices = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("vertices"),
            contents: if vertices.is_empty() { &[0; 48] } else { bytemuck::cast_slice(&vertices) },
            usage: wgpu::BufferUsages::VERTEX,
        });
        let count = indices.len() as u32;
        let indices = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("indices"),
            contents: if indices.is_empty() { &[0; 12] } else { bytemuck::cast_slice(&indices) },
            usage: wgpu::BufferUsages::INDEX,
        });
        let mut meshes = self.stage.meshes.write().map_err(|_| failure("the meshes are unusable after a panic"))?;
        meshes.push(Mesh { vertices, indices, count, double_sided });
        Ok(meshes.len() as u32 - 1)
    }

    /// A texture of straight RGBA, `pixelated` to keep its texels square up close.
    #[napi]
    pub fn add_texture(&self, width: u32, height: u32, rgba: Uint8Array, pixelated: bool) -> Result<u32> {
        let gpu = gpu()?;
        if width == 0 || height == 0 || rgba.len() != (width * height * 4) as usize {
            return Err(failure(format!("a {width}×{height} texture needs {} bytes; it has {}", width * height * 4, rgba.len())));
        }
        let view = upload_texture(&gpu.device, &gpu.queue, width, height, &rgba);
        let sampler = if pixelated { &gpu.pixelated_sampler } else { &gpu.smooth_sampler };
        let group = material(&gpu.device, &gpu.material_layout, &view, sampler);
        let mut materials = self.stage.materials.write().map_err(|_| failure("the textures are unusable after a panic"))?;
        materials.push(group);
        Ok(materials.len() as u32 - 1)
    }

    /// Draws `worlds`, each the JSON of a frame and its instances, averaged as exposures, into
    /// straight RGBA `width` by `height`, off the main thread.
    #[napi]
    pub fn render(&self, width: u32, height: u32, worlds: Vec<String>, instances: Vec<Float32Array>) -> Result<AsyncTask<Render>> {
        if width == 0 || height == 0 {
            return Err(failure("an empty picture"));
        }
        Ok(AsyncTask::new(Render {
            stage: Arc::clone(&self.stage),
            width,
            height,
            worlds,
            instances: instances.iter().map(|rows| rows.to_vec()).collect(),
        }))
    }
}
