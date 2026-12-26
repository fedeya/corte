//! Stackless, depth-first bounding volume hierarchy. The fourth component of
//! a branch's low corner skips its entire subtree on a miss. A zero marks a
//! triangle. A record is three vec4s in portable.wgsl.
use super::triangles::Triangle;
use crate::failure;
use crate::world::Vec3;
use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

type Record = [[f32; 4]; 3];

// A binary tree of n leaves has n-1 branches. Skip offsets in a.w
// must remain exact integers, even with very large storage bindings.
pub(super) fn capacity(limits: &wgpu::Limits) -> usize {
    let bytes = limits
        .max_storage_buffer_binding_size
        .min(limits.max_buffer_size);
    let records = (bytes / size_of::<Record>() as u64).min(1 << f32::MANTISSA_DIGITS);
    records.div_ceil(2) as usize
}

pub(super) fn build(device: &wgpu::Device, casters: &[super::Caster]) -> Result<wgpu::Buffer> {
    let faces = casters
        .iter()
        .try_fold(0usize, |n, c| n.checked_add(c.geometry.triangles.len()))
        .filter(|&n| n > 0 && n <= capacity(&device.limits()))
        .ok_or_else(|| failure("Invalid portable panel triangle count"))?;
    let mut all = Vec::with_capacity(faces);
    for caster in casters {
        let row = caster.row;
        let mesh = &caster.geometry.triangles;
        let place = |[x, y, z]: Vec3| {
            [row.model_x, row.model_y, row.model_z].map(|[a, b, c, d]| a * x + b * y + c * z + d)
        };
        all.extend(mesh.iter().map(|triangle| triangle.map(place)));
    }
    let mut records = Vec::with_capacity(faces * 2 - 1);
    tree(&mut all, &mut records);
    Ok(
        device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("panel shadow triangles"),
            contents: bytemuck::cast_slice(&records),
            usage: wgpu::BufferUsages::STORAGE,
        }),
    )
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
