// Each sample composited on its own and kept apart, outlined when the world is, for clear things
// to be drawn over sample by sample: a sample a thing's edge leaves uncovered keeps the sky behind
// it, so a clear thing behind the edge veils that sky and not the thing.

@group(0) @binding(1) var color_map: texture_multisampled_2d<f32>;
@group(0) @binding(2) var depth_map: texture_multisampled_2d<f32>;
@group(0) @binding(3) var normal_map: texture_multisampled_2d<f32>;
@group(0) @binding(4) var occlusion_map: texture_2d<f32>;
@group(0) @binding(5) var picked_depth_map: texture_2d<f32>;
@group(0) @binding(6) var picked_normal_map: texture_2d<f32>;

@fragment
fn fs_composite_sample(@builtin(position) position: vec4<f32>, @builtin(sample_index) sample: u32) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let at = i32(sample);
  let image = composited(
    position.xy,
    textureLoad(color_map, pixel, at).rgb,
    textureLoad(normal_map, pixel, at).w,
    textureLoad(depth_map, pixel, at).r,
    textureLoad(occlusion_map, pixel, 0).r,
  );
  if (frame.outline_width <= 0.0) {
    return image;
  }
  // The line is the pixel's, the same in each sample: averaged, it's the line over the average.
  return outlined(image, outline_edge(picked_depth_map, picked_normal_map, pixel));
}
