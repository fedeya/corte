// Intersect a reflected ray with the first opaque depth of a reflected camera.
// Reflect the ray back into main view space, including the origin (the displaced
// fragment, not its projection onto the plane). For forward perspective rays,
// screen position is affine in q = 1 - origin.z / z. A flat mirror is a point
// on screen, even for an oblique camera. No previous frame or main image needed.
fn planar_ray(origin: vec3f, ray: vec3f, color: texture_2d<f32>, depth: texture_2d<f32>) -> vec4f {
  if (origin.z <= 0.0 || ray.z <= 0.0001) { return vec4f(0.0); }
  // Centered whole-pixel padding preserves the focal length and sample phase.
  let size = vec2f(textureDimensions(depth));
  let start = pixel_of(origin) + 0.5 * (size - frame.size);
  let delta = pixel_of(ray) - pixel_of(origin);
  let span = max(abs(delta.x), abs(delta.y));
  let count = clamp(ceil(span), 1.0, 48.0);
  for (var i = 0.0; i < count; i += 1.0) {
    let p = start + delta * ((i + 0.5) / count);
    if (any(p < vec2f(0.0)) || any(p >= size)) { continue; }
    let z = textureLoad(depth, vec2i(p), 0).r;
    if (z <= origin.z) { continue; }
    let q = 1.0 - origin.z / z;
    let hit = start + delta * q;
    // A jump at a silhouette can put us behind an unrelated object. Only
    // accept the depth if it reprojects to the same pixel footprint.
    if (any(abs(hit - p) > vec2f(max(1.0, span / count)))) { continue; }
    let base = floor(hit - 0.5);
    var sum = vec4f(0.0);
    for (var j = 0; j < 4; j++) {
      let off = vec2f(f32(j % 2), f32(j / 2));
      let pixel = base + off;
      if (any(pixel < vec2f(0.0)) || any(pixel >= size)) { continue; }
      let d = textureLoad(depth, vec2i(pixel), 0).r;
      if (d <= origin.z) { continue; }
      if (abs(origin.z / d - origin.z / z) * span > 1.0) { continue; }
      let offset = hit - (pixel + 0.5);
      let w = max(vec2f(0.0), 1.0 - abs(offset));
      let c = textureLoad(color, vec2i(pixel), 0);
      sum += vec4f(c.rgb, 1.0) * (c.a * w.x * w.y);
    }
    if (sum.a > 0.0) { return sum / max(1.0, sum.a); }
  }
  return vec4f(0.0);
}

// One local radiance source, in premultiplied linear light. Integrate a
// deterministic cone per lobe. A miss keeps the corresponding share of sky.
fn planar_light(at: vec3f, direction: vec3f, roughness: f32, plane: vec4f,
                color: texture_2d<f32>, depth: texture_2d<f32>) -> vec4f {
  if (frame.projection.z < 0.5) { return vec4f(0.0); }
  let point = at - 2.0 * plane.xyz * (dot(at, plane.xyz) - plane.w);
  let origin = (frame.view * vec4f(point, 1.0)).xyz;
  let ray = (frame.view * vec4f(reflect(direction, plane.xyz), 0.0)).xyz;
  let radius = roughness * roughness;
  if (radius * frame.size.y * frame.projection.y < 0.5) {
    return planar_ray(origin, ray, color, depth);
  }
  let across = normalize(cross(ray, select(vec3f(0,1,0), vec3f(1,0,0), abs(ray.y) > 0.95)));
  let up = cross(across, ray);
  var sum = vec4f(0.0);
  for (var i = 0.0; i < 16.0; i += 1.0) {
    let angle = i * 2.39996323;
    let offset = radius * sqrt((i + 0.5) / 16.0);
    sum += planar_ray(origin, ray + offset * (cos(angle) * across + sin(angle) * up), color, depth);
  }
  return sum / 16.0;
}
