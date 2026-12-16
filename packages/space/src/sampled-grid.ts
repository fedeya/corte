import * as Schema from "effect/Schema"
import * as Data from "@corte/core/internal/shader"
import type { Vec3 } from "@corte/core/Space"
import { maxPoints } from "@corte/core/internal/space-engine"
import { type Computed, isComputed } from "./computed.ts"

export type Box = { readonly low: Vec3; readonly high: Vec3 }
export const axes = (f: (i: 0 | 1 | 2) => number): Vec3 => [f(0), f(1), f(2)]
export const positive = (n: number) => Number.isFinite(n) && n >= 2 ** -126
const zero: Vec3 = [0, 0, 0]

// Position at index i = offset + (first + i) * cellSize. Automatic domains keep
// integer indices relative to the world origin even as the set of sources moves.
export interface Lattice extends Box {
  readonly first: Vec3
  readonly offset: Vec3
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
      high: [cellSize, cellSize, cellSize],
      cells: [2, 2, 2],
      first: zero,
      offset: zero,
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
  if (isSampled(grid)) {
    const source = SampledGrid.layout(grid)
    if (source.cellSize === target.cellSize && source.offset.every((x, i) => x === target.offset[i])) {
      return axes((i) => target.first[i] - source.first[i])
    }
  }
  return target.cells.every(
    (n, i) => n === grid.cells[i] && target.low[i] === grid.low[i] && target.high[i] === grid.high[i],
  )
    ? zero
    : undefined
}

export const lattice = (cellSize: number, extent: Box, crop?: Box): Lattice | string => {
  if (isSampled(crop)) return crop.issue ?? SampledGrid.layout(crop)
  const first = crop ? zero : axes((i) => Math.floor(extent.low[i] / cellSize) - 1)
  const offset = crop ? axes((i) => Math.fround(crop.low[i])) : zero
  const last = crop
    ? axes((i) => Math.round((crop.high[i] - crop.low[i]) / cellSize))
    : axes((i) => Math.ceil(extent.high[i] / cellSize) + 1)
  const low = axes((i) => Math.fround(offset[i] + first[i] * cellSize))
  const high = axes((i) => Math.fround(crop ? crop.high[i] : last[i] * cellSize))
  const cells = axes((i) => last[i] - first[i] + 1)
  const count = cells[0] * cells[1] * cells[2]
  if (
    crop &&
    cells.some((n, i) => {
      const width = (crop.high[i] ?? 0) - (crop.low[i] ?? 0)
      return n < 2 || !Number.isFinite(width) || Math.abs(width - (n - 1) * cellSize) > width * 2 ** -22
    })
  ) {
    return "give low and high three increasing coordinates spanning a whole number of cellSize intervals on every axis"
  }
  if (!Number.isSafeInteger(count) || count > maxPoints) {
    return `${cells.join(" × ")} samples need ${count * 4} bytes for the field (limit ${maxPoints} samples). Increase cellSize or tighten position bounds`
  }
  if ([...low, ...high].some((x) => !Number.isFinite(x) || Math.abs(x) >= cellSize * 2 ** 23)) {
    return "samples lose GPU precision. Increase cellSize or move positions closer to the origin"
  }
  return { cells, low, high, first, offset, cellSize, count }
}
