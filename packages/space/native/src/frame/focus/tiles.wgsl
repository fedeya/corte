// Blur grows away from the focal plane in either direction, so only the two
// extreme depths of a tile can give its widest disc.

@group(0) @binding(1) var depth_map: texture_2d<f32>;

@fragment
fn fs_tiles(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let origin = vec2<i32>(position.xy) * 16;
  let end = min(origin + 16, vec2<i32>(frame.size));
  var nearest = bitcast<f32>(0x7f7fffffu);
  var farthest = -nearest;
  for (var y = origin.y; y < end.y; y++) {
    for (var x = origin.x; x < end.x; x++) {
      let z = textureLoad(depth_map, vec2i(x, y), 0).r;
      nearest = min(nearest, z);
      farthest = max(farthest, z);
    }
  }
  let front = select(0.0, disc(nearest), nearest < frame.focus_distance);
  return vec4f(max(disc(nearest), disc(farthest)), front, 0.0, 0.0);
}
