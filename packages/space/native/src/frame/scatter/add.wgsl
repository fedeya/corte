// The light the fog scatters, marched a block of four pixels at a time, spread back over each
// pixel from the blocks round it that see as deep as it does, so a near thing's edge keeps the
// light behind it from bleeding over it, and added to the image.

@group(0) @binding(1) var scattered: texture_2d<f32>;
@group(0) @binding(2) var depth_map: texture_2d<f32>;
@group(0) @binding(3) var normal_map: texture_2d<f32>;

@fragment
fn fs_scatter_add(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(position.xy);
  var z = frame.fog_far;
  if (textureLoad(normal_map, pixel, 0).w > 0.5) {
    z = min(z, textureLoad(depth_map, pixel, 0).r);
  }
  // Where the pixel's middle falls among the blocks' middles.
  let at = position.xy * 0.5 - 0.5;
  let base = vec2i(floor(at));
  let within = at - vec2f(base);
  let limit = vec2i(textureDimensions(scattered)) - vec2i(1);
  var sum = vec3f(0.0);
  var weight = 0.0;
  var nearest = vec3f(0.0);
  var closest = 3.4e38;
  for (var y = -1; y <= 2; y++) {
    for (var x = -1; x <= 2; x++) {
      let block = textureLoad(scattered, clamp(base + vec2i(x, y), vec2i(0), limit), 0);
      let apart = vec2f(f32(x), f32(y)) - within;
      let off = abs(block.a * frame.fog_far - z);
      let differs = off / max(z, 1e-3);
      let w = exp(-0.5 * dot(apart, apart)) * exp(-400.0 * differs * differs);
      sum += block.rgb * w;
      weight += w;
      if (off < closest) {
        closest = off;
        nearest = block.rgb;
      }
    }
  }
  let light = select(nearest, sum / weight, weight > 1e-4);
  // Where nothing is behind, the light covers as much as it's bright, to show over a picture.
  return vec4f(light, clamp(max(light.r, max(light.g, light.b)), 0.0, 1.0));
}
