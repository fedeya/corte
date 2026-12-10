use napi::bindgen_prelude::Result;
use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_metal::{
    MTLCommandQueue, MTLDevice, MTLHazardTrackingMode, MTLResource, MTLStorageMode, MTLTexture,
};
use wgpu::hal::api::Metal;

use super::{Exposure, straight};
use crate::api::FrameTexture;
use crate::gpu::{OUT, gpu};
use crate::store::Stage;

/// Immutable premultiplied RGBA8 with sRGB bytes and its producer queue. Skia submits to that queue.
pub struct MetalImage {
    pub texture: Retained<ProtocolObject<dyn MTLTexture>>,
    pub queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
}

// SAFETY: Metal textures and queues are thread-safe. The producer submits writes before
// publishing this image and never modifies it again.
unsafe impl Send for MetalImage {}

impl Stage {
    /// Submit a standalone image for Skia to sample, if its selected device is ours. The target
    /// pool can reuse the intermediate textures as soon as the producer has submitted its work.
    pub(crate) fn render_texture(
        &self,
        width: u32,
        height: u32,
        exposures: &[Exposure],
        frame_textures: &[FrameTexture],
        driver_key: &str,
    ) -> Result<Option<MetalImage>> {
        let gpu = gpu()?;
        let queue = unsafe {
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
        self.render_with(
            width,
            height,
            exposures,
            frame_textures,
            |gpu, targets, scope| {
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
                    format: OUT,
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
                    .encode_premul(gpu, targets, exposures, &view);
                straight::submit(gpu, encoder, scope)?;
                Ok(Some(MetalImage { texture, queue }))
            },
        )
    }
}
