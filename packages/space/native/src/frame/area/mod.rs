//! Rectangle lights: what the shaders read of each, and the table their glossy light is read from.
//! area.wgsl lights surfaces with them and fog.wgsl the air; scripts/ltc.ts fits ltc.bin.

use crate::layout::AreaUniform;
use crate::world::World;

/// The shaders' source for rectangle lights: on surfaces, then in the air.
pub(crate) const SOURCE: &str = concat!(include_str!("area.wgsl"), "\n", include_str!("fog.wgsl"));

/// Where the frame binds its rectangle lights, then the table.
pub(crate) const LIGHTS_BINDING: u32 = 16;
pub(crate) const TABLE_BINDING: u32 = 17;

/// Whether a pipeline's shader traces panels' shadows: area.wgsl's constant, set as it's made.
pub(super) fn rays(traces: bool) -> (&'static str, f64) {
    ("PANEL_RAYS", f64::from(u8::from(traces)))
}

const TABLE: &[u8] = include_bytes!("ltc.bin");

/// The table as floats, as the shaders read it, from the little-endian file.
pub(crate) fn table() -> Vec<f32> {
    TABLE
        .chunks_exact(4)
        .map(|bytes| f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
        .collect()
}

// For casters whose final geometry or coverage is evaluated by the shadow
// pass, pack a cube map per view of a panel into the same atlas as local lights.
pub(super) const SIDE: u32 = 256;
/// One view per row and column. Spread the views over the square to limit both the
/// distance to the nearest view (small highlights) and the discrepancy of their
/// projections along different directions (thin bars). See VIEW_ROWS in area.wgsl.
const ROWS: [u32; 48] = [20, 40, 5, 28, 9, 21, 34, 47, 15, 41, 0, 27, 7, 36, 19, 29, 43, 13, 22, 1, 35, 8, 44, 26, 17, 32, 11, 2, 37, 24, 46, 6, 30, 14, 39, 18, 33, 4, 25, 45, 12, 38, 3, 16, 31, 23, 42, 10];
/// Additionally cover each edge, including its corners, for grazing receivers.
const VIEWS: u32 = ROWS.len() as u32 + 12;

/// In halves of the panel's sides from its middle, as in WGSL's view_spot.
fn view_spot(i: u32) -> [f32; 2] {
    let place = |cell: u32| (cell as f32 + 0.5) * 2.0 / ROWS.len() as f32 - 1.0;
    if let Some(&row) = ROWS.get(i as usize) {
        return [place(i), place(row)];
    }
    let edge = i - ROWS.len() as u32;
    let x = (edge % 2) as f32 * 2.0 - 1.0;
    let y = ((edge / 2) % 2) as f32 * 2.0 - 1.0;
    match edge {
        0..4 => [x, y],
        4..8 => [x, y * 0.5],
        _ => [x * 0.5, y],
    }
}

pub(super) fn layers(panels: u32, side: u32) -> u32 {
    (panels * VIEWS * 6).div_ceil((side / SIDE).max(1).pow(2))
}

/// Whether any of a caster's box is in front of a panel's face, where its light goes.
pub(super) fn reaches(lamp: &crate::world::AreaLamp, b: &crate::world::Matrix) -> bool {
    let ([rx, ry, rz], [tx, ty, tz]) = (lamp.right, lamp.top);
    let face = [ry * tz - rz * ty, rz * tx - rx * tz, rx * ty - ry * tx];
    let along = |column: usize, from: [f32; 3]| (0..3).map(|i| face[i] * (b[column * 4 + i] - from[i])).sum::<f32>();
    along(3, lamp.center) + (0..3).map(|i| along(i, [0.0; 3]).abs()).sum::<f32>() >= 0.0
}

fn cube(center: [f32; 3], near: f32) -> [crate::world::Matrix; 6] {
    std::array::from_fn(|face| {
        // Infinite far plane. The dominant axis, in lamp_face order, is w.
        let z = face / 2;
        let x = (z + 1) % 3;
        let y = (z + 2) % 3;
        let sign = if face % 2 == 0 { 1.0 } else { -1.0 };
        let mut m = [0.0; 16];
        m[4 * x] = 1.0;
        m[4 * y + 1] = 1.0;
        m[4 * z + 2] = sign;
        m[4 * z + 3] = sign;
        m[12] = -center[x];
        m[13] = -center[y];
        m[14] = -center[z] * sign - near;
        m[15] = -center[z] * sign;
        m
    })
}

/// After the ordinary lights' matrices come the boxes of the traced casters, the
/// boxes of the mapped casters (when known), then the panels' depth views.
pub(super) fn lights(world: &World, plan: &super::visibility::PanelCasters, side: u32, first: usize) -> (Vec<AreaUniform>, Vec<crate::world::Matrix>) {
    let boxes = &plan.ray_bounds;
    let first_map = first + boxes.len();
    let map_count = plan.bounds.as_ref().map_or(0, Vec::len);
    let layer: u32 = world.lights.iter().filter_map(|l| l.shadow.as_ref()).map(|s| s.layers(side)).sum();
    let mut views = Vec::new();
    let lights = world
        .area_lights
        .iter()
        .map(|lamp| {
            let traced = lamp.shadow && boxes.iter().any(|b| reaches(lamp, b));
            let mapped = plan.maps(lamp);
            let mut light = AreaUniform {
                center: lamp.center,
                scatter: lamp.scatter,
                right: lamp.right,
                top: lamp.top,
                color: lamp.color,
                shadow: u8::from(traced || mapped) as f32,
                first_ray: first as f32,
                ray_count: if traced { boxes.len() as f32 } else { 0.0 },
                first_map: first_map as f32,
                map_count: map_count as f32,
                first_view: -1.0,
                layer: 0.0,
            };
            if mapped {
                // Tiles are packed across panels, starting after the ordinary lamps.
                light.layer = (layer * (side / SIDE).pow(2) + views.len() as u32) as f32;
                light.first_view = (first_map + map_count + views.len()) as f32;
                let near = lamp.right.iter().chain(&lamp.top).map(|x| x.abs()).fold(0.0, f32::max) * 0.001;
                for i in 0..VIEWS {
                    let [u, v] = view_spot(i);
                    let point = std::array::from_fn(|k| lamp.center[k] + lamp.right[k] * u + lamp.top[k] * v);
                    views.extend(cube(point, near));
                }
            }
            light
        })
        .collect();
    (lights, views)
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mapped_panels_share_tiles_but_never_share_a_view() {
        assert_eq!(layers(0, 1), 0);
        assert_eq!(layers(1, 2048), 6);
        assert_eq!(layers(4, 4096), 6);
        let center = [2.0, -3.0, 4.0];
        for (face, m) in cube(center, 0.125).iter().enumerate() {
            let mut p = center;
            p[face / 2] += if face % 2 == 0 { 1.0 } else { -1.0 };
            let clip: [f32; 4] = std::array::from_fn(|i| m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]);
            assert_eq!(clip, [0.0, 0.0, 0.875, 1.0]);
        }
    }

    #[test]
    fn the_shader_reads_each_view_where_it_was_drawn() {
        let rows = ROWS.map(|row| row.to_string()).join(",");
        assert!(SOURCE.contains(&format!("const VIEW_ROWS = array<u32,48>({rows});")), "area.wgsl has the same rows");
        assert!(SOURCE.contains(&format!("const PANEL_VIEWS: u32 = {VIEWS}u;")), "area.wgsl reads as many views");
        let mut sorted = ROWS;
        sorted.sort_unstable();
        assert!(sorted.iter().copied().eq(0..48), "one a row");
        assert_eq!([48, 49, 50, 51].map(view_spot), [[-1.0, -1.0], [1.0, -1.0], [-1.0, 1.0], [1.0, 1.0]]);
    }

    /// Cells a side of the table, as area.wgsl's `AREA_TABLE` reads it.
    const CELLS: usize = 64;
    /// Floats a cell: the inverse transform's four entries, the lobe's norm and Schlick's share, two zeros.
    const FLOATS: usize = 8;

    #[test]
    fn the_table_holds_every_cell() {
        let table = table();
        assert_eq!(
            table.len(),
            CELLS * CELLS * FLOATS,
            "ltc.bin holds {CELLS} × {CELLS} cells of {FLOATS} floats"
        );
        assert!(table.iter().all(|x| x.is_finite()), "every entry is a number");
        assert!(
            SOURCE.contains(&format!("const AREA_TABLE: u32 = {CELLS}u;")),
            "area.wgsl reads as many cells a side"
        );
    }

    #[test]
    fn a_rough_lobe_reflects_less_than_all_and_a_smooth_one_seen_square_on_nearly_its_fresnel() {
        let table = table();
        let cell = |roughness: usize, angle: usize| -> [f32; FLOATS] {
            table[(angle * CELLS + roughness) * FLOATS..][..FLOATS].try_into().unwrap()
        };
        for roughness in 0..CELLS {
            for angle in 0..CELLS {
                let [m00, _, _, m22, norm, fresnel, ..] = cell(roughness, angle);
                assert!(norm > 0.0 && norm <= 1.0, "cell {roughness}, {angle} reflects {norm}");
                assert!(
                    fresnel >= 0.0 && fresnel <= norm,
                    "cell {roughness}, {angle}'s glancing share {fresnel} is within its {norm}"
                );
                assert!(m00 > 0.0 && m22 > 0.0, "cell {roughness}, {angle} keeps the lobe's side up");
            }
        }
        // Seen square on, a smooth lobe stays round, and narrow: the transform squeezes its axis,
        // the cosine's z, far below its x and y, the middle entry being 1.
        let [m00, m02, m20, m22, ..] = cell(0, 0);
        assert!(m02.abs() < 1e-3 && m20.abs() < 1e-3, "no lean square on: {m02}, {m20}");
        assert!((m00 - 1.0).abs() < 1e-3, "round square on: {m00}");
        assert!(m22 < 0.1, "a smooth lobe is narrow: {m22}");
    }
}
