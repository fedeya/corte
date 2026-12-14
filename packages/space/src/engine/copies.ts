import type { Vec3 } from "@corte/core/Space"
import { maxPoints } from "@corte/core/internal/space-engine"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { Computed, isComputed, RunOf, type Size, snapshot } from "../computed.ts"

// Copies of `h.instances` given as columns, a copy an element, rather than a row a copy: arrays
// the film holds, outputs of `Space.compute` runs, or a simulation's state read with `Space.sample`. The GPU places each copy from them at each
// shutter sample, so a frame neither builds a row a copy in JavaScript nor reads anything back.

type Sized<N extends Size> = Float32Array | Computed<N>

/** Where a computed column's bounds are declared: a compute's outputs, or a simulation's state. */
const declared = (column: Computed) =>
  column[RunOf].simulation === undefined
    ? `outputs.${column.output}.bounds in its Space.compute,`
    : `state.${column.output}.bounds in its Space.simulation,`

/**
 * Where each copy of `h.instances` goes, given as columns, one element a copy, in the order of
 * the copies, named as a `Space.Instance` row's fields are: `position`, three numbers a copy, in
 * the batch's axes; `rotation`, three a copy, in degrees, turned as a row's `rotation` is;
 * `scale`, one a copy, or three, one an axis, 0 or more; and `tint`, three a copy, red, green and
 * blue in linear light, multiplying its colors. Each is a `Float32Array`, an output of a
 * `Space.compute` run or a field of a simulation's state read with `Space.sample`, of that size:
 * then the GPU writes it and places the copies from it at each shutter sample, with nothing built
 * a copy at a time in JavaScript or read back. A run whose outputs are named so can be given
 * whole. How many copies there are follows from the columns, which must agree. A computed
 * `position` or `scale` needs bounds in its `Space.compute` or `Space.simulation`, which Space
 * culls and fits shadows by.
 *
 * @category worlds
 */
export interface InstanceColumns {
  readonly position: Sized<3>
  readonly rotation?: Sized<3>
  readonly scale?: Sized<1> | Sized<3>
  readonly tint?: Sized<3>
}

const Column = Schema.Union([Schema.instanceOf(Float32Array), Schema.instanceOf(Computed)]).annotate({
  message: "give a Float32Array, or an output of a Space.compute run",
})
const decode = Schema.decodeUnknownResult(
  Schema.Struct({
    position: Column,
    rotation: Schema.optionalKey(Column),
    scale: Schema.optionalKey(Column),
    tint: Schema.optionalKey(Column),
  }),
  { onExcessProperty: "error" },
)

/** Whether `.placements` was given columns rather than rows. */
export const isColumns = (value: unknown) => Predicate.isObject(value) && !Array.isArray(value)

/** Copies given as columns, checked: how many, and what a frame reads of them without them. */
export interface Checked {
  readonly columns: {
    readonly positions: Float32Array | Computed
    readonly rotations?: Float32Array | Computed
    readonly scales?: Float32Array | Computed
    readonly tints?: Float32Array | Computed
  }
  readonly count: number
  /** Numbers a copy's scale takes: one for every axis, or three. */
  readonly scaleSize: 1 | 3
  /** The box of the copies' positions, in the batch's axes. */
  readonly low: Vec3
  readonly high: Vec3
  /** The largest scale on each axis: 1 without scales. */
  readonly scale: Vec3
  /** Whether the copies turn. */
  readonly turned: boolean
}

const lanes = [
  ["position", "three numbers a copy, x, y and z"],
  ["rotation", "three numbers a copy, degrees round x, y and z"],
  ["scale", "one number a copy, or three, one an axis"],
  ["tint", "three numbers a copy, red, green and blue in linear light"],
] as const

/** The first number of `values` that isn't valid, as an issue, or nothing. */
const invalid = (lane: string, values: Float32Array, valid: (value: number) => boolean, range: string) => {
  for (let i = 0; i < values.length; i++) {
    const value = values[i] ?? Number.NaN
    if (!valid(value)) return `${lane}[${i}] is ${value}: ${range}`
  }
  return undefined
}
const finite = (value: number) => Number.isFinite(value)
const positive = (value: number) => Number.isFinite(value) && value >= 0

/**
 * Checks copies given as columns: their count is the runs' and the arrays' (they must agree), the
 * box of their positions the arrays' own or the bounds their run declares, and so on for their
 * scales. Fails with what to change.
 */
export const check = (input: unknown): Result.Result<Checked, string> => {
  const decoded = decode(input)
  if (Result.isFailure(decoded)) {
    return Result.fail(
      `.placements takes rows, one an object a copy, or columns { position, rotation?, scale?, tint? }, one element a copy: ${decoded.failure.message}`,
    )
  }
  const given = decoded.success
  let count: number | undefined
  let scaleSize: 1 | 3 = 1
  const sizes = new Map<string, number>()
  for (const [lane, what] of lanes) {
    const column = given[lane]
    if (column === undefined || !isComputed(column)) continue
    if (column.issue !== undefined) return Result.fail(column.issue)
    const wanted = lane === "scale" ? [1, 3] : [3]
    if (!wanted.includes(column.size)) {
      return Result.fail(`${lane} takes ${what}, and ${column.label} gives ${column.size} numbers an element`)
    }
    sizes.set(lane, column.size)
    if (count !== undefined && column.count !== count) {
      return Result.fail(
        `${lane} has ${column.count} copies and the other columns ${count}: give every column the same count`,
      )
    }
    count = column.count
  }
  // An array's count is its length over its size: the positions' first, which fix a scale's size.
  const order = ["position", "rotation", "tint", "scale"] as const
  for (const lane of order) {
    const column = given[lane]
    if (column === undefined || isComputed(column)) continue
    const what = lanes.find(([name]) => name === lane)?.[1] ?? ""
    let size = 3
    if (lane === "scale") size = count !== undefined && column.length === count ? 1 : 3
    if (column.length % size !== 0) return Result.fail(`${lane} holds ${column.length} numbers: give ${what}`)
    const copies = column.length / size
    if (count !== undefined && copies !== count) {
      return Result.fail(
        `${lane} holds ${column.length} numbers for ${count} copies: give ${what}, the same count as the other columns`,
      )
    }
    sizes.set(lane, size)
    count = copies
  }
  const copies = count ?? 0
  if (copies > maxPoints) {
    return Result.fail(
      `A batch holds at most ${maxPoints} copies and this one has ${copies}: split it into several h.instances`,
    )
  }
  if (sizes.get("scale") === 3) scaleSize = 3
  const { position: positions, rotation: rotations, scale: scales, tint: tints } = given
  const issue =
    (isComputed(positions)
      ? undefined
      : invalid("position", positions, finite, "every coordinate must be a finite number")) ??
    (rotations === undefined || isComputed(rotations)
      ? undefined
      : invalid("rotation", rotations, finite, "every angle must be a finite number of degrees")) ??
    (scales === undefined || isComputed(scales)
      ? undefined
      : invalid(
          "scale",
          scales,
          positive,
          "a scale is 0 or more: to mirror the copies, mirror what they copy or the batch",
        )) ??
    (tints === undefined || isComputed(tints)
      ? undefined
      : invalid("tint", tints, positive, "a tint is linear light, 0 or more, where 1 keeps the color"))
  if (issue !== undefined) return Result.fail(issue)
  let low: Vec3 = [0, 0, 0]
  let high: Vec3 = [0, 0, 0]
  if (isComputed(positions)) {
    if (positions.bounds === undefined) {
      return Result.fail(
        `${positions.label} places the copies on the GPU: declare ${declared(positions)} so Space can cull the copies and fit their shadows`,
      )
    }
    low = [positions.bounds.low[0] ?? 0, positions.bounds.low[1] ?? 0, positions.bounds.low[2] ?? 0]
    high = [positions.bounds.high[0] ?? 0, positions.bounds.high[1] ?? 0, positions.bounds.high[2] ?? 0]
  } else if (copies > 0) {
    const l = [Infinity, Infinity, Infinity]
    const h = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < positions.length; i++) {
      const value = positions[i] ?? 0
      l[i % 3] = Math.min(l[i % 3] ?? Infinity, value)
      h[i % 3] = Math.max(h[i % 3] ?? -Infinity, value)
    }
    low = [l[0] ?? 0, l[1] ?? 0, l[2] ?? 0]
    high = [h[0] ?? 0, h[1] ?? 0, h[2] ?? 0]
  }
  let scale: Vec3 = [1, 1, 1]
  if (scales !== undefined && isComputed(scales)) {
    if (scales.bounds === undefined) {
      return Result.fail(
        `${scales.label} sizes the copies on the GPU: declare ${declared(scales)} so Space knows how far a copy reaches`,
      )
    }
    const { high: top } = scales.bounds
    const largest = (axis: number) => Math.max(0, top[scaleSize === 1 ? 0 : axis] ?? 0)
    scale = [largest(0), largest(1), largest(2)]
  } else if (scales !== undefined) {
    const top = [0, 0, 0]
    for (let i = 0; i < scales.length; i++) {
      const axis = scaleSize === 1 ? -1 : i % 3
      const value = scales[i] ?? 0
      for (const k of axis < 0 ? [0, 1, 2] : [axis]) top[k] = Math.max(top[k] ?? 0, value)
    }
    scale = [top[0] ?? 0, top[1] ?? 0, top[2] ?? 0]
  }
  // A static column is held as it is now, even if the film changes its array later.
  const held = (column: Float32Array | Computed) => (isComputed(column) ? column : snapshot(column))
  return Result.succeed({
    columns: {
      positions: held(positions),
      ...(rotations === undefined ? {} : { rotations: held(rotations) }),
      ...(scales === undefined ? {} : { scales: held(scales) }),
      ...(tints === undefined ? {} : { tints: held(tints) }),
    },
    count: copies,
    scaleSize,
    low,
    high,
    scale,
    turned: rotations !== undefined,
  })
}

/** What a frame reads of copies placed on the GPU to bound them. */
export interface Reach {
  readonly low: Vec3
  readonly high: Vec3
  readonly scale: Vec3
  readonly turned: boolean
}

/** A box: its lowest and highest corner. */
export interface Box {
  readonly low: Vec3
  readonly high: Vec3
}

/**
 * The box, in the batch's axes, that holds every copy of a part whose box in a copy's own axes
 * runs from `from` to `to`: wherever its positions put it, however its scales size it, and turned
 * any way when the copies turn.
 */
export const spread = ({ low, high, scale, turned }: Reach, from: Vec3, to: Vec3): Box => {
  if (turned) {
    // Turned any way, it stays within the sphere round the copy's origin through its farthest corner.
    const reach = Math.max(
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((bits) =>
        Math.hypot(
          (bits & 1 ? to[0] : from[0]) * scale[0],
          (bits & 2 ? to[1] : from[1]) * scale[1],
          (bits & 4 ? to[2] : from[2]) * scale[2],
        ),
      ),
    )
    return {
      low: [low[0] - reach, low[1] - reach, low[2] - reach],
      high: [high[0] + reach, high[1] + reach, high[2] + reach],
    }
  }
  // Sized by any scale from 0 up to its largest, a side runs between 0 and the largest times it.
  const side = (axis: 0 | 1 | 2) => {
    const s = scale[axis]
    return [Math.min(0, from[axis] * s, to[axis] * s), Math.max(0, from[axis] * s, to[axis] * s)] as const
  }
  const [x, y, z] = [side(0), side(1), side(2)]
  return { low: [low[0] + x[0], low[1] + y[0], low[2] + z[0]], high: [high[0] + x[1], high[1] + y[1], high[2] + z[1]] }
}
