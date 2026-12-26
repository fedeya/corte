// The bounding boxes and triangles built in bounds.wgsl.
@group(0) @binding(18) var<storage, read> boundary: array<vec4f>;

const NO_HIT = 1e30;

// Use the same plane equation for the shell and for the object it rests
// on. Normalize by the dominant component, so the distance is independent
// of the size and winding of triangles sharing a plane. This also gives
// slab-aligned faces exactly the same distance as their bounding box.
fn plane_distance(corner: u32, origin: vec3f, ray: vec3f, inverse: vec3f) -> f32 {
  let a = boundary[corner].xyz;
  let n = cross(boundary[corner + 1u].xyz - a, boundary[corner + 2u].xyz - a);
  let m = max(max(abs(n.x), abs(n.y)), abs(n.z));
  let plane = n / m;
  if (plane.x == 0.0 && plane.y == 0.0) { return (a.z - origin.z) * inverse.z; }
  if (plane.x == 0.0 && plane.z == 0.0) { return (a.y - origin.y) * inverse.y; }
  if (plane.y == 0.0 && plane.z == 0.0) { return (a.x - origin.x) * inverse.x; }
  return dot(plane, a - origin) / dot(plane, ray);
}

// Distance to the nearest crossing of the requested orientation along a unit
// ray. Test both triangles on shared edges inclusively. Taking the nearest
// distance once keeps a seam from counting twice.
fn crossing(origin: vec3f, ray: vec3f, start_at: f32, exiting: bool) -> f32 {
  let info = boundary[0];
  let leaves = u32(info.x);
  let winding = info.z * select(1.0, -1.0, exiting);
  let parallel = abs(ray) < vec3f(1e-30);
  let inverse = 1.0 / select(ray, vec3f(1.0), parallel);
  var closest = NO_HIT;
  var node = 1u;
  loop {
    let low = boundary[node * 2u].xyz;
    let high = boundary[node * 2u + 1u].xyz;
    let a = (low - origin) * inverse;
    let b = (high - origin) * inverse;
    // A parallel ray on either wall belongs to both adjacent boxes.
    let outside = any(parallel & ((origin < low) | (origin > high)));
    let near = select(min(a, b), vec3f(-NO_HIT), parallel);
    let far = select(max(a, b), vec3f(NO_HIT), parallel);
    if (!outside && low.x <= high.x && max(max(near.x, near.y), max(near.z, start_at)) <= min(min(far.x, far.y), min(far.z, closest))) {
      if (node < leaves) {
        node *= 2u;
        continue;
      }
      let first = (node - leaves) * 4u;
      let end = min(first + 4u, u32(info.y));
      for (var i = first; i < end; i++) {
        let corner = leaves * 4u + i * 3u;
        let p = boundary[corner].xyz;
        let e = boundary[corner + 1u].xyz - p;
        let f = boundary[corner + 2u].xyz - p;
        let h = cross(ray, f);
        let det = dot(e, h);
        if (det * winding <= 0.0) { continue; }
        let delta = origin - p;
        let q = cross(delta, e);
        let u = dot(delta, h) / det;
        let v = dot(ray, q) / det;
        let t = plane_distance(corner, origin, ray, inverse);
        if (u >= -1e-6 && v >= -1e-6 && u + v <= 1.000001 && t > start_at) {
          closest = min(closest, t);
        }
      }
    }
    // Skip the subtree. Climb past every right child to the next sibling.
    node >>= firstTrailingBit(~node);
    if (node == 0u) { break; }
    node++;
  }
  return closest;
}
