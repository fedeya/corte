// The bounding boxes and triangles built in bounds.wgsl.
@group(0) @binding(18) var<storage, read> boundary: array<vec4f>;

const NO_HIT = 1e30;

// Beyond the last exit continue along the camera direction through that
// point. The sky, opaque contacts and the fog must all follow the same ray.
fn beyond_exit(point: vec3f) -> vec3f {
  return select(frame.forward, normalize(point - frame.eye), frame.projection.z > 0.5);
}

struct TriangleRay {
  origin: vec3f,
  parallel: vec3<bool>,
  inverse: vec3f,
  axes: vec3u,
  slope: vec2f,
}

fn along_ray(origin: vec3f, ray: vec3f) -> TriangleRay {
  let parallel = ray == vec3f(0.0);
  let inverse = 1.0 / select(ray, vec3f(1.0), parallel);
  let largest = select(0u, 1u, abs(ray.y) > abs(ray.x));
  let z = select(largest, 2u, abs(ray.z) > abs(ray[largest]));
  let x = (z + 1u) % 3u;
  let y = (z + 2u) % 3u;
  let slope = vec2f(ray[x], ray[y]) / ray[z];
  return TriangleRay(origin, parallel, inverse, vec3u(x,y,z), slope);
}

fn overlaps(path: TriangleRay, node: u32, start: f32, end: f32) -> bool {
  let low = boundary[node * 2u].xyz;
  let high = boundary[node * 2u + 1u].xyz;
  let a = (low - path.origin) * path.inverse;
  let b = (high - path.origin) * path.inverse;
  let outside = any(path.parallel & ((path.origin < low) | (path.origin > high)));
  let near = select(min(a, b), vec3f(-NO_HIT), path.parallel);
  let far = select(max(a, b), vec3f(NO_HIT), path.parallel);
  return !outside && low.x <= high.x && max(max(near.x, near.y), max(near.z, start)) <= min(min(far.x, far.y), min(far.z, end));
}

// Order the endpoints before subtracting. Even if the GPU contracts
// one product with the subtraction, adjacent triangles get opposite signs.
fn oriented_edge(a: vec2f, b: vec2f) -> f32 {
  let flip = a.x > b.x || (a.x == b.x && a.y > b.y);
  let first = select(a, b, flip);
  let last = select(b, a, flip);
  let area = first.x * last.y - last.x * first.y;
  return select(area, -area, flip);
}

// Project along the ray onto the plane of its largest component. Shared
// edges use the same products in opposite order. Include the edge itself.
// The first three components are unnormalized barycentric weights.
// The last is their sum, with its winding, or zero on a miss.
fn triangle_at(path: TriangleRay, corner: u32) -> vec4f {
  let x = path.axes.x;
  let y = path.axes.y;
  let z = path.axes.z;
  let p = boundary[corner].xyz - path.origin;
  let q = boundary[corner+1u].xyz - path.origin;
  let r = boundary[corner+2u].xyz - path.origin;
  let u = vec2f(p[x], p[y]) - path.slope * p[z];
  let v = vec2f(q[x], q[y]) - path.slope * q[z];
  let w = vec2f(r[x], r[y]) - path.slope * r[z];
  let edges = vec3f(oriented_edge(v,w), oriented_edge(w,u), oriented_edge(u,v));
  if (any(edges < vec3f(0)) && any(edges > vec3f(0))) { return vec4f(0); }
  let det = edges.x + edges.y + edges.z;
  return vec4f(edges, det);
}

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
  return find_crossing(origin, ray, start_at, exiting, false);
}

// A forward search starts strictly after the last crossing. To check
// coverage, search both ways within the pixel's depth extent, including
// the origin itself, and take the nearest surface of the same orientation.
fn find_crossing(origin: vec3f, ray: vec3f, start_at: f32, exiting: bool, symmetric: bool) -> f32 {
  let info = boundary[0];
  let leaves = u32(info.x);
  let winding = info.z * select(1.0, -1.0, exiting);
  let path = along_ray(origin, ray);
  var closest = NO_HIT;
  var node = 1u;
  loop {
    if (overlaps(path, node, start_at, select(closest, -start_at, symmetric))) {
      if (node < leaves) {
        node *= 2u;
        continue;
      }
      let first = (node - leaves) * 4u;
      let end = min(first + 4u, u32(info.y));
      for (var i = first; i < end; i++) {
        let corner = leaves * 4u + i * 3u;
        let face = triangle_at(path, corner);
        if (face.w * ray[path.axes.z] * winding >= 0.0) { continue; }
        let t = plane_distance(corner, origin, ray, path.inverse);
        if (symmetric) {
          if (abs(t) <= -start_at && abs(t) < abs(closest)) { closest = t; }
        } else if (t > start_at) { closest = min(closest, t); }
      }
    }
    // Skip the subtree. Climb past every right child to the next sibling.
    node >>= firstTrailingBit(~node);
    if (node == 0u) { break; }
    node++;
  }
  return closest;
}
