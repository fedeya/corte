//! What a frame draws into, made for its size and kept for the next frame of that size.

use std::sync::{Condvar, Mutex, OnceLock};

use napi::bindgen_prelude::Result;

use crate::failure;
use crate::gpu::{COLOR, DEPTH, DEPTH_VIEW, FOCUS_REACH, LAYER_DEPTHS, NORMAL, OUT, SINGLE};

/// Frames drawing on the GPU at once.
const FRAMES_IN_FLIGHT: usize = 3;
/// Idle target sets kept warm across distinct sizes (e.g. recursive 2D/3D nesting levels) so
/// switching sizes within a frame does not thrash allocations.
const MAX_CACHED_SETS: usize = 12;
// Budget active and idle sets together. Admitting more than can stay warm makes every
// burst of frames allocate and then immediately discard the same textures.
const TARGET_BYTES: u64 = 256 * 1024 * 1024;

struct PoolState {
    free: Vec<Targets>,
    in_flight: usize,
    active_bytes: u64,
}

/// The sets of targets: idle sets kept warm by size, and how many are currently in flight.
pub(crate) struct Pool {
    state: Mutex<PoolState>,
    freed: Condvar,
}

impl Pool {
    pub(crate) fn new() -> Self {
        Self {
            state: Mutex::new(PoolState { free: Vec::new(), in_flight: 0, active_bytes: 0 }),
            freed: Condvar::new(),
        }
    }

    /// Always admit one frame, even if its targets alone exceed the budget.
    pub(crate) fn take(&self, device: &wgpu::Device, size: Size) -> Result<Targets> {
        let unusable = || failure("the GPU's targets are unusable after a panic");
        let mut state = self.state.lock().map_err(|_| unusable())?;
        let waiting = std::time::Instant::now();
        while !state.reserve(size) {
            state = self.freed.wait(state).map_err(|_| unusable())?;
        }
        crate::frame::timing::record(|work| work.target_wait_ms += waiting.elapsed().as_secs_f64() * 1e3);
        if let Some(index) = state.free.iter().position(|targets| targets.size == size) {
            crate::frame::timing::record(|work| work.target_hits += 1);
            return Ok(state.free.remove(index));
        }
        let mut cached: u64 = state.free.iter().map(|t| t.size.estimated_bytes()).sum();
        while !state.free.is_empty() && cached + state.active_bytes > TARGET_BYTES {
            cached -= state.free.remove(0).size.estimated_bytes();
        }
        drop(state);
        crate::frame::timing::record(|work| work.target_misses += 1);
        Ok(Targets::new(device, size))
    }

    /// A failed draw gives back its reservation too, but drops its targets.
    pub(crate) fn give(&self, mut targets: Targets, succeeded: bool) {
        if let Ok(mut state) = self.state.lock() {
            state.release(targets.size);
            if succeeded {
                // Keep the total idle column cache bounded, even across many render sizes.
                if targets.attributes.bytes() > TARGET_BYTES / MAX_CACHED_SETS as u64 {
                    targets.attributes = Default::default();
                }
                state.free.push(targets);
                if state.free.len() > MAX_CACHED_SETS {
                    state.free.remove(0);
                }
            }
        }
        // Waiters can have different sizes. A smaller one may fit before a larger one.
        self.freed.notify_all();
    }
}

impl PoolState {
    fn reserve(&mut self, size: Size) -> bool {
        let bytes = size.estimated_bytes();
        if self.in_flight >= FRAMES_IN_FLIGHT || (self.in_flight > 0 && self.active_bytes + bytes > TARGET_BYTES) {
            return false;
        }
        self.in_flight += 1;
        self.active_bytes += bytes;
        true
    }

    fn release(&mut self, size: Size) {
        self.in_flight -= 1;
        self.active_bytes -= size.estimated_bytes();
    }
}

#[derive(PartialEq, Clone, Copy)]
pub(crate) struct Size {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) samples: u32,
    pub(crate) shadow: u32,
    pub(crate) lamp_maps: u32,
    pub(crate) lamp_size: u32,
    pub(crate) views: u32,
    pub(crate) depths: u32,
    /// The padded layers, only when a world drawn on these targets needs occlusion.
    pub(crate) occlusion: Option<LayerSize>,
    pub(crate) scatter: bool,
    /// Whether there's a volume, whose first surface is found on a copy of the solid depths.
    pub(crate) fills: bool,
    /// Whether the view bent into a volume looks for what's solid: its depths then keep their levels.
    pub(crate) search: bool,
    /// How many groups reflect what's round them, and the texels on a side of each face they see.
    pub(crate) captures: u32,
    pub(crate) capture_size: u32,
}

impl Size {
    /// Approximate GPU memory footprint of this target set in bytes for cache budgeting.
    fn estimated_bytes(&self) -> u64 {
        let pixels = u64::from(self.width) * u64::from(self.height);
        let samples = u64::from(self.samples);
        // MSAA color/normal/depth + resolved/post Rgba16Float targets + shadow maps.
        let main = pixels * (20 * samples + 48 + 8 * (u64::from(self.views) + u64::from(self.depths)));
        let sun = u64::from(self.shadow) * u64::from(self.shadow) * 4;
        let lamp_maps = if self.lamp_maps == 0 { 0 } else { u64::from(self.lamp_maps.max(2)) * u64::from(self.lamp_size).pow(2) * 4 };
        let blocks = u64::from(self.width.div_ceil(2)) * u64::from(self.height.div_ceil(2));
        let scattered = if self.scatter { blocks * 8 + u64::from(self.width.next_multiple_of(8)) * u64::from(self.height.next_multiple_of(8)) * 8 } else { 0 };
        // Occlusion's normals, depths and depth buffer round the picture, and what it finds a quarter
        // of the pixels at.
        let layers = if let Some(layer) = self.occlusion {
            u64::from(layer.width) * u64::from(layer.height) * 20 + blocks * 2
        } else {
            0
        };
        // Two cubes a capture, what it sees and how far, with their mipmaps; and the targets a face
        // is drawn on, one sample a pixel.
        let face = u64::from(self.capture_size) * u64::from(self.capture_size);
        let captures = if self.captures == 0 { 0 } else { face * (u64::from(self.captures) * 12 * 8 * 4 / 3 + 68) };
        let levels = if self.search { (1..self.levels()).map(|level| u64::from((self.width >> level).max(1)) * u64::from((self.height >> level).max(1)) * 4).sum() } else { 0 };
        let first = if self.fills { pixels * samples * 4 } else { 0 };
        main + sun + lamp_maps + layers + scattered + captures + levels + first
    }

    /// How many levels the solid depths have, down to a single texel, when they're searched.
    fn levels(&self) -> u32 {
        if self.search { self.width.max(self.height).max(1).ilog2() + 1 } else { 1 }
    }

    /// The set a capture's faces are drawn on: square, one sample a pixel, its shadow maps the frame's.
    fn capture(&self) -> Size {
        let side = self.capture_size;
        Size { width: side, height: side, samples: 1, shadow: 1, lamp_maps: 0, lamp_size: 1, views: 0, depths: 0, occlusion: None, scatter: self.scatter, fills: self.fills, search: self.search, captures: 0, capture_size: 0 }
    }
}

pub(crate) struct Targets {
    pub(crate) size: Size,
    pub(crate) attributes: crate::attributes::Columns,
    /// What the solid things draw: their color, normals and depths, with `size.samples` samples a
    /// pixel, and the depth they're tested against.
    pub(crate) color: wgpu::TextureView,
    pub(crate) drawn_normal: wgpu::TextureView,
    pub(crate) drawn_depth: wgpu::TextureView,
    pub(crate) depth: wgpu::TextureView,
    /// The same depths with a volume's first surface over them, when there's one.
    pub(crate) first: Option<wgpu::TextureView>,
    /// A normal and a depth a pixel, for the passes that read their neighbours: those drawn, or
    /// picked from the samples where there are several.
    pub(crate) normal: wgpu::TextureView,
    pub(crate) depth_view: wgpu::TextureView,
    /// The same depths with their levels (frame/pyramid.rs), when the view into a volume searches them.
    pub(crate) depth_levels: Option<Levels>,
    /// Where clear things are drawn over the image with several samples a pixel.
    pub(crate) clear: Option<wgpu::TextureView>,
    /// The light the fog scatters, a block of four pixels a texel, with the block's depth.
    pub(crate) scattered: Option<wgpu::TextureView>,
    /// 64 depths, in eight rows of eight. Only allocated when drawing through fog.
    pub(crate) volume: OnceLock<wgpu::TextureView>,
    pub(crate) occlusion: wgpu::TextureView,
    /// Two images the passes after the composite take turns drawing from and into.
    pub(crate) images: [wgpu::TextureView; 2],
    // A camera's selected outputs live until the end of one exposure. Reuse their
    // storage for every shutter sample and every subsequent frame of this size.
    pub(crate) views: Vec<wgpu::TextureView>,
    pub(crate) depths: Vec<wgpu::TextureView>,
    pub(crate) tiles: wgpu::TextureView,
    pub(crate) reach: wgpu::TextureView,
    pub(crate) glow: [wgpu::TextureView; 2],
    pub(crate) picture: wgpu::TextureView,
    pub(crate) sun: wgpu::TextureView,
    pub(crate) lamp_maps: wgpu::TextureView,
    pub(crate) lamp_layers: Vec<wgpu::TextureView>,
    readback: OnceLock<Readback>,
    /// What occlusion reads, when a world drawn on these targets has it.
    pub(crate) layers: Option<Layers>,
    /// What the groups that reflect what's round them see, when a world drawn on these has them.
    pub(crate) captures: Option<Captures>,
}

/// What the groups that reflect what's round them see: two cubes a group in one array, what it
/// sees, premultiplied, its alpha how much of the sky that hides, with a mipmap a roughness; and
/// how far that is from the group's middle. The faces are drawn on targets of their own, square,
/// which share the frame's shadow maps.
pub(crate) struct Captures {
    pub(crate) faces: Box<Targets>,
    pub(crate) texture: wgpu::Texture,
    /// Every cube, every level, as the things' shaders read them.
    pub(crate) view: wgpu::TextureView,
    pub(crate) levels: u32,
}

impl Captures {
    fn new(device: &wgpu::Device, size: Size, sun: &wgpu::TextureView, lamp_maps: &wgpu::TextureView) -> Self {
        let side = size.capture_size;
        let levels = side.max(1).ilog2() + 1;
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("captures"),
            size: wgpu::Extent3d { width: side, height: side, depth_or_array_layers: 12 * size.captures },
            mip_level_count: levels,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: COLOR,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = texture.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::CubeArray), ..Default::default() });
        let mut faces = Targets::new(device, size.capture());
        // A face is lit by the frame's shadows, cast once for every view.
        faces.sun = sun.clone();
        faces.lamp_maps = lamp_maps.clone();
        Captures { faces: Box::new(faces), texture, view, levels }
    }

    /// One face of a capture's cube, at one level: `cube` 0 what it sees, 1 how far.
    pub(crate) fn face(&self, capture: u32, cube: u32, face: u32, level: u32) -> wgpu::TextureView {
        self.texture.create_view(&wgpu::TextureViewDescriptor {
            dimension: Some(wgpu::TextureViewDimension::D2),
            base_array_layer: 12 * capture + 6 * cube + face,
            array_layer_count: Some(1),
            base_mip_level: level,
            mip_level_count: Some(1),
            ..Default::default()
        })
    }

    /// Every face of every cube, at one level, as layers the gather reads texel by texel.
    pub(crate) fn layers(&self, level: u32) -> wgpu::TextureView {
        self.texture.create_view(&wgpu::TextureViewDescriptor {
            dimension: Some(wgpu::TextureViewDimension::D2Array),
            base_mip_level: level,
            mip_level_count: Some(1),
            ..Default::default()
        })
    }

    /// What a capture sees, at one level, as a cube.
    pub(crate) fn level(&self, capture: u32, level: u32) -> wgpu::TextureView {
        self.texture.create_view(&wgpu::TextureViewDescriptor {
            dimension: Some(wgpu::TextureViewDimension::Cube),
            base_array_layer: 12 * capture,
            array_layer_count: Some(6),
            base_mip_level: level,
            mip_level_count: Some(1),
            ..Default::default()
        })
    }
}

/// What occlusion reads, one sample a pixel, over the picture and `margin` pixels round it: the
/// nearest surfaces' normals; their depths, and the depths where the things they belong to end,
/// together (`LAYER_DEPTHS`), so a ray reads both at once; and the depth they're tested against.
/// Then how open the picture is, found a pixel in each two by two, before it's smoothed to every
/// pixel.
pub(crate) struct Layers {
    pub(crate) margin: [u32; 2],
    pub(crate) normal: wgpu::TextureView,
    pub(crate) depths: wgpu::TextureView,
    pub(crate) depth: wgpu::TextureView,
    pub(crate) raw: wgpu::TextureView,
}

#[derive(PartialEq, Clone, Copy)]
pub(crate) struct LayerSize {
    width: u32,
    height: u32,
    margin: [u32; 2],
}

impl LayerSize {
    /// Look a tenth of the longer side past each edge. Keep the picture at full resolution
    /// and trim only the margin on an axis that would exceed the GPU's texture limit.
    pub(crate) fn new(width: u32, height: u32, limit: u32) -> Self {
        let requested = width.max(height).div_ceil(10);
        let margin = [width, height].map(|side| requested.min(limit.saturating_sub(side) / 2));
        Self { width: width + 2 * margin[0], height: height + 2 * margin[1], margin }
    }
}

/// The solid depths, whole and level by level: the first is the picture's own.
pub(crate) struct Levels {
    pub(crate) whole: wgpu::TextureView,
    pub(crate) each: Vec<wgpu::TextureView>,
}

pub(crate) struct Readback {
    pub(crate) texture: wgpu::Texture,
    pub(crate) view: wgpu::TextureView,
    pub(crate) buffer: wgpu::Buffer,
    pub(crate) row: u32,
}

impl Layers {
    fn new(device: &wgpu::Device, size: Size, layer: LayerSize) -> Self {
        let LayerSize { width, height, margin } = layer;
        let sized = |label: &str, (width, height): (u32, u32), format: wgpu::TextureFormat, usage: wgpu::TextureUsages| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        let texture = |label: &str, format, usage| sized(label, (width, height), format, usage);
        let drawn = wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING;
        Layers {
            margin,
            normal: texture("occlusion normals", NORMAL, drawn),
            depths: texture("occlusion depths", LAYER_DEPTHS, drawn),
            depth: texture("occlusion depth", DEPTH, wgpu::TextureUsages::RENDER_ATTACHMENT),
            raw: sized("occlusion raw", (size.width.div_ceil(2), size.height.div_ceil(2)), SINGLE, drawn),
        }
    }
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
        // One sample a pixel is the only way a texture has levels, and the only one they're read by.
        let depth_levels = |label: &str| {
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: size.levels(),
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: DEPTH_VIEW,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let each = (0..size.levels()).map(|level| texture.create_view(&wgpu::TextureViewDescriptor { base_mip_level: level, mip_level_count: Some(1), ..Default::default() })).collect();
            Levels { whole: texture.create_view(&Default::default()), each }
        };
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
        let lamp_count = size.lamp_maps.max(2);
        let lamp_size = size.lamp_size;
        let lamp_maps = target("lamp_maps", lamp_size, lamp_size, lamp_count, DEPTH, drawn);
        let lamp_layers = (0..lamp_count)
            .map(|layer| {
                lamp_maps.create_view(&wgpu::TextureViewDescriptor {
                    dimension: Some(wgpu::TextureViewDimension::D2),
                    base_array_layer: layer,
                    array_layer_count: Some(1),
                    ..Default::default()
                })
            })
            .collect();
        let many = size.samples > 1;
        let image = drawn | wgpu::TextureUsages::COPY_SRC | wgpu::TextureUsages::COPY_DST;
        let drawn_normal = view(sampled("normal samples", NORMAL, drawn));
        let levels = depth_levels(if many { "depth view" } else { "depth samples" });
        let depth_view = levels.each[0].clone();
        let (normal, drawn_depth) = if many {
            (view(target("normal", w, h, 1, NORMAL, drawn)), view(sampled("depth samples", DEPTH_VIEW, drawn)))
        } else {
            (drawn_normal.clone(), depth_view.clone())
        };
        let sun = view(target("sun", size.shadow, size.shadow, 1, DEPTH, drawn));
        let lamp_maps = lamp_maps.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default() });
        let depth = |label: &str, copied| view(sampled(label, DEPTH, wgpu::TextureUsages::RENDER_ATTACHMENT | if size.fills { copied } else { wgpu::TextureUsages::empty() }));
        Self {
            size,
            captures: (size.captures > 0).then(|| Captures::new(device, size, &sun, &lamp_maps)),
            attributes: Default::default(),
            color: view(sampled("color", COLOR, drawn)),
            drawn_normal,
            drawn_depth,
            depth: depth("depth", wgpu::TextureUsages::COPY_SRC),
            first: size.fills.then(|| depth("volume's first surface", wgpu::TextureUsages::COPY_DST)),
            normal,
            depth_view,
            depth_levels: size.search.then_some(levels),
            clear: many.then(|| view(sampled("clear samples", COLOR, wgpu::TextureUsages::RENDER_ATTACHMENT))),
            volume: OnceLock::new(),
            scattered: size.scatter.then(|| view(target("scattered", w.div_ceil(2), h.div_ceil(2), 1, COLOR, drawn))),
            occlusion: view(target("occlusion", w, h, 1, SINGLE, drawn)),
            views: (0..size.views).map(|_| view(target("camera image", w, h, 1, COLOR, drawn))).collect(),
            depths: (0..size.depths).map(|_| view(target("camera depth", w, h, 1, wgpu::TextureFormat::Rg32Float, drawn))).collect(),
            images: [view(target("image a", w, h, 1, COLOR, image)), view(target("image b", w, h, 1, COLOR, image))],
            tiles: view(target("tiles", tiles_w, tiles_h, 1, FOCUS_REACH, drawn)),
            reach: view(target("reach", tiles_w, tiles_h, 1, FOCUS_REACH, drawn)),
            glow: [view(target("glow a", glow_w, glow_h, 1, COLOR, drawn)), view(target("glow b", glow_w, glow_h, 1, COLOR, drawn))],
            picture: view(target("picture", size.width, size.height, 1, COLOR, image)),
            sun,
            lamp_maps,
            lamp_layers,
            readback: OnceLock::new(),
            layers: size.occlusion.map(|layer| Layers::new(device, size, layer)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn size(width: u32, height: u32) -> Size {
        Size { width, height, samples: 4, shadow: 1, lamp_maps: 0, lamp_size: 1, views: 0, depths: 0, occlusion: None, scatter: false, fills: false, search: false, captures: 0, capture_size: 0 }
    }

    #[test]
    fn admits_only_as_many_frames_as_can_stay_warm() {
        for (frame, count) in [(size(640, 360), 3), (size(1280, 720), 2), (size(1920, 1080), 1), (size(3840, 2160), 1)] {
            let mut state = Pool::new().state.into_inner().unwrap();
            for _ in 0..count {
                assert!(state.reserve(frame));
            }
            assert!(!state.reserve(frame));
            state.release(frame);
            assert!(state.reserve(frame));
        }
    }

    #[test]
    fn reserves_scatter_blocks_and_padded_depth_slices_for_fog() {
        let plain = size(1279, 719);
        let fog = Size { scatter: true, ..plain };
        assert!(plain != fog);
        assert_eq!(fog.estimated_bytes() - plain.estimated_bytes(), (640 * 360 + 1280 * 720) * 8);
    }

    #[test]
    fn budgets_the_solid_depths_levels_only_where_a_volume_searches_them() {
        for (width, height, levels, texels) in [(1, 1, 1, 0), (5, 3, 3, 2 + 1), (513, 513, 10, 87381), (1, 8, 4, 4 + 2 + 1)] {
            let plain = size(width, height);
            let searched = Size { search: true, ..plain };
            assert!(plain != searched);
            assert_eq!((plain.levels(), searched.levels()), (1, levels));
            assert_eq!(searched.estimated_bytes() - plain.estimated_bytes(), texels * 4);
        }
        assert!(Size { search: true, captures: 1, capture_size: 64, ..size(8, 8) }.capture().search);
    }

    #[test]
    fn budgets_a_second_depth_a_sample_only_where_there_is_a_volume() {
        let plain = size(1279, 719);
        let filled = Size { fills: true, ..plain };
        assert!(plain != filled);
        assert_eq!(filled.estimated_bytes() - plain.estimated_bytes(), 1279 * 719 * 4 * 4);
        assert!(Size { fills: true, captures: 1, capture_size: 64, ..size(8, 8) }.capture().fills);
    }

    #[test]
    fn budgets_occlusion_layers_only_for_worlds_with_occlusion() {
        let plain = size(1280, 720);
        let occluded = Size { occlusion: Some(LayerSize::new(plain.width, plain.height, 8192)), ..plain };
        assert_eq!(occluded.estimated_bytes() - plain.estimated_bytes(), 1536 * 976 * 20 + 640 * 360 * 2);
        // A set made without them is never handed to a world that needs them.
        assert!(plain != occluded);
    }

    #[test]
    fn fits_occlusion_layers_to_each_texture_axis_without_cropping_the_picture() {
        for (width, height, limit, padded, margin) in [
            (7680, 4320, 8192, [8192, 5856], [256, 768]),
            (4320, 7680, 8192, [5856, 8192], [768, 256]),
            (8192, 8192, 8192, [8192, 8192], [0, 0]),
            (8191, 4321, 8192, [8191, 5961], [0, 820]),
            (7680, 4320, 16384, [9216, 5856], [768, 768]),
        ] {
            let layer = LayerSize::new(width, height, limit);
            assert_eq!([layer.width, layer.height], padded);
            assert_eq!(layer.margin, margin);
            let plain = size(width, height);
            let occluded = Size { occlusion: Some(layer), ..plain };
            let raw = u64::from(width.div_ceil(2)) * u64::from(height.div_ceil(2)) * 2;
            assert_eq!(occluded.estimated_bytes() - plain.estimated_bytes(), u64::from(padded[0]) * u64::from(padded[1]) * 20 + raw);
        }
    }

    #[test]
    fn budgets_the_captures_cubes_and_their_faces_only_for_worlds_with_them() {
        let plain = size(1920, 1080);
        let reflecting = Size { captures: 2, capture_size: 512, ..plain };
        assert!(plain != reflecting);
        // Two cubes a capture, six faces each, with a third more for their levels; and the face's targets.
        let face = 512 * 512;
        assert_eq!(reflecting.estimated_bytes() - plain.estimated_bytes(), face * (2 * 12 * 8 * 4 / 3 + 68));
        // A face is drawn square, one sample a pixel, with nothing past its picture.
        let drawn = reflecting.capture();
        assert_eq!((drawn.width, drawn.height, drawn.samples, drawn.captures), (512, 512, 1, 0));
        assert!(drawn.occlusion.is_none());
    }

    #[test]
    fn accounts_for_different_sizes_and_shadow_maps_until_release() {
        let mut state = Pool::new().state.into_inner().unwrap();
        let frame = size(1280, 720);
        let shadowed = Size { shadow: 4096, ..frame };
        assert!(state.reserve(frame));
        assert!(!state.reserve(shadowed));
        assert!(state.reserve(size(640, 360)));
        state.release(frame);
        assert!(state.reserve(shadowed));
    }
}
