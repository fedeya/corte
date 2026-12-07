// Rays of sunlight: the open sky near the sun, smeared toward each sample, as light through
// gaps between things.

@group(0) @binding(1) var image_map: texture_2d<f32>;
@group(0) @binding(2) var normal_map: texture_2d<f32>;

@fragment
fn fs_rays(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let image = textureLoad(image_map, pixel, 0);
  if (frame.rays_visible < 0.5) {
    return image;
  }
  let sun = frame.rays_sun * frame.size;
  let steps = 48;
  let stride = (sun - position.xy) / f32(steps);
  var at = position.xy + stride * noise(position.xy);
  var weight = 1.0;
  var light = 0.0;
  for (var index = 0; index < steps; index++) {
    let sample_at = clamp(vec2<i32>(at), vec2<i32>(0), vec2<i32>(frame.size) - vec2<i32>(1));
    if (textureLoad(normal_map, sample_at, 0).w < 0.5) {
      light += weight;
    }
    weight *= frame.rays_decay;
    at += stride;
  }
  let falloff = 1.0 - smoothstep(0.0, 0.9, length((position.xy - sun) / frame.size.y));
  let shaft = light / f32(steps) * frame.rays_strength * falloff;
  return vec4<f32>(image.rgb + frame.sun * shaft * image.a, image.a);
}
