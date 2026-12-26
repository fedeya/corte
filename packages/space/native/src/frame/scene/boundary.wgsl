// A point for each vertex, one texel per world position. Use the same vertex
// path for this view as vs_scene, even for vertices outside the picture.
@group(0) @binding(19) var<uniform> boundary_size: vec4u;

struct BoundaryPoint {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) world: vec3f,
}

@vertex
fn vs_boundary(vertex: Vertex, instance: Instance, @builtin(vertex_index) index: u32) -> BoundaryPoint {
  let pixel = vec2u(index % boundary_size.x, index / boundary_size.x);
  let uv = (vec2f(pixel) + 0.5) / vec2f(boundary_size.xy);
  let clip = vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.5, 1.0);
  return BoundaryPoint(clip, placed_vertex(vertex, instance).position);
}

@fragment
fn fs_boundary(point: BoundaryPoint) -> @location(0) vec4f {
  return vec4f(point.world, 1.0);
}

// Only fs_filled reads the hierarchy built from these positions (bounds.wgsl).
@group(0) @binding(18) var<storage, read> boundary: array<vec4f>;

const NO_HIT = 1e30;

// How the volume was drawn, as boundary.rs tells it.
const TWO_SIDED = 1u;
const BLENDED_EDGES = 2u;
const SOLIDS = 4u;

fn drawn_with(flag: u32) -> bool {
  return (u32(boundary[0].w) & flag) != 0u;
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
        let t = dot(f, q) / det;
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
