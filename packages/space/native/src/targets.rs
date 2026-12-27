//! What a frame draws into, made for its size and kept for the next frame of that size.

use std::sync::{Condvar, Mutex, OnceLock};

use napi::bindgen_prelude::Result;

use crate::failure;
use crate::frame::{PathPlan, Paths};
use crate::gpu::{COLOR, DEPTH, DEPTH_VIEW, FOCUS_REACH, LAYER_DEPTHS, NORMAL, Output, SINGLE};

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

    #[cfg(test)]
    pub(crate) fn draw<A>(&self, device: &wgpu::Device, size: Size, paths: PathPlan, draw: impl FnOnce(&mut Targets) -> Result<A>) -> Result<A> {
        self.draw_views(device, size, None, paths, draw)
    }

    pub(crate) fn draw_views<A>(&self, device: &wgpu::Device, size: Size, extra: Option<Size>, paths: PathPlan, draw: impl FnOnce(&mut Targets) -> Result<A>) -> Result<A> {
        // Reserve all dimensions together. A second checkout while holding the
        // main one could wait forever on its own frame's memory.
        let temporary = paths.bytes(size) + extra.map_or(0, |s| paths.bytes(s));
        let mut targets = self.take(device, size, extra, temporary)?;
        paths.allocate(device, &mut targets);
        if let Some(view) = &mut targets.extra {
            paths.allocate(device, view);
        }
        let drawn = draw(&mut targets);
        // CPU readback already waited, but Metal output can return after submission,
        // and a later exposure can fail after an earlier one submitted. Wait only
        // for this frame's last world, never for other work queued behind it.
        let submitted = targets.submitted.take();
        let finished = if let Some(index) = submitted.filter(|_| temporary != 0) {
            device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None }).map_err(failure).map(|_| ())
        } else {
            Ok(())
        };
        targets.paths = None;
        if let Some(view) = &mut targets.extra {
            view.paths = None;
        }
        if let Some(captures) = &mut targets.captures {
            captures.faces.paths = None;
        }
        self.give(targets, temporary, drawn.is_ok() && finished.is_ok());
        drawn.and_then(|value| finished.map(|_| value))
    }

    /// Always admit one frame, even if its targets alone exceed the budget.
    fn take(&self, device: &wgpu::Device, size: Size, extra: Option<Size>, temporary: u64) -> Result<Targets> {
        let unusable = || failure("the GPU's targets are unusable after a panic");
        let mut state = self.state.lock().map_err(|_| unusable())?;
        let waiting = std::time::Instant::now();
        let resident = extra.as_ref().map_or(0, Size::estimated_bytes);
        while !state.reserve(size, temporary + resident) {
            state = self.freed.wait(state).map_err(|_| unusable())?;
        }
        crate::frame::timing::record(|work| work.target_wait_ms += waiting.elapsed().as_secs_f64() * 1e3);
        // Even a hit can now need more space than the previous draw of this size.
        let hit = state.free.iter().position(|t| t.size == size && t.extra.as_ref().map(|view| view.size) == extra).map(|i| state.free.remove(i));
        let mut cached: u64 = state.free.iter().map(Targets::resident).sum();
        while !state.free.is_empty() && cached + state.active_bytes > TARGET_BYTES {
            cached -= state.free.remove(0).resident();
        }
        drop(state);
        if let Some(targets) = hit {
            crate::frame::timing::record(|work| work.target_hits += 1);
            return Ok(targets);
        }
        crate::frame::timing::record(|work| work.target_misses += 1);
        let mut targets = Targets::new(device, size);
        if let Some(plan) = extra {
            let mut view = Targets::new(device, plan);
            view.sun = targets.sun.clone();
            view.lamp_maps = targets.lamp_maps.clone();
            targets.extra = Some(Box::new(view));
        }
        Ok(targets)
    }

    /// A failed draw gives back its reservation too, but drops its targets.
    fn give(&self, mut targets: Targets, temporary: u64, succeeded: bool) {
        if let Ok(mut state) = self.state.lock() {
            state.release(targets.size, temporary + targets.extra.as_ref().map_or(0, |view| view.resident()));
            if succeeded {
                // Keep the total idle column cache bounded, even across many render sizes.
                if targets.attributes.bytes() > TARGET_BYTES / MAX_CACHED_SETS as u64 {
                    targets.attributes = Default::default();
                }
                state.free.push(targets);
                if state.free.len() > MAX_CACHED_SETS {
                    state.free.remove(0);
                }
            } else {
                drop(targets);
            }
        }
        // Waiters can have different sizes. A smaller one may fit before a larger one.
        self.freed.notify_all();
    }
}

impl PoolState {
    fn reserve(&mut self, size: Size, temporary: u64) -> bool {
        let bytes = size.estimated_bytes() + temporary;
        if self.in_flight >= FRAMES_IN_FLIGHT || (self.in_flight > 0 && self.active_bytes + bytes > TARGET_BYTES) {
            return false;
        }
        self.in_flight += 1;
        self.active_bytes += bytes;
        true
    }

    fn release(&mut self, size: Size, temporary: u64) {
        self.in_flight -= 1;
        self.active_bytes -= size.estimated_bytes() + temporary;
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
    /// How many groups reflect what's round them, and the texels on a side of each face they see.
    pub(crate) captures: u32,
    pub(crate) capture_size: u32,
}

/// Payload of a single-level texture, excluding driver alignment.
pub(crate) fn texture_bytes(desc: &wgpu::TextureDescriptor<'_>) -> u64 {
    desc.format.theoretical_memory_footprint(desc.size) * u64::from(desc.sample_count)
}

impl Size {
    pub(crate) fn texture(self, label: &'static str, format: wgpu::TextureFormat, layers: u32, sample_count: u32, usage: wgpu::TextureUsages) -> wgpu::TextureDescriptor<'static> {
        wgpu::TextureDescriptor {
            label: Some(label),
            size: wgpu::Extent3d { width: self.width, height: self.height, depth_or_array_layers: layers },
            mip_level_count: 1,
            sample_count,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage,
            view_formats: &[],
        }
    }

    fn first(self) -> Option<wgpu::TextureDescriptor<'static>> {
        self.fills.then(|| self.texture("volume's first surface", DEPTH, 1, self.samples, wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_DST))
    }

    /// Resident targets of one view. Capture faces share the frame's shadow maps.
    fn view_bytes(&self) -> u64 {
        let pixels = u64::from(self.width) * u64::from(self.height);
        let samples = u64::from(self.samples);
        // MSAA color/normal/depth + resolved/post Rgba16Float targets + shadow maps.
        let main = pixels * (20 * samples + 48 + 8 * (u64::from(self.views) + u64::from(self.depths)));
        let blocks = u64::from(self.width.div_ceil(2)) * u64::from(self.height.div_ceil(2));
        let scattered = if self.scatter { blocks * 8 + u64::from(self.width.next_multiple_of(8)) * u64::from(self.height.next_multiple_of(8)) * 8 } else { 0 };
        // Occlusion's normals, depths and depth buffer round the picture, and what it finds a quarter
        // of the pixels at.
        let layers = if let Some(layer) = self.occlusion {
            u64::from(layer.width) * u64::from(layer.height) * 20 + blocks * 2
        } else {
            0
        };
        let first = self.first().as_ref().map_or(0, texture_bytes);
        main + layers + scattered + first
    }

    /// Approximate GPU footprint kept between frames, excluding temporary contact paths.
    fn estimated_bytes(&self) -> u64 {
        let sun = u64::from(self.shadow) * u64::from(self.shadow) * 4;
        let lamp_maps = if self.lamp_maps == 0 { 0 } else { u64::from(self.lamp_maps.max(2)) * u64::from(self.lamp_size).pow(2) * 4 };
        // Two cubes a capture, what it sees and how far, with their mipmaps; and the targets a face
        // is drawn on, one sample a pixel.
        let face = u64::from(self.capture_size) * u64::from(self.capture_size);
        let captures = if self.captures == 0 { 0 } else { face * (u64::from(self.captures) * 12 * 8 * 4 / 3) + self.capture().view_bytes() };
        self.view_bytes() + sun + lamp_maps + captures
    }

    /// The set a capture's faces are drawn on: square, one sample a pixel, its shadow maps the frame's.
    pub(crate) fn capture(&self) -> Size {
        let side = self.capture_size;
        Size { width: side, height: side, samples: 1, shadow: 1, lamp_maps: 0, lamp_size: 1, views: 0, depths: 0, occlusion: None, scatter: self.scatter, fills: self.fills, captures: 0, capture_size: 0 }
    }
}

pub(crate) struct Targets {
    /// Padded reflected cameras share one scratch set and the frame's shadows.
    pub(crate) extra: Option<Box<Targets>>,
    pub(crate) size: Size,
    /// Scratch shared by successive views, removed before this set goes idle.
    pub(crate) paths: Option<Paths>,
    pub(crate) submitted: Option<wgpu::SubmissionIndex>,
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
    readback: [OnceLock<Readback>; 2],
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
    fn resident(&self) -> u64 {
        self.size.estimated_bytes() + self.extra.as_ref().map_or(0, |view| view.size.estimated_bytes())
    }

    pub(crate) fn readback(&self, device: &wgpu::Device, format: Output) -> &Readback {
        self.readback[format as usize].get_or_init(|| {
            let row = (self.size.width * format.stride()).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("out"),
                size: wgpu::Extent3d { width: self.size.width, height: self.size.height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: format.format(),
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
        let sampled = |label, format, usage| device.create_texture(&size.texture(label, format, 1, size.samples, usage));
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
        let depth_view = view(target("depth view", w, h, 1, DEPTH_VIEW, drawn));
        let (normal, drawn_depth) = if many {
            (view(target("normal", w, h, 1, NORMAL, drawn)), view(sampled("depth samples", DEPTH_VIEW, drawn)))
        } else {
            (drawn_normal.clone(), depth_view.clone())
        };
        let sun = view(target("sun", size.shadow, size.shadow, 1, DEPTH, drawn));
        let lamp_maps = lamp_maps.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default() });
        let copy = if size.fills { wgpu::TextureUsages::COPY_SRC } else { wgpu::TextureUsages::empty() };
        Self {
            size,
            paths: None,
            extra: None,
            submitted: None,
            captures: (size.captures > 0).then(|| Captures::new(device, size, &sun, &lamp_maps)),
            attributes: Default::default(),
            color: view(sampled("color", COLOR, drawn)),
            drawn_normal,
            drawn_depth,
            depth: view(sampled("depth", DEPTH, wgpu::TextureUsages::RENDER_ATTACHMENT | copy)),
            first: size.first().map(|desc| view(device.create_texture(&desc))),
            normal,
            depth_view,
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
            readback: Default::default(),
            layers: size.occlusion.map(|layer| Layers::new(device, size, layer)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn size(width: u32, height: u32) -> Size {
        Size { width, height, samples: 4, shadow: 1, lamp_maps: 0, lamp_size: 1, views: 0, depths: 0, occlusion: None, scatter: false, fills: false, captures: 0, capture_size: 0 }
    }

    #[test]
    fn admits_only_as_many_frames_as_can_stay_warm() {
        for (frame, count) in [(size(640, 360), 3), (size(1280, 720), 2), (size(1920, 1080), 1), (size(3840, 2160), 1)] {
            let mut state = Pool::new().state.into_inner().unwrap();
            for _ in 0..count {
                assert!(state.reserve(frame, 0));
            }
            assert!(!state.reserve(frame, 0));
            state.release(frame, 0);
            assert!(state.reserve(frame, 0));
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
    fn budgets_a_second_depth_a_sample_only_where_there_is_a_volume() {
        let plain = size(1279, 719);
        let filled = Size { fills: true, ..plain };
        assert!(plain != filled);
        assert_eq!(filled.estimated_bytes() - plain.estimated_bytes(), 1279 * 719 * 4 * 4);
        let captured = Size { captures: 1, capture_size: 64, ..size(8, 8) };
        let filled = Size { fills: true, ..captured };
        assert_eq!(filled.estimated_bytes() - captured.estimated_bytes(), 8 * 8 * 4 * 4 + 64 * 64 * 4);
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
        assert!(state.reserve(frame, 0));
        assert!(!state.reserve(shadowed, 0));
        assert!(state.reserve(size(640, 360), 0));
        state.release(frame, 0);
        assert!(state.reserve(shadowed, 0));
    }
}

#[cfg(test)]
mod contacts;
