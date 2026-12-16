// A volume: what fills a clear thing, as water, wine or blood fill what holds them. The light
// through it is dimmed and colored the more of it the light crosses, and with scattering it sends
// on some of the light it meets, the sun's, the lamps' and the sky's, toward the eye.
//
// How much of it a pixel sees through is measured before the thing is drawn (frame/clear.rs):
// `fs_inside` adds up its faces into `inside_map`. Light is followed in it as if its surface where
// the pixel enters it were flat: down to each point the eye's ray reaches, and from there up to
// the surface toward each light, bent at the surface as the material's `ior` bends it.

// How much of a volume each pixel sees through: the depths of the faces turned away from the
// camera less those toward it, in red, and how many more face it than away, in green.
@group(0) @binding(18) var inside_map: texture_2d<f32>;

// A thing's volume, from the row after its optics block (engine/layers.ts `volumeRow`): how much
// of the light it takes from each color for each unit of length the light crosses, how much of
// that it scatters rather than absorbs, and how much more ahead than aside.
struct Volume {
  on: bool,
  extinction: vec3f,
  scattering: vec3f,
  forward: f32,
}

fn volume_of(in: Lit) -> Volume {
  var volume: Volume;
  if (in.extra.z >= -1.5) {
    return volume;
  }
  let row = u32(-in.extra.z - 2.0);
  if ((u32(palette[row][3].w + 0.5) & OPTICS_VOLUME) == 0u) {
    return volume;
  }
  let block = palette[row + 1u];
  volume.on = true;
  volume.extinction = block[0].xyz;
  volume.forward = block[0].w;
  volume.scattering = block[1].xyz;
  return volume;
}

// Each face of a thing filled with a volume, as deep as it is or as what's solid there, whichever
// is nearer: added in, faces turned away from the camera, taken out, faces toward it.
@fragment
fn fs_inside(in: Lit, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let alpha = clear_alpha_of(textureSample(albedo_map, albedo_sampler, in.uv) * in.coat.z);
  if (alpha <= 0.0) { discard; }
  cut(in);
  let solid = textureLoad(scene_depth, vec2i(in.clip.xy), 0).r;
  let z = select(in.depth, min(in.depth, solid), solid > 0.0);
  return vec4f(select(z, -z, front), select(-1.0, 1.0, front), 0.0, 0.0);
}

// What crosses the volume a pixel sees through: the share of each color of what's behind it that
// gets through, and the light it scatters toward the eye on the way.
struct Medium {
  through: vec3f,
  light: vec3f,
  // How far the view goes in it, along the way it bends in: 0 where it sees none of it.
  length: f32,
  // Whether that's as far as what's solid it meets, found in the picture.
  reached: bool,
  // How far along the view to read the picture of what it meets: a pixel and a half past where it
  // first meets it, inside its edge, whose pixels the camera blended with what's beside it.
  seen: f32,
}

// Further than any volume reaches: where an open surface has nothing solid behind it.
const BOUNDLESS = 1e6;
// Steps along the eye's ray in it, closer together near the surface, where most light is.
const MEDIUM_STEPS = 24;

// Henyey and Greenstein's phase, as the fog's (scatter/light.wgsl), for a forwardness `g`: how much
// of the light going one way is sent another, times 4π.
fn phase_toward(g: f32, coming: vec3f, going: vec3f) -> f32 {
  let d = max(1.0 + g * g - 2.0 * g * dot(coming, going), 1e-4);
  return (1.0 - g * g) / (d * sqrt(d));
}

// How much of each color is left after `span`, at `extinction` a unit.
fn left_after(extinction: vec3f, span: f32) -> vec3f {
  return exp(-extinction * span);
}

// How much a span `span` long gathers, each part dimmed by what's between it and the span's start:
// the integral of exp(-extinction s) over the span, its length where nothing is taken.
fn gathered(extinction: vec3f, span: f32) -> vec3f {
  let taken = extinction * span;
  return select((1.0 - exp(-taken)) / max(extinction, vec3f(1e-12)), vec3f(span), taken < vec3f(1e-4));
}

// Light that reaches a point `under` deep below the surface from a light `l` away, coming
// `incident` strong: what the surface lets in, spread as it bends, dimmed down to the point, and
// sent toward the eye, `back` inside, by each order of scattering: the first as the volume says,
// the rest, light scattered more than once, as Wrenninge's octaves approximate it, each half as
// strong, half as dimmed and half as forward as the one before.
fn sent(volume: Volume, n: vec3f, l: vec3f, incident: vec3f, under: f32, back: vec3f, dielectric: f32, ior: f32) -> vec3f {
  let cos_l = dot(n, l);
  if (cos_l <= 0.0) {
    return vec3f(0.0);
  }
  let bent = refract(-l, n, 1.0 / ior);
  let cos_bent = max(dot(bent, -n), 0.05);
  let enters = (1.0 - (dielectric + (1.0 - dielectric) * glancing(cos_l))) * cos_l / cos_bent;
  let way = under / cos_bent;
  var light = vec3f(0.0);
  var strength = 1.0;
  var dimming = 1.0;
  var forward = volume.forward;
  for (var order = 0; order < 3; order++) {
    light += strength * phase_toward(forward, bent, back) * left_after(volume.extinction * dimming, way);
    strength *= 0.5;
    dimming *= 0.5;
    forward *= 0.5;
  }
  return incident * enters * light;
}

// The light from all round a point `under` deep: the sky's, from above the surface, which reaches
// it across a path a little longer than straight down, by the same orders of scattering.
fn sent_all_round(volume: Volume, fill: vec3f, under: f32) -> vec3f {
  var light = vec3f(0.0);
  var strength = 1.0;
  var dimming = 1.0;
  for (var order = 0; order < 3; order++) {
    light += strength * left_after(volume.extinction * dimming, under * 1.25);
    strength *= 0.5;
    dimming *= 0.5;
  }
  return fill * light;
}

// Steps along the view bent into a volume, looking for what's solid it reaches.
const SOLID_STEPS = 48;

// How far a point `p` is behind what's solid drawn where it lands in the picture, negative in
// front of it, and -1e30 where nothing solid is; or nothing (`w` 0) out of the picture.
fn behind_solid(p: vec3f) -> vec2f {
  let clip = frame.view_proj * vec4f(p, 1.0);
  if (clip.w <= 0.0) { return vec2f(0.0); }
  let pixel = (clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * frame.size;
  if (any(pixel < vec2f(0.0)) || any(pixel >= frame.size)) { return vec2f(0.0); }
  let solid = textureLoad(scene_depth, vec2i(pixel), 0).r;
  let z = (frame.view * vec4f(p, 1.0)).z;
  return vec2f(select(-1e30, z - solid, solid > 0.0), 1.0);
}

// How far the view, bent into a volume at `start` along `way`, goes before it meets what's solid in
// the picture, within `limit`: closer steps near the surface, then halved down to the crossing. A
// crossing where it only passes behind something, well behind it at once, isn't one. -1 when it
// leaves the picture or reaches `limit` first.
fn solid_along(start: vec3f, way: vec3f, limit: f32) -> f32 {
  var before = 0.0;
  for (var k = 1; k <= SOLID_STEPS; k++) {
    let f = f32(k) / f32(SOLID_STEPS);
    let t = limit * f * f;
    let seen = behind_solid(start + way * t);
    if (seen.y == 0.0) { return -1.0; }
    if (seen.x >= 0.0) {
      var low = before;
      var high = t;
      for (var i = 0; i < 6; i++) {
        let middle = 0.5 * (low + high);
        if (behind_solid(start + way * middle).x >= 0.0) { high = middle; } else { low = middle; }
      }
      // A pixel of a surface seen edgewise spans more depth the further it is, and what's solid
      // is as thick as the way the view came to it, but what it passes well behind it misses.
      let p = start + way * high;
      let z = (frame.view * vec4f(p, 1.0)).z;
      if (behind_solid(p).x <= max(max(0.25 * (t - before), 0.03 * z), high)) {
        return high;
      }
    }
    before = t;
  }
  return -1.0;
}

// Searched this much further than a slab as deep as the one measured would go, for a bed that
// slopes away.
const SOLID_REACH = 3.0;
// How far the view is followed into an open volume with nothing solid behind its surface.
const OPEN_REACH = 1000.0;

// What the volume a pixel sees through does to the view, entering it at `in`, its surface facing
// `n` toward the eye, the view bent in along `way`.
fn medium(in: Lit, volume: Volume, n: vec3f, way: vec3f, pixel: vec2f) -> Medium {
  var out: Medium;
  out.through = vec3f(1.0);
  let measured = textureLoad(inside_map, vec2i(pixel), 0).rg;
  let solid = textureLoad(scene_depth, vec2i(pixel), 0).r;
  // A closed volume's faces cancel out; an open surface's one more toward the camera ends at what's
  // solid behind it, or nowhere. One more turned away is the camera inside it, entering at the lens.
  var depth = measured.x;
  if (measured.y > 0.5) {
    depth = select(BOUNDLESS, depth + measured.y * solid, solid > 0.0);
  }
  depth = max(depth, 0.0);
  if (depth <= 0.0) {
    return out;
  }
  let row = u32(-in.extra.z - 2.0);
  let ior = max(palette[row][3].y, 1.0);
  let ratio = (ior - 1.0) / (ior + 1.0);
  let dielectric = ratio * ratio;
  let perspective = frame.projection.z > 0.5;
  let toward_eye = select(-frame.forward, normalize(frame.eye - in.world), perspective);
  // Depth along the camera's axis to length along its ray, then along the ray as it bends in, as
  // through a slab as deep as this; then, where something solid ends it sooner, as far as that.
  let across = depth / max(dot(-toward_eye, frame.forward), 1e-3);
  let ray = way;
  let cos_eye = max(dot(n, toward_eye), 1e-3);
  let cos_ray = max(dot(ray, -n), 1e-3);
  var path = min(across * cos_eye / cos_ray, BOUNDLESS);
  if (measured.y > -0.5) {
    let open = measured.y > 0.5;
    let limit = select(path, select(OPEN_REACH, path * SOLID_REACH, solid > 0.0), open);
    let reached = solid_along(in.world, ray, limit);
    if (reached >= 0.0 && (open || reached < path)) {
      path = reached;
      out.reached = true;
    }
  }
  out.length = path;
  out.seen = path;
  if (out.reached) {
    let here = frame.view_proj * vec4f(in.world + ray * path, 1.0);
    let on = frame.view_proj * vec4f(in.world + ray * path * 1.01, 1.0);
    let moved = length((on.xy / on.w - here.xy / here.w) * 0.5 * frame.size);
    out.seen = path * (1.0 + min(0.015 / max(moved, 1e-6), 0.1));
  }
  out.through = left_after(volume.extinction, path);
  if (all(volume.scattering <= vec3f(0.0))) {
    return out;
  }
  // March only as deep as the light it scatters still gets back out from.
  let taken = select(vec3f(1e12), volume.extinction, volume.scattering > vec3f(0.0));
  let reach = min(path, 12.0 / max(min(taken.x, min(taken.y, taken.z)), 1e-6));
  let back = -ray;
  let fill = ambient_light(n);
  let jitter = noise(pixel);
  var dimmed = vec3f(1.0);
  var light = vec3f(0.0);
  var near = 0.0;
  for (var k = 0; k < MEDIUM_STEPS; k++) {
    let t = f32(k + 1) / f32(MEDIUM_STEPS);
    let far = reach * t * t;
    let at = mix(near, far, jitter);
    let point = in.world + ray * at;
    let under = at * cos_ray;
    var source = sent_all_round(volume, fill, under);
    var sun = (1.0 - frame.ambient) * frame.sun;
    if (frame.sun_shadows > 0.5) {
      sun *= sun_reaches(point);
    }
    source += sent(volume, n, frame.toward, sun, under, back, dielectric, ior);
    for (var index = 0u; index < u32(frame.lights); index++) {
      let lamp = lights[index];
      let reaching = lamp_light(lamp, point);
      if (reaching.w <= 0.0) {
        continue;
      }
      var incident = lamp.color * reaching.w;
      if (lamp.layer >= 0.0) {
        incident *= mix(1.0, lamp_compare(lamp, lamp_shadow(lamp, point), vec2f(0.0)), lamp.shadow_intensity);
      }
      source += sent(volume, n, reaching.xyz, incident, under, back, dielectric, ior);
    }
    light += dimmed * volume.scattering * source * gathered(volume.extinction, far - near);
    dimmed *= left_after(volume.extinction, far - near);
    near = far;
  }
  out.light = light;
  return out;
}
