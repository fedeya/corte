//! What a stage holds on the GPU: the meshes, textures and skies one source of 3D draws with,
//! uploaded once and drawn every frame.

use std::sync::{Arc, RwLock};

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use bytemuck::Zeroable;

use crate::frame::mipmap::Mipmap;
use crate::gpu::{Gpu, SURFACE_PICTURES, SURFACE_POINTS, SURFACE_UNIFORM};
use crate::layout::{LAYER_MAPS, SurfaceUniform, VERTEX_FLOATS, Vertex};
use crate::{failure, gpu, sky, tangents};

/// What a texture holds: colors, encoded as sRGB and decoded when sampled, or numbers, as a
/// finish's roughness and metalness, read as they are.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Holds {
    Color,
    Data,
}

/// Uploads mip 0 of a straight RGBA texture and encodes GPU mipmap generation (`1..levels`) into
/// `encoder` when the texture has more than one level. Returns the view and whether `encoder`
/// recorded work that must be submitted.
pub(crate) fn upload_texture_into(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    mipmap: &Mipmap,
    encoder: &mut wgpu::CommandEncoder,
    width: u32,
    height: u32,
    rgba: &[u8],
    holds: Holds,
) -> (wgpu::TextureView, bool) {
    let levels = 32 - width.max(height).leading_zeros();
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("texture"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: levels,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: if holds == Holds::Color { wgpu::TextureFormat::Rgba8UnormSrgb } else { wgpu::TextureFormat::Rgba8Unorm },
        usage: wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_DST
            | if levels > 1 { wgpu::TextureUsages::RENDER_ATTACHMENT } else { wgpu::TextureUsages::empty() },
        view_formats: &[],
    });
    queue.write_texture(
        wgpu::TexelCopyTextureInfo { texture: &texture, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
        rgba,
        wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(4 * width), rows_per_image: Some(height) },
        wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
    );
    let generated = levels > 1;
    if generated {
        mipmap.generate(device, encoder, &texture, levels, holds);
    }
    (texture.create_view(&Default::default()), generated)
}

/// Pictures of numbers of one size as the layers of one texture, `rgba` the layers one after
/// another, each with its mipmaps, as a mesh's layer maps are: one binding however many it reads.
pub(crate) fn upload_layers(device: &wgpu::Device, queue: &wgpu::Queue, mipmap: &Mipmap, width: u32, height: u32, layers: u32, rgba: &[u8]) -> wgpu::TextureView {
    let levels = 32 - width.max(height).leading_zeros();
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("layer maps"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: layers },
        mip_level_count: levels,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_DST
            | if levels > 1 { wgpu::TextureUsages::RENDER_ATTACHMENT } else { wgpu::TextureUsages::empty() },
        view_formats: &[],
    });
    queue.write_texture(
        wgpu::TexelCopyTextureInfo { texture: &texture, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
        rgba,
        wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(4 * width), rows_per_image: Some(height) },
        wgpu::Extent3d { width, height, depth_or_array_layers: layers },
    );
    if levels > 1 {
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("layer mipmaps") });
        for layer in 0..layers {
            mipmap.generate_layer(device, &mut encoder, &texture, levels, Holds::Data, layer);
        }
        queue.submit([encoder.finish()]);
    }
    texture.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default() })
}

/// A texture with its mipmaps, each level the GPU box-filtered half of the one before: colors
/// averaged as light, in linear, and their alpha and numbers as they are.
pub(crate) fn upload_texture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    mipmap: &Mipmap,
    width: u32,
    height: u32,
    rgba: &[u8],
    holds: Holds,
) -> wgpu::TextureView {
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("texture mipmaps") });
    let (view, generated) = upload_texture_into(device, queue, mipmap, &mut encoder, width, height, rgba, holds);
    if generated {
        queue.submit([encoder.finish()]);
    }
    view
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

pub(crate) struct Material {
    pub(crate) group: wgpu::BindGroup,
    pub(crate) view: wgpu::TextureView,
    pub(crate) sampler: wgpu::Sampler,
    /// Whether every pixel of its picture is known to be opaque.
    pub(crate) opaque: bool,
}

pub(crate) fn material(device: &wgpu::Device, layout: &wgpu::BindGroupLayout, view: &wgpu::TextureView, sampler: &wgpu::Sampler) -> Material {
    let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("material"),
        layout,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(view) },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(sampler) },
        ],
    });
    Material { group, view: view.clone(), sampler: sampler.clone(), opaque: false }
}

/// What a mesh's surface holds of its own, as `api::Renderer::add_mesh` takes it: the textures
/// added before it that it reads pixel by pixel, each -1 without one, the color it glows in, and
/// where its picture's alpha cuts it out.
pub(crate) struct Surface {
    /// Its roughness (green) and metalness (blue).
    pub(crate) finish: i32,
    /// The colors it glows in, times `glow`.
    pub(crate) glow_map: i32,
    /// Its layer maps, from `Stage::add_layers`: how much clear coat it has (red), the coat's
    /// roughness (green), how much thin film (blue) and how thick (alpha); its anisotropy; its
    /// sheen; its volume.
    pub(crate) layers: i32,
    /// The color it glows in, linear, or none to glow in its own.
    pub(crate) glow: Option<[f32; 3]>,
    /// The alpha below which its picture cuts it out; 0 reads no alpha.
    pub(crate) cutoff: f32,
    /// Whether its picture's alpha is how much light it lets through, which the cutoff only cuts
    /// its shadow by.
    pub(crate) blend: bool,
}

/// Whether what a mesh covers can be cut away where it's drawn.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Cuts {
    Never,
    /// By its picture's alpha, if it has a picture that isn't opaque.
    ByPicture,
    /// By its own alpha, or as a sprite's round card, which `vs_scene` tells by its vertices.
    Always,
}

impl Cuts {
    fn of(vertices: &[Vertex], cutoff: f32) -> Self {
        let round = |v: &Vertex| v.joints[3] == -2.0 || v.joints[3] == -5.0;
        if vertices.iter().any(|v| round(v) || (cutoff > 0.0 && v.color[3] != 1.0)) {
            Self::Always
        } else if cutoff > 0.0 {
            Self::ByPicture
        } else {
            Self::Never
        }
    }
}

pub(crate) struct Mesh {
    pub(crate) geometry: Option<crate::frame::visibility::Geometry>,
    pub(crate) vertices: wgpu::Buffer,
    pub(crate) indices: wgpu::Buffer,
    pub(crate) count: u32,
    pub(crate) cuts: Cuts,
    /// Its surface's pictures and what it says of its glow and its alpha, as the scene binds them.
    pub(crate) surface: wgpu::BindGroup,
}

/// The surface a cloud's cards are drawn with: no pictures of their own, and `points`, the
/// exposure's column of its points, to move them to.
pub(crate) fn cloud_group(gpu: &Gpu, points: wgpu::BindingResource<'_>) -> wgpu::BindGroup {
    let white = || wgpu::BindingResource::TextureView(&gpu.white_view);
    gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("cloud"),
        layout: &gpu.layouts.surface,
        entries: &[
            wgpu::BindGroupEntry { binding: SURFACE_PICTURES[0], resource: white() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&gpu.smooth_sampler) },
            wgpu::BindGroupEntry { binding: SURFACE_PICTURES[1], resource: white() },
            wgpu::BindGroupEntry { binding: SURFACE_PICTURES[2], resource: wgpu::BindingResource::TextureView(&gpu.white_layers) },
            wgpu::BindGroupEntry { binding: SURFACE_UNIFORM, resource: gpu.cloud_surface.as_entire_binding() },
            wgpu::BindGroupEntry { binding: SURFACE_POINTS, resource: points },
        ],
    })
}

/// The meshes, textures and skies one source draws with, each numbered by the order it was added in.
pub struct Stage {
    pub(crate) meshes: RwLock<Vec<Mesh>>,
    pub(crate) materials: RwLock<Vec<Material>>,
    /// Meshes' layer maps, numbered apart from textures, in the order added.
    pub(crate) layers: RwLock<Vec<wgpu::TextureView>>,
    pub(crate) programs: RwLock<Vec<std::sync::Arc<crate::frame::program::Program>>>,
    pub(crate) skies: RwLock<Vec<StagedSky>>,
    /// All stages of one prepared source share its simulation lifetime, never its geometry.
    pub(crate) lease: Arc<Lease>,
}

pub(crate) struct Lease(pub(crate) u64);

impl Lease {
    pub(crate) fn new() -> Self {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        Self(NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        crate::frame::simulate::release(self.0);
    }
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
    pub(crate) fn new(lease: Arc<Lease>) -> Self {
        Self { programs: RwLock::default(), meshes: RwLock::new(Vec::new()), materials: RwLock::new(Vec::new()), layers: RwLock::default(), skies: RwLock::new(Vec::new()), lease }
    }

    /// A mesh's surface as the scene binds it: its pictures, white where it has none, and what it
    /// says of its glow and its alpha.
    fn surface_group(&self, gpu: &Gpu, surface: &Surface) -> Result<wgpu::BindGroup> {
        let views = self.materials.read().map_err(|_| failure("the textures are unusable after a panic"))?;
        let pictures = [("finish", surface.finish), ("glow map", surface.glow_map)]
            .map(|(what, index)| match index {
                -1 => Ok(&gpu.white_view),
                index => usize::try_from(index)
                    .ok()
                    .and_then(|index| views.get(index)).map(|texture| &texture.view)
                    .ok_or_else(|| failure(format!("no texture {index} to read a mesh's {what} from; there are {}", views.len()))),
            });
        let [finish, glow_map] = pictures;
        let (finish, glow_map) = (finish?, glow_map?);
        let layered = self.layers.read().map_err(|_| failure("the layer maps are unusable after a panic"))?;
        let layers = match surface.layers {
            -1 => &gpu.white_layers,
            index => usize::try_from(index)
                .ok()
                .and_then(|index| layered.get(index))
                .ok_or_else(|| failure(format!("no layer maps {index} to read a mesh's coat, film, anisotropy and sheen from; there are {}", layered.len())))?,
        };
        let mut uniform = SurfaceUniform::zeroed();
        uniform.glow = surface.glow.unwrap_or([0.0; 3]);
        uniform.glows = if surface.glow.is_some() { 1.0 } else { 0.0 };
        uniform.cutoff = surface.cutoff;
        uniform.blends = if surface.blend { 1.0 } else { 0.0 };
        let said = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("surface"), contents: bytemuck::bytes_of(&uniform), usage: wgpu::BufferUsages::UNIFORM });
        fn picture(binding: u32, view: &wgpu::TextureView) -> wgpu::BindGroupEntry<'_> {
            wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(view) }
        }
        Ok(gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("surface"),
            layout: &gpu.layouts.surface,
            entries: &[
                picture(SURFACE_PICTURES[0], finish),
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&gpu.smooth_sampler) },
                picture(SURFACE_PICTURES[1], glow_map),
                picture(SURFACE_PICTURES[2], layers),
                wgpu::BindGroupEntry { binding: SURFACE_UNIFORM, resource: said.as_entire_binding() },
                wgpu::BindGroupEntry { binding: SURFACE_POINTS, resource: gpu.no_points.as_entire_binding() },
            ],
        }))
    }

    /// A mesh, its vertices and triangles as `api::Renderer::add_mesh` takes them.
    pub(crate) fn add_mesh(&self, vertices: &[f32], indices: &[u32], surface: &Surface, make_tangents: bool) -> Result<u32> {
        let gpu = gpu()?;
        if vertices.len() % VERTEX_FLOATS != 0 || indices.len() % 3 != 0 {
            return Err(failure(format!("a mesh needs {VERTEX_FLOATS} floats a vertex and three indices a triangle")));
        }
        if let Some(corner) = indices.iter().find(|&&corner| corner as usize >= vertices.len() / VERTEX_FLOATS) {
            return Err(failure(format!("a triangle names vertex {corner}, and there are {}", vertices.len() / VERTEX_FLOATS)));
        }
        let (vertices, indices) = if make_tangents { tangents::made(vertices, indices) } else { (vertices.to_vec(), indices.to_vec()) };
        let geometry = crate::frame::visibility::Geometry::new(&gpu.device, bytemuck::cast_slice(&vertices), &indices, surface.cutoff);
        let input = geometry.usage();
        let cuts = Cuts::of(bytemuck::cast_slice(&vertices), surface.cutoff);
        let surface = self.surface_group(gpu, surface)?;
        let vertices = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("vertices"),
            contents: if vertices.is_empty() { &[0; VERTEX_FLOATS * 4] } else { bytemuck::cast_slice(&vertices) },
            usage: wgpu::BufferUsages::VERTEX | input,
        });
        let count = indices.len() as u32;
        let indices = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("indices"),
            contents: if indices.is_empty() { &[0; 12] } else { bytemuck::cast_slice(&indices) },
            usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::STORAGE | input,
        });
        let mut meshes = self.meshes.write().map_err(|_| failure("the meshes are unusable after a panic"))?;
        meshes.push(Mesh { geometry: Some(geometry), vertices, indices, count, cuts, surface });
        Ok(meshes.len() as u32 - 1)
    }

    /// A texture of straight RGBA, as `api::Renderer::add_texture` takes it.
    pub(crate) fn add_texture(&self, width: u32, height: u32, rgba: &[u8], pixelated: bool, color: bool) -> Result<u32> {
        let gpu = gpu()?;
        if width == 0 || height == 0 || rgba.len() != (width * height * 4) as usize {
            return Err(failure(format!("a {width}×{height} texture needs {} bytes; it has {}", width * height * 4, rgba.len())));
        }
        let view = upload_texture(&gpu.device, &gpu.queue, &gpu.passes.mipmap, width, height, rgba, if color { Holds::Color } else { Holds::Data });
        let sampler = if pixelated { &gpu.pixelated_sampler } else { &gpu.smooth_sampler };
        let opaque = rgba.chunks_exact(4).all(|pixel| pixel[3] == 255);
        let group = Material { opaque, ..material(&gpu.device, &gpu.layouts.material, &view, sampler) };
        let mut materials = self.materials.write().map_err(|_| failure("the textures are unusable after a panic"))?;
        materials.push(group);
        Ok(materials.len() as u32 - 1)
    }

    /// A mesh's layer maps, `LAYER_MAPS` pictures of numbers one after another in `rgba`, as
    /// `api::Renderer::add_layers` takes them. Numbered apart from textures, in the order added.
    pub(crate) fn add_layers(&self, width: u32, height: u32, rgba: &[u8]) -> Result<u32> {
        let gpu = gpu()?;
        let bytes = (width * height * 4 * LAYER_MAPS) as usize;
        if width == 0 || height == 0 || rgba.len() != bytes {
            return Err(failure(format!("{LAYER_MAPS} layer maps of {width}×{height} need {bytes} bytes; they have {}", rgba.len())));
        }
        let view = upload_layers(&gpu.device, &gpu.queue, &gpu.passes.mipmap, width, height, LAYER_MAPS, rgba);
        let mut layers = self.layers.write().map_err(|_| failure("the layer maps are unusable after a panic"))?;
        layers.push(view);
        Ok(layers.len() as u32 - 1)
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

#[cfg(test)]
mod tests {
    use super::*;
    use bytemuck::Zeroable;

    #[test]
    fn a_mesh_is_whole_unless_its_alpha_its_picture_or_a_round_card_cuts_it() {
        let corner = |alpha: f32, joint: f32| Vertex { color: [1.0, 1.0, 1.0, alpha], joints: [0.0, 0.0, 0.0, joint], ..Vertex::zeroed() };
        assert_eq!(Cuts::of(&[corner(1.0, 0.0)], 0.0), Cuts::Never);
        assert_eq!(Cuts::of(&[corner(0.0, 0.0)], 0.0), Cuts::Never, "an opaque surface reads no alpha");
        assert_eq!(Cuts::of(&[corner(1.0, 0.0)], 0.5), Cuts::ByPicture);
        assert_eq!(Cuts::of(&[corner(1.0, 0.0), corner(0.75, 0.0)], 0.5), Cuts::Always);
        for round in [-2.0, -5.0] {
            assert_eq!(Cuts::of(&[corner(1.0, round)], 0.0), Cuts::Always);
        }
    }
}
