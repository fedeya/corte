// A volume: what fills a clear thing, as water, wine or blood fill what holds them. The light
// through it is dimmed and colored the more of it the light crosses, and with scattering it sends
// on some of the light it meets, the sun's, the lamps' and the sky's, toward the eye.
//
// A thing's volume, from the row after its optics block (engine/layers.ts `volumeRow`): how much
// of the light it takes from each color for each unit of length the light crosses, how much of
// that it scatters rather than absorbs, and how much more ahead than aside.
struct Volume {
  extinction: vec3f,
  scattering: vec3f,
  forward: f32,
}

fn volume_of(in: Lit) -> Volume {
  var volume: Volume;
  let row = u32(-in.extra.z - 2.0);
  let block = palette[row + 1u];
  volume.extinction = block[0].xyz;
  volume.forward = block[0].w;
  volume.scattering = block[1].xyz;
  return volume;
}

// What crosses the volume a pixel sees through: the share of each color of what's behind it that
// gets through, and the light it scatters toward the eye on the way.
struct Medium {
  through: vec3f,
  light: vec3f,
  // How far along the view to read the picture of what it meets: a pixel and a half past where it
  // first meets it, inside its edge, whose pixels the camera blended with what's beside it.
  seen: f32,
}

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
// front of it, and -1e30 where nothing solid is; or nothing (`y` 0) out of the picture.
fn behind_solid(p: vec3f, entry_depth: f32) -> vec2f {
  let clip = frame.view_proj * vec4f(p, 1.0);
  if (clip.w <= 0.0) { return vec2f(0.0); }
  let pixel = (clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * frame.size;
  if (any(pixel < vec2f(0.0)) || any(pixel >= frame.size)) { return vec2f(0.0); }
  let solid = textureLoad(scene_depth, vec2i(pixel), 0).r;
  let z = (frame.view * vec4f(p, 1.0)).z;
  return vec2f(select(-1e30, z - solid, solid >= entry_depth), 1.0);
}

// How far the view, bent into a volume at `in.world` along `way`, goes before it meets what's solid in
// the picture, within `limit`: closer steps near the surface, then halved down to the crossing. A
// crossing where it only passes behind something, well behind it at once, isn't one. -1 when it
// leaves the picture or reaches `limit` first.
fn solid_along(in: Lit, way: vec3f, start_at: f32, limit: f32) -> f32 {
  var before = start_at;
  for (var k = 1; k <= SOLID_STEPS; k++) {
    let f = f32(k) / f32(SOLID_STEPS);
    var t = mix(start_at, limit, f * f * f * f);
    var seen = behind_solid(in.world + way * t, in.depth);
    let clipped = seen.y == 0.0;
    if (clipped) {
      // The bed can be visible between the last sample and the viewport edge.
      var inside = before;
      var outside = t;
      for (var i = 0; i < 16; i++) {
        let middle = 0.5 * (inside + outside);
        if (behind_solid(in.world + way * middle, in.depth).y > 0.0) { inside = middle; } else { outside = middle; }
      }
      t = inside;
      seen = behind_solid(in.world + way * t, in.depth);
    }
    if (seen.x >= 0.0) {
      var low = before;
      var high = t;
      for (var i = 0; i < 12; i++) {
        let middle = 0.5 * (low + high);
        if (behind_solid(in.world + way * middle, in.depth).x >= 0.0) { high = middle; } else { low = middle; }
      }
      // Reject jumps at a silhouette where we passed behind a foreground
      // object. Allow a pixel of depth uncertainty on a sloping surface.
      let p = in.world + way * high;
      let clip = frame.view_proj * vec4f(p, 1.0);
      let pixel = 2.0 * clip.w / (frame.size.y * abs(frame.projection.y));
      if (behind_solid(p, in.depth).x <= pixel + (high - low)) {
        return high;
      }
    }
    if (clipped) { break; }
    before = t;
  }
  return -1.0;
}

// An open surface has no exit. Look for a visible bed along its refracted
// ray, then treat the medium as unbounded if no contact is visible.
const OPEN_REACH = 1000.0;

// Scattered light for one occupied span. Approximate paths from the
// lights by the tangent plane at the first entry. Sample shadows and lamp
// distances at the actual positions along the ray, skipping gaps.
fn scattered(in: Lit, volume: Volume, n: vec3f, ray: vec3f, entry: f32, path: f32) -> vec3f {
  let row = u32(-in.extra.z - 2.0);
  let ior = max(palette[row][3].y, 1.0);
  let ratio = (ior - 1.0) / (ior + 1.0);
  let dielectric = ratio * ratio;
  let cos_ray = max(dot(ray, -n), 1e-3);
  // March only as deep as the light it scatters still gets back out from.
  let taken = select(vec3f(1e12), volume.extinction, volume.scattering > vec3f(0.0));
  let reach = min(path, 12.0 / max(min(taken.x, min(taken.y, taken.z)), 1e-6));
  let back = -ray;
  let fill = ambient_light(n);
  // Space samples logarithmically from the shortest scattering length
  // to the longest. A uniform source should stay uniform across pixels.
  let rates = select(vec3f(0.0), volume.extinction, volume.scattering > vec3f(0.0));
  let fastest = max(rates.x, max(rates.y, rates.z));
  let range = log(1.0 + fastest * reach);
  var dimmed = vec3f(1.0);
  var light = vec3f(0.0);
  var near = 0.0;
  for (var k = 0; k < MEDIUM_STEPS; k++) {
    let t = f32(k + 1) / f32(MEDIUM_STEPS);
    let far = select((exp(t * range) - 1.0) / fastest, reach * t, range < 1e-3);
    let at = 0.5 * (near + far);
    let point = in.world + ray * (entry + at);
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
  return light;
}

// Follow the ray through all disjoint spans of this mesh. Air gaps move the
// projected endpoint but contribute no optical depth. Only the first surface
// changes direction. The scene's opaque depth can truncate any span.
fn traverse(in: Lit, volume: Volume, normal: vec3f, ray: vec3f, scatter: bool) -> Medium {
  var out: Medium;
  out.through = vec3f(1.0);
  var entry = 0.0;
  loop {
    let exit = crossing(in.world, ray, entry, true);
    let open = exit == NO_HIT;
    let end = select(exit, entry + OPEN_REACH, open);
    let reached = solid_along(in, ray, out.seen, end);
    let span = max(0.0, select(exit, reached, reached >= 0.0) - entry);
    if (scatter && any(volume.scattering > vec3f(0.0)) && span > 0.0) {
      out.light += out.through * scattered(in, volume, normal, ray, entry, span);
    }
    out.through *= left_after(volume.extinction, span);
    if (reached >= 0.0) {
      // Read just inside the hit, past the antialiased edge.
      let here = frame.view_proj * vec4f(in.world + ray * reached, 1.0);
      let on = frame.view_proj * vec4f(in.world + ray * reached * 1.01, 1.0);
      let moved = length((on.xy / on.w - here.xy / here.w) * 0.5 * frame.size);
      out.seen = reached * (1.0 + min(0.015 / max(moved, 1e-6), 0.1));
      break;
    }
    out.seen = end;
    if (open) { break; }
    entry = crossing(in.world, ray, exit, false);
    if (entry == NO_HIT) { break; }
  }
  return out;
}
