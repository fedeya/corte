// The image into every sample of its pixel, for clear things drawn over it with several samples.

@group(0) @binding(1) var image_map: texture_2d<f32>;

@fragment
fn fs_spread(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  return textureLoad(image_map, vec2<i32>(position.xy), 0);
}
