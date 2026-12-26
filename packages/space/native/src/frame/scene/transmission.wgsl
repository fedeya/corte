// The camera color up to this draw, in linear premultiplied light. A ray
// cannot fetch an object in front of the pane or see outside this camera.
@group(0) @binding(11) var behind: texture_2d<f32>;
@group(0) @binding(12) var scene_depth: texture_2d<f32>;
// Normals for the opaque scatter pass, the fog volume when reading through glass.
@group(0) @binding(13) var scene_aux: texture_2d<f32>;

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

fn transmitted(in: Lit, shaded: Shaded, ray: vec3f, original: vec4f) -> vec4f {
  let clip = frame.view_proj * vec4f(in.world + ray, 1.0);
  if (clip.w <= 0.0) { return original; }
  let pixel = (clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * frame.size;
  let radius = shaded.blur * frame.size.y * 0.06 - 0.5;
  if (radius <= 0.0) {
    if (frame.scatter > 0.0 && all(abs(pixel - in.clip.xy) < vec2f(1e-4))) { return original; }
    return behind_at(pixel, in.depth, original, volume_light(scene_aux, pixel, in.depth));
  }
  // A golden-angle disk, rotated per pixel to break up repeated edges. Keep
  // the pattern fixed across frames, even when the camera moves.
  let angle = 6.2831853 * fract(52.982 * fract(dot(floor(in.clip.xy), vec2f(0.06711056, 0.00583715))));
  var axis = vec2f(cos(angle), sin(angle));
  let turn = mat2x2f(vec2f(-0.73736888, 0.67549029), vec2f(-0.67549029, -0.73736888));
  var sum = vec4f(0.0);
  for (var i = 0u; i < 40u; i++) {
    let r = sqrt((f32(i) + 0.5) / 40.0);
    let sample = pixel + axis * r * radius;
    let air = volume_light(scene_aux, sample, in.depth);
    sum += behind_at(sample, in.depth, original, air);
    axis = turn * axis;
  }
  return sum / 40.0;
}

struct Pane {
  shaded: Shaded,
  layer: vec4f,
}

fn pane_at(in: Lit, front: bool) -> Pane {
  let alpha = clear_alpha_of(textureSample(albedo_map, albedo_sampler, in.uv) * in.coat.z);
  if (alpha <= 0.0) { discard; }
  let shaded = illuminate(in, front, 1.0);
  let layer = composite(in, shaded, alpha);
  if (layer.a <= 0.0) { discard; }
  return Pane(shaded, layer);
}

fn transmission_color(in: Lit, pane: Pane, crossed: Medium) -> vec4f {
  let shaded = pane.shaded;
  let layer = pane.layer;
  let original = textureLoad(behind, vec2i(in.clip.xy), 0);
  let foreground = volume_light(scene_aux, in.clip.xy, in.depth);
  let behind_pane = beyond_pane(original, foreground);
  var back = transmitted(in, shaded, shaded.ray, behind_pane);
  if (shaded.dispersed) {
    // Each color seen where its own ray lands, as through a prism.
    let red = transmitted(in, shaded, shaded.ray_red, behind_pane);
    let blue = transmitted(in, shaded, shaded.ray_blue, behind_pane);
    // One alpha must cover all three premultiplied channels, even at a clear edge.
    back = vec4f(red.r, back.g, blue.b, max(red.a, max(back.a, blue.a)));
  }
  // The background already contains foreground fog. Keep that share
  // outside the medium, and fog the newly scattered light on its way out.
  let amount = mist(in.depth, in.world.y);
  let absorbed = 1.0 - crossed.through;
  back = vec4f(back.rgb * crossed.through + amount * frame.fog * absorbed + (1.0 - amount) * crossed.light,
    1.0 - dot(crossed.through, vec3f(1.0 / 3.0)) * (1.0 - back.a));
  let surface = mix(layer.rgb, frame.fog * (1.0 - shaded.through), amount);
  let color = surface + shaded.through * shaded.tint * back.rgb + foreground;
  let coverage = 1.0 - shaded.through * (1.0 - back.a);
  // As in the scatter pass, light in front of a clear background covers it.
  let air = clamp(max(foreground.r, max(foreground.g, foreground.b)), 0.0, 1.0);
  return mix(original, vec4f(color, max(coverage, air)), layer.a);
}

fn plain_glass(in: Lit, front: bool) -> vec4f {
  var empty: Medium;
  empty.through = vec3f(1.0);
  return transmission_color(in, pane_at(in, front), empty);
}

fn filled_glass(in: Lit, front: bool) -> vec4f {
  var pane = pane_at(in, front);
  // One snapshot per pane. Only the first entry shades it, even when
  // another front face of a disconnected part is drawn later.
  let eye = select(-frame.forward, normalize(frame.eye - in.world), frame.projection.z > 0.5);
  let to_eye = select(NO_HIT, length(frame.eye - in.world), frame.projection.z > 0.5);
  if (crossing(in.world, eye, 0.0, !front) < to_eye) {
    // An earlier surface faces the other way, including the front of a double-sided shell.
    discard;
  }
  var crossed: Medium;
  crossed.through = vec3f(1.0);
  if (front && pane.shaded.filled && pane.shaded.through > 0.0) {
    let volume = volume_of(in);
    let ray = normalize(pane.shaded.ray_way);
    crossed = traverse(in, volume, pane.shaded.normal, ray, true);
    pane.shaded.tint = vec3f(1.0);
    pane.shaded.ray = ray * crossed.seen;
    if (pane.shaded.dispersed) {
      let red = normalize(pane.shaded.ray_red_way);
      let blue = normalize(pane.shaded.ray_blue_way);
      let r = traverse(in, volume, pane.shaded.normal, red, false);
      let b = traverse(in, volume, pane.shaded.normal, blue, false);
      pane.shaded.ray_red = red * r.seen;
      pane.shaded.ray_blue = blue * b.seen;
      crossed.through.r = r.through.r;
      crossed.through.b = b.through.b;
    }
  }
  return transmission_color(in, pane, crossed);
}

@fragment
fn fs_filled(in: Lit, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  return filled_glass(in, front);
}

@fragment
fn fs_count_volume(in: Lit, @builtin(front_facing) front: bool) -> Counted {
  return Counted(filled_glass(in, front), 1.0);
}

@fragment
fn fs_transmission(in: Lit, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  return plain_glass(in, front);
}

@fragment
fn fs_count_transmission(in: Lit, @builtin(front_facing) front: bool) -> Counted {
  return Counted(plain_glass(in, front), 1.0);
}
