// Copies placed on the GPU: for copy `index`, each of the batch's template rows placed by the copy
// and then by the batch, written as the instance buffer reads a row, nine vec4 (layout.rs's
// `Instance` after its header). The copy is moved by its position, turned by its rotation (degrees,
// z then y then x, as a placement turns) and sized by its scale, each from a column or, where
// `present` says there is none, none; its tint multiplies the row's color.
// The copies from `first` on, `count` of them: the columns hold the batch's every copy.
struct Copies { count: u32, stride: u32, rows: u32, present: u32, first: u32, unused0: u32, unused1: u32, unused2: u32, outer: array<vec4f, 3> }
@group(0) @binding(0) var<uniform> copies: Copies;
@group(0) @binding(1) var<storage, read> templates: array<vec4f>;
@group(0) @binding(2) var<storage, read> positions: array<f32>;
@group(0) @binding(3) var<storage, read> rotations: array<f32>;
@group(0) @binding(4) var<storage, read> scales: array<f32>;
@group(0) @binding(5) var<storage, read> tints: array<f32>;
@group(0) @binding(6) var<storage, read_write> rows: array<vec4f>;
// Copies whose scale is below 0, whose tint is below 0, and whose rows came out not finite.
@group(0) @binding(7) var<storage, read_write> status: array<atomic<u32>>;

const ROTATIONS: u32 = 1u;
const SCALES: u32 = 2u;
const SCALES_PER_AXIS: u32 = 4u;
const TINTS: u32 = 8u;
// vec4s a row.
const ROW: u32 = 9u;

fn finite(v: vec4f) -> bool {
  // A NaN fails every comparison, an infinity this one.
  return all(abs(v) <= vec4f(3.4e38));
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let local = id.x + id.y * copies.stride;
  if (local >= copies.count) { return; }
  let index = copies.first + local;
  let at = vec3f(positions[index * 3u], positions[index * 3u + 1u], positions[index * 3u + 2u]);
  var turn = vec3f(0.0);
  if ((copies.present & ROTATIONS) != 0u) {
    turn = radians(vec3f(rotations[index * 3u], rotations[index * 3u + 1u], rotations[index * 3u + 2u]));
  }
  var size = vec3f(1.0);
  if ((copies.present & SCALES_PER_AXIS) != 0u) {
    size = vec3f(scales[index * 3u], scales[index * 3u + 1u], scales[index * 3u + 2u]);
  } else if ((copies.present & SCALES) != 0u) {
    size = vec3f(scales[index]);
  }
  var tint = vec3f(1.0);
  if ((copies.present & TINTS) != 0u) {
    tint = vec3f(tints[index * 3u], tints[index * 3u + 1u], tints[index * 3u + 2u]);
  }
  if (any(size < vec3f(0.0))) { atomicAdd(&status[0], 1u); }
  if (any(tint < vec3f(0.0))) { atomicAdd(&status[1], 1u); }
  let c = cos(turn);
  let s = sin(turn);
  // Rz · Ry · Rx, row by row, each column times its scale: as math.ts's `affine` places a copy.
  let copy = array<vec4f, 3>(
    vec4f(c.z * c.y * size.x, (c.z * s.y * s.x - s.z * c.x) * size.y, (c.z * s.y * c.x + s.z * s.x) * size.z, at.x),
    vec4f(s.z * c.y * size.x, (s.z * s.y * s.x + c.z * c.x) * size.y, (s.z * s.y * c.x - c.z * s.x) * size.z, at.y),
    vec4f(-s.y * size.x, c.y * s.x * size.y, c.y * c.x * size.z, at.z),
  );
  // The batch round the copies, then the copy: the matrix each of its rows is placed within.
  var placed: array<vec4f, 3>;
  for (var r = 0u; r < 3u; r++) {
    let o = copies.outer[r];
    placed[r] = o.x * copy[0] + o.y * copy[1] + o.z * copy[2] + vec4f(0.0, 0.0, 0.0, o.w);
  }
  var bad = false;
  for (var t = 0u; t < copies.rows; t++) {
    let source = t * ROW;
    let into = (t * copies.count + local) * ROW;
    var m: array<vec4f, 3>;
    for (var r = 0u; r < 3u; r++) {
      let p = placed[r];
      m[r] = p.x * templates[source] + p.y * templates[source + 1u] + p.z * templates[source + 2u] + vec4f(0.0, 0.0, 0.0, p.w);
      bad = bad || !finite(m[r]);
    }
    let a = m[0].x; let b = m[0].y; let cc = m[0].z;
    let d = m[1].x; let e = m[1].y; let f = m[1].z;
    let g = m[2].x; let h = m[2].y; let i = m[2].z;
    // The cofactors, which keep normals square to a squashed surface, turned the right way out
    // when the placement mirrors: math.ts's `normalsOf`.
    let determinant = a * (e * i - f * h) - b * (d * i - f * g) + cc * (d * h - e * g);
    let sign = select(1.0, -1.0, determinant < 0.0);
    let nx = vec3f(e * i - f * h, -(d * i - f * g), d * h - e * g) * sign;
    let ny = vec3f(-(b * i - cc * h), a * i - cc * g, -(a * h - b * g)) * sign;
    let nz = vec3f(b * f - cc * e, -(a * f - cc * d), a * e - b * d) * sign;
    let finish = templates[source + 5u].w;
    rows[into] = m[0];
    rows[into + 1u] = m[1];
    rows[into + 2u] = m[2];
    rows[into + 3u] = vec4f(nx, templates[source + 3u].w);
    rows[into + 4u] = vec4f(ny, templates[source + 4u].w);
    // A row whose shader reads instance attributes reads its copy's.
    rows[into + 5u] = vec4f(nz, select(finish, f32(index), finish < 0.0));
    let color = templates[source + 6u];
    rows[into + 6u] = vec4f(color.xyz * tint, color.w);
    rows[into + 7u] = templates[source + 7u];
    rows[into + 8u] = templates[source + 8u];
  }
  if (bad) { atomicAdd(&status[2], 1u); }
}
