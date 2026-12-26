//! A box round each thing that casts, for the shader to tell at once that nothing stands between a
//! point and a whole panel (area.wgsl's `panel_open`). A box holds every triangle it stands for,
//! so what misses the box misses them all, however thin: it spares rays, never a shadow.
use super::Caster;
use crate::world::{Matrix, Vec3};

/// How many boxes a point is tested against, at most. Past them, what's near each other shares one.
const LIMIT: usize = 64;

/// The box round `points`: its low and high corners. Round nothing, a box at the origin.
pub(super) fn bounds(points: impl Iterator<Item = Vec3>) -> [Vec3; 2] {
    let mut points = points;
    let Some(first) = points.next() else { return [[0.0; 3]; 2] };
    points.fold([first; 2], |[low, high], p| {
        [std::array::from_fn(|i| low[i].min(p[i])), std::array::from_fn(|i| high[i].max(p[i]))]
    })
}

/// The casters' boxes in the world, each a matrix from a cube of side 2 to the box: its columns
/// are its half sides and its middle, with the radius of the ball round it under the middle.
pub(in crate::frame) fn boxes(casters: &[Caster]) -> Vec<Matrix> {
    let placed = casters.iter().map(|Caster { row, geometry, .. }| {
        let [low, high] = geometry.bounds;
        let rows = [row.model_x, row.model_y, row.model_z];
        let mut placed = [0.0; 16];
        for axis in 0..3 {
            let half = (high[axis] - low[axis]) / 2.0;
            for (i, row) in rows.iter().enumerate() {
                placed[axis * 4 + i] = row[axis] * half;
                placed[12 + i] += row[axis] * (low[axis] + high[axis]) / 2.0;
            }
        }
        for (i, row) in rows.iter().enumerate() {
            placed[12 + i] += row[3];
        }
        placed[15] = 1.0;
        placed
    });
    let mut boxes = gathered(placed.collect());
    for b in &mut boxes {
        b[15] = radius(b);
    }
    boxes
}

/// `boxes`, or `LIMIT` of them that hold the same: the largest as they are, a floor or a wall that
/// would make any box it shared useless, and the rest by who is near whom.
fn gathered(mut boxes: Vec<Matrix>) -> Vec<Matrix> {
    if boxes.len() <= LIMIT {
        return boxes;
    }
    let size = |b: &Matrix| (0..3).map(|i| reach(b, i)).fold(0.0, f32::max);
    boxes.sort_by(|a, b| size(b).total_cmp(&size(a)));
    let mut rest = boxes.split_off(LIMIT / 2);
    split(&mut rest, LIMIT / 2, &mut boxes);
    boxes
}

/// The radius of the ball round a box: as far as its farthest corner, and a hair more for rounding.
fn radius(b: &Matrix) -> f32 {
    let corner = |y: f32, z: f32| (0..3).map(|i| (b[i] + y * b[4 + i] + z * b[8 + i]).powi(2)).sum::<f32>();
    let far = corner(1.0, 1.0).max(corner(1.0, -1.0)).max(corner(-1.0, 1.0)).max(corner(-1.0, -1.0));
    far.sqrt() * (1.0 + 8.0 * f32::EPSILON)
}

/// How far a box goes from its middle along the world's `axis`.
fn reach(b: &Matrix, axis: usize) -> f32 {
    b[axis].abs() + b[4 + axis].abs() + b[8 + axis].abs()
}

fn split(boxes: &mut [Matrix], parts: usize, out: &mut Vec<Matrix>) {
    if boxes.len() <= parts {
        out.extend_from_slice(boxes);
        return;
    }
    if parts == 1 {
        let corners = |side: f32| boxes.iter().map(move |b| std::array::from_fn(|i| b[12 + i] + side * reach(b, i)));
        let [low, high] = bounds(corners(-1.0).chain(corners(1.0)));
        let mut around = [0.0; 16];
        for i in 0..3 {
            let middle = (low[i] + high[i]) / 2.0;
            // Rounding must never leave out a corner.
            around[i * 5] = (high[i] - middle).max(middle - low[i]) * (1.0 + 4.0 * f32::EPSILON) + middle.abs() * 4.0 * f32::EPSILON;
            around[12 + i] = middle;
        }
        around[15] = 1.0;
        out.push(around);
        return;
    }
    let [low, high] = bounds(boxes.iter().map(|b| [b[12], b[13], b[14]]));
    let axis = (0..3).max_by(|&a, &b| (high[a] - low[a]).total_cmp(&(high[b] - low[b]))).unwrap_or(0);
    let half = boxes.len() / 2;
    boxes.select_nth_unstable_by(half, |a, b| a[12 + axis].total_cmp(&b[12 + axis]));
    let (left, right) = boxes.split_at_mut(half);
    split(left, parts / 2, out);
    split(right, parts - parts / 2, out);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn many_casters_share_boxes_that_hold_every_one_of_them() {
        let small = |i: usize| -> Matrix {
            let x = (i % 40) as f32 * 0.7 - 13.0;
            let z = (i / 40) as f32 * 1.3 + 100.0;
            // Turned about y, and as thin as a sheet.
            let (s, c) = (i as f32).sin_cos();
            [0.2 * c, 0.0, 0.2 * s, 0.0, 0.0, 0.3, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, x, 0.5, z, 1.0]
        };
        let floor: Matrix = [50.0, 0.0, 0.0, 0.0, 0.0, 0.0, 50.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0];
        let all: Vec<Matrix> = (0..1000).map(small).chain([floor]).collect();
        let few = gathered(all.clone());
        assert!(few.len() <= LIMIT);
        assert_eq!(few[0], floor, "the floor keeps its own box");
        for b in &all {
            assert!(
                few.iter().any(|a| b == a || (0..3).all(|i| (a[12 + i] - b[12 + i]).abs() + reach(b, i) <= reach(a, i))),
                "{b:?} is in no box"
            );
        }
        assert_eq!(gathered(all[..LIMIT].to_vec()), all[..LIMIT]);
    }
}
