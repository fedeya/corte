// Bloom's first step: what's brighter than the threshold, averaged four samples by four.

@group(0) @binding(1) var image_map: texture_2d<f32>;

@fragment
fn fs_bright(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let origin = vec2<i32>(position.xy) * 4;
  var sum = vec3<f32>(0.0);
  for (var dy = 0; dy < 4; dy++) {
    for (var dx = 0; dx < 4; dx++) {
      let at = min(origin + vec2<i32>(dx, dy), vec2<i32>(frame.size) - vec2<i32>(1));
      let color = textureLoad(image_map, at, 0).rgb;
      sum += max(color - vec3<f32>(frame.bloom_threshold), vec3<f32>(0.0));
    }
  }
  return vec4<f32>(sum / 16.0, 1.0);
}
