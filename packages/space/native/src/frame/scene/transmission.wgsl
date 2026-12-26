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

// Where the view through a pane lands in the picture, and whether it's on something solid there.
struct Landing {
  pixel: vec2f,
  solid: bool,
}

// Where a point lands in the picture, in pixels: far out of it when it's behind the camera.
fn picture_at(p: vec3f) -> vec2f {
  let clip = frame.view_proj * vec4f(p, 1.0);
  if (clip.w <= 0.0) { return vec2f(-1e6); }
  return clamp((clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * frame.size, vec2f(-1e6), vec2f(1e6));
}

// The color of the solid surface at `pixel`, filtered over that surface only: a neighbor on
// another one, or out of the picture, leaves its share to the pixel itself.
fn solid_color(pixel: vec2f, center: vec4f, foreground: vec3f) -> vec4f {
  let solid = patch_at(vec2i(pixel));
  let base = pixel - 0.5;
  let p = vec2i(floor(base));
  let f = fract(base);
  var sum = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let at = vec2i(i & 1, i >> 1u);
    let share = select(1.0 - f, f, at == vec2i(1));
    let tap = p + at;
    var color = center;
    if (all(tap >= vec2i(0)) && all(tap < vec2i(frame.size)) && on_patch(solid, tap)) {
      color = beyond_pane(textureLoad(behind, tap, 0), foreground);
    }
    sum += color * share.x * share.y;
  }
  return sum;
}

fn transmitted(in: Lit, shaded: Shaded, landing: Landing, pane: vec4f) -> vec4f {
  let pixel = landing.pixel;
  var original = pane;
  if (landing.solid) {
    // What's solid there is what the view shows, wherever a tap round it can't be read.
    let here = vec2i(pixel);
    original = beyond_pane(textureLoad(behind, here, 0), volume_light(scene_aux, vec2f(here) + 0.5, in.depth));
  }
  let radius = shaded.blur * frame.size.y * 0.06 - 0.5;
  if (radius <= 0.0) {
    if (frame.scatter > 0.0 && all(abs(pixel - in.clip.xy) < vec2f(1e-4))) { return original; }
    let air = volume_light(scene_aux, pixel, in.depth);
    if (landing.solid) { return solid_color(pixel, original, air); }
    return behind_at(pixel, in.depth, original, air);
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

// Where the view lands in each color: one place, or three through glass that parts them.
struct Landings {
  red: Landing,
  green: Landing,
  blue: Landing,
}

fn transmission_color(in: Lit, pane: Pane, crossed: Medium, landings: Landings) -> vec4f {
  let shaded = pane.shaded;
  let layer = pane.layer;
  let original = textureLoad(behind, vec2i(in.clip.xy), 0);
  let foreground = volume_light(scene_aux, in.clip.xy, in.depth);
  let behind_pane = beyond_pane(original, foreground);
  var back = transmitted(in, shaded, landings.green, behind_pane);
  if (shaded.dispersed) {
    // Each color seen where its own ray lands, as through a prism.
    let red = transmitted(in, shaded, landings.red, behind_pane);
    let blue = transmitted(in, shaded, landings.blue, behind_pane);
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

// A pane bends the view as its thickness says.
fn bent(in: Lit, shaded: Shaded) -> Landings {
  return Landings(
    Landing(picture_at(in.world + shaded.ray_red), false),
    Landing(picture_at(in.world + shaded.ray), false),
    Landing(picture_at(in.world + shaded.ray_blue), false),
  );
}

fn plain_glass(in: Lit, front: bool) -> vec4f {
  var empty: Medium;
  empty.through = vec3f(1.0);
  let pane = pane_at(in, front);
  return transmission_color(in, pane, empty, bent(in, pane.shaded));
}

fn filled_glass(in: Lit, front: bool) -> vec4f {
  var pane = pane_at(in, front);
  var crossed: Medium;
  crossed.through = vec3f(1.0);
  var landings = bent(in, pane.shaded);
  if (front && pane.shaded.filled && pane.shaded.through > 0.0) {
    let volume = volume_of(in);
    crossed = traverse(in, volume, pane.shaded.normal, normalize(pane.shaded.ray_way), true);
    pane.shaded.tint = vec3f(1.0);
    landings.green = crossed.landing;
    if (pane.shaded.dispersed) {
      let r = traverse(in, volume, pane.shaded.normal, normalize(pane.shaded.ray_red_way), false);
      let b = traverse(in, volume, pane.shaded.normal, normalize(pane.shaded.ray_blue_way), false);
      landings.red = r.landing;
      landings.blue = b.landing;
      crossed.through.r = r.through.r;
      crossed.through.b = b.through.b;
    }
  }
  return transmission_color(in, pane, crossed, landings);
}

// A volume takes one snapshot of what's behind it, so only its first surface at each sample shades
// it, whatever the order of its triangles. This draws their depths before `fs_filled` draws the
// surfaces that have them: it keeps what `pane_at` keeps, or what's cut out would hide the rest.
@fragment
fn fs_first(in: Lit, @builtin(front_facing) front: bool) {
  var alpha = clear_alpha_of(textureSample(albedo_map, albedo_sampler, in.uv) * in.coat.z) * in.color.a;
  cut(in);
  // @film-coverage
  if (alpha <= 0.0) { discard; }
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
