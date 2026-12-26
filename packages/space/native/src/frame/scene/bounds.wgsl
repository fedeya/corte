// One level per dispatch. Node i owns children 2i and 2i+1. Leaves contain
// consecutive groups of four triangles, empty at the right of the last level.
struct Level {
  nodes: u32,
  leaves: u32,
  triangles: u32,
  // Mirrored 1, two-sided 2 (boundary.rs).
  flags: u32,
  indices: u32,
  vertices: u32,
}
@group(0) @binding(0) var<uniform> level: Level;
@group(0) @binding(1) var positions: texture_2d<f32>;
@group(0) @binding(2) var<storage, read> indices: array<u32>;
@group(0) @binding(3) var<storage, read_write> tree: array<vec4f>;

@compute @workgroup_size(64)
fn bounds(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= level.nodes) { return; }
  let node = level.nodes + id.x;
  var low = vec3f(1e30);
  var high = -low;
  if (level.nodes == level.leaves) {
    if (id.x == 0u) {
      tree[0] = vec4f(f32(level.leaves), f32(level.triangles), select(1.0, -1.0, (level.flags & 1u) != 0u), f32(level.flags >> 1u));
    }
    let width = textureDimensions(positions).x;
    let end = min((id.x + 1u) * 12u, level.triangles * 3u);
    for (var i = id.x * 12u; i < end; i++) {
      let v = indices[i % level.indices] + (i / level.indices) * level.vertices;
      let p = textureLoad(positions, vec2u(v % width, v / width), 0);
      tree[4u * level.leaves + i] = p;
      low = min(low, p.xyz);
      high = max(high, p.xyz);
    }
  } else {
    let child = 4u * node;
    low = min(tree[child].xyz, tree[child + 2u].xyz);
    high = max(tree[child + 1u].xyz, tree[child + 3u].xyz);
  }
  tree[node * 2u] = vec4f(low, 0.0);
  tree[node * 2u + 1u] = vec4f(high, 0.0);
}
