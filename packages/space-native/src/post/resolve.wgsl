// The samples of each pixel averaged, and weighed as one of the exposures, added to the picture.

@group(0) @binding(1) var image_map: texture_2d<f32>;

@fragment
fn fs_resolve(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let samples = i32(post.size.z);
  let origin = vec2<i32>(position.xy) * samples;
  var sum = vec4<f32>(0.0);
  for (var dy = 0; dy < samples; dy++) {
    for (var dx = 0; dx < samples; dx++) {
      sum += textureLoad(image_map, origin + vec2<i32>(dx, dy), 0);
    }
  }
  return sum / f32(samples * samples) * post.size.w;
}
