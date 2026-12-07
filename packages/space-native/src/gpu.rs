//! The GPU, made once a process and shared by every stage: the device, the layouts of what the
//! shaders bind, the samplers, and every pipeline a frame draws with.

use std::sync::{Arc, OnceLock};

use napi::bindgen_prelude::Result;

use crate::failure;
use crate::layout::{INSTANCE_FLOATS, INSTANCE_HEADER, VERTEX_FLOATS};
use crate::sky;
use crate::store::{Holds, SkyResources, material, upload_texture};
use crate::targets::Pool;

pub(crate) const COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub(crate) const NORMAL: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub(crate) const DEPTH_VIEW: wgpu::TextureFormat = wgpu::TextureFormat::R32Float;
pub(crate) const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
pub(crate) const SINGLE: wgpu::TextureFormat = wgpu::TextureFormat::R16Float;
pub(crate) const OUT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
pub(crate) const SPOT_SIZE: u32 = 2048;
/// Where the sky's four bindings start in the frame's group, after the frame's own.
pub(crate) const FRAME_SKY: u32 = 7;
/// Samples a pixel where a world asks for smooth edges: each pixel is lit once, and its edges are
/// covered by four samples, as wgpu draws on every GPU.
pub(crate) const MSAA: u32 = 4;

pub(crate) struct Passes {
    pub(crate) occlusion: wgpu::RenderPipeline,
    pub(crate) smooth: wgpu::RenderPipeline,
    /// By samples a pixel: one, then `MSAA`.
    pub(crate) composite: [wgpu::RenderPipeline; 2],
    pub(crate) pick_normal: wgpu::RenderPipeline,
    pub(crate) pick_depth: wgpu::RenderPipeline,
    /// Each sample composited apart, for clear things drawn over it with several samples.
    pub(crate) composite_samples: wgpu::RenderPipeline,
    pub(crate) outline: wgpu::RenderPipeline,
    pub(crate) rays: wgpu::RenderPipeline,
    pub(crate) tiles: wgpu::RenderPipeline,
    pub(crate) dilate: wgpu::RenderPipeline,
    pub(crate) focus: wgpu::RenderPipeline,
    pub(crate) bright: wgpu::RenderPipeline,
    pub(crate) across: wgpu::RenderPipeline,
    pub(crate) down: wgpu::RenderPipeline,
    pub(crate) resolve: wgpu::RenderPipeline,
    pub(crate) straight: wgpu::RenderPipeline,
}

pub(crate) struct Gpu {
    pub(crate) device: wgpu::Device,
    pub(crate) queue: wgpu::Queue,
    pub(crate) adapter: String,
    pub(crate) frame_layout: wgpu::BindGroupLayout,
    pub(crate) cast_layout: wgpu::BindGroupLayout,
    pub(crate) material_layout: wgpu::BindGroupLayout,
    /// A sky from a picture: its reflected levels, the picture, how they're sampled, and its light
    /// from everywhere as harmonics.
    pub(crate) sky_layout: wgpu::BindGroupLayout,
    pub(crate) sky_sampler: wgpu::Sampler,
    /// What a world without a picture sky binds there.
    pub(crate) no_sky: SkyResources,
    /// Post layouts by how many textures they read.
    pub(crate) post_layouts: Vec<wgpu::BindGroupLayout>,
    /// The layouts of the passes that read samples: the composites', and the pick's.
    pub(crate) composite_many_layout: wgpu::BindGroupLayout,
    pub(crate) composite_samples_layout: wgpu::BindGroupLayout,
    pub(crate) pick_layout: wgpu::BindGroupLayout,
    /// Scene pipelines, solid and clear: by samples a pixel (one, then `MSAA`), culled or not, by
    /// winding (counterclockwise, then mirrored).
    pub(crate) solid: [[[wgpu::RenderPipeline; 2]; 2]; 2],
    pub(crate) clear: [[[wgpu::RenderPipeline; 2]; 2]; 2],
    pub(crate) shadow: wgpu::RenderPipeline,
    pub(crate) passes: Passes,
    pub(crate) smooth_sampler: wgpu::Sampler,
    pub(crate) pixelated_sampler: wgpu::Sampler,
    pub(crate) shadow_sampler: wgpu::Sampler,
    pub(crate) white: wgpu::BindGroup,
    /// The sets of targets frames draw on, each frame on one of its own, so one frame's textures go
    /// up and another's pixels come back while the GPU draws a third.
    pub(crate) targets: Pool,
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
