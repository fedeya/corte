// All six tetrahedra share the low-to-high diagonal. On a shared face both cells
// therefore choose the same diagonal, even when the four signs alternate.
struct Grid {
  cells: vec3u, groups: u32,
  origin: vec3f, level: f32,
  step: vec3f, sign: f32,
}
struct Point { mask: u32, vertex: u32, index: u32 }
@group(0) @binding(0) var<uniform> grid: Grid;
@group(0) @binding(1) var<storage, read> field: array<f32>;
@group(0) @binding(2) var<storage, read_write> points: array<Point>;
@group(0) @binding(3) var<storage, read_write> groups: array<vec2u>;
@group(0) @binding(4) var<storage, read_write> vertices: array<f32>;
@group(0) @binding(5) var<storage, read_write> indices: array<u32>;

fn xyz(i: u32) -> vec3u {
  return vec3u(i % grid.cells.x, (i / grid.cells.x) % grid.cells.y, i / (grid.cells.x * grid.cells.y));
}
fn linear(p: vec3u) -> u32 {
  return p.x + grid.cells.x * (p.y + grid.cells.y * p.z);
}
fn delta(d: u32) -> vec3u {
  return vec3u(d, d >> 1u, d >> 2u) & vec3u(1u);
}
fn inside(i: u32) -> bool {
  return field[i] * grid.sign < grid.level * grid.sign;
}

// An edge belongs to its low endpoint. Bit 0 welds every edge ending
// exactly on the level to the sample itself, including edges going back.
fn crossings(i: u32, p: vec3u) -> u32 {
  var mask = 0u;
  for (var d = 1u; d <= 7u; d++) {
    let v = delta(d);
    if (field[i] == grid.level) {
      if ((all(p >= v) && inside(linear(p - v))) ||
          (all(p + v < grid.cells) && inside(linear(p + v)))) { return 1u; }
    } else if (all(p + v < grid.cells)) {
      let j = linear(p + v);
      if (field[j] != grid.level && inside(i) != inside(j)) { mask |= 1u << d; }
    }
  }
  return mask;
}
fn key(base: u32, a: u32, b: u32) -> u32 {
  let i = base + linear(delta(min(a, b)));
  let j = base + linear(delta(max(a, b)));
  if (field[i] == grid.level) { return i * 8u; }
  if (field[j] == grid.level) { return j * 8u; }
  return i * 8u + (a ^ b);
}
fn vertex(k: u32) -> u32 {
  let i = k / 8u;
  let bit = 1u << (k % 8u);
  return groups[i / 128u].x + points[i].vertex + countOneBits(points[i].mask & (bit - 1u));
}
fn triangle(a: u32, b: u32, c: u32, start: u32, write: bool) -> u32 {
  if (a == b || b == c || c == a) { return 0u; }
  if (write) {
    indices[start] = vertex(a);
    indices[start + 1u] = vertex(b);
    indices[start + 2u] = vertex(c);
  }
  return 3u;
}

// Each permutation preserves orientation. Put the lone corner first or
// put the two inside corners first. A lone outside corner reverses winding.
const order = array<vec4u, 16>(
  vec4u(0), vec4u(0,1,2,3), vec4u(1,0,3,2), vec4u(0,1,2,3),
  vec4u(2,3,0,1), vec4u(0,2,3,1), vec4u(1,2,0,3), vec4u(3,2,0,1),
  vec4u(3,2,1,0), vec4u(0,3,1,2), vec4u(1,3,2,0), vec4u(2,3,1,0),
  vec4u(2,3,0,1), vec4u(1,0,2,3), vec4u(0,1,3,2), vec4u(0)
);
const ring = array<u32, 7>(1u,3u,2u,6u,4u,5u,1u);
fn cell(i: u32, p: vec3u, start: u32, write: bool) -> u32 {
  if (any(p + 1u >= grid.cells)) { return 0u; }
  var signs = 0u;
  for (var j = 0u; j < 8u; j++) {
    signs |= u32(inside(i + linear(delta(j)))) << j;
  }
  if (signs == 0u || signs == 255u) { return 0u; }
  var n = 0u;
  for (var j = 0u; j < 6u; j++) {
    let t = vec4u(0u, ring[j], ring[j + 1u], 7u);
    let bits = (vec4u(signs) >> t) & vec4u(1u);
    let m = bits.x + 2u * bits.y + 4u * bits.z + 8u * bits.w;
    if (m == 0u || m == 15u) { continue; }
    let perm = order[m];
    let a = t[perm.x]; let b = t[perm.y]; let c = t[perm.z]; let d = t[perm.w];
    let ac = key(i, a, c); let ad = key(i, a, d);
    if (countOneBits(m) == 2u) {
      let bd = key(i, b, d);
      n += triangle(ac, ad, bd, start + n, write);
      n += triangle(ac, bd, key(i, b, c), start + n, write);
    } else {
      n += triangle(key(i, a, b), ac, ad, start + n, write);
    }
  }
  return n;
}

var<workgroup> block: array<vec2u, 128>;

@compute @workgroup_size(128)
fn classify(@builtin(workgroup_id) id: vec3u, @builtin(num_workgroups) size: vec3u,
    @builtin(local_invocation_index) lane: u32) {
  let g = id.y * size.x + id.x;
  let i = 128u * g + lane;
  var mask = 0u;
  var n = 0u;
  if (i < arrayLength(&field)) {
    let p = xyz(i);
    mask = crossings(i, p);
    n = cell(i, p, 0u, false);
  }
  block[lane] = vec2u(countOneBits(mask), n);
  workgroupBarrier();
  if (lane == 0u && g < grid.groups) {
    var total = vec2u(0);
    for (var j = 0u; j < 128u; j++) {
      let count = block[j];
      block[j] = total;
      total += count;
    }
    groups[g] = total;
  }
  workgroupBarrier();
  if (i < arrayLength(&field)) { points[i] = Point(mask, block[lane].x, block[lane].y); }
}

@compute @workgroup_size(1)
fn prefix() {
  var total = vec2u(0);
  for (var g = 0u; g < grid.groups; g++) {
    let count = groups[g];
    groups[g] = total;
    total += count;
  }
  groups[grid.groups] = total;
}

fn derivative(p: vec3u, axis: vec3u) -> f32 {
  let a = min(axis, p);
  let b = min(axis, grid.cells - p - 1u);
  return (field[linear(p + b)] - field[linear(p - a)]) / f32(dot(a + b, axis));
}
fn gradient(p: vec3u) -> vec3f {
  return vec3f(derivative(p, vec3u(1,0,0)), derivative(p, vec3u(0,1,0)),
    derivative(p, vec3u(0,0,1))) * grid.sign / grid.step;
}
fn emit_vertex(p: vec3u, d: u32, index: u32) {
  let v = delta(d);
  let a = field[linear(p)];
  let b = field[linear(p + v)];
  var t = 0.0;
  if (d != 0u) {
    let scale = max(max(abs(a), abs(b)), abs(grid.level));
    t = clamp((grid.level / scale - a / scale) / (b / scale - a / scale), 0.0, 1.0);
  }
  let position = grid.origin + (vec3f(p) + t * vec3f(v)) * grid.step;
  let g = mix(gradient(p), gradient(p + v), t);
  let scale = max(abs(g.x), max(abs(g.y), abs(g.z)));
  var normal = vec3f(0,1,0);
  if (scale > 0.0 && scale <= 3.4028234e38) {
    normal = normalize(g / scale);
  } else if (d != 0u) {
    normal = normalize(vec3f(v)) * select(-1.0, 1.0, inside(linear(p)));
  }
  // layout::Vertex. The remaining components (UV, skin and tangent) stay zero.
  let base = index * 25u;
  for (var k = 0u; k < 3u; k++) {
    vertices[base + k] = position[k];
    vertices[base + 4u + k] = normal[k];
  }
  vertices[base + 3u] = f32(index);
  for (var k = 9u; k < 13u; k++) { vertices[base + k] = 1.0; }
}

@compute @workgroup_size(128)
fn emit(@builtin(workgroup_id) id: vec3u, @builtin(num_workgroups) size: vec3u,
    @builtin(local_invocation_index) lane: u32) {
  let g = id.y * size.x + id.x;
  let i = 128u * g + lane;
  if (i >= arrayLength(&field)) { return; }
  let p = xyz(i);
  let point = points[i];
  var mask = point.mask;
  var index = groups[g].x + point.vertex;
  while (mask != 0u) {
    emit_vertex(p, firstTrailingBit(mask), index);
    mask &= mask - 1u;
    index++;
  }
  _ = cell(i, p, groups[g].y + point.index, true);
}
