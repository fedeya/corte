// Light the fog scatters toward the camera: each lamp's and the sun's, in the fog along each
// pixel's ray up to what it meets, where nothing between the light and the air blocks it. Marched
// at half the picture's size, a block of four pixels at a time, and spread back over its pixels by
// `fs_scatter_add`. It reads the frame's lamps and shadow maps as the things' shaders do, from
// scene.wgsl, and the nearest depth and normal of each pixel from transmission.wgsl's bindings.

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
  var cuts = array<f32, 4>(span.x, span.y, span.y, span.y);
  var count = 2;
  if (abs(a) > 1e-12) {
    let disc = b * b - 4.0 * a * c;
    if (disc >= 0.0) {
      let root = sqrt(disc);
      for (var sign = -1.0; sign < 2.0; sign += 2.0) {
        let at = (-b + sign * root) / (2.0 * a);
        if (at > span.x && at < span.y) {
          cuts[count] = at;
          count++;
        }
      }
    }
  } else if (abs(b) > 1e-12) {
    let at = -c / b;
    if (at > span.x && at < span.y) {
      cuts[count] = at;
      count++;
    }
  }
  // Sort the few cuts, then keep the pieces whose middle is inside.
  for (var i = 1; i < count; i++) {
    for (var j = i; j > 0 && cuts[j - 1] > cuts[j]; j--) {
      let swap = cuts[j];
      cuts[j] = cuts[j - 1];
      cuts[j - 1] = swap;
    }
  }
  // Start empty within the already clipped span. Only accepted cuts can widen it.
  var inside = span.yx;
  for (var i = 0; i + 1 < count; i++) {
    let middle = 0.5 * (cuts[i] + cuts[i + 1]);
    if (cuts[i + 1] > cuts[i] && coned(lamp, ray.origin + ray.along * middle)) {
      inside = vec2f(min(inside.x, cuts[i]), max(inside.y, cuts[i + 1]));
    }
  }
  return inside;
}

// The share of a spot's light that reaches a point of the air, from its shadow map's layer.
fn spot_reaches(layer: i32, point: vec3f) -> f32 {
  let clip = spot_matrices[layer] * vec4f(point, 1.0);
  if (clip.w <= 0.0) {
    return 0.0;
  }
  let ndc = clip.xyz / clip.w;
  let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) {
    return 0.0;
  }
  return textureSampleCompareLevel(spot_maps, shadow_sampler, uv, layer, ndc.z - 0.0004);
}

// The share of the sun's light that reaches a point of the air, from its shadow map.
fn sun_reaches(point: vec3f) -> f32 {
  let clip = frame.sun_view_proj * vec4f(point, 1.0);
  let uv = vec2f(clip.x * 0.5 + 0.5, 0.5 - clip.y * 0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || clip.z > 1.0) {
    return 1.0;
  }
  return textureSampleCompareLevel(sun_map, shadow_sampler, uv, clip.z - frame.shadow_texel / frame.shadow_depth);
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
        reaching *= spot_reaches(i32(lamp.layer), point);
      }
    }
    light += reaching * (density(point) * step * phase(travel, ray.back));
  }
  return light;
}

struct Block {
  // The block's nearest depth, or the fog's far end where nothing covers or it lies past it.
  z: f32,
}

// The nearest of a block of four pixels: what covers the most of the picture there.
fn block(at: vec2i) -> Block {
  var out: Block;
  out.z = frame.fog_far;
  let limit = vec2i(frame.size) - vec2i(1);
  for (var index = 0; index < 4; index++) {
    let pixel = min(at + vec2i(index & 1, index >> 1u), limit);
    if (textureLoad(scene_normal, pixel, 0).w > 0.5) {
      out.z = min(out.z, textureLoad(scene_depth, pixel, 0).r);
    }
  }
  return out;
}

@fragment
fn fs_scatter(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let at = vec2i(position.xy) * 2;
  let seen = block(at);
  // The middle of the block, in the picture's pixels.
  let pixel = vec2f(at) + 1.0;
  var ray: Ray;
  ray.origin = world_of(view_at(pixel, 0.0));
  ray.along = world_of(view_at(pixel, 1.0)) - ray.origin;
  ray.back = select(-frame.forward, -normalize(ray.along), frame.projection.z > 0.5);
  var near = max(frame.fog_near, 0.0);
  var far = min(seen.z, frame.fog_far);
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
    return vec4f(0.0, 0.0, 0.0, seen.z);
  }
  let whole = vec2f(near, far);
  let offset = noise(position.xy);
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
  if (frame.sun_scatter > 0.0 && any(frame.sun > vec3f(0.0))) {
    light += along(ray, whole, 0u, true, offset);
  }
  return vec4f(light * frame.scatter, seen.z);
}
