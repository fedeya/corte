// Point draw, one invocation per transformed vertex. The tree stores an index
// into the trailing attribute records in the fourth word of each corner.
@group(0) @binding(21) var<storage, read_write> records: array<vec4f>;
@group(0) @binding(22) var<storage, read> choices: array<u32>;
@group(0) @binding(23) var<uniform> record_layout: vec4u;

@vertex
fn vs_record(vertex: Vertex, instance: Instance, @builtin(vertex_index) index: u32, @builtin(instance_index) row: u32) -> Lit {
  var out = lit_vertex(vertex, instance);
  let copy = row - boundary_size.w;
  let id = copy * boundary_size.z + index;
  let pixel = vec2u(id % boundary_size.x, id / boundary_size.x);
  let uv = (vec2f(pixel) + 0.5) / vec2f(boundary_size.xy);
  out.clip = vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.5, 1.0);
  let capture = f32(capture_of(instance.material.w));
  if ((capture >= frame.capture_hidden.x && capture <= frame.capture_hidden.y) ||
      (record_layout.z != 0u && copy >= choices[record_layout.z])) {
    out.clip.x = 2.0;
  }
  return out;
}

@fragment
fn fs_record(in: Lit) -> @location(0) vec4f {
  let id = u32(in.clip.y) * boundary_size.x + u32(in.clip.x);
  let at = record_layout.x + id * record_layout.y;
  records[at] = vec4f(in.normal, in.uv.x);
  records[at+1u] = vec4f(in.local_position, in.uv.y);
  records[at+2u] = in.color;
  records[at+3u] = in.material;
  records[at+4u] = in.extra;
  records[at+5u] = in.coat;
  records[at+6u] = in.tangent;
  records[at+7u] = in.tint;
  // @record-fields
  return vec4f(in.world, f32(at));
}

fn field(ids: vec3u, weights: vec3f, offset: u32) -> vec4f {
  return boundary[ids.x + offset] * weights.x + boundary[ids.y + offset] * weights.y + boundary[ids.z + offset] * weights.z;
}

fn surface_at(corner: u32, weights: vec3f, point: vec3f) -> Lit {
  let ids = vec3u(vec3f(boundary[corner].w, boundary[corner+1u].w, boundary[corner+2u].w));
  let normal = field(ids, weights, 0u);
  let local = field(ids, weights, 1u);
  var out: Lit;
  out.world = point;
  out.depth = (frame.view * vec4f(point, 1.0)).z;
  out.clip = vec4f(picture_at(point), 0.0, 1.0);
  out.normal = normal.xyz;
  out.local_position = local.xyz;
  out.uv = vec2f(normal.w, local.w);
  out.color = field(ids, weights, 2u);
  out.material = boundary[ids.x+3u];
  out.extra = boundary[ids.x+4u];
  out.coat = field(ids, weights, 5u);
  out.tangent = field(ids, weights, 6u);
  out.tint = field(ids, weights, 7u);
  // @read-fields
  return out;
}

// A film cutout rejects the candidate, never the entire search.
var<private> rejected: bool;
@group(0) @binding(20) var paths: texture_2d_array<f32>;

struct Hit {
  distance: f32,
  corner: u32,
  weights: vec3f,
  front: bool,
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
fn contact(origin: vec3f, ray: vec3f, limit: f32) -> Hit {
  let info = boundary[0];
  let leaves = u32(info.x);
  let parallel = ray == vec3f(0.0);
  let inverse = 1.0 / select(ray, vec3f(1.0), parallel);
  let largest = select(0u, 1u, abs(ray.y) > abs(ray.x));
  let z = select(largest, 2u, abs(ray.z) > abs(ray[largest]));
  let x = (z + 1u) % 3u;
  let y = (z + 2u) % 3u;
  let slope = vec2f(ray[x], ray[y]) / ray[z];
  var hit: Hit;
  hit.distance = limit;
  var node = 1u;
  loop {
    let low = boundary[node * 2u].xyz;
    let high = boundary[node * 2u + 1u].xyz;
    let a = (low - origin) * inverse;
    let b = (high - origin) * inverse;
    let outside = any(parallel & ((origin < low) | (origin > high)));
    let near = select(min(a, b), vec3f(-NO_HIT), parallel);
    let far = select(max(a, b), vec3f(NO_HIT), parallel);
    if (!outside && low.x <= high.x && max(max(near.x, near.y), max(near.z, 0.0)) <= min(min(far.x, far.y), min(far.z, hit.distance))) {
      if (node < leaves) {
        node *= 2u;
        continue;
      }
      let first = (node - leaves) * 4u;
      let end = min(first + 4u, u32(info.y));
      for (var i = first; i < end; i++) {
        let corner = leaves * 4u + i * 3u;
        let p = boundary[corner].xyz - origin;
        let q = boundary[corner+1u].xyz - origin;
        let r = boundary[corner+2u].xyz - origin;
        let u = vec2f(p[x], p[y]) - slope * p[z];
        let v = vec2f(q[x], q[y]) - slope * q[z];
        let w = vec2f(r[x], r[y]) - slope * r[z];
        let edges = vec3f(oriented_edge(v,w), oriented_edge(w,u), oriented_edge(u,v));
        if (any(edges < vec3f(0)) && any(edges > vec3f(0))) { continue; }
        let det = edges.x + edges.y + edges.z;
        let front = det * ray[z] * info.z < 0.0;
        if (det == 0.0 || (!front && info.w == 0.0)) { continue; }
        let weights = edges / det;
        let t = plane_distance(corner, origin, ray, inverse);
        if (t <= 0.0 || t > hit.distance || (t == hit.distance && hit.corner != 0u)) { continue; }
        let point = origin + ray * t;
        // Keep the view's depth interval and user clip plane. Its sides
        // only bound the primary rays, not refracted contacts.
        let clip = frame.view_proj * vec4f(point, 1.0);
        if (clip.z <= 0.0 || clip.z > clip.w) { continue; }
        let candidate = surface_at(corner, weights, point);
        if (!kept(candidate)) { continue; }
        if (own.cutoff > 0.0 && textureSampleLevel(albedo_map, albedo_sampler, candidate.uv, 0.0).a * candidate.coat.z < own.cutoff) { continue; }
        hit = Hit(t, corner, weights, front);
      }
    }
    node >>= firstTrailingBit(~node);
    if (node == 0u) { break; }
    node++;
  }
  return hit;
}

@vertex
fn vs_contact(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32(index & 1u), f32(index >> 1u)) * 4.0 - 1.0, 0.5, 1.0);
}

struct Contact {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@fragment
fn fs_contact(@builtin(position) pixel: vec4f) -> Contact {
  tracing = true;
  let start = textureLoad(paths, vec2i(pixel.xy), 0, 0);
  if (start.w == 0.0) { discard; }
  let path = textureLoad(paths, vec2i(pixel.xy), 1, 0);
  var base = start.xyz;
  var way = path.xyz;
  var hit = contact(base, way, start.w);
  var offset = 0.0;
  // Beyond the last exit follow the camera ray through it, starting
  // *there*. Nothing between that point and the eye can reappear.
  if (hit.corner == 0u && start.w < NO_HIT) {
    offset = start.w;
    base += way * offset;
    way = select(frame.forward, normalize(base - frame.eye), frame.projection.z > 0.5);
    hit = contact(base, way, NO_HIT);
  }
  if (hit.corner == 0u) { discard; }
  let at = surface_at(hit.corner, hit.weights, base + way * hit.distance);
  let shaded = lighting(at, hit.front, 1.0, -way);
  let color = painted_layer(at, shaded, 1.0, -way);
  let distance = offset + hit.distance;
  return Contact(vec4f(mix(color.rgb, frame.fog, mist(at.depth, at.world.y)), distance), distance / NO_HIT);
}
