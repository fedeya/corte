import type { Call, Column } from "./step.ts"

// One table per version of positions and radius. Two words per row: a
// bucket head and a next link. The allocator recycles them at the last use.
export interface SpatialIndex {
  readonly position: Column
  readonly radius: number
  readonly first: number
  until: number
  offset: number
  pass: number
}

export const spatialReads = (calls: ReadonlyArray<Call>) => {
  const tables = new Map<Column, Map<number, SpatialIndex>>()
  const reads = calls.map((call, i) => {
    const result = new Map<string, SpatialIndex>()
    if (call.kind !== "compute") return result
    for (const input of call.program.inputs) {
      if (input.kind !== "neighbors") continue
      const position = call.reads.get(input.name)
      if (!position) continue
      const radius = Math.fround(input.radius)
      const byRadius = tables.get(position) ?? new Map<number, SpatialIndex>()
      tables.set(position, byRadius)
      const table = byRadius.get(radius) ?? { position, radius, first: i, until: i, offset: 0, pass: 0 }
      byRadius.set(radius, table)
      table.until = i
      result.set(input.name, table)
    }
    return result
  })
  return { reads, indexed: tables.size > 0 }
}

// atomicMin merges rows into a sorted chain. Each insertion keeps the
// smaller index in the slot and carries the larger one to its successor.
// Every link points strictly forward, even while other threads insert.
// The subsequent dispatch therefore sees the same order on every run.
export const insertRow = (links: string) => `  var row = index;
  loop {
    let old = atomicMin(&filmB[slot], row);
    if (old == count) { break; }
    slot = ${links} + min(old, row);
    row = max(old, row);
  }`

// A binary cell width keeps scaling exact. Leave room for f32 rounding at the cutoff.
export const spatialWidth = (radius: number) => 2 ** (Math.floor(Math.log2(radius * (1 + 2 ** -20))) + 1)

export const spatialSource = (table: SpatialIndex, start: string, count: string, position: string) => {
  const p = `filmSpatial${table.pass}_`
  // Saturation can add candidates, never drop them.
  const width = spatialWidth(table.radius)
  const limit = width * 2 ** 30
  const clear = `fn filmCall${table.pass - 1}(index: u32, count: u32) {
  let base = ${start};
  atomicStore(&filmB[base + index], count);
  atomicStore(&filmB[base + count + index], count);
}`
  const build = `
fn ${p}position(index: u32) -> vec3f { return ${position}; }
fn ${p}cell(point: vec3f) -> vec3i {
  let bounded = clamp(point, vec3f(-${limit}f), vec3f(${limit}f));
  return vec3i(floor(bounded * ${1 / width}f));
}
fn ${p}bucket(cell: vec3i) -> u32 {
  let key = bitcast<vec3u>(cell) * vec3u(73856093u, 19349663u, 83492791u);
  return ${start} + ((key.x ^ key.y ^ key.z) % ${count});
}
fn filmCall${table.pass}(index: u32, count: u32) {
  var slot = ${p}bucket(${p}cell(${p}position(index)));
${insertRow(`${start} + count`)}
}
var<private> ${p}self: u32;
struct ${p}Cursor {
  cell: u32, link: u32, valid: bool,
  index: u32, offset: vec3f, distanceSquared: f32,
}
fn ${p}next(previous: ${p}Cursor) -> ${p}Cursor {
  var it = previous;
  it.valid = false;
  let center = ${p}position(${p}self);
  let home = ${p}cell(center);
  loop {
    if (it.link == ${count}) {
      if (it.cell == 27u) { break; }
      it.cell += 1u;
    }
    let k = it.cell - 1u;
    let cell = home + vec3i(i32(k % 3u), i32(k / 3u % 3u), i32(k / 9u)) - vec3i(1);
    if (it.link == ${count}) {
      it.link = atomicLoad(&filmB[${p}bucket(cell)]);
    }
    while (it.link != ${count}) {
      let row = it.link;
      it.link = atomicLoad(&filmB[${start} + ${count} + row]);
      if (row == ${p}self) { continue; }
      let point = ${p}position(row);
      if (any(${p}cell(point) != cell)) { continue; }
      let delta = point - center;
      let d2 = dot(delta, delta);
      if (d2 <= ${Math.fround(table.radius * table.radius)}f) {
        it.index = row;
        it.offset = delta;
        it.distanceSquared = d2;
        it.valid = true;
        return it;
      }
    }
  }
  return it;
}
fn ${p}first() -> ${p}Cursor {
  var it: ${p}Cursor;
  it.link = ${count};
  return ${p}next(it);
}`
  return { clear, build }
}
