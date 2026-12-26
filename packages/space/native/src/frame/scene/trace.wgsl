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
  let info = boundary[0];
  let leaves = u32(info.x);
  let winding = info.z * select(1.0, -1.0, exiting);
  let path = along_ray(origin, ray);
  var closest = NO_HIT;
  var node = 1u;
  loop {
    if (overlaps(path, node, start_at, closest)) {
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
        if (t > start_at) { closest = min(closest, t); }
      }
    }
    // Skip the subtree. Climb past every right child to the next sibling.
    node >>= firstTrailingBit(~node);
    if (node == 0u) { break; }
    node++;
  }
  return closest;
}

// A shared vertex can be duplicated at a UV seam.
fn on_face(point: vec3f, face: u32) -> bool {
  return all(point == boundary[face].xyz) || all(point == boundary[face+1u].xyz) ||
    all(point == boundary[face+2u].xyz);
}

fn edge_distance2(a: vec3f, b: vec3f) -> f32 {
  let edge = b - a;
  let p = a + edge * clamp(-dot(a, edge) / dot(edge, edge), 0.0, 1.0);
  return dot(p, p);
}

// Rasterization snaps projected vertices to its subpixel grid. Even the
// covered point can just miss a thin triangle. Rank incident faces by
// distance to the triangle itself, including its edges.
fn face_distance2(a: vec3f, b: vec3f, c: vec3f, n: vec3f) -> f32 {
  if (dot(cross(a, b), n) >= 0.0 && dot(cross(b, c), n) >= 0.0 && dot(cross(c, a), n) >= 0.0) {
    let h = dot(n, a);
    return h * h / dot(n, n);
  }
  return min(edge_distance2(a, b), min(edge_distance2(b, c), edge_distance2(c, a)));
}

fn adjacent(a: u32, b: u32) -> bool {
  return on_face(boundary[a].xyz, b) || on_face(boundary[a+1u].xyz, b) ||
    on_face(boundary[a+2u].xyz, b);
}

// A flat panel can have zero depth variation even when reconstruction
// and intersection round differently. Search the pixel in world space.
// A center hit must be on the rasterized face or a neighbor sharing a
// vertex (also across a fan). A nearby parallel layer cannot qualify.
// Keep the original ray origin, even on a shared edge.
fn covers_center(origin: vec3f, covered: vec3f, ray: vec3f, winding: f32, vertex: f32, radius: f32) -> bool {
  let info = boundary[0];
  let leaves = u32(info.x);
  let center = along_ray(origin, ray);
  let facing = ray[center.axes.z] * winding;
  let lower = min(origin, covered) - radius;
  let upper = max(origin, covered) + radius;
  var best = radius * radius;
  var hit = 0u;
  var multiple = false;
  var revisit = false;
  var face = 0u;
  var node = 1u;
  loop {
    let low = boundary[node * 2u].xyz;
    let high = boundary[node * 2u + 1u].xyz;
    if (all(low <= upper) && all(high >= lower)) {
      if (node < leaves) {
        node *= 2u;
        continue;
      }
      let first = (node - leaves) * 4u;
      let end = min(first + 4u, u32(info.y));
      for (var i = first; i < end; i++) {
        let corner = leaves * 4u + i * 3u;
        let indices = vec3f(boundary[corner].w, boundary[corner+1u].w, boundary[corner+2u].w);
        let incident = any(indices == vec3f(vertex));
        if (triangle_at(center, corner).w * facing < 0.0 &&
            abs(plane_distance(corner, origin, ray, center.inverse)) <= radius) {
          // The provoking vertex already establishes connectivity.
          if (incident) { return true; }
          if (revisit && adjacent(corner, face)) { return true; }
          multiple = multiple || hit != 0u;
          hit = corner;
        }
        if (!revisit && incident) {
          let a = boundary[corner].xyz;
          let b = boundary[corner+1u].xyz;
          let c = boundary[corner+2u].xyz;
          let n = cross(b - a, c - a);
          if (dot(n, ray) * winding >= 0.0) { continue; }
          let d = face_distance2(a - covered, b - covered, c - covered, n);
          if (d <= best) {
            best = d;
            face = corner;
          }
        }
      }
    }
    node >>= firstTrailingBit(~node);
    if (node == 0u) {
      if (revisit || face == 0u || hit == 0u) { return false; }
      if (adjacent(hit, face)) { return true; }
      // Overlapping layers can hide a connected face in the first
      // pass. Only then revisit the candidates with the face known.
      if (!multiple) { return false; }
      revisit = true;
    }
    node++;
  }
  return false;
}
