//! Place the surfaces that moved since the retained frame. Keep the calculations in double
//! precision, as in space-math.ts, rounding only what goes into the GPU's instance buffer.

use crate::layout::{Instance, MIRRORED};

/// Each change covers a half-open range of surface rows of one thing, followed by its
/// position, Euler angles in degrees, and scale. A frame owns its copy of the rows.
pub(crate) fn place(rows: &mut [Instance], changes: &[f64]) -> Result<(), &'static str> {
    let (placements, rest) = changes.as_chunks::<11>();
    if !rest.is_empty() {
        return Err("an incomplete placement");
    }
    for &[start, end, x, y, z, rx, ry, rz, sx, sy, sz] in placements {
        let range = start as usize..end as usize;
        if start != range.start as f64 || end != range.end as f64 || start > end {
            return Err("invalid placement range");
        }
        let surfaces = rows.get_mut(range).ok_or("placement outside the frame")?;
        // A mesh without triangles owns a valid empty range, including at the end of the buffer.
        if surfaces.is_empty() {
            continue;
        }
        let angle = |degrees: f64| (degrees * std::f64::consts::PI / 180.0).sin_cos();
        let (snx, cx) = angle(rx);
        let (sny, cy) = angle(ry);
        let (snz, cz) = angle(rz);
        // Rz · Ry · Rx, with each column scaled along its own axis.
        let (a, b, c) = (cz * cy * sx, (cz * sny * snx - snz * cx) * sy, (cz * sny * cx + snz * snx) * sz);
        let (d, e, f) = (snz * cy * sx, (snz * sny * snx + cz * cx) * sy, (snz * sny * cx - cz * snx) * sz);
        let (g, h, i) = (-sny * sx, cy * snx * sy, cy * cx * sz);
        // Composing with the root identity adds each entry to +0 in space-math.ts.
        // Match its signed zeros before taking cofactors as well as in the model rows.
        let [a, b, c, d, e, f, g, h, i, x, y, z] = [a, b, c, d, e, f, g, h, i, x, y, z].map(|v| v + 0.0);
        // Cofactors work even at zero scale. A reflection reverses both normals and winding.
        let nx = [e * i - f * h, -(d * i - f * g), d * h - e * g];
        let mirrored = a * nx[0] + b * nx[1] + c * nx[2] < 0.0;
        let normal = |v: f64| if mirrored { -v as f32 } else { v as f32 };
        for row in surfaces {
            row.model_x = [a as f32, b as f32, c as f32, x as f32];
            row.model_y = [d as f32, e as f32, f as f32, y as f32];
            row.model_z = [g as f32, h as f32, i as f32, z as f32];
            row.normal_x = nx.map(normal);
            row.normal_y = [-(b * i - c * h), a * i - c * g, -(a * h - b * g)].map(normal);
            row.normal_z = [b * f - c * e, -(a * f - c * d), a * e - b * d].map(normal);
            row.flags = ((row.flags as u32 & !MIRRORED) | if mirrored { MIRRORED } else { 0 }) as f32;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::layout::CASTS_SHADOW;
    use bytemuck::Zeroable;

    #[test]
    fn moves_all_surfaces_together_and_preserves_their_other_flags() {
        let mut rows = [Instance::zeroed(); 3];
        rows[1].flags = CASTS_SHADOW as f32;
        place(&mut rows, &[1., 3., 1., 2., 3., 0., 0., 90., -2., 3., 4.]).unwrap();
        assert_eq!(rows[0].model_x, [0.; 4]);
        for row in &rows[1..] {
            assert_eq!(row.model_x[1], -3.);
            assert_eq!(row.model_y[0], -2.);
            assert_eq!(row.model_z, [0., 0., 4., 3.]);
            assert_eq!(row.normal_x[1], -8.);
            assert_eq!(row.normal_y[0], -12.);
            assert_eq!(row.normal_z[2], 6.);
        }
        assert_eq!(rows[1].flags, (CASTS_SHADOW | MIRRORED) as f32);
        place(&mut rows, &[1., 2., 0., 0., 0., 0., 0., 0., 0., 3., 4.]).unwrap();
        assert_eq!(rows[1].flags, CASTS_SHADOW as f32);
        assert_eq!(rows[1].normal_x, [12., 0., 0.]);
        assert_eq!(rows[2].flags, MIRRORED as f32);
    }

    #[test]
    fn accepts_empty_meshes_but_rejects_reversed_and_out_of_bounds_ranges() {
        let mut rows = [Instance::zeroed(); 2];
        for (start, end, valid) in [(0., 0., true), (1., 1., true), (2., 2., true), (2., 1., false), (3., 3., false)] {
            let result = place(&mut rows, &[start, end, 1., 2., 3., 0., 0., 0., 1., 1., 1.]);
            assert_eq!(result.is_ok(), valid);
        }
        assert!(rows.iter().all(|row| row.model_x == [0.; 4]));
    }

    #[test]
    fn rejects_partial_and_out_of_range_placements() {
        assert!(place(&mut [], &[0.; 10]).is_err());
        assert!(place(&mut [], &[0., 1., 0., 0., 0., 0., 0., 0., 1., 1., 1.]).is_err());
    }
}
