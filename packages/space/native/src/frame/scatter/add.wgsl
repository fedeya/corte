// The light the fog scatters, marched a block of four pixels at a time, spread back over each
// pixel from the blocks round it that see as deep as it does, so a near thing's edge keeps the
// light behind it from bleeding over it, and added to the image.

@group(0) @binding(1) var scattered: texture_2d<f32>;
@group(0) @binding(2) var depth_map: texture_2d<f32>;
@group(0) @binding(3) var normal_map: texture_2d<f32>;

struct Filter {
  sum: vec3f,
  weight: f32,
  nearest: vec3f,
  closest: f32,
}

fn tap(fog: ptr<function, Filter>, base: vec2i, limit: vec2i, within: vec2f, z: f32, offset: vec2i) {
  let block = textureLoad(scattered, clamp(base + offset, vec2i(0), limit), 0);
  let apart = vec2f(offset) - within;
  let off = abs(block.a * frame.fog_far - z);
  let differs = off / max(z, 1e-3);
  let w = exp(-0.5 * dot(apart, apart)) * exp(-400.0 * differs * differs);
  (*fog).sum += block.rgb * w;
  (*fog).weight += w;
  if (off < (*fog).closest) {
    (*fog).closest = off;
    (*fog).nearest = block.rgb;
  }
}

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
  var fog = Filter(vec3f(0.0), 0.0, vec3f(0.0), 3.4e38);
  // Spell out each row so the GPU can schedule its four reads together.
  // Left to right keeps the sum and the first match at equal depths unchanged.
  for (var y = -1; y <= 2; y++) {
    tap(&fog, base, limit, within, z, vec2i(-1, y));
    tap(&fog, base, limit, within, z, vec2i(0, y));
    tap(&fog, base, limit, within, z, vec2i(1, y));
    tap(&fog, base, limit, within, z, vec2i(2, y));
  }
  let light = select(fog.nearest, fog.sum / fog.weight, fog.weight > 1e-4);
  // Where nothing is behind, the light covers as much as it's bright, to show over a picture.
  return vec4f(light, clamp(max(light.r, max(light.g, light.b)), 0.0, 1.0));
}
