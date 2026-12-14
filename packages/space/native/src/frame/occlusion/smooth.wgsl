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
  let shift = vec2<i32>(frame.occlusion_margin);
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
  // Clip the neighbourhood once. Each texel represents the upper left
  // pixel of a two-by-two block, even along an odd-sized picture's edge.
  let first = max(middle - 3, vec2<i32>(0));
  let end = min(middle + 4, found);
  for (var y = first.y; y < end.y; y++) {
    for (var x = first.x; x < end.x; x++) {
      let at = vec2<i32>(x, y);
      let there = at * 2 + shift;
      let turned = textureLoad(normal_map, there, 0);
      let distance = abs(textureLoad(depth_map, there, 0).r - z);
      // Keep neighbouring pixels on the same path through the filter.
      // Empty texels have no normal to normalize and contribute zero weight.
      let present = turned.w >= 0.5;
      let other = select(normal, turned.xyz, present);
      let same = present & (distance <= radius * 0.5) & (dot(normalize(other), normal) >= 0.8);
      // Nearer ones count more, so the picture's pixels between two found ones blend them.
      let apart = abs(vec2<f32>(at * 2 - pixel));
      let near = max(0.0, 1.0 - apart.x / 7.0) * max(0.0, 1.0 - apart.y / 7.0);
      let contribution = select(0.0, near, same);
      sum += textureLoad(raw_map, at, 0).r * contribution;
      weight += contribution;
    }
  }
  let open = select(1.0, sum / weight, weight > 1e-6);
  return vec4<f32>(1.0 - frame.occlusion_strength * (1.0 - open));
}
