// The camera color up to this draw, in linear premultiplied light. A ray
// cannot fetch an object in front of the pane or see outside this camera.
@group(0) @binding(11) var behind: texture_2d<f32>;
@group(0) @binding(12) var scene_depth: texture_2d<f32>;
// The initial scatter pass reads normals here. Rough glass reuses that slot for the
// light reaching this pane, computed once per block instead of once per blur tap.
@group(0) @binding(13) var scene_aux: texture_2d<f32>;

@fragment
fn fs_pane_fog(in: Lit) -> @location(0) vec4f {
  cut(in);
  let pixel = in.clip.xy * frame.size / ceil(frame.size * 0.5);
  return vec4f(scatter_to(pixel, in.depth), clamp(in.depth / frame.fog_far, 0.0, 1.0));
}

// A sampled ray already includes the light between its pixel and the pane.
// Only light on the far side of the pane travels through the glass.
fn beyond_pane(color: vec4f, foreground: vec3f) -> vec4f {
  if (frame.scatter <= 0.0) { return color; }
  return vec4f(max(color.rgb - foreground, vec3f(0.0)), color.a);
}

fn tap_behind(p: vec2i, z: f32, fallback: vec4f, foreground: vec3f) -> vec4f {
  if (any(p < vec2i(0)) || any(p >= vec2i(textureDimensions(behind)))) {
    return fallback;
  }
  if (textureLoad(scene_depth, p, 0).r < z) {
    return fallback;
  }
  return beyond_pane(textureLoad(behind, p, 0), foreground);
}

// Check all four contacts before filtering. This also keeps nearby lettering
// on the camera side of the glass out of the blurred image.
fn behind_at(pixel: vec2f, z: f32, fallback: vec4f, foreground: vec3f) -> vec4f {
  let base = pixel - 0.5;
  let p = vec2i(floor(base));
  let f = fract(base);
  // The fallback has already had its own foreground removed. Leave it alone
  // when a tap goes offscreen or hits something in front of the glass.
  let top = mix(tap_behind(p, z, fallback, foreground), tap_behind(p + vec2i(1, 0), z, fallback, foreground), f.x);
  let bottom = mix(tap_behind(p + vec2i(0, 1), z, fallback, foreground), tap_behind(p + vec2i(1, 1), z, fallback, foreground), f.x);
  return mix(top, bottom, f.y);
}

fn transmitted(in: Lit, shaded: Shaded, ray: vec3f, original: vec4f, foreground: vec3f) -> vec4f {
  let clip = frame.view_proj * vec4f(in.world + ray, 1.0);
  if (clip.w <= 0.0) { return original; }
  let pixel = (clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * frame.size;
  let radius = shaded.blur * frame.size.y * 0.06 - 0.5;
  if (radius <= 0.0) {
    if (frame.scatter > 0.0 && all(abs(pixel - in.clip.xy) < vec2f(1e-4))) { return original; }
    return behind_at(pixel, in.depth, original, scatter_to(pixel, in.depth));
  }
  // A golden-angle disk, rotated per pixel to break up repeated edges. Keep
  // the pattern fixed across frames, even when the camera moves.
  let angle = 6.2831853 * fract(52.982 * fract(dot(floor(in.clip.xy), vec2f(0.06711056, 0.00583715))));
  var axis = vec2f(cos(angle), sin(angle));
  let turn = mat2x2f(vec2f(-0.73736888, 0.67549029), vec2f(-0.67549029, -0.73736888));
  let scale = ceil(frame.size * 0.5) / frame.size;
  let depth = min(in.depth, frame.fog_far);
  var sum = vec4f(0.0);
  for (var i = 0u; i < 40u; i++) {
    let r = sqrt((f32(i) + 0.5) / 40.0);
    let sample = pixel + axis * r * radius;
    var air = foreground;
    if (frame.scatter > 0.0 && all(sample >= vec2f(0.0)) && all(sample < frame.size)) {
      // A neighbouring fold can see past this surface. Outside the pane or across
      // a depth discontinuity reuse the foreground at the fragment instead.
      let block = textureLoad(scene_aux, vec2i(sample * scale), 0);
      if (block.a > 0.0 && abs(block.a * frame.fog_far - depth) <= 0.05 * depth) {
        air = block.rgb;
      }
    }
    sum += behind_at(sample, in.depth, original, air);
    axis = turn * axis;
  }
  return sum / 40.0;
}

@fragment
fn fs_transmission(in: Lit, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let alpha = clear_alpha_of(textureSample(albedo_map, albedo_sampler, in.uv) * in.coat.z);
  if (alpha <= 0.0) { discard; }
  let shaded = illuminate(in, front, 1.0);
  let layer = composite(in, shaded, alpha);
  if (layer.a <= 0.0) { discard; }
  let original = textureLoad(behind, vec2i(in.clip.xy), 0);
  let foreground = scatter_to(in.clip.xy, in.depth);
  let behind_pane = beyond_pane(original, foreground);
  var back = transmitted(in, shaded, shaded.ray, behind_pane, foreground);
  if (shaded.dispersed) {
    // Each color seen where its own ray lands, as through a prism.
    let red = transmitted(in, shaded, shaded.ray_red, behind_pane, foreground);
    let blue = transmitted(in, shaded, shaded.ray_blue, behind_pane, foreground);
    // One alpha must cover all three premultiplied channels, even at a clear edge.
    back = vec4f(red.r, back.g, blue.b, max(red.a, max(back.a, blue.a)));
  }
  // The background has already travelled through the fog. Only the light
  // contributed here needs the fog from this surface to the camera.
  let amount = mist(in.depth, in.world.y);
  let surface = mix(layer.rgb, frame.fog * (1.0 - shaded.through), amount);
  let color = surface + shaded.through * shaded.tint * back.rgb + foreground;
  let coverage = 1.0 - shaded.through * (1.0 - back.a);
  // As in the scatter pass, light in front of a clear background covers it.
  let air = clamp(max(foreground.r, max(foreground.g, foreground.b)), 0.0, 1.0);
  return mix(original, vec4f(color, max(coverage, air)), layer.a);
}
