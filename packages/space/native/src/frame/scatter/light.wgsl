// The light scattered between the camera and a depth, shared by the half-resolution
// background pass and the surfaces composited over it. Only scene bindings are needed.

// Steps along the part of a ray a lamp reaches, and along the whole ray for the sun.
const LAMP_STEPS = 24;
const SUN_STEPS = 24;

// Henyey and Greenstein's phase: how much of the light `coming` along a direction the fog sends
// `going` along another, times 4π, so that a fog that scatters the same every way sends 1 every way.
fn phase(coming: vec3f, going: vec3f) -> f32 {
  let g = frame.scatter_forward;
  let d = max(1.0 + g * g - 2.0 * g * dot(coming, going), 1e-4);
  return (1.0 - g * g) / (d * sqrt(d));
}

// How much fog a step of depth holds at a point: the fog's amount grows from `near` to `far` as
// its mix does in composite.wgsl, thinned above its base as `mist` thins it.
fn density(point: vec3f) -> f32 {
  var amount = 1.0 / max(1e-6, frame.fog_far - frame.fog_near);
  if (frame.fog_falloff > 0.0) {
    amount *= exp(-max(0.0, point.y - frame.fog_base) * frame.fog_falloff);
  }
  return amount;
}

// A ray of the picture as points `origin + along * z`, `z` the depth in view space, for a camera
// with or without perspective.
struct Ray {
  origin: vec3f,
  along: vec3f,
  // From a point toward the camera.
  back: vec3f,
}

// Where `z` crosses a ball round `center` as wide as `radius`, as an interval of depths, empty
// when it's the wrong way round.
fn ball(ray: Ray, center: vec3f, radius: f32) -> vec2f {
  let w = ray.origin - center;
  let a = dot(ray.along, ray.along);
  let b = dot(ray.along, w);
  let c = dot(w, w) - radius * radius;
  let disc = b * b - a * c;
  if (disc < 0.0) {
    return vec2f(1.0, 0.0);
  }
  let root = sqrt(disc);
  return vec2f((-b - root) / a, (-b + root) / a);
}

// Whether a point is inside a spot's cone.
fn coned(lamp: Light, point: vec3f) -> bool {
  let apart = point - lamp.position;
  let ahead = dot(apart, lamp.direction);
  return ahead >= 0.0 && ahead * ahead >= lamp.cos_outer * lamp.cos_outer * dot(apart, apart);
}

// The part of `span` inside a spot's cone. A cone narrower than a half sphere is convex, so a line
// crosses it once: the part lies between two of the span's ends and the cone's crossings.
fn cone(ray: Ray, lamp: Light, span: vec2f) -> vec2f {
  let c2 = lamp.cos_outer * lamp.cos_outer;
  let w = ray.origin - lamp.position;
  let da = dot(ray.along, lamp.direction);
  let wa = dot(w, lamp.direction);
  let a = da * da - c2 * dot(ray.along, ray.along);
  let b = 2.0 * (da * wa - c2 * dot(ray.along, w));
  let c = wa * wa - c2 * dot(w, w);
  // Two ordered cuts give at most three intervals. Insert crossings
  // inside the span as we go instead of building and sorting a list
  // for every transparent fragment and every spot.
  var cuts = span.yy;
  if (abs(a) > 1e-12) {
    let disc = b * b - 4.0 * a * c;
    if (disc >= 0.0) {
      let root = sqrt(disc);
      for (var sign = -1.0; sign < 2.0; sign += 2.0) {
        let at = (-b + sign * root) / (2.0 * a);
        if (at > span.x && at < span.y) {
          cuts = vec2f(min(cuts.x, at), max(cuts.x, at));
        }
      }
    }
  } else if (abs(b) > 1e-12) {
    cuts.x = clamp(-c / b, span.x, span.y);
  }
  let lo = vec3f(span.x, cuts);
  let hi = vec3f(cuts, span.y);
  let middle = 0.5 * (lo + hi);
  var inside = span.yx;
  if (hi.x > lo.x && coned(lamp, ray.origin + ray.along * middle.x)) {
    inside = vec2f(lo.x, hi.x);
  }
  if (hi.y > lo.y && coned(lamp, ray.origin + ray.along * middle.y)) {
    inside = vec2f(min(inside.x, lo.y), hi.y);
  }
  if (hi.z > lo.z && coned(lamp, ray.origin + ray.along * middle.z)) {
    inside = vec2f(min(inside.x, lo.z), hi.z);
  }
  return inside;
}

// The share of the sun's light that reaches a point of the air, from its shadow map.
fn sun_reaches(point: vec3f) -> f32 {
  let clip = frame.sun_view_proj * vec4f(point, 1.0);
  let uv = vec2f(clip.x * 0.5 + 0.5, 0.5 - clip.y * 0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) {
    return 1.0;
  }
  // Fog continues beyond the depth fitted to the meshes. At depth 1 the
  // comparison still sees every caster, while empty texels (cleared to 1) pass.
  let reference = min(clip.z - frame.shadow_texel / frame.shadow_depth + frame.shadow_bias, 1.0);
  return mix(1.0, sun_compare(uv, reference), frame.shadow_intensity);
}

// The light along `span` of `ray`, from a lamp, or from the sun when `sun`, stepped from `offset`.
fn along(ray: Ray, span: vec2f, index: u32, sun: bool, offset: f32) -> vec3f {
  let steps = select(LAMP_STEPS, SUN_STEPS, sun);
  let step = (span.y - span.x) / f32(steps);
  var light = vec3f(0.0);
  for (var k = 0; k < steps; k++) {
    let z = span.x + (f32(k) + offset) * step;
    let point = ray.origin + ray.along * z;
    var reaching: vec3f;
    var travel: vec3f;
    if (sun) {
      travel = -frame.toward;
      reaching = (1.0 - frame.ambient) * frame.sun * frame.sun_scatter;
      if (frame.sun_shadows > 0.5) {
        reaching *= sun_reaches(point);
      }
    } else {
      let lamp = lights[index];
      let lit = lamp_light(lamp, point);
      travel = -lit.xyz;
      reaching = lamp.color * lit.w * lamp.scatter;
      if (lamp.layer >= 0.0 && lit.w > 0.0) {
        // Distribute the filter across march steps instead of multiplying their cost.
        var sample = point;
        if (lamp.shadow_softness > 0.0 && dot(travel, travel) > 0.0) {
          sample += shadow_plane(travel) * TAPS[4 + k % 16] * lamp.shadow_softness;
        }
        let lit_here = lamp_compare(lamp, lamp_shadow(lamp, sample), vec2f(0.0));
        reaching *= mix(1.0, lit_here, lamp.shadow_intensity);
      }
    }
    light += reaching * (density(point) * step * phase(travel, ray.back));
  }
  return light;
}

fn scatter_to(pixel: vec2f, depth: f32) -> vec3f {
  if (frame.scatter <= 0.0 || depth <= frame.fog_near) {
    return vec3f(0.0);
  }
  var ray: Ray;
  ray.origin = world_of(view_at(pixel, 0.0));
  ray.along = world_of(view_at(pixel, 1.0)) - ray.origin;
  ray.back = select(-frame.forward, -normalize(ray.along), frame.projection.z > 0.5);
  return scatter_along(ray, pixel, 0.0, depth);
}

// The contact path uses world lengths, but world fog is defined per
// unit of view depth. Parameterize the actual air segment by that depth.
fn scatter_air(pixel: vec2f, point: vec3f, way: vec3f, span: f32) -> vec3f {
  let rate = dot(frame.forward, way);
  let z = dot(frame.forward, point - frame.eye);
  if (rate <= 0.0 || z >= frame.fog_far) { return vec3f(0.0); }
  let along_view = way / rate;
  let ray = Ray(point - z * along_view, along_view, -way);
  return scatter_along(ray, pixel, max(z, 0.0), z + rate * span);
}

// Integrate only the air in this interval of view depths. A ray through a
// shell starts at its exit, even when that point is outside the picture.
fn scatter_along(ray: Ray, pixel: vec2f, start: f32, depth: f32) -> vec3f {
  var near = max(frame.fog_near, start);
  var far = min(depth, frame.fog_far);
  // A mirror's view keeps the side of its plane its things are kept on, and so does the air.
  let side = dot(frame.clip, vec4f(ray.origin, 1.0));
  let rate = dot(frame.clip.xyz, ray.along);
  if (abs(rate) > 1e-9) {
    let crossing = -side / rate;
    if (rate > 0.0) {
      near = max(near, crossing);
    } else {
      far = min(far, crossing);
    }
  } else if (side < 0.0) {
    far = near;
  }
  if (far <= near) {
    return vec3f(0.0);
  }
  let whole = vec2f(near, far);
  let offset = noise(floor(pixel * 0.5) + 0.5);
  var light = vec3f(0.0);
  for (var index = 0u; index < u32(frame.lights); index++) {
    let lamp = lights[index];
    if (lamp.scatter <= 0.0 || all(lamp.color == vec3f(0.0))) {
      continue;
    }
    var span = whole;
    if (lamp.directional < 0.5 && lamp.range > 0.0) {
      let reach = ball(ray, lamp.position, lamp.range);
      span = vec2f(max(span.x, reach.x), min(span.y, reach.y));
    }
    if (lamp.spot > 0.5 && span.y > span.x) {
      span = cone(ray, lamp, span);
    }
    if (span.y > span.x) {
      light += along(ray, span, index, false, fract(offset + f32(index) * 0.618034));
    }
  }
  light += area_scatter(ray, whole, offset);
  if (frame.sun_scatter > 0.0 && any(frame.sun > vec3f(0.0))) {
    light += along(ray, whole, 0u, true, offset);
  }
  return light * frame.scatter;
}

// The hardware filters in the image plane. Clamp within each slice to keep
// the adjacent depth out of its edge texels, then interpolate between depths.
fn volume_light(atlas: texture_2d<f32>, pixel: vec2f, depth: f32) -> vec3f {
  let near = max(frame.fog_near, 0.0);
  if (frame.scatter <= 0.0 || depth <= near || frame.fog_far <= near) {
    return vec3f(0.0);
  }
  let z = 63.0 * sqrt(clamp((depth - near) / (frame.fog_far - near), 0.0, 1.0));
  let lo = min(62u, u32(z));
  let hi = lo + 1u;
  let size = vec2f(textureDimensions(atlas)) / 8.0;
  let p = clamp(pixel * size / frame.size, vec2f(0.5), size - 0.5) / size;
  let a = (vec2f(f32(lo % 8u), f32(lo / 8u)) + p) / 8.0;
  let b = (vec2f(f32(hi % 8u), f32(hi / 8u)) + p) / 8.0;
  return mix(textureSampleLevel(atlas, sky_sampler, a, 0.0).rgb,
             textureSampleLevel(atlas, sky_sampler, b, 0.0).rgb, z - f32(lo));
}
