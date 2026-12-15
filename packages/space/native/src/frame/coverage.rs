//! Transparent overdraw in the main camera's first exposure. An additive
//! attachment counts only coverage that survived alpha and depth testing.
//! Resolving it averages coverage across MSAA samples, just like the picture.

use crate::failure;
use crate::gpu::{Gpu, SINGLE};
use napi::Result;

pub(super) struct Coverage {
    samples: Option<wgpu::TextureView>,
    resolved: wgpu::TextureView,
    written: bool,
}

impl Coverage {
    pub(super) fn new(device: &wgpu::Device, size: crate::targets::Size) -> Self {
        let make = |count| {
            let mut usage = wgpu::TextureUsages::RENDER_ATTACHMENT;
            if count == 1 {
                usage |= wgpu::TextureUsages::COPY_SRC;
            }
            device.create_texture(&wgpu::TextureDescriptor {
                label: Some("transparent coverage"),
                size: wgpu::Extent3d { width: size.width, height: size.height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: count,
                dimension: wgpu::TextureDimension::D2,
                format: SINGLE,
                usage,
                view_formats: &[],
            }).create_view(&Default::default())
        };
        Self { samples: (size.samples > 1).then(|| make(size.samples)), resolved: make(1), written: false }
    }

    pub(super) fn attachment(&mut self) -> wgpu::RenderPassColorAttachment<'_> {
        let load = if self.written { wgpu::LoadOp::Load } else { super::CLEARED };
        self.written = true;
        wgpu::RenderPassColorAttachment {
            view: self.samples.as_ref().unwrap_or(&self.resolved),
            depth_slice: None,
            resolve_target: self.samples.as_ref().map(|_| &self.resolved),
            ops: wgpu::Operations { load, store: wgpu::StoreOp::Store },
        }
    }

    pub(super) fn copy(self, gpu: &Gpu, encoder: &mut wgpu::CommandEncoder) {
        if !self.written { return; }
        let texture = self.resolved.texture();
        let size = texture.size();
        let row = (size.width * 2).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let buffer = gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("read coverage"),
            size: u64::from(row) * u64::from(size.height),
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        encoder.copy_texture_to_buffer(texture.as_image_copy(), wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(row), rows_per_image: Some(size.height) },
        }, size);
        super::timing::record_coverage(Read { buffer, row: row as usize, width: size.width as usize });
    }
}

pub(super) struct Read {
    buffer: wgpu::Buffer,
    row: usize,
    width: usize,
}

impl Read {
    pub(super) fn collect(self, gpu: &Gpu, work: &mut super::timing::Work) -> Result<()> {
        let slice = self.buffer.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |result| { let _ = tx.send(result); });
        gpu.device.poll(wgpu::PollType::Wait { submission_index: None, timeout: None }).map_err(failure)?;
        rx.recv().map_err(failure)?.map_err(failure)?;
        for row in slice.get_mapped_range().map_err(failure)?.chunks_exact(self.row) {
            for &bits in bytemuck::cast_slice::<_, u16>(&row[..self.width * 2]) {
                let n = half::f16::from_bits(bits).to_f64();
                work.covered_pixels += u32::from(n > 0.0);
                work.transparent_layers += n;
                work.peak_layers = work.peak_layers.max(n);
            }
        }
        self.buffer.unmap();
        Ok(())
    }
}
