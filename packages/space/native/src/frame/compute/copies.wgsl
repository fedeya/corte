// Copies placed on the GPU: for copy `index`, each of the batch's template rows placed by the copy
// and then by the batch, written as the instance buffer reads a row, nine vec4 (layout.rs's
// `Instance` after its header). The copy is moved by its position, turned by its rotation (degrees,
// z then y then x, as a placement turns) and sized by its scale, each from a column or, where
// `present` says there is none, none; its tint multiplies the row's color.
// The copies from `first` on, `count` of them: the columns hold the batch's every copy.
//
// With levels of detail among the copies (`views` above 0), each copy chooses for each view the
// level of each h.detail in it, as engine/detail.ts chooses for a part placed by rows: by how tall
// the view's picture is where the detail stands, in the detail's own units. A template row inside
// levels is written once for each view whose choice draws it, after the rows of the copies that
// view drew before it, in that view's run of the row's copies, and counted into the row's indirect
// draw for the view; a row inside no levels is written once, as without levels, and drawn by all.
struct Copies { count: u32, stride: u32, rows: u32, present: u32, first: u32, views: u32, details: u32, unused: u32, outer: array<vec4f, 3> }
@group(0) @binding(0) var<uniform> copies: Copies;
// The template rows, nine vec4 a row; then, with levels of detail, what chooses them (`choice`).
@group(0) @binding(1) var<storage, read> templates: array<vec4f>;
@group(0) @binding(2) var<storage, read> positions: array<f32>;
@group(0) @binding(3) var<storage, read> rotations: array<f32>;
@group(0) @binding(4) var<storage, read> scales: array<f32>;
@group(0) @binding(5) var<storage, read> tints: array<f32>;
@group(0) @binding(6) var<storage, read_write> rows: array<vec4f>;
// Copies whose scale is below 0, whose tint is below 0, and whose rows came out not finite.
@group(0) @binding(7) var<storage, read_write> status: array<atomic<u32>>;
// Each view's indirect draw of each template row, five words: its indices, how many copies drew
// it (counted here), its first index, base vertex and first copy.
@group(0) @binding(8) var<storage, read_write> draws: array<atomic<u32>>;

// What chooses the levels, after the template rows, a vec4 a slot: the views that choose, three
// slots a view: its eye and 1 in perspective or 0, its forward and its scale (engine/math.ts's
// `View`), its up. Then each detail, four: its matrix in a copy, three rows, then how many levels it
// has and the entry of its first level's picture height (the largest float for a last level that
// goes without). Then each template row, one: how many details hold it and the entry of the first,
// outermost first. Then the entries those point at, one a slot: a picture height in x, or a
// detail and the level of it that holds the row in x and y.
fn choice(at: u32) -> vec4f {
  return templates[copies.rows * ROW + at];
}

fn entry(at: u32) -> vec4f {
  return choice(copies.views * 3u + copies.details * 4u + copies.rows + at);
}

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

// The level view `v` draws of detail `d`, placed by `placed` (the batch's, then the copy's
// matrix): how tall the view's picture is at the detail's origin, in its own units, against its
// levels' heights; -1 for none, past the last level's height, as detail.ts's `levelAt`.
fn level_of(d: u32, v: u32, placed: array<vec4f, 3>) -> i32 {
  let at = copies.views * 3u + d * 4u;
  var w: array<vec4f, 3>;
  for (var r = 0u; r < 3u; r++) {
    let p = placed[r];
    w[r] = p.x * choice(at) + p.y * choice(at + 1u) + p.z * choice(at + 2u) + vec4f(0.0, 0.0, 0.0, p.w);
  }
  let eye = choice(v * 3u);
  let forward = choice(v * 3u + 1u);
  let up = choice(v * 3u + 2u).xyz;
  let origin = vec3f(w[0].w, w[1].w, w[2].w);
  var tall = 1.0 / forward.w;
  if (eye.w > 0.5) {
    tall = abs(dot(origin - eye.xyz, forward.xyz)) / forward.w;
  }
  // The view's up in the detail's own units: the inverse of its matrix's turn and size, by cofactors.
  let a = w[0].x; let b = w[0].y; let c = w[0].z;
  let d0 = w[1].x; let e = w[1].y; let f = w[1].z;
  let g = w[2].x; let h = w[2].y; let i = w[2].z;
  let determinant = a * (e * i - f * h) - b * (d0 * i - f * g) + c * (d0 * h - e * g);
  let inverse_up = vec3f(
    (e * i - f * h) * up.x - (b * i - c * h) * up.y + (b * f - c * e) * up.z,
    -(d0 * i - f * g) * up.x + (a * i - c * g) * up.y - (a * f - c * d0) * up.z,
    (d0 * h - e * g) * up.x - (a * h - b * g) * up.y + (a * e - b * d0) * up.z,
  ) / determinant;
  let height = tall * length(inverse_up);
  if (height != height) { return -1; }
  let levels = choice(at + 3u);
  for (var l = 0u; l < u32(levels.x); l++) {
    if (height < entry(u32(levels.y) + l).x) { return i32(l); }
  }
  return -1;
}

// Whether view `v` draws template row `t` of a copy placed by `placed`: whether each detail
// holding it chose the level it's in.
fn drawn(t: u32, v: u32, placed: array<vec4f, 3>) -> bool {
  let held = choice(copies.views * 3u + copies.details * 4u + t);
  for (var k = 0u; k < u32(held.x); k++) {
    let condition = entry(u32(held.y) + k);
    if (level_of(u32(condition.x), v, placed) != i32(condition.y)) { return false; }
  }
  return true;
}

// Whether template row `t` is inside levels of detail.
fn chosen(t: u32) -> bool {
  return copies.views > 0u && choice(copies.views * 3u + copies.details * 4u + t).x > 0.0;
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
  // Each template row once, or once for each view that draws it.
  let views = max(copies.views, 1u);
  for (var step = 0u; step < copies.rows * views; step++) {
    let t = step % copies.rows;
    let v = step / copies.rows;
    let source = t * ROW;
    var into = (t * copies.count + local) * ROW;
    if (chosen(t)) {
      if (!drawn(t, v, placed)) { continue; }
      let draw = v * copies.rows + t;
      let slot = atomicAdd(&draws[draw * 5u + 1u], 1u);
      into = (draw * copies.count + slot) * ROW;
    } else if (v > 0u) {
      continue;
    }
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
