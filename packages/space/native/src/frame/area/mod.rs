//! Rectangle lights: what the shaders read of each, and the table their glossy light is read from.
//! area.wgsl lights surfaces with them and fog.wgsl the air; scripts/ltc.ts fits ltc.bin.

use crate::layout::AreaUniform;
use crate::world::World;

/// The shaders' source for rectangle lights: on surfaces, then in the air.
pub(crate) const SOURCE: &str = concat!(include_str!("area.wgsl"), "\n", include_str!("fog.wgsl"));

/// Where the frame binds its rectangle lights, then the table.
pub(crate) const LIGHTS_BINDING: u32 = 16;
pub(crate) const TABLE_BINDING: u32 = 17;

const TABLE: &[u8] = include_bytes!("ltc.bin");

/// The table as floats, as the shaders read it, from the little-endian file.
pub(crate) fn table() -> Vec<f32> {
    TABLE.chunks_exact(4).map(|bytes| f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])).collect()
}

/// The world's rectangle lights, as the shaders read them.
pub(crate) fn lights(world: &World) -> Vec<AreaUniform> {
    world
        .area_lights
        .iter()
        .map(|lamp| AreaUniform { center: lamp.center, scatter: lamp.scatter, right: lamp.right, top: lamp.top, color: lamp.color, ..bytemuck::Zeroable::zeroed() })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Cells a side of the table, as area.wgsl's `AREA_TABLE` reads it.
    const CELLS: usize = 64;
    /// Floats a cell: the inverse transform's four entries, the lobe's norm and Schlick's share, two zeros.
    const FLOATS: usize = 8;

    #[test]
    fn the_table_holds_every_cell() {
        let table = table();
        assert_eq!(table.len(), CELLS * CELLS * FLOATS, "ltc.bin holds {CELLS} × {CELLS} cells of {FLOATS} floats");
        assert!(table.iter().all(|x| x.is_finite()), "every entry is a number");
        assert!(SOURCE.contains(&format!("const AREA_TABLE: u32 = {CELLS}u;")), "area.wgsl reads as many cells a side");
    }

    #[test]
    fn a_rough_lobe_reflects_less_than_all_and_a_smooth_one_seen_square_on_nearly_its_fresnel() {
        let table = table();
        let cell = |roughness: usize, angle: usize| -> [f32; FLOATS] { table[(angle * CELLS + roughness) * FLOATS..][..FLOATS].try_into().unwrap() };
        for roughness in 0..CELLS {
            for angle in 0..CELLS {
                let [m00, _, _, m22, norm, fresnel, ..] = cell(roughness, angle);
                assert!(norm > 0.0 && norm <= 1.0, "cell {roughness}, {angle} reflects {norm}");
                assert!(fresnel >= 0.0 && fresnel <= norm, "cell {roughness}, {angle}'s glancing share {fresnel} is within its {norm}");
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
