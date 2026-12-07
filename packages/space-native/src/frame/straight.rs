//! The picture through the curve the worlds ask for, to straight RGBA, and back from the GPU.

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use super::{Exposure, pass};
use crate::failure;
use crate::gpu::Gpu;
use crate::layout::FrameUniform;
use crate::targets::Targets;

pub(super) fn read_back(gpu: &Gpu, targets: &Targets, exposures: &[Exposure], scope: wgpu::ErrorScopeGuard, into: &mut [u8]) -> Result<()> {
    let device = &gpu.device;
    let (width, height) = (targets.size.width, targets.size.height);
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("out") });
    {
        // The curve and exposure the worlds ask for: a shutter's all ask for the same.
        let (tone, exposure) = exposures.first().map_or((0.0, 0.0), |exposure| (exposure.world.tone, exposure.world.exposure));
        let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("straight"),
            contents: bytemuck::bytes_of(&FrameUniform {
                size: [width as f32, height as f32],
                samples: 1.0,
                weight: 1.0,
                tone,
                exposure,
                ..bytemuck::Zeroable::zeroed()
            }),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("straight"),
            layout: &gpu.post_layouts[1],
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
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
    let submitted = gpu.queue.submit([encoder.finish()]);
    if let Some(error) = pollster::block_on(scope.pop()) {
        return Err(failure(format!("The GPU refused a frame: {error}")));
    }
    let slice = targets.readback.slice(..);
    let (sender, receiver) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |result| {
        let _ = sender.send(result);
    });
    // Waits for this frame only: others may be drawing behind it.
    device.poll(wgpu::PollType::Wait { submission_index: Some(submitted), timeout: None }).map_err(failure)?;
    receiver.recv().map_err(failure)?.map_err(failure)?;
    {
        let mapped = slice.get_mapped_range().map_err(failure)?;
        let row = (width * 4) as usize;
        for y in 0..height as usize {
            let from = y * targets.row as usize;
            into[y * row..(y + 1) * row].copy_from_slice(&mapped[from..from + row]);
        }
    }
    targets.readback.unmap();
    Ok(())
}
