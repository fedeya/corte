use super::{LayerFilter, Placement, apply, reach};

const ORIGIN: Placement = Placement {
    box_left: 0.,
    box_top: 0.,
    scale: 1.,
};

#[test]
fn dither_uses_the_distance_between_the_two_surrounding_shades() {
    // Unsorted, unevenly spaced grays. 64 is a quarter of the way from 32 to 160.
    let filter: LayerFilter = serde_json::from_value(serde_json::json!({
        "kind": "Dither", "colors": [0xa0a0a0, 0x000000, 0x202020], "pattern": "bayer4", "bias": 0
    }))
    .unwrap();
    let mut pixels = [64, 64, 64, 255].repeat(16);
    apply(&mut pixels, 4, 4, ORIGIN, &[filter]);
    let mut tile = pixels.as_chunks::<4>().0.to_vec();
    tile.sort_unstable();
    assert_eq!(tile[..12], [[32, 32, 32, 255]; 12]);
    assert_eq!(tile[12..], [[160, 160, 160, 255]; 4]);
}

#[test]
fn nearest_shade_handles_duplicate_and_equal_brightness_colors() {
    // The gray and purple have equal brightness. Both must survive an exact match.
    let filter: LayerFilter = serde_json::from_value(serde_json::json!({
        "kind": "Dither", "colors": [0x1c013c, 0x0b0b0b, 0x0b0b0b, 0x404040, 0xffffff],
        "pattern": "none", "bias": 0
    }))
    .unwrap();
    let mut pixels = [
        11, 11, 11, 255, 28, 1, 60, 255, 159, 159, 159, 255, 160, 160, 160, 255,
    ];
    apply(&mut pixels, 4, 1, ORIGIN, &[filter]);
    assert_eq!(pixels[..8], [11, 11, 11, 255, 28, 1, 60, 255]);
    assert_eq!(pixels[8..], [64, 64, 64, 255, 255, 255, 255, 255]);
}

#[test]
fn sums_displacements_before_rounding_to_raster_pixels() {
    let filters: Vec<LayerFilter> = serde_json::from_str(
        r#"[
          {"kind":"Displace","amount":0.2,"size":10,"detail":2,"seed":7,"offsetX":1,"offsetY":-1},
          {"kind":"Grain","amount":0.5,"size":4,"seed":2},
          {"kind":"Displace","amount":0.2,"size":5,"detail":3,"seed":0,"offsetX":0,"offsetY":0}
        ]"#,
    )
    .unwrap();
    assert_eq!(reach(&filters[1..2], 3.), 0.);
    assert_eq!(reach(&filters, 2.), 1.);
    assert_eq!(reach(&filters, 3.), 2.);
}

#[test]
fn applies_passes_in_order_to_straight_rgba() {
    let filters: Vec<LayerFilter> = serde_json::from_str(
        r#"[
          {"kind":"Posterize","levels":2},
          {"kind":"GradientMap","colors":[16711680,255]}
        ]"#,
    )
    .unwrap();
    let mut pixels = [126, 126, 126, 128, 129, 129, 129, 255];
    apply(&mut pixels, 2, 1, ORIGIN, &filters);
    assert_eq!(pixels, [255, 0, 0, 128, 0, 0, 255, 255]);
}
