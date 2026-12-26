//! Long, thin faces lose precision in hardware ray intersections. Cut across
//! their two long sides for the acceleration structure only. Each strip lies
//! on the original face, so a close blocker needn't be moved away to clear it.
use crate::layout::Vertex;
use crate::world::Vec3;
use std::array::from_fn;

pub(super) type Triangle = [Vec3; 3];

pub(super) fn read<'a>(
    vertices: &'a [Vertex],
    indices: &'a [u32],
) -> impl Iterator<Item = Triangle> + 'a {
    indices.chunks_exact(3).map(|indices| {
        from_fn(|i| {
            let [x, y, z, _] = vertices[indices[i] as usize].position;
            [x, y, z]
        })
    })
}

// Longest edge / altitude. Above 32:1, aim for strips at most 16 altitudes
// wide. Use dyadic fractions on shared edges and bound growth to 127 faces
// per input triangle even for nearly collinear points.
fn strips([a, b, c]: Triangle) -> (usize, usize) {
    let sub = |a: Vec3, b: Vec3| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    let length2 = |[x, y, z]: Vec3| x * x + y * y + z * z;
    let ab = sub(b, a);
    let ac = sub(c, a);
    let edges = [length2(sub(c, b)), length2(ac), length2(ab)];
    let longest = edges[0].max(edges[1]).max(edges[2]);
    let [x, y, z] = ab;
    let [u, v, w] = ac;
    let area2 = length2([y * w - z * v, z * u - x * w, x * v - y * u]);
    if area2 == 0.0 || longest * longest <= 32.0 * 32.0 * area2 {
        return (1, 0);
    }
    let tip = if edges[0] <= edges[1].min(edges[2]) {
        0
    } else if edges[1] <= edges[2] {
        1
    } else {
        2
    };
    let count = (longest / (16.0 * area2.sqrt())).ceil() as usize;
    (count.clamp(2, 64).next_power_of_two(), tip)
}

pub(super) fn pieces(t: Triangle) -> usize {
    strips(t).0 * 2 - 1
}

pub(super) fn divide(mut t: Triangle, out: &mut Vec<Triangle>) {
    let (count, tip) = strips(t);
    if count == 1 {
        out.push(t);
        return;
    }
    t.rotate_left(tip);
    let [a, b, c] = t;
    let mut last = [a, a];
    for i in 1..=count {
        let f = i as f32 / count as f32;
        let next = [b, c].map(|p| from_fn(|j| a[j] * (1.0 - f) + p[j] * f));
        out.push([last[0], next[0], next[1]]);
        if i > 1 {
            out.push([last[0], next[1], last[1]]);
        }
        last = next;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_preserve_winding_and_coverage_for_any_tip() {
        let mut face = [[-20.0, 0.0, 2.0], [20.0, 0.0, 2.0], [20.0, 0.0625, 2.0]];
        for _ in 0..3 {
            let mut pieces = Vec::new();
            divide(face, &mut pieces);
            assert_eq!(pieces.len(), super::pieces(face));
            assert!(pieces.len() > 1);
            let mut sum = 0.0;
            for [a, b, c] in pieces {
                for [x, y, z] in [a, b, c] {
                    assert_eq!(z, 2.0);
                    assert!(x <= 20.0 && y >= 0.0 && y <= (x + 20.0) / 640.0);
                }
                let area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
                assert!(area > 0.0);
                sum += area;
            }
            assert_eq!(sum, 40.0 * 0.0625);
            face.rotate_left(1);
        }
    }

    #[test]
    fn keeps_regular_and_degenerate_faces_intact() {
        for face in [
            [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
            [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [2.0, 0.0, 0.0]],
        ] {
            assert_eq!(pieces(face), 1);
            let mut pieces = Vec::new();
            divide(face, &mut pieces);
            assert_eq!(pieces, [face]);
        }
    }
}
