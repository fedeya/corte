//! The GPU, made once a process and shared by every stage: the device, the layouts of what the
//! shaders bind that the passes share, the samplers, and the passes, each with its pipelines.

use std::sync::{Arc, OnceLock};

use napi::bindgen_prelude::Result;

use bytemuck::Zeroable;
use wgpu::util::DeviceExt;

use crate::failure;
use crate::frame::Passes;
use crate::layout::LAYER_MAPS;
use crate::sky;
use crate::store::{Holds, SkyResources, material, upload_texture};
use crate::targets::Pool;

pub(crate) const COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub(crate) const NORMAL: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub(crate) const DEPTH_VIEW: wgpu::TextureFormat = wgpu::TextureFormat::R32Float;
pub(crate) const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
/// A depth and the depth behind it, as occlusion's layers hold them: the nearest surface's in red,
/// where its thing ends in green.
pub(crate) const LAYER_DEPTHS: wgpu::TextureFormat = wgpu::TextureFormat::Rg32Float;
/// Widest blur in a tile and the part of it in front of the focal plane.
pub(crate) const FOCUS_REACH: wgpu::TextureFormat = wgpu::TextureFormat::Rg16Float;
pub(crate) const SINGLE: wgpu::TextureFormat = wgpu::TextureFormat::R16Float;
pub(crate) const OUT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

/// The format and row length must agree on both output paths.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Output {
    Display,
    Linear,
}

impl Output {
    pub(crate) fn for_layer(linear: bool) -> Self {
        if linear { Self::Linear } else { Self::Display }
    }

    pub(crate) fn format(self) -> wgpu::TextureFormat {
        match self {
            Self::Display => OUT,
            Self::Linear => COLOR,
        }
    }

    pub(crate) fn stride(self) -> u32 {
        match self {
            Self::Display => 4,
            Self::Linear => 8,
        }
    }
}

/// Where the sky's lighting bindings start in the frame group.
pub(crate) const FRAME_SKY: u32 = 7;
/// Where the frame binds how much light from all round reaches each pixel, for the solid things.
pub(crate) const AMBIENT_BINDING: u32 = 14;
/// Where the frame binds what the groups that reflect what's round them see, as cubes.
pub(crate) const CAPTURES_BINDING: u32 = 15;
/// Samples a pixel where a world asks for smooth edges: each pixel is lit once, and its edges are
/// covered by four samples, as wgpu draws on every GPU.
pub(crate) const MSAA: u32 = 4;
/// Where a mesh's surface group binds its pictures: its finish, its glow map, and its layer maps,
/// one texture of `LAYER_MAPS` layers: its coat and thin film, its anisotropy, its sheen; and where
/// it binds what it says of its glow and its alpha.
pub(crate) const SURFACE_PICTURES: [u32; 3] = [0, 2, 3];
pub(crate) const SURFACE_UNIFORM: u32 = 5;
/// Where a surface group binds the points a cloud's cards are moved to, eight floats a point.
pub(crate) const SURFACE_POINTS: u32 = 6;

/// The layouts of what the shaders bind that more than one pass, or a stage, binds by.
pub(crate) struct Layouts {
    /// A view of a world: the frame's uniform, the shadow maps, the lamps, the joints and the sky.
    pub(crate) frame: wgpu::BindGroupLayout,
    pub(crate) transmission: wgpu::BindGroupLayout,
    pub(crate) record: wgpu::BindGroupLayout,
    pub(crate) contact: wgpu::BindGroupLayout,
    pub(crate) boundary: wgpu::BindGroupLayout,
    pub(crate) volume: wgpu::BindGroupLayout,
    /// Texture inputs left for authored shaders after binding the scene and material.
    pub(crate) surface_inputs: usize,
    pub(crate) glass_inputs: usize,
    /// A shadow map's: the matrix it's seen through, and the joints.
    pub(crate) cast: wgpu::BindGroupLayout,
    /// A texture and how it's sampled.
    pub(crate) material: wgpu::BindGroupLayout,
    /// A mesh's own surface: its finish, how they're sampled, its glow map, its layer maps, and
    /// what it says of its glow and its alpha (`SURFACE_PICTURES`).
    pub(crate) surface: wgpu::BindGroupLayout,
    /// A sky from a picture: its reflected levels, the picture, how they're sampled, and its light
    /// from everywhere as harmonics.
    pub(crate) sky: wgpu::BindGroupLayout,
    /// The passes over the whole picture, by how many textures they read whole.
    pub(crate) post: Vec<wgpu::BindGroupLayout>,
    pub(crate) film: wgpu::BindGroupLayout,
}

pub(crate) struct Gpu {
    pub(crate) empty_visibility: std::sync::OnceLock<crate::frame::visibility::Index>,
    pub(crate) device: wgpu::Device,
    pub(crate) queue: wgpu::Queue,
    pub(crate) adapter: String,
    pub(crate) layouts: Layouts,
    pub(crate) passes: Passes,
    pub(crate) sky_sampler: wgpu::Sampler,
    /// What a world without a picture sky binds there.
    pub(crate) no_sky: SkyResources,
    pub(crate) smooth_sampler: wgpu::Sampler,
    pub(crate) pixelated_sampler: wgpu::Sampler,
    pub(crate) shadow_sampler: wgpu::Sampler,
    pub(crate) white: crate::store::Material,
    /// A texel of white, as numbers: what a mesh's surface binds where it has no picture.
    pub(crate) white_view: wgpu::TextureView,
    /// A texel of white in each layer: what a mesh's surface binds where it has no layer maps.
    pub(crate) white_layers: wgpu::TextureView,
    /// What a mesh's surface binds for points when it draws none: one point of zeros.
    pub(crate) no_points: wgpu::Buffer,
    /// What a frame binds for its captures when it has none: one cube of nothing.
    pub(crate) no_captures: wgpu::TextureView,
    /// What a cloud's cards say of their own surface: no glow, and their picture's alpha covers.
    pub(crate) cloud_surface: wgpu::Buffer,
    /// The table rectangle lights read their glossy light from (frame/area).
    pub(crate) area_table: wgpu::Buffer,
    /// The sets of targets frames draw on, each frame on one of its own, so one frame's textures go
    /// up and another's pixels come back while the GPU draws a third.
    pub(crate) targets: Pool,
}

static GPU: OnceLock<std::result::Result<Gpu, String>> = OnceLock::new();

pub(crate) fn gpu() -> Result<&'static Gpu> {
    GPU.get_or_init(|| pollster::block_on(Gpu::new())).as_ref().map_err(failure)
}

/// What every pass shares and the sky's functions, the sky's bindings where each pipeline has room
/// for them: after the frame's own in the scene, in a group of their own after a composite's
/// textures. Passes that never read the sky leave them unbound.
pub(crate) fn common(group: u32, first: u32) -> String {
    let mut sky = include_str!("sky.wgsl").replace("SKY_GROUP", &group.to_string());
    for index in 0..4 {
        sky = sky.replace(&format!("SKY_BINDING_{index}"), &(first + index).to_string());
    }
    format!("{}\n{sky}", include_str!("common.wgsl"))
}

pub(crate) fn entry(binding: u32, visibility: wgpu::ShaderStages, ty: wgpu::BindingType) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry { binding, visibility, ty, count: None }
}

fn uniform_entry(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    entry(binding, visibility, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None })
}

pub(crate) fn storage_entry(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    entry(binding, visibility, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None })
}

fn texture_entry(binding: u32, sample_type: wgpu::TextureSampleType, view_dimension: wgpu::TextureViewDimension) -> wgpu::BindGroupLayoutEntry {
    entry(binding, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Texture { sample_type, view_dimension, multisampled: false })
}

/// A pass over the whole picture's layout: the frame's uniform, then its textures, read whole, or
/// sample by sample where `multisampled`.
pub(crate) fn sampled_layout(device: &wgpu::Device, multisampled: &[bool]) -> wgpu::BindGroupLayout {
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

fn sky_entries(first: u32) -> [wgpu::BindGroupLayoutEntry; 4] {
    let filtered = wgpu::TextureSampleType::Float { filterable: true };
    let fragment = wgpu::ShaderStages::FRAGMENT;
    [
        texture_entry(first, filtered, wgpu::TextureViewDimension::D2),
        texture_entry(first + 1, filtered, wgpu::TextureViewDimension::D2),
        entry(first + 2, fragment, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
        uniform_entry(first + 3, fragment),
    ]
}

/// Only the composite draws the sky picture. Keep its binding out of both
/// scene layouts and their bind groups, leaving room for ambient visibility.
pub(crate) fn sky_lighting<T>([reflection, _, sampler, harmonics]: [T; 4]) -> [T; 3] {
    [reflection, sampler, harmonics]
}

fn frame_entries(transmission: bool, queries: bool) -> Vec<wgpu::BindGroupLayoutEntry> {
    let both = wgpu::ShaderStages::VERTEX_FRAGMENT;
    let fragment = wgpu::ShaderStages::FRAGMENT;
    let mut entries = vec![
        uniform_entry(0, both),
        texture_entry(1, wgpu::TextureSampleType::Depth, wgpu::TextureViewDimension::D2),
        entry(2, fragment, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison)),
        storage_entry(3, fragment),
        texture_entry(4, wgpu::TextureSampleType::Depth, wgpu::TextureViewDimension::D2Array),
        storage_entry(5, fragment),
        storage_entry(6, both),
        storage_entry(crate::frame::area::TABLE_BINDING, fragment),
        crate::frame::visibility::layout(queries),
    ];
    entries.extend(sky_lighting(sky_entries(FRAME_SKY)));
    entries.push(texture_entry(CAPTURES_BINDING, wgpu::TextureSampleType::Float { filterable: true }, wgpu::TextureViewDimension::CubeArray));
    let raw = wgpu::TextureSampleType::Float { filterable: false };
    if transmission {
        for binding in 11..=13 {
            entries.push(texture_entry(binding, if binding == 13 { wgpu::TextureSampleType::Float { filterable: true } } else { raw }, if binding == 12 { wgpu::TextureViewDimension::D2Array } else { wgpu::TextureViewDimension::D2 }));
        }
    } else {
        entries.push(texture_entry(AMBIENT_BINDING, wgpu::TextureSampleType::Float { filterable: true }, wgpu::TextureViewDimension::D2));
    }
    entries
}

fn shader_inputs(limit: u32, frame: &[wgpu::BindGroupLayoutEntry]) -> usize {
    let textures = frame.iter()
        .filter(|entry| matches!(entry.ty, wgpu::BindingType::Texture { .. }) && entry.visibility.contains(wgpu::ShaderStages::FRAGMENT))
        .count();
    // Albedo and normal map each occupy a separate material group.
    (limit as usize).saturating_sub(textures + SURFACE_PICTURES.len() + 2).min(6)
}

#[cfg(test)]
#[test]
fn captures_preserve_shader_inputs_on_sixteen_texture_devices() {
    assert_eq!(shader_inputs(16, &frame_entries(false, false)), 6);
    assert_eq!(shader_inputs(16, &frame_entries(true, false)), 4);
    assert_eq!(shader_inputs(18, &frame_entries(true, false)), 6);
    assert_eq!(shader_inputs(16, &volume_entries(false)), 4);
    assert_eq!(shader_inputs(18, &volume_entries(false)), 6);
}

fn volume_entries(queries: bool) -> Vec<wgpu::BindGroupLayoutEntry> {
    let mut entries = frame_entries(true, queries);
    entries.push(storage_entry(18, wgpu::ShaderStages::FRAGMENT));
    entries
}

fn contact_entries(queries: bool) -> Vec<wgpu::BindGroupLayoutEntry> {
    let mut contact = frame_entries(false, queries);
    contact.retain(|entry| entry.binding != AMBIENT_BINDING);
    contact.push(storage_entry(18, wgpu::ShaderStages::FRAGMENT));
    contact.push(texture_entry(20, wgpu::TextureSampleType::Float { filterable: false }, wgpu::TextureViewDimension::D2Array));
    contact
}

#[test]
fn panel_visibility_and_refraction_leave_room_for_film_values_and_status() {
    for queries in [false, true] {
        for entries in [volume_entries(queries), contact_entries(queries)] {
            let mut bindings = std::collections::HashSet::new();
            let mut storage = 0;
            for entry in entries {
                assert!(bindings.insert(entry.binding));
                if entry.visibility.contains(wgpu::ShaderStages::FRAGMENT)
                    && matches!(entry.ty, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { .. }, .. })
                {
                    storage += 1;
                }
            }
            assert!(storage + 2 <= wgpu::Limits::default().max_storage_buffers_per_shader_stage);
        }
    }
}

impl Layouts {
    fn new(device: &wgpu::Device) -> Self {
        let fragment = wgpu::ShaderStages::FRAGMENT;
        let filtered = wgpu::TextureSampleType::Float { filterable: true };
        let limit = device.limits().max_sampled_textures_per_shader_stage;
        let queries = crate::frame::visibility::hardware(device);
        let solid = frame_entries(false, queries);
        let glass = frame_entries(true, queries);
        let volume = volume_entries(queries);
        let contact = contact_entries(queries);
        Layouts {
            frame: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("frame"), entries: &solid }),
            transmission: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("transmission"), entries: &glass }),
            volume: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("volume"), entries: &volume }),
            contact: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("contact"), entries: &contact }),
            record: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("contact vertices"),
                entries: &[uniform_entry(0, wgpu::ShaderStages::VERTEX), storage_entry(6, wgpu::ShaderStages::VERTEX),
                    uniform_entry(19, wgpu::ShaderStages::VERTEX_FRAGMENT),
                    entry(21, fragment, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None }),
                    storage_entry(22, wgpu::ShaderStages::VERTEX), uniform_entry(23, wgpu::ShaderStages::VERTEX_FRAGMENT)],
            }),
            boundary: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("boundary"),
                entries: &[uniform_entry(0, wgpu::ShaderStages::VERTEX), storage_entry(6, wgpu::ShaderStages::VERTEX), uniform_entry(19, wgpu::ShaderStages::VERTEX)],
            }),
            surface_inputs: shader_inputs(limit, &solid),
            glass_inputs: shader_inputs(limit, &glass),
            cast: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("cast"),
                entries: &[uniform_entry(0, wgpu::ShaderStages::VERTEX), storage_entry(1, wgpu::ShaderStages::VERTEX)],
            }),
            material: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("material"),
                entries: &[texture_entry(0, filtered, wgpu::TextureViewDimension::D2), entry(1, fragment, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering))],
            }),
            surface: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("surface"),
                entries: &[
                    texture_entry(SURFACE_PICTURES[0], filtered, wgpu::TextureViewDimension::D2),
                    entry(1, fragment, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
                    texture_entry(SURFACE_PICTURES[1], filtered, wgpu::TextureViewDimension::D2),
                    texture_entry(SURFACE_PICTURES[2], filtered, wgpu::TextureViewDimension::D2Array),
                    uniform_entry(SURFACE_UNIFORM, fragment),
                    storage_entry(SURFACE_POINTS, wgpu::ShaderStages::VERTEX),
                ],
            }),
            sky: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("sky"), entries: &sky_entries(0) }),
            film: device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("film camera"),
                entries: &[
                    uniform_entry(0, fragment),
                    texture_entry(1, filtered, wgpu::TextureViewDimension::D2),
                    texture_entry(2, wgpu::TextureSampleType::Float { filterable: false }, wgpu::TextureViewDimension::D2),
                    texture_entry(3, wgpu::TextureSampleType::Float { filterable: false }, wgpu::TextureViewDimension::D2),
                ],
            }),
            post: (0..=4).map(|textures| sampled_layout(device, &vec![false; textures])).collect(),
        }
    }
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
        let queries = adapter.features().contains(wgpu::Features::EXPERIMENTAL_RAY_QUERY);
        let mut limits = wgpu::Limits {
            max_texture_dimension_2d: 8192,
            max_sampled_textures_per_shader_stage: adapter.limits().max_sampled_textures_per_shader_stage.min(18),
            ..wgpu::Limits::default()
        }.using_resolution(adapter.limits());
        if queries {
            limits = limits.using_acceleration_structure_values(adapter.limits());
        }
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                label: Some("corte space"),
                // When it can: a measure reads how long each step of a frame takes on it.
                required_features: adapter.features() & (wgpu::Features::TIMESTAMP_QUERY | wgpu::Features::EXPERIMENTAL_RAY_QUERY),
                // wgpu 30 gates ray queries behind the experimental feature token.
                experimental_features: unsafe { wgpu::ExperimentalFeatures::enabled() },
                required_limits: limits,
                ..Default::default()
            })
            .await
            .map_err(|error| format!("The GPU {} won't draw: {error}", info.name))?;
        // Errors outside a frame's scope are reported, not fatal: a frame's own fail it.
        device.on_uncaptured_error(Arc::new(|error| eprintln!("corte space: {error}")));

        let layouts = Layouts::new(&device);
        let passes = Passes::new(&device, &layouts);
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
        let white_view = upload_texture(&device, &queue, &passes.mipmap, 1, 1, &[255, 255, 255, 255], Holds::Data);
        let white_layers = crate::store::upload_layers(&device, &queue, &passes.mipmap, 1, 1, LAYER_MAPS, &[255; 4 * LAYER_MAPS as usize]);
        let white = crate::store::Material { opaque: true, ..material(&device, &layouts.material, &white_view, &smooth_sampler) };
        let no_points = device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("no points"), contents: &[0; 32], usage: wgpu::BufferUsages::STORAGE });
        let mut card = crate::layout::SurfaceUniform::zeroed();
        card.cutoff = 0.5;
        card.blends = 1.0;
        let cloud_surface = device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("cloud surface"), contents: bytemuck::bytes_of(&card), usage: wgpu::BufferUsages::UNIFORM });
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
        let no_sky = SkyResources::new(&device, &queue, &layouts.sky, &sky_sampler, &dark(), &dark(), &[[0.0; 4]; 9]);
        let no_captures = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("no captures"),
                size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 6 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: COLOR,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::CubeArray), ..Default::default() });
        let area_table = device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("area table"), contents: bytemuck::cast_slice(&crate::frame::area::table()), usage: wgpu::BufferUsages::STORAGE });
        Ok(Self {
            empty_visibility: Default::default(),
            adapter: format!("{} ({:?})", info.name, info.backend),
            device,
            queue,
            layouts,
            passes,
            sky_sampler,
            no_sky,
            smooth_sampler,
            pixelated_sampler,
            shadow_sampler,
            white,
            white_view,
            white_layers,
            no_points,
            no_captures,
            cloud_surface,
            area_table,
            targets: Pool::new(),
        })
    }
}
