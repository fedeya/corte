// Several samples a pixel, each composited on its own and averaged: where a thing's edge crosses
// the pixel, the samples it covers show it and the others the sky behind.

@group(0) @binding(1) var color_map: texture_multisampled_2d<f32>;
@group(0) @binding(2) var depth_map: texture_multisampled_2d<f32>;
@group(0) @binding(3) var normal_map: texture_multisampled_2d<f32>;
@group(0) @binding(4) var occlusion_map: texture_2d<f32>;

@fragment
fn fs_composite(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let open = textureLoad(occlusion_map, pixel, 0).r;
  let count = i32(textureNumSamples(color_map));
  var sum = vec4<f32>(0.0);
  for (var sample = 0; sample < count; sample++) {
    sum += composited(
      position.xy,
      textureLoad(color_map, pixel, sample).rgb,
      textureLoad(normal_map, pixel, sample).w,
      textureLoad(depth_map, pixel, sample).r,
      open,
    );
  }
  return sum / f32(count);
}
