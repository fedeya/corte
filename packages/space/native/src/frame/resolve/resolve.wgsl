// The samples of each pixel averaged, its bloom added, and weighed as one of the exposures, added
// to the picture.

@group(0) @binding(1) var image_map: texture_2d<f32>;
@group(0) @binding(2) var bloom_map: texture_2d<f32>;

@fragment
fn fs_resolve(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let samples = i32(frame.samples);
  let origin = vec2<i32>(position.xy) * samples;
  var sum = vec4<f32>(0.0);
  for (var dy = 0; dy < samples; dy++) {
    for (var dx = 0; dx < samples; dx++) {
      sum += textureLoad(image_map, origin + vec2<i32>(dx, dy), 0);
    }
  }
  var color = sum / f32(samples * samples);
  if (frame.bloom_on > 0.5) {
    // The glow, a quarter as fine, scaled up smoothly.
    let size = vec2<i32>(textureDimensions(bloom_map));
    let at = (position.xy * frame.samples) / 4.0 - 0.5;
    let base = vec2<i32>(floor(at));
    let t = at - floor(at);
    let a = textureLoad(bloom_map, clamp(base, vec2<i32>(0), size - 1), 0).rgb;
    let b = textureLoad(bloom_map, clamp(base + vec2<i32>(1, 0), vec2<i32>(0), size - 1), 0).rgb;
    let c = textureLoad(bloom_map, clamp(base + vec2<i32>(0, 1), vec2<i32>(0), size - 1), 0).rgb;
    let d = textureLoad(bloom_map, clamp(base + vec2<i32>(1, 1), vec2<i32>(0), size - 1), 0).rgb;
    let glow = mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
    color = vec4<f32>(color.rgb + glow * frame.bloom_strength, max(color.a, min(1.0, dot(glow, vec3<f32>(0.33)) * frame.bloom_strength)));
  }
  // Expose the light, including glow, without changing coverage.
  return vec4<f32>(color.rgb * exp2(frame.exposure), color.a) * frame.weight;
}
