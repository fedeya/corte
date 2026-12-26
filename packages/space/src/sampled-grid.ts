import * as Schema from "effect/Schema"
import * as Data from "@corte/core/internal/shader"
import type { Vec3 } from "@corte/core/Space"
import { maxPoints } from "@corte/core/internal/space-engine"
import { list } from "./data.ts"
import { type Computed, isComputed } from "./computed.ts"

export type Box = { readonly low: Vec3; readonly high: Vec3 }
export const axes = (f: (i: 0 | 1 | 2) => number): Vec3 => [f(0), f(1), f(2)]
export const positive = (n: number) => Number.isFinite(n) && n >= 2 ** -126
const zero: Vec3 = [0, 0, 0]

// Evaluate each axis in author precision, then round once for both CPU
// alignment and GPU sampling. Indices can extend beyond a crop when
// checking whether a larger source shares the same lattice.
export interface Lattice extends Box {
  readonly origin: Vec3
  readonly point: (axis: 0 | 1 | 2, index: number) => number
  readonly cells: Vec3
  readonly cellSize: number
  readonly count: number
}

/**
 * A 3D scalar grid sampled at corners with uniform spacing. Reuse this grid as
 * the second argument of `Space.field.toGrid` to keep its exact sampling box.
 *
 * @category models
 */
export class SampledGrid extends Data.Grid<3, 1, Computed<1>> {
  declare readonly at: "corners"
  declare readonly cells: Vec3
  declare readonly low: Vec3
  declare readonly high: Vec3
  readonly cellSize: number
  readonly #layout: Lattice

  static layout(grid: SampledGrid) {
    return grid.#layout
  }

  constructor(box: Lattice, values: Float32Array | Computed<1>, issue?: string) {
    super(3, 1, "corners", { ...box, values }, issue ?? (isComputed(values) ? values.issue : undefined))
    this.cellSize = box.cellSize
    this.#layout = Object.freeze(box)
    Object.freeze(this.cells)
    Object.freeze(this.low)
    Object.freeze(this.high)
    Object.freeze(this)
  }
}

export const empty = (cellSize: number, issue?: string) =>
  new SampledGrid(
    {
      cellSize,
      low: zero,
      origin: zero,
      high: axes(() => Math.fround(cellSize)),
      cells: [2, 2, 2],
      point: (_, index) => Math.fround(index * cellSize),
      count: 8,
    },
    new Float32Array(8),
    issue,
  )

const isSampled = Schema.is(Schema.instanceOf(SampledGrid))

// An index read preserves the stored float. Converting to a world position
// and back can interpolate adjacent values, especially far from the origin.
export const indexOffset = (grid: Data.Grid<3, 1, Computed>, target: Lattice): Vec3 | undefined => {
  if (grid.at !== "corners") return undefined
  const offset = axes((i) => Math.round((target.origin[i] - (grid.low[i] ?? 0)) / target.cellSize))
  for (const i of [0, 1, 2] as const) {
    const last = (grid.cells[i] ?? 0) - 1
    if (target.point(i, -offset[i]) !== grid.low[i] || target.point(i, last - offset[i]) !== grid.high[i]) {
      return undefined
    }
  }
  return offset
}

// Both shaders read x, y and z from consecutive runs in one list.
export const coordinates = ({ point, cells }: Lattice) => {
  const values = new Float32Array(cells[0] + cells[1] + cells[2])
  let at = 0
  for (const axis of [0, 1, 2] as const) {
    for (let j = 0; j < cells[axis]; j++) values[at++] = point(axis, j)
  }
  return list(values)
}

export const lattice = (cellSize: number, extent: Box, crop?: Box): Lattice | string => {
  if (isSampled(crop)) return crop.issue ?? SampledGrid.layout(crop)
  // Source grids already store f32 bounds. Keep an endpoint on its world
  // multiple when the product rounds to that exact coordinate.
  const worldIndex = (x: number, outward: (n: number) => number) => {
    const n = x / cellSize
    const nearest = Math.round(n)
    return Math.fround(nearest * cellSize) === x ? nearest : outward(n)
  }
  const first = crop ? zero : axes((i) => worldIndex(extent.low[i], Math.floor) - 1)
  const start = crop ? axes((i) => crop.low[i]) : zero
  const end = crop ? axes((i) => crop.high[i]) : zero
  const last = crop
    ? axes((i) => Math.round((end[i] - start[i]) / cellSize))
    : axes((i) => worldIndex(extent.high[i], Math.ceil) + 1)
  const cells = axes((i) => last[i] - first[i] + 1)
  const count = cells[0] * cells[1] * cells[2]
  if (
    crop &&
    last.some((n, i) => {
      const width = (end[i] ?? 0) - (start[i] ?? 0)
      // Bound subtraction and division error in cells before rounding to f32.
      const error = (Number.EPSILON * (Math.abs(start[i] ?? 0) + Math.abs(end[i] ?? 0) + 2 * width)) / cellSize
      return n < 1 || !Number.isFinite(width) || Math.abs(width / cellSize - n) > error
    })
  ) {
    return "give low and high three increasing coordinates spanning a whole number of cellSize intervals on every axis"
  }
  const point: Lattice["point"] = crop
    ? (axis, index) => {
        const a = (last[axis] - index) * start[axis]
        const b = index * end[axis]
        // Opposite products can cancel at zero within their own rounding error.
        return Math.abs(a + b) <= Number.EPSILON * (Math.abs(a) + Math.abs(b)) ? 0 : Math.fround((a + b) / last[axis])
      }
    : (axis, index) => Math.fround((first[axis] + index) * cellSize)
  const low = axes((i) => point(i, 0))
  const high = axes((i) => point(i, cells[i] - 1))
  if (!Number.isSafeInteger(count) || count > maxPoints) {
    return `${cells.join(" × ")} samples need ${count * 4} bytes for the field (limit ${maxPoints} samples). Increase cellSize or tighten position bounds`
  }
  if ([...low, ...high].some((x) => !Number.isFinite(x) || Math.abs(x) >= cellSize * 2 ** 23)) {
    return "samples lose GPU precision. Increase cellSize or move positions closer to the origin"
  }
  const origin = Object.freeze(crop ? start : axes((i) => first[i] * cellSize))
  return { cells, low, high, origin, point, cellSize, count }
}
