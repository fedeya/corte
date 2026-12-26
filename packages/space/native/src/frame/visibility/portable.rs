//! Stackless, depth-first bounding volume hierarchy. The fourth component of
//! a branch's low corner skips its entire subtree on a miss. A zero marks a
//! triangle. A record is three vec4s in portable.wgsl.
use crate::failure;
use crate::layout::{Instance, Vertex};
use crate::world::Vec3;
use napi::bindgen_prelude::Result;
use std::array::from_fn;

type Triangle = [Vec3; 3];
type Record = [[f32; 4]; 3];

pub(super) fn triangles(vertices: &[Vertex], indices: &[u32]) -> Vec<Triangle> {
    indices
        .chunks_exact(3)
        .map(|indices| {
            from_fn(|i| {
                let [x, y, z, _] = vertices[indices[i] as usize].position;
                [x, y, z]
            })
        })
        .collect()
}

pub(super) fn build<'a>(device: &wgpu::Device, casters: impl Iterator<Item = (&'a Instance, &'a [Triangle])>) -> Result<wgpu::Buffer> {
    let mut all = Vec::new();
    let limit = device.limits().max_storage_buffer_binding_size as usize / size_of::<Record>();
    for (row, mesh) in casters {
        if (all.len() + mesh.len()) * 2 > limit {
            return Err(failure(
                "Panel shadow geometry exceeds this GPU's storage buffer. Reduce caster detail or turn off shadow on the panel",
            ));
        }
        let place = |[x, y, z]: Vec3| [row.model_x, row.model_y, row.model_z].map(|[a, b, c, d]| a * x + b * y + c * z + d);
        all.extend(mesh.iter().map(|triangle| triangle.map(place)));
    }
    let mut records = Vec::with_capacity(all.len() * 2);
    if !all.is_empty() {
        tree(&mut all, &mut records);
    }
    Ok(super::super::storage(
        device,
        "panel shadow triangles",
        bytemuck::cast_slice(&records),
        size_of::<Record>(),
    ))
}

fn tree(triangles: &mut [Triangle], records: &mut Vec<Record>) {
    if triangles.len() == 1 {
        records.push(triangles[0].map(|[x, y, z]| [x, y, z, 0.0]));
        return;
    }
    let mut low = [f32::INFINITY; 4];
    let mut high = [f32::NEG_INFINITY; 4];
    for p in triangles.iter().flatten() {
        for i in 0..3 {
            low[i] = low[i].min(p[i]);
            high[i] = high[i].max(p[i]);
        }
    }
    let mut axis = 0;
    for i in 1..3 {
        if high[i] - low[i] > high[axis] - low[axis] {
            axis = i;
        }
    }
    let index = records.len();
    records.push([[0.0; 4]; 3]);
    let center = |t: &Triangle| t[0][axis] + t[1][axis] + t[2][axis];
    let half = triangles.len() / 2;
    triangles.select_nth_unstable_by(half, |a, b| center(a).total_cmp(&center(b)));
    let (left, right) = triangles.split_at_mut(half);
    tree(left, records);
    tree(right, records);
    low[3] = records.len() as f32;
    high[3] = 0.0;
    records[index] = [low, high, [0.0; 4]];
}
