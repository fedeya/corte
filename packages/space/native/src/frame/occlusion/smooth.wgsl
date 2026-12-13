// The noise of occlusion smoothed away, across samples at about the same depth.

@group(0) @binding(1) var depth_map: texture_2d<f32>;
@group(0) @binding(2) var normal_map: texture_2d<f32>;
@group(0) @binding(3) var raw_map: texture_2d<f32>;

@fragment
fn fs_smooth(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  if (textureLoad(normal_map, pixel, 0).w < 0.5) {
    return vec4<f32>(1.0);
  }
  let z = textureLoad(depth_map, pixel, 0).r;
  let radius = frame.occlusion_radius;
  let reach = i32(max(1.0, frame.samples));
  var sum = 0.0;
  var weight = 0.0;
  for (var dy = -2 * reach; dy <= 2 * reach; dy += reach) {
    for (var dx = -2 * reach; dx <= 2 * reach; dx += reach) {
      let at = pixel + vec2<i32>(dx, dy);
      if (at.x < 0 || at.y < 0 || at.x >= i32(frame.size.x) || at.y >= i32(frame.size.y)) {
        continue;
      }
      if (textureLoad(normal_map, at, 0).w < 0.5 || abs(textureLoad(depth_map, at, 0).r - z) > radius) {
        continue;
      }
      sum += textureLoad(raw_map, at, 0).r;
      weight += 1.0;
    }
  }
  let open = select(1.0, sum / weight, weight > 0.0);
  return vec4<f32>(1.0 - frame.occlusion_strength * (1.0 - open));
}
