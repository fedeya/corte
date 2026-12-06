// A sample a pixel.

@group(0) @binding(1) var color_map: texture_2d<f32>;
@group(0) @binding(2) var depth_map: texture_2d<f32>;
@group(0) @binding(3) var normal_map: texture_2d<f32>;
@group(0) @binding(4) var occlusion_map: texture_2d<f32>;

@fragment
fn fs_composite(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  return composited(
    position.xy,
    textureLoad(color_map, pixel, 0).rgb,
    textureLoad(normal_map, pixel, 0).w,
    textureLoad(depth_map, pixel, 0).r,
    textureLoad(occlusion_map, pixel, 0).r,
  );
}
