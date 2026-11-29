// Each sample darkened where things crowd it, fogged with distance, over the background:
// premultiplied, its alpha whether anything covers it.

@group(0) @binding(1) var color_map: texture_2d<f32>;
@group(0) @binding(2) var depth_map: texture_2d<f32>;
@group(0) @binding(3) var normal_map: texture_2d<f32>;
@group(0) @binding(4) var occlusion_map: texture_2d<f32>;

@fragment
fn fs_composite(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  if (textureLoad(normal_map, pixel, 0).w < 0.5) {
    if (post.background.w > 0.5) {
      return vec4<f32>(post.background.rgb, 1.0);
    }
    return vec4<f32>(0.0);
  }
  var color = textureLoad(color_map, pixel, 0).rgb;
  if (post.occlusion.z > 0.5) {
    color *= textureLoad(occlusion_map, pixel, 0).r;
  }
  if (post.fog.w > 0.5) {
    let z = textureLoad(depth_map, pixel, 0).r;
    let mist = clamp((z - post.fog_range.x) / max(1e-9, post.fog_range.y - post.fog_range.x), 0.0, 1.0);
    color = mix(color, post.fog.rgb, mist);
  }
  return vec4<f32>(color, 1.0);
}
