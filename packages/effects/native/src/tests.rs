use super::{LayerFilter, Placement, apply, reach};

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
    let placement = Placement {
        box_left: 0.,
        box_top: 0.,
        scale: 1.,
    };
    let mut pixels = [126, 126, 126, 128, 129, 129, 129, 255];
    apply(&mut pixels, 2, 1, placement, &filters);
    assert_eq!(pixels, [255, 0, 0, 128, 0, 0, 255, 255]);
}
