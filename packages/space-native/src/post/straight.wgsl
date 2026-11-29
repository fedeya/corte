// The picture, premultiplied, to straight RGBA for the canvas.

@group(0) @binding(1) var picture_map: texture_2d<f32>;

@fragment
fn fs_straight(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let color = textureLoad(picture_map, vec2<i32>(position.xy), 0);
  if (color.a <= 0.0) {
    return vec4<f32>(0.0);
  }
  return vec4<f32>(clamp(color.rgb / color.a, vec3<f32>(0.0), vec3<f32>(1.0)), min(color.a, 1.0));
}
