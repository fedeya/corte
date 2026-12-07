//! What a stage holds on the GPU: the meshes, textures and skies one source of 3D draws with,
//! uploaded once and drawn every frame.

use std::sync::RwLock;

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use crate::layout::VERTEX_FLOATS;
use crate::{failure, gpu, sky, tangents};

/// What a texture holds: colors, encoded as sRGB and decoded when sampled, or numbers, as a
/// finish's roughness and metalness, read as they are.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Holds {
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
pub(crate) fn upload_texture(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32, rgba: &[u8], holds: Holds) -> wgpu::TextureView {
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
pub(crate) struct SkyResources {
    reflected: wgpu::TextureView,
    picture: wgpu::TextureView,
    harmonics: wgpu::Buffer,
    pub(crate) group: wgpu::BindGroup,
}

impl SkyResources {
    pub(crate) fn new(gpu_device: &wgpu::Device, queue: &wgpu::Queue, layout: &wgpu::BindGroupLayout, sampler: &wgpu::Sampler, reflected: &[sky::Picture], picture: &[sky::Picture], harmonics: &[[f32; 4]; 9]) -> Self {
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
    pub(crate) fn bindings<'a>(&'a self, first: u32, sampler: &'a wgpu::Sampler) -> [wgpu::BindGroupEntry<'a>; 4] {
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

pub(crate) fn material(device: &wgpu::Device, layout: &wgpu::BindGroupLayout, view: &wgpu::TextureView, sampler: &wgpu::Sampler) -> wgpu::BindGroup {
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("material"),
        layout,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(view) },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(sampler) },
        ],
    })
}

pub(crate) struct Mesh {
    pub(crate) vertices: wgpu::Buffer,
    pub(crate) indices: wgpu::Buffer,
    pub(crate) count: u32,
    pub(crate) double_sided: bool,
    /// The texture its roughness (green) and metalness (blue) are read from, pixel by pixel, or -1.
    pub(crate) finish: i32,
}

/// The meshes, textures and skies one source draws with, each numbered by the order it was added in.
pub(crate) struct Stage {
    pub(crate) meshes: RwLock<Vec<Mesh>>,
    pub(crate) materials: RwLock<Vec<wgpu::BindGroup>>,
    pub(crate) skies: RwLock<Vec<StagedSky>>,
}

/// A sky from a picture, on the GPU.
pub(crate) struct StagedSky {
    pub(crate) resources: SkyResources,
    /// How wide the picture it draws is, and how many levels it has.
    pub(crate) width: u32,
    pub(crate) levels: u32,
    /// How many reflected levels, a mirror's to chalk's.
    pub(crate) reflected: u32,
}

impl Stage {
    pub(crate) fn new() -> Self {
        Self { meshes: RwLock::new(Vec::new()), materials: RwLock::new(Vec::new()), skies: RwLock::new(Vec::new()) }
    }

    /// A mesh, its vertices and triangles as `api::Renderer::add_mesh` takes them.
    pub(crate) fn add_mesh(&self, vertices: &[f32], indices: &[u32], double_sided: bool, finish: i32, make_tangents: bool) -> Result<u32> {
        let gpu = gpu()?;
        if vertices.len() % VERTEX_FLOATS != 0 || indices.len() % 3 != 0 {
            return Err(failure("a mesh needs twenty-four floats a vertex and three indices a triangle"));
        }
        if let Some(corner) = indices.iter().find(|&&corner| corner as usize >= vertices.len() / VERTEX_FLOATS) {
            return Err(failure(format!("a triangle names vertex {corner}, and there are {}", vertices.len() / VERTEX_FLOATS)));
        }
        let (vertices, indices) = if make_tangents { tangents::made(vertices, indices) } else { (vertices.to_vec(), indices.to_vec()) };
        let textures = self.materials.read().map_err(|_| failure("the textures are unusable after a panic"))?.len();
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
        let mut meshes = self.meshes.write().map_err(|_| failure("the meshes are unusable after a panic"))?;
        meshes.push(Mesh { vertices, indices, count, double_sided, finish });
        Ok(meshes.len() as u32 - 1)
    }

    /// A texture of straight RGBA, as `api::Renderer::add_texture` takes it.
    pub(crate) fn add_texture(&self, width: u32, height: u32, rgba: &[u8], pixelated: bool, color: bool) -> Result<u32> {
        let gpu = gpu()?;
        if width == 0 || height == 0 || rgba.len() != (width * height * 4) as usize {
            return Err(failure(format!("a {width}×{height} texture needs {} bytes; it has {}", width * height * 4, rgba.len())));
        }
        let view = upload_texture(&gpu.device, &gpu.queue, width, height, rgba, if color { Holds::Color } else { Holds::Data });
        let sampler = if pixelated { &gpu.pixelated_sampler } else { &gpu.smooth_sampler };
        let group = material(&gpu.device, &gpu.layouts.material, &view, sampler);
        let mut materials = self.materials.write().map_err(|_| failure("the textures are unusable after a panic"))?;
        materials.push(group);
        Ok(materials.len() as u32 - 1)
    }

    /// A sky from a picture, as `api::Renderer::add_panorama` takes it.
    pub(crate) fn add_panorama(&self, width: u32, height: u32, rgb: &[f32]) -> Result<u32> {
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
            resources: SkyResources::new(&gpu.device, &gpu.queue, &gpu.layouts.sky,&gpu.sky_sampler, &prepared.reflected, &drawn, &prepared.harmonics),
        };
        let mut skies = self.skies.write().map_err(|_| failure("the skies are unusable after a panic"))?;
        skies.push(staged);
        Ok(skies.len() as u32 - 1)
    }
}
