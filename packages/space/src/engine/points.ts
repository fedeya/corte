import type { Mesh, Vec3 } from "@corte/core/Space"
import { maxPoints } from "@corte/core/internal/space-engine"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type { Shot } from "../world.ts"
import { Computed, isComputed, type Size, snapshot } from "../computed.ts"

/** A cloud's packed data, shared by all copies of the cloud in a shot. */
export interface PointBuffer {
  readonly data: Float32Array
}
export type Buffers = ReadonlyMap<string, PointBuffer>
export type CaptureShot = (shot: Shot, buffers: Buffers) => Shot

/** How many points one instance row draws. A cloud takes one row per this many points. */
export const pointsPerRow = 8192
/** Floats a point takes on the GPU: position and diameter factor, then linear color and opacity. */
export const pointFloats = 8

const Floats = Schema.instanceOf(Float32Array)
const Column = Schema.Union([Floats, Schema.instanceOf(Computed)]).annotate({
  message: "give a Float32Array, or an output of a Space.compute run",
})
const Diameter = Schema.Finite.check(
  Schema.isGreaterThan(0, { message: "give a diameter above 0, in local units, or leave it out for 1" }),
)
const arrays = {
  positions: Column,
  colors: Schema.optionalKey(Column),
  opacities: Schema.optionalKey(Column),
  shape: Schema.optionalKey(Schema.Literals(["circle", "square"])),
}

/** What `h.points.geometry` decodes: arrays or computed columns, with one diameter or one a point. */
export const PointsInput = Schema.Union([
  Schema.Struct({ ...arrays, diameter: Schema.optionalKey(Diameter), diameters: Schema.optionalKey(Schema.Never) }),
  Schema.Struct({ ...arrays, diameters: Column, diameter: Schema.optionalKey(Schema.Never) }),
])

type Sized<N extends Size> = Float32Array | Computed<N>
/**
 * What `h.points.geometry` takes: `positions` three a point, in local units; `colors` three a
 * point, red, green and blue in linear light; `opacities` one a point, from 0 to 1; and
 * `diameter`, every point's width in local units, 1 by default, or `diameters`, one a point.
 * Each array is a `Float32Array` or an output of a `Space.compute` run of that size.
 */
export type PointsGeometry = {
  readonly positions: Sized<3>
  readonly colors?: Sized<3>
  readonly opacities?: Sized<1>
  readonly shape?: "circle" | "square"
} & (
  | { readonly diameter?: number; readonly diameters?: never }
  | { readonly diameters: Sized<1>; readonly diameter?: never }
)

/** A cloud ready for the GPU, with what a frame reads of it without the buffer. */
export interface Cloud {
  readonly buffer: PointBuffer
  readonly count: number
  readonly low: Vec3
  readonly high: Vec3
  /** The narrowest and widest per-point diameter factor: 1 and 1 without `diameters`. */
  readonly narrowest: number
  readonly widest: number
  /** Whether it has colors of its own, and whether any point's opacity is below 1. */
  readonly colored: boolean
  readonly faded: boolean
}

type Arrays = {
  readonly positions: Float32Array
  readonly colors?: Float32Array | undefined
  readonly opacities?: Float32Array | undefined
  readonly diameters?: Float32Array
}

// A view runs every frame. Arrays a film keeps between frames are interleaved once and checked
// against what was read before at each call, so a cloud holds what its arrays held when it was
// made, even when a film edits one in place.
type Rest = { readonly [K in Exclude<keyof Arrays, "positions">]-?: Arrays[K] | undefined }
// Keep only the most recent combination. A long-lived position array must not
// retain every color or opacity sample a film has ever supplied.
const made = new WeakMap<Float32Array, { readonly rest: Rest; readonly cloud: Cloud }>()

/** Whether a value is a `Float32Array`, as a cloud's arrays must be. */
export const isFloats = Schema.is(Floats)

const same = ({ positions, colors, diameters, opacities }: Arrays, { buffer: { data }, count }: Cloud) => {
  if (
    positions.length !== count * 3 ||
    (colors !== undefined && colors.length !== count * 3) ||
    (diameters !== undefined && diameters.length !== count) ||
    (opacities !== undefined && opacities.length !== count)
  ) {
    return false
  }
  for (let i = 0; i < count; i++) {
    const at = i * pointFloats
    for (let axis = 0; axis < 3; axis++) {
      if (data[at + axis] !== Math.fround(positions[i * 3 + axis] ?? Number.NaN)) return false
      if (colors !== undefined && data[at + 4 + axis] !== Math.fround(colors[i * 3 + axis] ?? Number.NaN)) return false
    }
    if (diameters !== undefined && data[at + 3] !== Math.fround(diameters[i] ?? Number.NaN)) return false
    if (opacities !== undefined && data[at + 7] !== Math.fround(opacities[i] ?? Number.NaN)) return false
  }
  return true
}

const check = (
  name: string,
  values: Float32Array | undefined,
  count: number,
  per: number,
  what: string,
  valid: (value: number) => boolean,
  range: string,
): string | undefined => {
  if (values === undefined) return undefined
  if (values.length !== count * per) {
    return `${name} holds ${values.length} numbers for ${count} points: give ${what}`
  }
  for (let i = 0; i < values.length; i++) {
    const value = values[i] ?? Number.NaN
    if (!valid(value)) return `${name}[${i}] is ${value}: ${range}`
  }
  return undefined
}

/**
 * Checks a film's arrays and interleaves them as the GPU reads them, eight floats a point. Fails
 * with what to change: an array of the wrong length, or a number out of range.
 */
export const cloud = (given: Arrays): Result.Result<Cloud, string> => {
  const { positions, colors, diameters, opacities } = given
  const known = made.get(positions)
  if (
    known !== undefined &&
    known.rest.colors === colors &&
    known.rest.diameters === diameters &&
    known.rest.opacities === opacities &&
    same(given, known.cloud)
  ) {
    return Result.succeed(known.cloud)
  }
  if (positions.length % 3 !== 0) {
    return Result.fail(`positions holds ${positions.length} numbers: give three a point, x, y and z`)
  }
  const count = positions.length / 3
  if (count > maxPoints) {
    return Result.fail(
      `A cloud holds at most ${maxPoints} points and this one has ${count}: split it into several h.points`,
    )
  }
  const issue =
    check(
      "positions",
      positions,
      count,
      3,
      "three a point, x, y and z",
      Number.isFinite,
      "every coordinate must be a finite number",
    ) ??
    check(
      "colors",
      colors,
      count,
      3,
      "three a point, red, green and blue in linear light, or leave colors out for white",
      (value) => Number.isFinite(value) && value >= 0,
      "a color is linear light, 0 or more, where 1 is the material's own color",
    ) ??
    check(
      "diameters",
      diameters,
      count,
      1,
      "one diameter a point, or one diameter for all of them",
      (value) => Number.isFinite(value) && value >= 0,
      "a diameter is a finite number, 0 or more",
    ) ??
    check(
      "opacities",
      opacities,
      count,
      1,
      "one opacity a point, from 0 to 1",
      (value) => value >= 0 && value <= 1,
      "an opacity goes from 0, clear, to 1, whole",
    )
  if (issue !== undefined) return Result.fail(issue)
  const data = new Float32Array(count * pointFloats)
  const low: [number, number, number] = [Infinity, Infinity, Infinity]
  const high: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  let [narrowest, widest] = diameters === undefined || count === 0 ? [1, 1] : [Infinity, 0]
  let faded = false
  for (let i = 0; i < count; i++) {
    const at = i * pointFloats
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[i * 3 + axis] ?? 0
      data[at + axis] = value
      low[axis] = Math.min(low[axis] ?? Infinity, value)
      high[axis] = Math.max(high[axis] ?? -Infinity, value)
      data[at + 4 + axis] = colors?.[i * 3 + axis] ?? 1
    }
    const diameter = diameters?.[i] ?? 1
    const opacity = opacities?.[i] ?? 1
    narrowest = Math.min(narrowest, diameter)
    widest = Math.max(widest, diameter)
    faded ||= opacity < 1
    data[at + 3] = diameter
    data[at + 7] = opacity
  }
  const result: Cloud = {
    buffer: { data },
    count,
    low: count === 0 ? [0, 0, 0] : low,
    high: count === 0 ? [0, 0, 0] : high,
    narrowest,
    widest,
    colored: colors !== undefined,
    faded,
  }
  const rest: Rest = { colors, diameters, opacities }
  made.set(positions, { rest, cloud: result })
  return Result.succeed(result)
}

/**
 * The quads one row of a cloud draws, each a unit card its vertex shader moves to its point and
 * faces at the camera. A vertex's original index, `index / 4`, says which point of the row it is.
 */
export const template = (): Mesh => {
  const vertices = pointsPerRow * 4
  const positions = new Float32Array(vertices * 3)
  const normals = new Float32Array(vertices * 3)
  const uvs = new Float32Array(vertices * 2)
  const tangents = new Float32Array(vertices * 4)
  const triangles = new Uint32Array(pointsPerRow * 6)
  const corners = [
    [-0.5, -0.5, 0, 1],
    [0.5, -0.5, 1, 1],
    [-0.5, 0.5, 0, 0],
    [0.5, 0.5, 1, 0],
  ] as const
  for (let quad = 0; quad < pointsPerRow; quad++) {
    for (const [corner, [x, y, u, v]] of corners.entries()) {
      const vertex = quad * 4 + corner
      positions.set([x, y, 0], vertex * 3)
      normals.set([0, 0, 1], vertex * 3)
      uvs.set([u, v], vertex * 2)
      tangents.set([1, 0, 0, 1], vertex * 4)
    }
    const first = quad * 4
    triangles.set([first, first + 1, first + 2, first + 2, first + 1, first + 3], quad * 6)
  }
  return { positions, normals, uvs, tangents, triangles }
}

/** A cloud's columns where any is computed on the GPU: the GPU packs its points every sample. */
export interface Columns {
  readonly positions: Float32Array | Computed
  readonly colors?: Float32Array | Computed
  readonly diameters?: Float32Array | Computed
  readonly opacities?: Float32Array | Computed
}

/** A cloud packed on the GPU, with what a frame reads of it without its points. */
export interface Packed extends Omit<Cloud, "buffer"> {
  readonly columns: Columns
}

const lanes = [
  ["positions", 3, "three a point, x, y and z"],
  ["colors", 3, "three a point, red, green and blue in linear light"],
  ["diameters", 1, "one diameter a point"],
  ["opacities", 1, "one opacity a point, from 0 to 1"],
] as const

/**
 * A cloud with one or more computed columns. Its count is the runs' and the arrays' (they must
 * agree), its box its positions' bounds, and the narrowest and widest diameter its diameters'
 * bounds: each computed one that places or sizes a point must declare bounds.
 */
export const packed = (given: Columns): Result.Result<Packed, string> => {
  let count: number | undefined
  for (const [lane, size, what] of lanes) {
    const column = given[lane]
    if (column === undefined) continue
    if (isComputed(column)) {
      if (column.issue !== undefined) return Result.fail(column.issue)
      if (column.size !== size) {
        return Result.fail(`${lane} takes ${what}, and ${column.label} gives ${column.size} numbers an element`)
      }
    } else if (column.length % size !== 0) {
      return Result.fail(`${lane} holds ${column.length} numbers: give ${what}`)
    }
    const points = isComputed(column) ? column.count : column.length / size
    if (count !== undefined && points !== count) {
      return Result.fail(
        `${lane} has ${points} points and the cloud's other columns ${count}: give every column the same count`,
      )
    }
    count = points
  }
  const points = count ?? 0
  if (points > maxPoints) {
    return Result.fail(
      `A cloud holds at most ${maxPoints} points and this one has ${points}: split it into several h.points`,
    )
  }
  const { positions, colors, diameters, opacities } = given
  const issue =
    (isComputed(positions)
      ? undefined
      : check(
          "positions",
          positions,
          points,
          3,
          "three a point, x, y and z",
          Number.isFinite,
          "every coordinate must be a finite number",
        )) ??
    (colors === undefined || isComputed(colors)
      ? undefined
      : check(
          "colors",
          colors,
          points,
          3,
          "three a point, red, green and blue in linear light, or leave colors out for white",
          (value) => Number.isFinite(value) && value >= 0,
          "a color is linear light, 0 or more, where 1 is the material's own color",
        )) ??
    (diameters === undefined || isComputed(diameters)
      ? undefined
      : check(
          "diameters",
          diameters,
          points,
          1,
          "one diameter a point, or one diameter for all of them",
          (value) => Number.isFinite(value) && value >= 0,
          "a diameter is a finite number, 0 or more",
        )) ??
    (opacities === undefined || isComputed(opacities)
      ? undefined
      : check(
          "opacities",
          opacities,
          points,
          1,
          "one opacity a point, from 0 to 1",
          (value) => value >= 0 && value <= 1,
          "an opacity goes from 0, clear, to 1, whole",
        ))
  if (issue !== undefined) return Result.fail(issue)
  let low: Vec3 = [Infinity, Infinity, Infinity]
  let high: Vec3 = [-Infinity, -Infinity, -Infinity]
  if (!isComputed(positions)) {
    const [l, h] = [
      [Infinity, Infinity, Infinity],
      [-Infinity, -Infinity, -Infinity],
    ]
    for (let i = 0; i < positions.length; i++) {
      const value = positions[i] ?? 0
      l[i % 3] = Math.min(l[i % 3] ?? Infinity, value)
      h[i % 3] = Math.max(h[i % 3] ?? -Infinity, value)
    }
    low = [l[0] ?? 0, l[1] ?? 0, l[2] ?? 0]
    high = [h[0] ?? 0, h[1] ?? 0, h[2] ?? 0]
  }
  let [narrowest, widest] = [1, 1]
  if (diameters !== undefined && !isComputed(diameters) && points > 0) {
    ;[narrowest, widest] = [Infinity, 0]
    for (const value of diameters) {
      narrowest = Math.min(narrowest, value)
      widest = Math.max(widest, value)
    }
  }
  let faded = opacities !== undefined && !isComputed(opacities) && opacities.some((value) => value < 1)
  if (isComputed(positions)) {
    if (positions.bounds === undefined) {
      return Result.fail(
        `${positions.label} places the points on the GPU: declare outputs.${positions.output}.bounds in its Space.compute, so Space can cull the cloud and sort it`,
      )
    }
    low = [positions.bounds.low[0] ?? 0, positions.bounds.low[1] ?? 0, positions.bounds.low[2] ?? 0]
    high = [positions.bounds.high[0] ?? 0, positions.bounds.high[1] ?? 0, positions.bounds.high[2] ?? 0]
  }
  if (isComputed(diameters)) {
    if (diameters.bounds === undefined) {
      return Result.fail(
        `${diameters.label} sizes the points on the GPU: declare outputs.${diameters.output}.bounds in its Space.compute, so Space knows how far a card reaches`,
      )
    }
    narrowest = Math.max(0, diameters.bounds.low[0] ?? 0)
    widest = Math.max(0, diameters.bounds.high[0] ?? 0)
  }
  if (isComputed(opacities)) faded = opacities.bounds === undefined || (opacities.bounds.low[0] ?? 0) < 1
  // A static column is held as it is now, even if the film changes its array later.
  const held = (column: Float32Array | Computed | undefined) =>
    column === undefined || isComputed(column) ? column : snapshot(column)
  const columns: Columns = {
    positions: held(positions) ?? positions,
    ...(colors === undefined ? {} : { colors: held(colors) ?? colors }),
    ...(diameters === undefined ? {} : { diameters: held(diameters) ?? diameters }),
    ...(opacities === undefined ? {} : { opacities: held(opacities) ?? opacities }),
  }
  return Result.succeed({
    columns,
    count: points,
    low: points === 0 ? [0, 0, 0] : low,
    high: points === 0 ? [0, 0, 0] : high,
    narrowest,
    widest,
    colored: colors !== undefined,
    faded,
  })
}
