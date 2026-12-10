//! What a frame draws into, made for its size and kept for the next frame of that size.

use std::sync::{Condvar, Mutex, OnceLock};

use napi::bindgen_prelude::Result;

use crate::failure;
use crate::gpu::{COLOR, DEPTH, DEPTH_VIEW, NORMAL, OUT, SINGLE, SPOT_SIZE};

/// Frames on the GPU at once. More only queue there: each waits longer, and a set of targets is
/// a hundred megabytes at 1080p with four samples a pixel.
const FRAMES_IN_FLIGHT: usize = 3;

/// The sets of targets: those no frame is drawing on, and how many there are in all.
pub(crate) struct Pool {
    state: Mutex<(Vec<Targets>, usize)>,
    freed: Condvar,
}

impl Pool {
    pub(crate) fn new() -> Self {
        Self { state: Mutex::new((Vec::new(), 0)), freed: Condvar::new() }
    }

    /// A set of this size: a free one, a new one while there are fewer than `FRAMES_IN_FLIGHT`, or
    /// the next one freed. A free set of another size makes room for one of this size.
    pub(crate) fn take(&self, device: &wgpu::Device, size: Size) -> Result<Targets> {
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
    pub(crate) fn give(&self, targets: Option<Targets>) {
        if let Ok(mut state) = self.state.lock() {
            match targets {
                Some(targets) => state.0.push(targets),
                None => state.1 -= 1,
            }
        }
        self.freed.notify_one();
    }
}

#[derive(PartialEq, Clone, Copy)]
pub(crate) struct Size {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) samples: u32,
    pub(crate) shadow: u32,
    pub(crate) spots: u32,
}

pub(crate) struct Targets {
    pub(crate) size: Size,
    /// What the solid things draw: their color, normals and depths, with `size.samples` samples a
    /// pixel, and the depth they're tested against.
    pub(crate) color: wgpu::TextureView,
    pub(crate) drawn_normal: wgpu::TextureView,
    pub(crate) drawn_depth: wgpu::TextureView,
    pub(crate) depth: wgpu::TextureView,
    /// A normal and a depth a pixel, for the passes that read their neighbours: those drawn, or
    /// picked from the samples where there are several.
    pub(crate) normal: wgpu::TextureView,
    pub(crate) depth_view: wgpu::TextureView,
    /// Where clear things are drawn over the image with several samples a pixel.
    pub(crate) clear: Option<wgpu::TextureView>,
    pub(crate) occlusion_raw: wgpu::TextureView,
    pub(crate) occlusion: wgpu::TextureView,
    /// Two images the passes after the composite take turns drawing from and into.
    pub(crate) images: [wgpu::TextureView; 2],
    pub(crate) tiles: wgpu::TextureView,
    pub(crate) reach: wgpu::TextureView,
    pub(crate) glow: [wgpu::TextureView; 2],
    pub(crate) picture: wgpu::TextureView,
    pub(crate) sun: wgpu::TextureView,
    pub(crate) spots: wgpu::TextureView,
    pub(crate) spot_layers: Vec<wgpu::TextureView>,
    readback: OnceLock<Readback>,
}

pub(crate) struct Readback {
    pub(crate) texture: wgpu::Texture,
    pub(crate) view: wgpu::TextureView,
    pub(crate) buffer: wgpu::Buffer,
    pub(crate) row: u32,
}

impl Targets {
    pub(crate) fn readback(&self, device: &wgpu::Device) -> &Readback {
        self.readback.get_or_init(|| {
            let row = (self.size.width * 4).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("out"),
                size: wgpu::Extent3d { width: self.size.width, height: self.size.height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: OUT,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
                view_formats: &[],
            });
            let view = texture.create_view(&Default::default());
            let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("readback"),
                size: u64::from(row) * u64::from(self.size.height),
                usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            Readback { texture, view, buffer, row }
        })
    }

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
            sun: view(target("sun", size.shadow, size.shadow, 1, DEPTH, drawn)),
            spots: spots.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default() }),
            spot_layers,
            readback: OnceLock::new(),
        }
    }
}
