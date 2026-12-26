import * as Schema from "effect/Schema"
import { maxPoints } from "@corte/core/internal/space-engine"
import { compute } from "./compute.ts"
import { type Grid, grids, list } from "./data.ts"
import type { Contribution } from "./field.ts"
import { axes, type Box, coordinates, indexOffset, type Lattice, SampledGrid } from "./sampled-grid.ts"
import { input, wgsl } from "./wgsl.ts"

// For each block of samples, store just the intersecting sources in author
// order. Coarsen the index (never the grid) if broad sources overlap many
// blocks. Every index and offset must be exactly representable as a float.
const tiles = (parts: ReadonlyArray<Box>, { cells, origin, cellSize }: Lattice) => {
  let width = 8
  for (;;) {
    const dims = axes((i) => Math.ceil(cells[i] / width))
    const [nx, ny, nz] = dims
    let entries = 0
    const spans: Array<{ index: number; start: Box["low"]; end: Box["high"] }> = []
    for (const [index, part] of parts.entries()) {
      // Round outwards by a sample to include endpoints after f32 conversion.
      const start = axes((i) => Math.max(0, Math.floor(((part.low[i] - origin[i]) / cellSize - 1) / width)))
      const end = axes((i) => Math.min(dims[i] - 1, Math.floor(((part.high[i] - origin[i]) / cellSize + 1) / width)))
      const extent = axes((i) => Math.max(0, end[i] - start[i] + 1))
      const overlap = extent[0] * extent[1] * extent[2]
      if (overlap === 0) continue
      entries += overlap
      if (entries > maxPoints) break
      spans.push({ index, start, end })
    }
    if (entries > maxPoints) {
      width *= 2
      continue
    }
    // Every block would contain the original sequence, including after
    // coarsening. Skip both index buffers and their GPU reads.
    if (entries === parts.length * nx * ny * nz) return undefined
    const offsets = new Float32Array(nx * ny * nz + 1)
    const visit = (f: (tile: number, index: number) => void) => {
      for (const { index, start, end } of spans) {
        for (let z = start[2]; z <= end[2]; z++) {
          for (let y = start[1]; y <= end[1]; y++) {
            for (let x = start[0]; x <= end[0]; x++) f(x + nx * (y + ny * z), index)
          }
        }
      }
    }
    visit((tile) => {
      offsets[tile + 1] = (offsets[tile + 1] ?? 0) + 1
    })
    for (let i = 1; i < offsets.length; i++) offsets[i] = (offsets[i] ?? 0) + (offsets[i - 1] ?? 0)
    const cursor = offsets.slice()
    const indices = new Float32Array(entries)
    visit((tile, index) => {
      const at = cursor[tile] ?? 0
      indices[at] = index
      cursor[tile] = at + 1
    })
    return { width, offsets, indices }
  }
}

const axis = input.list("coordinates")
const vector = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const offsets = input.list("offsets")
const indices = input.list("indices")
const records = input.list("records", { size: 4 })
const fields = input.grids("fields", { dimensions: 3, edge: "clamp" })

// Both loops accumulate the same records in author order. Only the
// indexed program binds offsets and indices.
const layout = {
  params: {
    cells: vector,
    low: vector,
    high: vector,
    cellSize: Schema.Finite,
    balls: Schema.Finite,
    ellipsoids: Schema.Finite,
    planes: Schema.Finite,
    negative: Schema.Finite,
    gridCount: Schema.Finite,
  },
  outputs: { value: { size: 1 as const } },
}
const sample = wgsl`
    let n = vec3u(params.cells);
    let i = input.index;
    let xyz = vec3u(i % n.x, i / n.x % n.y, i / (n.x * n.y));
    let p = vec3f(${axis.load}(xyz.x), ${axis.load}(n.x + xyz.y), ${axis.load}(n.x + n.y + xyz.z));
    var total = 0.0;`
const accumulate = wgsl`
      let center = ${records.load}(base);
      let a = ${records.load}(base + 1u);
      let b = ${records.load}(base + 2u);
      if (a.w > 0.0) {
        let grid = u32(a.w) - 1u;
        if (center.w == 1.0) {
          let cell = vec3i(xyz) + vec3i(center.xyz);
          if (all(cell >= vec3i(0)) && all(cell < vec3i(b.xyz))) {
            total += ${fields.load}(grid, vec3u(cell));
          }
        } else if (all(p >= a.xyz) && all(p <= b.xyz)) {
          total += ${fields.sample}(grid, p);
        }
      } else {
        var v: vec3f;
        if (a.w < 0.0) {
          v = vec3f((dot(a.xyz, p) - b.w) / -a.w, 0.0, 0.0);
        } else {
          let d = p - center.xyz;
          let c = ${records.load}(base + 3u);
          v = vec3f(dot(a.xyz, d), dot(b.xyz, d), dot(c.xyz, d));
        }
        let q = max(0.0, 1.0 - dot(v, v));
        total += center.w * q * q * q * q;
      }
`

const direct = compute("Space.field.toGrid", {
  params: Schema.Struct(layout.params),
  outputs: layout.outputs,
  wgsl: wgsl`
    ${sample}
    let end = ${records.count}();
    for (var base = 0u; base < end; base += 4u) {
      ${accumulate}
    }
    output.value = total;`,
})

const indexed = compute("Space.field.toGrid", {
  params: Schema.Struct({ ...layout.params, tileSize: Schema.Finite }),
  outputs: layout.outputs,
  wgsl: wgsl`
    ${sample}
    let width = u32(params.tileSize);
    let dims = (n + vec3u(width - 1u)) / width;
    let tile = xyz / width;
    let t = tile.x + dims.x * (tile.y + dims.y * tile.z);
    let end = u32(${offsets.load}(t + 1u));
    for (var j = u32(${offsets.load}(t)); j < end; j++) {
      let base = u32(${indices.load}(j)) * 4u;
      ${accumulate}
    }
    output.value = total;`,
})

interface Counts {
  readonly balls: number
  readonly ellipsoids: number
  readonly planes: number
  readonly negative: number
}

export const sampleSources = (parts: ReadonlyArray<Contribution>, box: Lattice, counts: Counts) => {
  const index = tiles(parts, box)
  const packed = new Float32Array(parts.length * 16)
  const sources: Array<Grid<3, 1>> = []
  for (const [i, part] of parts.entries()) {
    const base = i * 16
    if (part.kind === "grid") {
      packed[base + 7] = sources.push(part.grid)
      const offset = indexOffset(part.grid, box)
      if (offset) {
        packed.set(offset, base)
        packed[base + 3] = 1
        packed.set(part.grid.cells, base + 8)
      } else {
        packed.set(part.low, base + 4)
        packed.set(part.high, base + 8)
      }
    } else {
      packed[base + 3] = part.strength
      if (part.kind === "plane") {
        packed.set(part.normal, base + 4)
        packed[base + 7] = -part.width
        packed[base + 11] = part.offset
      } else {
        packed.set(part.center, base)
        for (const [j, row] of part.rows.entries()) packed.set(row, base + 4 * (j + 1))
      }
    }
  }
  const bindings = {
    count: box.count,
    cells: box.cells,
    low: box.low,
    high: box.high,
    cellSize: box.cellSize,
    coordinates: coordinates(box),
    ...counts,
    gridCount: sources.length,
    records: list(packed, { size: 4 }),
    fields: grids(sources),
  }
  const result = index
    ? indexed.with({ ...bindings, tileSize: index.width, offsets: list(index.offsets), indices: list(index.indices) })
    : direct.with(bindings)
  return new SampledGrid(box, result.value)
}
