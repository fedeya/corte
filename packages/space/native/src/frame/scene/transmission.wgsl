// The camera color up to this draw, in linear premultiplied light. A ray
// cannot fetch an object in front of the pane or see outside this camera.
@group(0) @binding(11) var behind: texture_2d<f32>;
@group(0) @binding(12) var scene_depth: texture_2d<f32>;
@group(0) @binding(13) var scene_normal: texture_2d<f32>;

fn tap_behind(p: vec2i, z: f32, fallback: vec4f) -> vec4f {
  if (any(p < vec2i(0)) || any(p >= vec2i(textureDimensions(behind)))) {
    return fallback;
  }
  if (textureLoad(scene_normal, p, 0).w > 0.5 && textureLoad(scene_depth, p, 0).r < z) {
    return fallback;
  }
  return textureLoad(behind, p, 0);
}

// Check all four contacts before filtering. This also keeps nearby lettering
// on the camera side of the glass out of the blurred image.
fn behind_at(pixel: vec2f, z: f32, fallback: vec4f) -> vec4f {
  let base = pixel - 0.5;
  let p = vec2i(floor(base));
  let f = fract(base);
  let top = mix(tap_behind(p, z, fallback), tap_behind(p + vec2i(1, 0), z, fallback), f.x);
  let bottom = mix(tap_behind(p + vec2i(0, 1), z, fallback), tap_behind(p + vec2i(1, 1), z, fallback), f.x);
  return mix(top, bottom, f.y);
}

fn transmitted(in: Lit, shaded: Shaded, original: vec4f) -> vec4f {
  let clip = frame.view_proj * vec4f(in.world + shaded.ray, 1.0);
  if (clip.w <= 0.0) { return original; }
  let pixel = (clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * frame.size;
  let radius = shaded.blur * frame.size.y * 0.06 - 0.5;
  if (radius <= 0.0) { return behind_at(pixel, in.depth, original); }
  // A golden-angle disk, rotated per pixel to break up repeated edges. Keep
  // the pattern fixed across frames, even when the camera moves.
  let angle = 6.2831853 * fract(52.982 * fract(dot(floor(in.clip.xy), vec2f(0.06711056, 0.00583715))));
  var axis = vec2f(cos(angle), sin(angle));
  let turn = mat2x2f(vec2f(-0.73736888, 0.67549029), vec2f(-0.67549029, -0.73736888));
  var sum = vec4f(0.0);
  for (var i = 0u; i < 40u; i++) {
    let r = sqrt((f32(i) + 0.5) / 40.0);
    sum += behind_at(pixel + axis * r * radius, in.depth, original);
    axis = turn * axis;
  }
  return sum / 40.0;
}

@fragment
fn fs_transmission(in: Lit, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let alpha = clear_alpha_of(textureSample(albedo_map, albedo_sampler, in.uv) * in.vertex_alpha);
  if (alpha <= 0.0) { discard; }
  let shaded = illuminate(in, front);
  let layer = composite(in, shaded, alpha);
  if (layer.a <= 0.0) { discard; }
  let original = textureLoad(behind, vec2i(in.clip.xy), 0);
  let back = transmitted(in, shaded, original);
  // The background has already travelled through the fog. Only the light
  // contributed here needs the fog from this surface to the camera.
  let amount = mist(in.depth, in.world.y);
  let surface = mix(layer.rgb, frame.fog * (1.0 - shaded.through), amount);
  let color = surface + shaded.through * shaded.tint * back.rgb;
  let coverage = 1.0 - shaded.through * (1.0 - back.a);
  return mix(original, vec4f(color, coverage), layer.a);
}
