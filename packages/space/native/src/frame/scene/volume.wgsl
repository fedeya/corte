// A volume: what fills a clear thing, as water, wine or blood fill what holds them. The light
// through it is dimmed the more of it the light crosses, by what it absorbs and by what it scatters
// aside, and of the light it meets, the sun's, the lamps' and the sky's, it scatters some toward
// the eye.
//
// A thing's volume, from the row after its optics block (engine/layers.ts `volumeRow`): how much
// each color is dimmed for each unit of length the light crosses, absorbed and scattered together,
// how much of that is scattered, and how much more ahead than aside. A color may be scattered and
// not absorbed, or neither.
struct Volume {
  extinction: vec3f,
  scattering: vec3f,
  forward: f32,
  free: bool,
}

// The low corner's fourth word is set only for a grid with no material surface.
fn free_volume(in: Lit) -> bool {
  if (in.extra.z >= -1.5) { return false; }
  let row = u32(-in.extra.z - 2.0);
  return (u32(palette[row][3].w + 0.5) & OPTICS_VOLUME) != 0u && palette[row + 1u][2].w > 0.0;
}

fn volume_of(in: Lit) -> Volume {
  var volume: Volume;
  let row = u32(-in.extra.z - 2.0);
  let block = palette[row + 1u];
  volume.extinction = block[0].xyz;
  volume.forward = block[0].w;
  volume.free = block[2].w > 0.0;
  volume.scattering = block[1].xyz;
  return volume;
}

// What crosses the volume a pixel sees through: the share of each color of what's behind it that
// gets through, and the light it scatters toward the eye on the way.
struct Medium {
  // Distance from the near plane to a free grid, for foreground fog.
  start: f32,
  through: vec3f,
  light: vec3f,
  // Fog between shells has crossed only the material nearer than the gap.
  gaps: vec3f,
  // Where the view through it lands in the picture.
  landing: Landing,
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

// Light arriving from a sun or lamp. Split it between a directional beam and a diffuse
// field. Each scattering retains a fraction g of the mean direction, so over a path with
// a Poisson mean of s scatterings that fraction averages to exp(-s * (1 - g)).
// Only the share lost from the beam can feed the diffuse field.
fn sent(volume: Volume, n: vec3f, l: vec3f, incident: vec3f, under: f32, back: vec3f, dielectric: f32, ior: f32) -> vec3f {
  // Without an interface, light can enter from any direction. Estimate
  // its distance through the medium by the optical depth toward the eye.
  var bent = -l;
  var way = under;
  var enters = 1.0;
  if (!volume.free) {
    let cos_l = dot(n, l);
    if (cos_l <= 0.0) { return vec3f(0.0); }
    bent = refract(-l, n, 1.0 / ior);
    way = under / max(dot(bent, -n), 0.05);
    enters = (1.0 - (dielectric + (1.0 - dielectric) * glancing(cos_l))) * cos_l;
  }
  let beam = left_after(volume.scattering * (1.0 - volume.forward), way);
  let phase = phase_toward(volume.forward, bent, back);
  // The directional phase and the isotropic one both average to one over the sphere.
  let spread = mix(vec3f(1.0), vec3f(phase), beam);
  return incident * enters * left_after(volume.extinction - volume.scattering, way) * spread;
}

// Scattered light for one occupied span. Approximate paths from the
// lights by the tangent plane at the first entry. Sample shadows and lamp
// distances at the actual positions along the ray, skipping gaps.
fn scattered(in: Lit, volume: Volume, n: vec3f, ray: vec3f, entry: f32, path: f32, density: DensityRay) -> vec3f {
  var cursor = density;
  var previous = 0.0;
  let row = u32(-in.extra.z - 2.0);
  let ior = max(palette[row][3].y, 1.0);
  let ratio = (ior - 1.0) / (ior + 1.0);
  let dielectric = ratio * ratio;
  let cos_ray = max(dot(ray, -n), 1e-3);
  // March only as deep as the light it scatters still gets back out from.
  let taken = select(vec3f(1e12), volume.extinction, volume.scattering > vec3f(0.0));
  let reach = min(path, 12.0 / max(min(taken.x, min(taken.y, taken.z)), 1e-6));
  let back = -ray;
  var fill = ambient_light(n);
  if (volume.free) { fill = 0.5 * (fill + ambient_light(-n)); }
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
    // Sample in optical length, then invert the integral for shadows and
    // lamp positions. The tangent-plane lighting approximation uses optical
    // depth under the surface, just as in the constant-density solution.
    var position = at;
    if (SAMPLED_DENSITY) {
      position = advance_density(&cursor, at - previous, true);
      previous = at;
    }
    let point = in.world + ray * (entry + position);
    let under = at * cos_ray;
    // Scattering replaces as much all-round light as it redirects, at any forwardness.
    // Only absorption dims the fill on its estimated path in from the sky.
    var source = fill * left_after(volume.extinction - volume.scattering, under * 1.25);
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

// Only volumes tracing contacts in scattering fog need to march the gaps.
override REFRACTED_FOG: bool = false;

// Layer zero holds ordinary depth for texels selecting a thin wall.
// Other layers hold the actual lit hit and path length, or the background.
// Identical MSAA rays share sample zero's result.
fn contact_at(pixel: vec2i, layer: u32, sample: u32) -> vec4f {
  let result = textureLoad(scene_depth, pixel, layer + sample, 0);
  if (result.w == -2.0) { return textureLoad(scene_depth, pixel, layer, 0); }
  return result;
}

fn contact_color(foreground: vec3f, result: vec4f) -> vec4f {
  // Over transparency the two parts of the beam cover as much as
  // their sum shines, just as in the camera's scatter pass.
  if (REFRACTED_FOG && result.w == -1.0) {
    let light = foreground + result.rgb;
    return vec4f(result.rgb, clamp(max(light.r, max(light.g, light.b)), 0.0, 1.0));
  }
  return vec4f(result.rgb, select(0.0, 1.0, result.w >= 0.0));
}

// Follow the ray through all disjoint spans of this mesh, wherever they are: what the light
// crosses doesn't depend on the camera. Air gaps move the projected endpoint but contribute no
// optical depth. The nearest accepted opaque contact can also be in a gap.
fn traverse(in: Lit, volume: Volume, normal: vec3f, ray: vec3f, channel: u32, sample: u32) -> Medium {
  var out: Medium;
  out.through = vec3f(1.0);
  out.landing.pixel = in.clip.xy;
  var stop = NO_HIT;
  if (textureNumLayers(scene_depth) > 1u) {
    let layer = 1u + 4u * channel;
    let result = contact_at(vec2i(in.clip.xy), layer, sample);
    if (result.w > 0.0) { stop = result.w; }
    out.landing = Landing(in.clip.xy, true, result, layer, sample);
  }
  var entry = 0.0;
  if (volume.free) {
    // Clip the straight ray to the far plane and the view's clip plane.
    let rate = (frame.view_proj * vec4f(ray, 0.0)).z;
    if (rate < 0.0) { stop = min(stop, -(frame.view_proj * vec4f(in.world, 1.0)).z / rate); }
    let side = dot(frame.clip, vec4f(in.world, 1.0));
    let along = dot(frame.clip.xyz, ray);
    if (along > 0.0) { entry = max(entry, -side / along); }
    else if (along < 0.0) { stop = min(stop, -side / along); }
    else if (side < 0.0) { stop = 0.0; }
    if (entry >= stop) { return out; }
  }
  loop {
    // A free grid supplies its own exit when density_ray clips the interval.
    var exit = stop;
    if (!volume.free) { exit = crossing(in.world, ray, entry, true); }
    var span = min(exit, stop) - entry;
    var density: DensityRay;
    if (SAMPLED_DENSITY && span > 0.0) {
      density = density_ray(in, ray, entry, span);
      if (volume.free) { out.start = entry + density.start; }
      span = advance_density(&density, 0.0, false);
    }
    if (channel == 0u && any(volume.scattering > vec3f(0.0)) && span > 0.0) {
      out.light += out.through * scattered(in, volume, normal, ray, entry, span, density);
    }
    out.through *= left_after(volume.extinction, span);
    // A free volume occupies just one interval. Its straight ray sees the
    // already composited pixel. The opaque hit only limits how far it travels.
    if (volume.free) {
      out.landing.solid = false;
      break;
    }
    if (exit == NO_HIT || stop <= exit) { break; }
    if (!out.landing.solid) {
      out.landing.pixel = picture_at(in.world + ray * exit);
    }
    entry = crossing(in.world, ray, exit, false);
    if (REFRACTED_FOG && entry < NO_HIT) {
      let air = min(entry, stop) - exit;
      out.gaps += out.through * scatter_air(in.clip.xy, in.world + ray * exit, ray, air);
    }
    if (entry >= stop) { break; }
  }
  return out;
}
