// Rectangle lights in a fog that scatters: each point of the air in front of a face gets its color
// times the share of all round the face covers there, over π, as a lamp's light reaching a point is
// counted in scatter/light.wgsl, and sends it toward the eye by the fog's phase, as if it all came
// from the face's middle. Stratify the visibility samples along the march.

// The solid angle of the triangle `a`, `b`, `c` seen from the origin, as Van Oosterom and Strackee
// give it.
fn area_triangle(a: vec3f, b: vec3f, c: vec3f) -> f32 {
  let la = length(a);
  let lb = length(b);
  let lc = length(c);
  let numerator = abs(dot(a, cross(b, c)));
  let denominator = la * lb * lc + dot(a, b) * lc + dot(a, c) * lb + dot(b, c) * la;
  return 2.0 * atan2(numerator, denominator);
}

// The light rectangle light `lamp` sends a point of the air, and which way it travels there.
fn area_reaching(lamp: AreaLight, point: vec3f) -> vec4f {
  let away = point - lamp.center;
  if (dot(away, cross(lamp.right, lamp.top)) <= 0.0) {
    return vec4f(0.0);
  }
  let a = -away - lamp.right - lamp.top;
  let b = -away + lamp.right - lamp.top;
  let c = -away + lamp.right + lamp.top;
  let d = -away - lamp.right + lamp.top;
  let solid = area_triangle(a, b, c) + area_triangle(a, c, d);
  return vec4f(normalize(away), solid / 3.14159265);
}

// The light the rectangle lights scatter toward the eye along `span` of `ray`, stepped from `offset`.
fn area_scatter(ray: Ray, span: vec2f, offset: f32) -> vec3f {
  var light = vec3f(0.0);
  for (var index = 0u; index < u32(frame.area_lights); index++) {
    let lamp = area_lights[index];
    if (lamp.scatter <= 0.0 || all(lamp.color == vec3f(0.0))) {
      continue;
    }
    // The part of the ray in front of its face.
    let face = cross(lamp.right, lamp.top);
    let side = dot(ray.origin - lamp.center, face);
    let rate = dot(ray.along, face);
    var part = span;
    if (abs(rate) > 1e-12) {
      let crossing = -side / rate;
      if (rate > 0.0) {
        part.x = max(part.x, crossing);
      } else {
        part.y = min(part.y, crossing);
      }
    } else if (side <= 0.0) {
      continue;
    }
    if (part.y <= part.x) {
      continue;
    }
    let step = (part.y - part.x) / f32(LAMP_STEPS);
    let start = fract(offset + f32(index) * 0.381966);
    for (var k = 0; k < LAMP_STEPS; k++) {
      let point = ray.origin + ray.along * (part.x + (f32(k) + start) * step);
      let reaching = area_reaching(lamp, point);
      var visibility = 1.0;
      if (lamp.shadow > 0.0) {
        let sample = (u32(k)*13u + u32(start*48.0)) % 48u;
        visibility = panel_visible(lamp, sample, panel_point(lamp, view_spot(sample)), point, vec3f(0.0), lamp.ray_count > 0.0, lamp.first_view >= 0.0, 0.0);
      }
      light += lamp.color * lamp.scatter * visibility * reaching.w * density(point) * step * phase(reaching.xyz, ray.back);
    }
  }
  return light;
}
