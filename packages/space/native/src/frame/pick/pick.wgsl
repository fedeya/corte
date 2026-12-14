// One sample a pixel of the normals and depths drawn with several, for the passes that read their
// neighbours: the nearest of those something covers, or the first where nothing does.

@group(0) @binding(1) var depth_map: texture_multisampled_2d<f32>;
@group(0) @binding(2) var normal_map: texture_multisampled_2d<f32>;

fn nearest(pixel: vec2<i32>) -> i32 {
  var best = 0;
  var closest = 3.4e38;
  for (var sample = 0; sample < i32(textureNumSamples(depth_map)); sample++) {
    let z = textureLoad(depth_map, pixel, sample).r;
    if (textureLoad(normal_map, pixel, sample).w > 0.5 && z < closest) {
      best = sample;
      closest = z;
    }
  }
  return best;
}

@fragment
fn fs_pick_normal(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  return textureLoad(normal_map, pixel, nearest(pixel));
}

struct Surface {
  @location(0) normal: vec4<f32>,
  @location(1) depth: f32,
}

@fragment
fn fs_pick_both(@builtin(position) position: vec4<f32>) -> Surface {
  let pixel = vec2<i32>(position.xy);
  let sample = nearest(pixel);
  return Surface(textureLoad(normal_map, pixel, sample), textureLoad(depth_map, pixel, sample).r);
}
