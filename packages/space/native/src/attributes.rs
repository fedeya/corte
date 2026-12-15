//! One mutable set per checked-out target. The queue sees writes and submission
//! in that order before another exposure can reuse these buffers. Values always
//! come from a complete snapshot, so seeking or switching films needs no reset.
use crate::{failure, gpu::Gpu};
use napi::bindgen_prelude::Result;
use std::sync::Arc;

struct Column {
    /// What was uploaded into it, empty when the GPU writes it.
    values: Arc<[f32]>,
    /// Floats it holds this exposure.
    floats: u64,
    buffer: wgpu::Buffer,
}

#[derive(Default)]
pub(crate) struct Columns(Vec<Column>);

// Coalesce adjacent dirty pages into writes. Compare bytes so -0 and +0 don't
// become interchangeable in a shader. A grown suffix has no previous values.
fn changes(old: &[u8], new: &[u8], mut write: impl FnMut(usize, &[u8])) {
    const PAGE: usize = 4096;
    let mut first = None;
    for (page, bytes) in new.chunks(PAGE).enumerate() {
        let start = page * PAGE;
        if old.get(start..start + bytes.len()) != Some(bytes) {
            first.get_or_insert(start);
        } else if let Some(from) = first.take() {
            write(from, &new[from..start]);
        }
    }
    if let Some(from) = first {
        write(from, &new[from..]);
    }
}

/// What the exposure's columns hold: bytes uploaded from TypeScript, or room the GPU writes.
pub(crate) struct Uploads {
    /// Bytes written to the GPU by this update.
    pub(crate) bytes: u64,
}

impl Columns {
    pub(crate) fn bytes(&self) -> u64 {
        self.0.iter().map(|c| c.buffer.size() + c.values.len() as u64 * 4).sum()
    }

    /// Makes the exposure's columns ready: `data` is uploaded where it changed, and each column
    /// `written` names, by its index and its floats, gets room for the GPU to write, uploading
    /// nothing. Its column in `data` is empty.
    pub(crate) fn update(&mut self, gpu: &Gpu, data: &[Arc<[f32]>], written: &[(usize, u64)]) -> Result<Uploads> {
        self.0.truncate(data.len());
        let limit = u64::from(gpu.device.limits().max_storage_buffer_binding_size);
        let mut uploaded = 0;
        for (i, values) in data.iter().enumerate() {
            let gpu_floats = written.iter().find(|(index, _)| *index == i).map(|(_, floats)| *floats);
            let bytes: &[u8] = bytemuck::cast_slice(values);
            let floats = gpu_floats.unwrap_or(values.len() as u64);
            let size = floats * 4;
            if size == 0 || size > limit || (gpu_floats.is_some() && !values.is_empty()) {
                return Err(failure(format!("invalid shader attribute buffer {i} ({size} bytes)")));
            }
            if let Some(column) = self.0.get_mut(i).filter(|c| c.buffer.size() >= size) {
                crate::frame::timing::record(|work| work.column_hits += 1);
                if gpu_floats.is_none() {
                    changes(bytemuck::cast_slice(&column.values), bytes, |offset, changed| {
                        uploaded += changed.len() as u64;
                        gpu.queue.write_buffer(&column.buffer, offset as u64, changed);
                    });
                }
                column.values = values.clone();
                column.floats = floats;
            } else {
                crate::frame::timing::record(|work| work.column_misses += 1);
                let buffer = gpu.device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some(if gpu_floats.is_some() { "computed column" } else { "film attribute" }),
                    // Copies placed on the GPU are drawn straight from the rows they're written to, and
            // a program's grids and lists are copied out of columns into its values.
                    usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC,
                    size,
                    mapped_at_creation: false,
                });
                if gpu_floats.is_none() {
                    uploaded += size;
                    gpu.queue.write_buffer(&buffer, 0, bytes);
                }
                let column = Column { buffer, floats, values: values.clone() };
                if i == self.0.len() {
                    self.0.push(column);
                } else {
                    self.0[i] = column;
                }
            }
        }
        Ok(Uploads { bytes: uploaded })
    }

    pub(crate) fn get(&self, index: u32) -> Result<wgpu::BindingResource<'_>> {
        let column = self.0.get(index as usize).ok_or_else(|| failure(format!("missing shader attribute buffer {index}")))?;
        Ok(wgpu::BindingResource::Buffer(wgpu::BufferBinding {
            buffer: &column.buffer,
            offset: 0,
            size: wgpu::BufferSize::new(column.floats * 4),
        }))
    }

    /// The buffer of a column, shared.
    pub(crate) fn buffer(&self, index: u32) -> Result<wgpu::Buffer> {
        self.0.get(index as usize).map(|column| column.buffer.clone()).ok_or_else(|| failure(format!("missing shader attribute buffer {index}")))
    }

    /// Floats the column holds this exposure.
    pub(crate) fn floats(&self, index: u32) -> Result<u64> {
        self.0.get(index as usize).map(|column| column.floats).ok_or_else(|| failure(format!("missing shader attribute buffer {index}")))
    }
}

#[cfg(test)]
mod tests {
    use super::changes;

    #[test]
    fn uploads_only_changed_pages_even_when_seeking_backwards() {
        let original = vec![0; 5 * 4096 + 4];
        let mut other = original.clone();
        other[4096] = 1;
        other[8192] = 1;
        other[5 * 4096] = 1;
        let ranges = |a: &[u8], b: &[u8]| {
            let mut writes = Vec::new();
            changes(a, b, |at, data| writes.push((at, data.len())));
            writes
        };
        assert!(ranges(&other, &other).is_empty());
        assert!(ranges(&other, &other[..300]).is_empty());
        assert_eq!(ranges(&original, &other), [(4096, 8192), (20480, 4)]);
        assert_eq!(ranges(&other, &original), ranges(&original, &other));
        assert_eq!(ranges(&original[..4096], &original), [(4096, 16388)]);
    }
}
