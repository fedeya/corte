use std::sync::Mutex;

use napi::bindgen_prelude::Result;
use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_metal::{
    MTLCommandQueue, MTLDevice, MTLHazardTrackingMode, MTLResource, MTLStorageMode, MTLTexture,
};
use wgpu::hal::api::Metal;

use super::{CLEARED, NativeTexture, PreparedFrame, parse_exposures, pass, straight};
use crate::failure;
use crate::gpu::{OUT, gpu};
use crate::store::Stage;

/// Immutable premultiplied sRGB8 or linear RGBA16F and its producer queue. Skia submits to that queue.
pub struct MetalImage {
    pub texture: Retained<ProtocolObject<dyn MTLTexture>>,
    pub queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
}

// SAFETY: Metal textures and queues are thread-safe. The producer submits writes before
// publishing this image and never modifies it again.
unsafe impl Send for MetalImage {}

struct PooledInput {
    width: u32,
    height: u32,
    texture: wgpu::Texture,
    raw: Retained<ProtocolObject<dyn MTLTexture>>,
    queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
}

// SAFETY: Metal textures, queues, and wgpu::Texture are thread-safe; pooled entries are handed to
// one draw at a time and ordered on the shared FIFO Metal command queue with tracked hazards.
unsafe impl Send for PooledInput {}

const MAX_POOLED_INPUTS: usize = 24;
const MAX_POOLED_INPUT_BYTES: u64 = 32 * 1024 * 1024;
static INPUT_POOL: Mutex<Vec<PooledInput>> = Mutex::new(Vec::new());

/// A Metal render target allocated on Space's wgpu device so Skia can render a 2D input scene
/// directly into it on the shared queue without CPU readback. Returns to `INPUT_POOL` on drop.
pub struct MetalInput {
    inner: Option<PooledInput>,
    pub raw: Retained<ProtocolObject<dyn MTLTexture>>,
    pub queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
}

impl MetalInput {
    pub(crate) fn texture(&self) -> &wgpu::Texture {
        &self.inner.as_ref().expect("MetalInput is live").texture
    }
}

impl Drop for MetalInput {
    fn drop(&mut self) {
        let Some(entry) = self.inner.take() else {
            return;
        };
        let bytes = u64::from(entry.width) * u64::from(entry.height) * 4;
        if bytes > MAX_POOLED_INPUT_BYTES {
            return;
        }
        if let Ok(mut pool) = INPUT_POOL.lock() {
            pool.push(entry);
            let mut total: u64 = pool
                .iter()
                .map(|e| u64::from(e.width) * u64::from(e.height) * 4)
                .sum();
            while pool.len() > MAX_POOLED_INPUTS
                || (pool.len() > 1 && total > MAX_POOLED_INPUT_BYTES)
            {
                let evicted = pool.remove(0);
                total = total.saturating_sub(u64::from(evicted.width) * u64::from(evicted.height) * 4);
            }
        }
    }
}

/// Returns Space's Metal command queue and its device registry ID, if wgpu runs on Metal.
pub fn metal_queue() -> Result<Option<(Retained<ProtocolObject<dyn MTLCommandQueue>>, String)>> {
    let gpu = gpu()?;
    // SAFETY: the HAL guards keep the device and queue alive while we read the registry ID and
    // retain the command queue.
    unsafe {
        let Some(device) = gpu.device.as_hal::<Metal>() else {
            return Ok(None);
        };
        let driver_key = device.raw_device().registryID().to_string();
        let queue = gpu
            .queue
            .as_hal::<Metal>()
            .and_then(|queue| Retained::retain(queue.as_raw() as *const _ as *mut _));
        Ok(queue.map(|queue| (queue, driver_key)))
    }
}

/// Allocates or reuses a private, hazard-tracked `Rgba8Unorm` texture on Space's Metal device for
/// Skia to render into. Fresh textures are cleared once via wgpu so wgpu's lazy-init tracker marks
/// mip 0 initialized and never overwrites Skia's pixels before Space reads them.
pub fn create_metal_input(width: u32, height: u32) -> Result<Option<MetalInput>> {
    if width == 0 || height == 0 {
        return Err(failure("an empty input texture"));
    }
    if width > 8192 || height > 8192 {
        return Err(failure(format!(
            "{width}×{height} is wider than the GPU draws"
        )));
    }
    if let Ok(mut pool) = INPUT_POOL.lock()
        && let Some(index) = pool
            .iter()
            .position(|entry| entry.width == width && entry.height == height)
    {
        let entry = pool.remove(index);
        let raw = entry.raw.clone();
        let queue = entry.queue.clone();
        return Ok(Some(MetalInput {
            inner: Some(entry),
            raw,
            queue,
        }));
    }
    let gpu = gpu()?;
    // SAFETY: the HAL guard keeps the queue alive through the retain.
    let queue: Option<Retained<ProtocolObject<dyn MTLCommandQueue>>> = unsafe {
        gpu.queue
            .as_hal::<Metal>()
            .and_then(|queue| Retained::retain(queue.as_raw() as *const _ as *mut _))
    };
    let Some(queue) = queue else { return Ok(None) };
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Skia input for Space"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: OUT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    // SAFETY: the HAL guard keeps the texture alive through the retain. Both backends submit to
    // the same command queue and Metal tracks read/write hazards on the texture.
    let raw: Option<Retained<ProtocolObject<dyn MTLTexture>>> = unsafe {
        let Some(hal) = texture.as_hal::<Metal>() else {
            return Ok(None);
        };
        let handle = hal.raw_handle();
        if handle.storageMode() != MTLStorageMode::Private
            || handle.hazardTrackingMode() != MTLHazardTrackingMode::Tracked
        {
            return Ok(None);
        }
        Retained::retain(handle as *const _ as *mut _)
    };
    let Some(raw) = raw else { return Ok(None) };
    // Mark mip 0 initialized in wgpu-core once on creation so wgpu never injects a lazy clear.
    let view = texture.create_view(&Default::default());
    let mut encoder = gpu
        .device
        .create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("init Skia input"),
        });
    {
        let _pass = pass(&mut encoder, "init Skia input", &view, CLEARED);
    }
    gpu.queue.submit([encoder.finish()]);
    let entry = PooledInput {
        width,
        height,
        texture,
        raw: raw.clone(),
        queue: queue.clone(),
    };
    Ok(Some(MetalInput {
        inner: Some(entry),
        raw,
        queue,
    }))
}

impl Stage {
    /// Submit a standalone premultiplied Metal texture for Skia to sample, if its selected device
    /// is ours. Queue order protects reused targets. When the frame traced contacts, the
    /// pool also waits for the world that used the temporary textures before releasing them.
    pub fn render_metal(
        &self,
        width: u32,
        height: u32,
        frames: &[PreparedFrame],
        frame_textures: &[NativeTexture<'_>],
        driver_key: &str,
        linear: bool,
    ) -> Result<Option<MetalImage>> {
        if width == 0 || height == 0 {
            return Err(failure("an empty picture"));
        }
        let gpu = gpu()?;
        let queue: Option<Retained<ProtocolObject<dyn MTLCommandQueue>>> = unsafe {
            let Some(device) = gpu.device.as_hal::<Metal>() else {
                return Ok(None);
            };
            if device.raw_device().registryID().to_string() != driver_key {
                return Ok(None);
            }
            gpu.queue
                .as_hal::<Metal>()
                .map(|queue| Retained::retain(queue.as_raw() as *const _ as *mut _))
        }
        .flatten();
        let Some(queue) = queue else { return Ok(None) };
        let exposures = parse_exposures(frames)?;
        let output_format = crate::gpu::Output::for_layer(linear);
        self.render_with(
            width,
            height,
            &exposures,
            frame_textures,
            |gpu, targets, shutter, scope| {
                let output = gpu.device.create_texture(&wgpu::TextureDescriptor {
                    label: Some("Space for Skia"),
                    size: wgpu::Extent3d {
                        width,
                        height,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: output_format.format(),
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                        | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                });
                // SAFETY: the HAL guard keeps the texture alive through the retain. Skia gets its own
                // immutable texture. Both backends submit to the same command queue.
                let texture = unsafe {
                    let Some(texture) = output.as_hal::<Metal>() else {
                        return Ok(None);
                    };
                    let raw = texture.raw_handle();
                    if raw.storageMode() != MTLStorageMode::Private
                        || raw.hazardTrackingMode() != MTLHazardTrackingMode::Tracked
                    {
                        return Ok(None);
                    }
                    Retained::retain(raw as *const _ as *mut _)
                };
                let Some(texture) = texture else {
                    return Ok(None);
                };
                let view = output.create_view(&Default::default());
                let encoder = gpu
                    .passes
                    .straight
                    .encode_premul(gpu, targets, shutter, &view, output_format);
                straight::submit(gpu, encoder, scope)?;
                // Non-blocking poll so wgpu-core reaps completed submissions and frees dropped
                // per-frame textures/buffers instead of letting GPU memory climb across frames.
                let _ = gpu.device.poll(wgpu::PollType::Poll);
                Ok(Some(MetalImage { texture, queue }))
            },
        )
    }
}
