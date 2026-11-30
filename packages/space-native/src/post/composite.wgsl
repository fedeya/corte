// Each sample darkened where things crowd it and fogged with distance, over the sky or the
// background: premultiplied, its alpha whether anything covers it.

@group(0) @binding(1) var color_map: texture_2d<f32>;
@group(0) @binding(2) var depth_map: texture_2d<f32>;
@group(0) @binding(3) var normal_map: texture_2d<f32>;
@group(0) @binding(4) var occlusion_map: texture_2d<f32>;

@fragment
fn fs_composite(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let drawn = textureLoad(normal_map, pixel, 0).w;
  if (drawn < 0.5) {
    if (frame.sky.w > 0.5) {
      return vec4<f32>(sky_color(ray_of(position.xy)), 1.0);
    }
    if (frame.below.w > 0.5) {
      return vec4<f32>(frame.background.rgb, 1.0);
    }
    return vec4<f32>(0.0);
  }
  var color = textureLoad(color_map, pixel, 0).rgb;
  if (frame.occlusion.z > 0.5 && drawn < 1.5) {
    color *= textureLoad(occlusion_map, pixel, 0).r;
  }
  if (frame.fog.w > 0.5) {
    let z = textureLoad(depth_map, pixel, 0).r;
    let world = world_of(view_at(position.xy, z));
    color = mix(color, frame.fog.rgb, mist(z, world.y));
  }
  return vec4<f32>(color, 1.0);
}
