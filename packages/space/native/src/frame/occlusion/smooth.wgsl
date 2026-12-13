// How open each pixel of the picture is: the occlusion found a pixel in each two by two, gathered
// from those round it that lie on about the same surface, so its noise smooths away and an edge
// stays an edge; then weighed by its strength. The layers are wider than the picture by the margin
// on each side.

@group(0) @binding(1) var depth_map: texture_2d<f32>;
@group(0) @binding(2) var normal_map: texture_2d<f32>;
@group(0) @binding(3) var raw_map: texture_2d<f32>;

@fragment
fn fs_smooth(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let shift = vec2<i32>(i32(frame.occlusion_margin));
  let facing = textureLoad(normal_map, pixel + shift, 0);
  if (facing.w < 0.5) {
    return vec4<f32>(1.0);
  }
  let found = vec2<i32>(textureDimensions(raw_map));
  let z = textureLoad(depth_map, pixel + shift, 0).r;
  let normal = normalize(facing.xyz);
  let radius = frame.occlusion_radius;
  let middle = pixel / 2;
  var sum = 0.0;
  var weight = 0.0;
  for (var dy = -3; dy <= 3; dy++) {
    for (var dx = -3; dx <= 3; dx++) {
      let at = middle + vec2<i32>(dx, dy);
      if (at.x < 0 || at.y < 0 || at.x >= found.x || at.y >= found.y) {
        continue;
      }
      // The pixel each was found at.
      let there = at * 2 + shift;
      let turned = textureLoad(normal_map, there, 0);
      if (turned.w < 0.5 || abs(textureLoad(depth_map, there, 0).r - z) > radius * 0.5 || dot(normalize(turned.xyz), normal) < 0.8) {
        continue;
      }
      // Nearer ones count more, so the picture's pixels between two found ones blend them.
      let apart = abs(vec2<f32>(at * 2 - pixel));
      let near = max(0.0, 1.0 - apart.x / 7.0) * max(0.0, 1.0 - apart.y / 7.0);
      sum += textureLoad(raw_map, at, 0).r * near;
      weight += near;
    }
  }
  let open = select(1.0, sum / weight, weight > 1e-6);
  return vec4<f32>(1.0 - frame.occlusion_strength * (1.0 - open));
}
