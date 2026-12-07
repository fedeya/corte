// Bloom's glow: the bright parts blurred, across and then down.

@group(0) @binding(1) var source_map: texture_2d<f32>;

fn gather(position: vec2<f32>, step: vec2<i32>) -> vec4<f32> {
  let size = vec2<i32>(textureDimensions(source_map));
  let radius = max(frame.bloom_radius, 1.0);
  let reach = i32(ceil(radius * 2.0));
  var sum = vec3<f32>(0.0);
  var weight = 0.0;
  for (var k = -reach; k <= reach; k++) {
    let at = clamp(vec2<i32>(position) + step * k, vec2<i32>(0), size - vec2<i32>(1));
    let w = exp(-f32(k * k) / (2.0 * radius * radius));
    sum += textureLoad(source_map, at, 0).rgb * w;
    weight += w;
  }
  return vec4<f32>(sum / weight, 1.0);
}

@fragment
fn fs_across(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  return gather(position.xy, vec2<i32>(1, 0));
}

@fragment
fn fs_down(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  return gather(position.xy, vec2<i32>(0, 1));
}
