// The nearest depth bounds the radius of all foreground discs. If the
// entire tile also has one colour, the next pass can prove a gather trivial.
@group(0) @binding(1) var depth_map: texture_2d<f32>;
@group(0) @binding(2) var image_map: texture_2d<f32>;

@fragment
fn fs_tiles(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let origin = vec2i(position.xy) * 16;
  let end = min(origin + 16, vec2i(frame.size));
  let first = textureLoad(image_map, origin, 0);
  var constant_color = true;
  var nearest = frame.focus_distance;
  for (var y = origin.y; y < end.y; y++) {
    for (var x = origin.x; x < end.x; x++) {
      let at = vec2i(x, y);
      nearest = min(nearest, textureLoad(depth_map, at, 0).r);
      constant_color = constant_color && all(first == textureLoad(image_map, at, 0));
    }
  }
  return vec4f(f32(constant_color), min(64.0, disc(nearest)), 0.0, 0.0);
}
