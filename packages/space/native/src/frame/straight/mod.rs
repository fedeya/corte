//! The picture through the curve the worlds ask for, to straight RGBA, and back from the GPU.

use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

use super::post::Kit;
use super::{Shutter, pass};
use crate::failure;
use crate::gpu::{Gpu, OUT};
use crate::layout::FrameUniform;
use crate::targets::Targets;

pub(super) struct Straight {
    pipeline: wgpu::RenderPipeline,
    linear: wgpu::RenderPipeline,
    #[cfg(target_os = "macos")]
    premul: wgpu::RenderPipeline,
}

impl Straight {
    pub(super) fn new(kit: &Kit) -> Self {
        let shader = include_str!("straight.wgsl");
        Straight {
            linear: kit.pass("linear", shader, "fs_linear", 1, crate::gpu::COLOR),
            pipeline: kit.pass("straight", shader, "fs_straight", 1, OUT),
            #[cfg(target_os = "macos")]
            premul: kit.pass("premultiplied", shader, "fs_premul", 1, OUT),
        }
    }

    /// Writes the selected representation in the output texture.
    fn encode(&self, gpu: &Gpu, targets: &Targets, shutter: Shutter, view: &wgpu::TextureView, pipeline: &wgpu::RenderPipeline) -> wgpu::CommandEncoder {
        let device = &gpu.device;
        let (width, height) = (targets.size.width, targets.size.height);
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("out") });
        {
            let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("straight"),
                contents: bytemuck::bytes_of(&FrameUniform {
                    size: [width as f32, height as f32],
                    samples: 1.0,
                    weight: 1.0,
                    tone: shutter.tone,
                    exposure: shutter.output_stops,
                    ..bytemuck::Zeroable::zeroed()
                }),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("straight"),
                layout: &gpu.layouts.post[1],
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&targets.picture) },
                ],
            });
            let mut pass = pass(&mut encoder, "output", view, wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT));
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
        encoder
    }

    #[cfg(target_os = "macos")]
    pub(super) fn encode_premul(&self, gpu: &Gpu, targets: &Targets, shutter: Shutter, view: &wgpu::TextureView, format: crate::gpu::Output) -> wgpu::CommandEncoder {
        self.encode(gpu, targets, shutter, view, if format == crate::gpu::Output::Linear { &self.linear } else { &self.premul })
    }

    /// The picture of `shutter` in `targets` in `into`, once the GPU has drawn
    /// it with no error in `scope`.
    pub(super) fn run(&self, gpu: &Gpu, targets: &Targets, shutter: Shutter, scope: wgpu::ErrorScopeGuard, into: &mut [u8], format: crate::gpu::Output) -> Result<()> {
        let (width, height) = (targets.size.width, targets.size.height);
        let readback = targets.readback(&gpu.device, format);
        let stride = format.stride();
        let mut encoder = self.encode(gpu, targets, shutter, &readback.view, if format == crate::gpu::Output::Linear { &self.linear } else { &self.pipeline });
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo { texture: &readback.texture, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            wgpu::TexelCopyBufferInfo {
                buffer: &readback.buffer,
                layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(readback.row), rows_per_image: Some(height) },
            },
            wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        );
        let waiting = std::time::Instant::now();
        let submitted = submit(gpu, encoder, scope)?;
        let slice = readback.buffer.slice(..);
        let (sender, receiver) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |result| {
            let _ = sender.send(result);
        });
        // Waits for this frame only: others may be drawing behind it.
        gpu.device.poll(wgpu::PollType::Wait { submission_index: Some(submitted), timeout: None }).map_err(failure)?;
        receiver.recv().map_err(failure)?.map_err(failure)?;
        super::timing::record(|work| {
            work.readback_wait_ms += waiting.elapsed().as_secs_f64() * 1e3;
            work.readback_bytes += u64::from(width) * u64::from(height) * u64::from(stride);
        });
        {
            let mapped = slice.get_mapped_range().map_err(failure)?;
            let row = (width * stride) as usize;
            for y in 0..height as usize {
                let from = y * readback.row as usize;
                into[y * row..(y + 1) * row].copy_from_slice(&mapped[from..from + row]);
            }
        }
        readback.buffer.unmap();
        Ok(())
    }
}

pub(super) fn submit(gpu: &Gpu, encoder: wgpu::CommandEncoder, scope: wgpu::ErrorScopeGuard) -> Result<wgpu::SubmissionIndex> {
    let submitted = gpu.queue.submit([encoder.finish()]);
    if let Some(error) = pollster::block_on(scope.pop()) {
        return Err(failure(format!("The GPU refused a frame: {error}")));
    }
    Ok(submitted)
}
