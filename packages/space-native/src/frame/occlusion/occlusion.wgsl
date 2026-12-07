// Ambient occlusion: how much of the half ball above each sample's surface other things fill.

@group(0) @binding(1) var depth_map: texture_2d<f32>;
@group(0) @binding(2) var normal_map: texture_2d<f32>;

@fragment
fn fs_occlusion(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let facing = textureLoad(normal_map, pixel, 0);
  if (facing.w < 0.5) {
    return vec4<f32>(1.0);
  }
  let z = textureLoad(depth_map, pixel, 0).r;
  let point = view_at(position.xy, z);
  let normal = normalize(facing.xyz);
  let radius = frame.occlusion_radius;
  let seed = noise(position.xy);
  var hidden = 0.0;
  let count = 14;
  for (var index = 0; index < count; index++) {
    // A direction from a spiral over the ball, turned by the pixel's noise, nearer the middle more often.
    let k = (f32(index) + 0.5) / f32(count);
    let up = 1.0 - 2.0 * k;
    let around = (f32(index) * 2.39996 + seed * 6.2831853);
    let across = sqrt(max(0.0, 1.0 - up * up));
    var direction = vec3<f32>(across * cos(around), across * sin(around), up);
    if (dot(direction, normal) < 0.0) {
      direction = -direction;
    }
    let reach = mix(0.15, 1.0, fract(k * 7.31 + seed) * fract(k * 7.31 + seed));
    let probe = point + direction * radius * reach;
    if (frame.projection.z > 0.5 && probe.z <= 1e-3) {
      continue;
    }
    let at = vec2<i32>(pixel_of(probe));
    if (at.x < 0 || at.y < 0 || at.x >= i32(frame.size.x) || at.y >= i32(frame.size.y)) {
      continue;
    }
    if (textureLoad(normal_map, at, 0).w < 0.5) {
      continue;
    }
    let there = textureLoad(depth_map, at, 0).r;
    if (there < probe.z - radius * 0.03) {
      // Something far in front of the point, not beside it, doesn't count.
      hidden += min(1.0, radius / abs(z - there));
    }
  }
  return vec4<f32>(1.0 - hidden / f32(count));
}
