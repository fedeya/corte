// A sharp tile can still receive light from a near disc up to four tiles away.
// Only use this bound to skip work. It must never set a tap's weight or location.
@group(0) @binding(1) var tiles_map: texture_2d<f32>;
@group(0) @binding(2) var image_map: texture_2d<f32>;

@fragment
fn fs_dilate(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let tile = vec2i(position.xy);
  let span = i32(ceil(min(max(frame.focus_blur, frame.focus_widest), 64.0) / 16.0));
  let first = textureLoad(image_map, tile * 16, 0);
  var constant_color = true;
  let low = max(tile - span, vec2i(0));
  let high = min(tile + span, vec2i(textureDimensions(tiles_map)) - 1);
  var front = 0.0;
  for (var y = low.y; y <= high.y; y++) {
    for (var x = low.x; x <= high.x; x++) {
      let at = vec2i(x, y);
      let info = textureLoad(tiles_map, at, 0).rg;
      constant_color = constant_color && info.x > 0.0 && all(first == textureLoad(image_map, at * 16, 0));
      let radius = info.y;
      let gap = max(abs(at - tile) * 16 - 15, vec2i(0));
      // Half a pixel of falloff plus one half-float ULP at 64.
      if (length(vec2f(gap)) < radius + 0.5625) {
        front = max(front, radius);
      }
    }
  }
  return vec4f(front, f32(constant_color), 0.0, 0.0);
}
