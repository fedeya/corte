// Outlines over the image: a line where depth jumps or the surface turns sharply, or where things
// end.

@group(0) @binding(1) var image_map: texture_2d<f32>;
@group(0) @binding(2) var depth_map: texture_2d<f32>;
@group(0) @binding(3) var normal_map: texture_2d<f32>;

@fragment
fn fs_outline(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  return outlined(textureLoad(image_map, pixel, 0), outline_edge(depth_map, normal_map, pixel));
}
