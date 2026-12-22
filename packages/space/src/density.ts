import * as Data from "@corte/core/internal/shader"
import { type Definition, maxPoints } from "@corte/core/internal/space-engine"
import { type Bounds, Computed, isComputed } from "./computed.ts"
import { grid, type Grid, type List } from "./data.ts"
import { insertRow, spatialWidth } from "./step-neighbors.ts"

type Triple = readonly [number, number, number]
interface Options {
  readonly radius: number
  readonly cellSize: number
  readonly particleVolume: number
}

// A bin spans at least one sample interval and the full support radius. There are
// at most as many bins as samples on each axis. Visit the clipped neighborhood
// in z/y/x order, then its rows in index order, even for coincident particles.
const program: Definition = {
  name: "Space.density",
  params: [
    ["first", "vec3f"],
    ["cells", "vec3f"],
    ["cellSize", "f32"],
    ["radius", "f32"],
    ["particleVolume", "f32"],
    ["peak", "f32"],
    ["inverseWidth", "f32"],
  ],
  camera: [],
  inputs: [{ name: "positions", kind: "list", size: 3 }],
  compute: {
    outputs: [{ name: "value", size: 1 }],
    index: `fn filmBin(p: vec3f, params: FilmParams) -> vec3i {
  let origin = floor(params.first * params.cellSize * params.inverseWidth);
  let cell = floor(p * params.inverseWidth) - origin;
  return vec3i(clamp(cell, vec3f(0), params.cells - vec3f(1)));
}
fn filmSlot(cell: vec3i, dims: vec3i) -> u32 {
  return u32(cell.x + dims.x * (cell.y + dims.y * cell.z));
}
fn filmInsert(index: u32, count: u32, heads: u32) {
  let params = filmParams();
  var slot = filmSlot(filmBin(load_positions(index), params), vec3i(params.cells));
${insertRow("heads")}
}`,
    wgsl: `let dims = vec3u(params.cells);
let i = input.index;
let xyz = vec3u(i % dims.x, i / dims.x % dims.y, i / (dims.x * dims.y));
let p = (params.first + vec3f(xyz)) * params.cellSize;
let home = filmBin(p, params);
let start = max(home - vec3i(1), vec3i(0));
let end = min(home + vec3i(1), vec3i(dims) - vec3i(1));
var sum = 0.0;
for (var z = start.z; z <= end.z; z++) {
  for (var y = start.y; y <= end.y; y++) {
    for (var x = start.x; x <= end.x; x++) {
      let slot = filmSlot(vec3i(x, y, z), vec3i(dims));
      var row = atomicLoad(&filmB[slot]);
      while (row < count_positions()) {
        let delta = (load_positions(row) - p) / params.radius;
        let q = max(0.0, 1.0 - dot(delta, delta));
        sum += q * q * q;
        row = atomicLoad(&filmB[input.count + row]);
      }
    }
  }
}
output.value = sum * params.peak;`,
  },
}

const extent = (values: Float32Array): Bounds => {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  let i = 0
  for (const value of values) {
    low[i] = Math.min(low[i] ?? Infinity, value)
    high[i] = Math.max(high[i] ?? -Infinity, value)
    i = (i + 1) % 3
  }
  return { low, high }
}

const empty = (step: number, issue?: string) =>
  new Data.Grid<3, 1>(
    3,
    1,
    "corners",
    { cells: [2, 2, 2], low: [0, 0, 0], high: [step, step, step], values: new Float32Array(8) },
    issue,
  )
const invalid = (reason: string) => empty(1, "Space.density: " + reason)
const positive = (n: number) => Number.isFinite(n) && n >= 2 ** -126

/**
 * Reconstruct a scalar grid from a list of xyz positions. Each particle spreads
 * `particleVolume` cubic world units over a sphere of influence of the given `radius`
 * using the normalized Poly6 kernel. Contributions add. A uniformly filled interior
 * approaches 1 when the volume matches the spacing cubed and several neighbors fit
 * in the radius. Doubling the radius at fixed volume divides an isolated peak by eight.
 *
 * `cellSize` sets the distance between samples. The grid sits on world multiples
 * of that distance and covers the particles plus their support and a layer of zeros.
 * GPU positions need `bounds` on the compute output or simulation state. An empty
 * list gives eight zero samples between the origin and one cell away on each axis.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * const points = Space.list([-0.03, 0, 0, 0.03, 0, 0], { size: 3 })
 * const field = Space.density(points, { radius: 0.05, cellSize: 0.002, particleVolume: 0.0001 })
 * const skin = Space.isosurface(field, { level: 0.5, inside: "above" })
 * export const drop = Space.tags.mesh(skin).material({ color: "#DD472C", roughness: 0.18 })
 * ```
 *
 * @also particle to grid, splatting
 * @category constructors
 */
export const density = (points: List<3, true>, options: Options): Grid<3, 1> => {
  if (points.issue !== undefined) return invalid(points.issue)
  if (points.size !== 3) return invalid("give a list of xyz positions with size 3")
  if (points.count > maxPoints) return invalid(`give at most ${maxPoints} particles, got ${points.count}`)
  const radius = Math.fround(options.radius)
  const cellSize = Math.fround(options.cellSize)
  const particleVolume = Math.fround(options.particleVolume)
  for (const [key, value] of Object.entries({ radius, cellSize, particleVolume })) {
    if (!positive(value)) return invalid(`give ${key} a positive finite GPU number, got ${value}`)
  }
  if (points.count === 0) return empty(cellSize)
  const peak = Math.fround(((315 / (64 * Math.PI)) * particleVolume) / radius ** 3)
  const inverseWidth = 1 / spatialWidth(Math.max(radius, cellSize))
  if (!positive(peak) || !positive(inverseWidth)) {
    return invalid("rescale radius, cellSize and particleVolume to fit GPU precision")
  }
  const { values } = points
  let box: Bounds
  if (isComputed(values)) {
    if (values.bounds === undefined) return invalid(`declare bounds on ${values.label} in outputs or state`)
    box = values.bounds
  } else {
    box = extent(values)
  }
  // Snap before padding so moving the input box never shifts the lattice.
  const axes = (f: (i: 0 | 1 | 2) => number): Triple => [f(0), f(1), f(2)]
  const first = axes((i) => Math.floor(((box.low[i] ?? Number.NaN) - radius) / cellSize) - 1)
  const last = axes((i) => Math.ceil(((box.high[i] ?? Number.NaN) + radius) / cellSize) + 1)
  const cells = axes((i) => last[i] - first[i] + 1)
  const count = cells[0] * cells[1] * cells[2]
  if (!Number.isSafeInteger(count) || count > maxPoints) {
    return invalid(
      `${cells.join(" × ")} samples need ${count * 4} bytes for the field (limit ${maxPoints} samples). Increase cellSize or tighten position bounds`,
    )
  }
  const low = axes((i) => Math.fround(first[i] * cellSize))
  const high = axes((i) => Math.fround(last[i] * cellSize))
  if ([...low, ...high].some((x) => !Number.isFinite(x) || Math.abs(x) >= cellSize * 2 ** 23)) {
    return invalid("samples lose GPU precision. Increase cellSize or move positions closer to the origin")
  }
  const field = new Computed(
    {
      program,
      count,
      params: { first, cells, radius, cellSize, particleVolume, peak, inverseWidth },
      attributes: {},
      bounds: {},
      data: { positions: points },
      issue: undefined,
    },
    "value",
    1,
  )
  return grid(field, { cells, low, high, at: "corners" })
}
