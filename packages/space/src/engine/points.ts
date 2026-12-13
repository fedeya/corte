import type { Mesh, Vec3 } from "@corte/core/Space"
import { maxPoints, type PointBuffer } from "@corte/core/internal/space-engine"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"

/** How many points one instance row draws. A cloud takes one row per this many points. */
export const pointsPerRow = 8192
/** Floats a point takes on the GPU: position and diameter factor, then linear color and opacity. */
export const pointFloats = 8

const Floats = Schema.instanceOf(Float32Array)
const Diameter = Schema.Finite.check(
  Schema.isGreaterThan(0, { message: "give a diameter above 0, in local units, or leave it out for 1" }),
)
const arrays = {
  positions: Floats,
  colors: Schema.optionalKey(Floats),
  opacities: Schema.optionalKey(Floats),
  shape: Schema.optionalKey(Schema.Literals(["circle", "square"])),
}

/**
 * What `h.points.geometry` takes: `positions` three a point, in local units; `colors` three a
 * point, red, green and blue in linear light; `opacities` one a point, from 0 to 1; and
 * `diameter`, every point's width in local units, 1 by default, or `diameters`, one a point.
 */
export const PointsGeometry = Schema.Union([
  Schema.Struct({ ...arrays, diameter: Schema.optionalKey(Diameter), diameters: Schema.optionalKey(Schema.Never) }),
  Schema.Struct({ ...arrays, diameters: Floats, diameter: Schema.optionalKey(Schema.Never) }),
])
export type PointsGeometry = typeof PointsGeometry.Type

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

type Arrays = Pick<PointsGeometry, "positions" | "colors" | "opacities"> & { readonly diameters?: Float32Array }

// A view runs every frame. Arrays a film keeps between frames are interleaved once and checked
// against what was read before at each call, so a cloud holds what its arrays held when it was
// made, even when a film edits one in place.
type Rest = { readonly [K in Exclude<keyof Arrays, "positions">]-?: Arrays[K] | undefined }
const made = new WeakMap<Float32Array, Array<{ readonly rest: Rest; readonly cloud: Cloud }>>()

/** Whether a value is a `Float32Array`, as a cloud's arrays must be. */
export const isFloats = Schema.is(Floats)

const same = ({ positions, colors, diameters, opacities }: Arrays, { buffer: { data }, count }: Cloud) => {
  if (positions.length !== count * 3) return false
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
  const entries = made.get(positions) ?? []
  const known = entries.find(
    ({ rest }) => rest.colors === colors && rest.diameters === diameters && rest.opacities === opacities,
  )
  if (known !== undefined && same(given, known.cloud)) return Result.succeed(known.cloud)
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
  // An entry never holds its own key, which would keep a frame's arrays for longer.
  const rest: Rest = { colors, diameters, opacities }
  made.set(positions, [...entries.filter((entry) => entry !== known), { rest, cloud: result }])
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

/**
 * The clouds a source's frames name, by key, the most recently named last. A frame names its
 * clouds as its world is made and reads them as it's drawn, so the ones it named stay: the newest
 * 64 always, and older ones while all of them take less than a gibibyte.
 */
export const registry = () => {
  const held = new Map<string, PointBuffer>()
  let bytes = 0
  const budget = 1024 * 1024 * 1024
  const touch = (key: string, buffer: PointBuffer) => {
    held.delete(key)
    held.set(key, buffer)
  }
  return {
    keep: (key: string, buffer: PointBuffer) => {
      const before = held.get(key)
      if (before !== undefined) return touch(key, before)
      held.set(key, buffer)
      bytes += buffer.data.byteLength
      for (const [old, value] of held) {
        if (bytes <= budget || held.size <= 64) break
        held.delete(old)
        bytes -= value.data.byteLength
      }
    },
    get: (key: string): PointBuffer | undefined => {
      const buffer = held.get(key)
      if (buffer !== undefined) touch(key, buffer)
      return buffer
    },
  }
}
