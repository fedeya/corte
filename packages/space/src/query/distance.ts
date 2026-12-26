import type { Mesh, Vec3 } from "@corte/core/Space"
import * as Data from "@corte/core/internal/shader"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as M from "../engine/math.ts"
import { combine } from "../meshes.ts"
import { solidError, solidPieces } from "../solids.ts"
import * as Geometry from "./geometry.ts"
import { type Copy, keysOf } from "./parts.ts"
import { placedCopies } from "./query.ts"

/**
 * A signed distance grid couldn't be sampled at the requested spacing.
 * @category errors
 */
export class DistanceFieldError extends Schema.TaggedError<DistanceFieldError>("corte/Space/DistanceFieldError")(
  "DistanceFieldError",
  {
    reason: Schema.TaggedUnion({
      Empty: {},
      Spacing: {},
      Size: { cells: Schema.Array(Schema.Finite) },
      Underresolved: { triangle: Schema.Natural, suggestedCellSize: Schema.Finite, keys: Schema.Array(Schema.String) },
    }),
    message: Schema.String,
  },
) {}

const problem = (reason: DistanceFieldError["reason"], message: string) =>
  new DistanceFieldError({ reason, message: "Space.distanceField: " + message })

export class Baked extends Data.Grid<3, 1> {
  readonly #samples: Float32Array
  static samples(field: Baked) {
    return field.#samples
  }
  declare readonly at: "corners"
  declare readonly cells: Vec3
  declare readonly low: Vec3
  declare readonly high: Vec3
  readonly cellSize: number
  readonly margin: number
  constructor(values: Float32Array, cells: Vec3, low: Vec3, high: Vec3, cellSize: number, margin: number) {
    super(3, 1, "corners", { values, cells, low, high }, undefined)
    this.cellSize = cellSize
    this.margin = margin
    this.#samples = values
    Object.freeze(cells)
    Object.freeze(low)
    Object.freeze(high)
    // Expose the usual grid interface without letting a caller change the signed samples.
    Object.defineProperty(this, "values", { get: () => values.slice() })
    Object.freeze(this)
  }
}

/**
 * A scalar `Space.grid` signed in the solid's coordinates. Each axis includes both ends of
 * its interval, `cellSize` apart. Reading `values` gives a copy, x fastest.
 *
 * @also sdf
 * @category models
 */
export type DistanceField = Baked

export const BakedField = Schema.instanceOf(Baked)
const isBaked = Schema.is(BakedField)
export const gridSamples = <C>(grid: Data.Grid<1 | 2 | 3, Data.Size, C>) =>
  isBaked(grid) ? Baked.samples(grid) : grid.values

// Flatten the exact triangles a query would see. Mirroring reverses their winding.
const placed = ({ matrix, index }: Copy): Mesh => {
  const { positions, triangles, normals } = index.mesh
  const points = new Float32Array(positions.length)
  for (let i = 0; i < points.length; i += 3) {
    points.set(M.point(matrix, [positions[i] ?? 0, positions[i + 1] ?? 0, positions[i + 2] ?? 0]), i)
  }
  const faces = M.normalsOf(matrix).mirrored
    ? triangles.map((_, i) => triangles[i + (i % 3 === 0 ? 1 : i % 3 === 1 ? -1 : 0)] ?? 0)
    : triangles
  return { positions: points, normals, triangles: faces }
}

const corner = (mesh: Mesh, index: number): Vec3 => {
  const at = (mesh.triangles[index] ?? 0) * 3
  return [mesh.positions[at] ?? 0, mesh.positions[at + 1] ?? 0, mesh.positions[at + 2] ?? 0]
}

// Scan along z. Use the same arithmetic on both sides of a shared edge and give
// exact ties to only one direction. A ray through a fan of triangles then crosses
// once, while a silhouette touched from outside changes parity twice or not at all.
const edge = (a: Vec3, b: Vec3) => {
  const forward = a[1] < b[1] || (a[1] === b[1] && a[0] < b[0])
  const [x, y] = forward ? a : b
  const [endX, endY] = forward ? b : a
  const dx = endX - x
  const dy = endY - y
  return (u: number, v: number) => {
    const value = dx * (v - y) - dy * (u - x)
    const side = value === 0 ? 0 : value
    return forward ? side : -side
  }
}

const crossed = (n: number) => n > 0 || Object.is(n, 0)

const crossings = (mesh: Mesh, low: Vec3, [nx, ny, nz]: Vec3, step: number) => {
  const flags = new Uint8Array(nx * ny * nz)
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    const a = corner(mesh, i)
    const b = corner(mesh, i + 1)
    const c = corner(mesh, i + 2)
    const ab = edge(a, b)
    const bc = edge(b, c)
    const ca = edge(c, a)
    const area = ab(c[0], c[1])
    if (area === 0) continue
    const sign = Math.sign(area)
    const x0 = Math.ceil((Math.min(a[0], b[0], c[0]) - low[0]) / step)
    const x1 = Math.floor((Math.max(a[0], b[0], c[0]) - low[0]) / step)
    const y0 = Math.ceil((Math.min(a[1], b[1], c[1]) - low[1]) / step)
    const y1 = Math.floor((Math.max(a[1], b[1], c[1]) - low[1]) / step)
    for (let y = y0; y <= y1; y++) {
      const v = low[1] + y * step
      for (let x = x0; x <= x1; x++) {
        const u = low[0] + x * step
        const s = sign * bc(u, v)
        const t = sign * ca(u, v)
        const w = sign * ab(u, v)
        if (!crossed(s) || !crossed(t) || !crossed(w)) continue
        const z = (a[2] * s + b[2] * t + c[2] * w) / (s + t + w)
        const at = x + nx * (y + ny * Math.ceil((z - low[2]) / step))
        flags[at] = 1 - (flags[at] ?? 0)
      }
    }
  }
  return flags
}

// At the center of each face, check for samples on both sides. Otherwise a thin
// wall or a small, separate solid could disappear even if most of the grid is full.
const unresolved = (mesh: Mesh, field: DistanceField) => {
  const [nx, ny] = field.cells
  const values = Baked.samples(field)
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    const a = corner(mesh, i)
    const b = corner(mesh, i + 1)
    const c = corner(mesh, i + 2)
    const cell = (k: 0 | 1 | 2) => Math.round(((a[k] + b[k] + c[k]) / 3 - field.low[k]) / field.cellSize)
    const at = cell(0) + nx * (cell(1) + ny * cell(2))
    let inside = false
    let outside = false
    for (let z = -1; z <= 1; z++) {
      for (let y = -1; y <= 1; y++) {
        for (let x = -1; x <= 1; x++) {
          const d = values[at + x + nx * (y + ny * z)] ?? 0
          inside ||= d < -field.cellSize * 1e-6
          outside ||= d > field.cellSize * 1e-6
        }
      }
    }
    if (!inside || !outside) return i / 3
  }
  return undefined
}

/**
 * Bake the signed distance to the union of closed, placed parts at one moment.
 * Negative in solid material, positive outside and in cavities. A hollow cup needs
 * inner and outer walls joined at its rim. Pass the same parts as `Space.hittable`.
 * `cellSize` is the spacing in those coordinates. The exterior `margin` is in the
 * same units, rounded up to whole cells, with at least two cells on every side.
 * Halving the spacing takes about eight times the memory. Each grid must fit
 * below 128 MiB. Read it as a scalar grid or move it in a simulation.
 * The solid kernel loads asynchronously. Prepare the field before film time
 * starts with `Film.provide` and `Layer.effect`, as in the Rain example.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Effect } from "effect"
 *
 * export const field = Effect.gen(function* () {
 *   const post = Space.tags.cylinder.geometry({ radius: 0.2, height: 1 })
 *   return yield* Space.distanceField(post, { cellSize: 0.02 })
 * })
 * ```
 *
 * @also sdf, mesh to volume
 * @category constructors
 */
export const distanceField = Effect.fn("Space.distanceField")(function* (
  parts: Parameters<typeof placedCopies>[0],
  { cellSize, margin = 0 }: { readonly cellSize: number; readonly margin?: number },
) {
  if (!Number.isFinite(Math.fround(cellSize)) || Math.fround(cellSize) <= 0) {
    return yield* problem({ _tag: "Spacing" }, "give cellSize a finite, positive spacing in the parts' coordinates")
  }
  if (!Number.isFinite(Math.fround(margin)) || margin < 0) {
    return yield* problem({ _tag: "Spacing" }, "give margin a finite, non-negative distance")
  }
  const padding = Math.max(2, Math.ceil(margin / cellSize))
  const copies = yield* Effect.fromResult(placedCopies(parts))
  if (!copies.length) return yield* problem({ _tag: "Empty" }, "give at least one visible closed solid")
  const pieces = yield* solidPieces({ operation: "union", operands: copies.map((_, i) => i) }, copies.map(placed)).pipe(
    Effect.mapError((issue) =>
      solidError(issue, (i) => `Space.distanceField part ${i} ${keysOf(copies[i]?.path ?? []).join("/")}`),
    ),
  )
  const mesh = combine(pieces.map((mesh) => ({ mesh })))
  if (!mesh.triangles.length) {
    return yield* problem({ _tag: "Empty" }, "the parts enclose no volume, give a closed solid")
  }
  const index = Geometry.indexOnce(mesh)
  const axes = (f: (axis: 0 | 1 | 2) => number): Vec3 => [f(0), f(1), f(2)]
  const low = axes((k) => index.low[k] - padding * cellSize)
  const cells = axes((k) => Math.ceil((index.high[k] - index.low[k]) / cellSize) + 1 + 2 * padding)
  const high = axes((k) => low[k] + (cells[k] - 1) * cellSize)
  const [nx, ny, nz] = cells
  const count = nx * ny * nz
  if (count * 4 >= 128 * 1024 * 1024) {
    return yield* problem(
      { _tag: "Size", cells },
      `[${cells.join(", ")}] takes ${count * 4} bytes. Increase cellSize for a grid below 128 MiB`,
    )
  }
  if (low.some((n, k) => Math.fround(n) === Math.fround(n + cellSize) || !Number.isFinite(Math.fround(high[k] ?? 0)))) {
    return yield* problem(
      { _tag: "Spacing" },
      "cellSize is too small or the box too large for GPU coordinates. Bake nearer the origin",
    )
  }
  const flags = crossings(mesh, low, cells, cellSize)
  const values = new Float32Array(count)
  const row = new Uint8Array(nx * ny)
  for (let z = 0; z < nz; z++) {
    if (z % 8 === 0) yield* Effect.yieldNow
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const xy = x + nx * y
        const at = xy + z * nx * ny
        row[xy] = (row[xy] ?? 0) ^ (flags[at] ?? 0)
        const p: Vec3 = [low[0] + x * cellSize, low[1] + y * cellSize, low[2] + z * cellSize]
        const hit = Geometry.nearest(index, M.identity, M.identity, 1, p, Infinity)
        if (!hit) return yield* problem({ _tag: "Empty" }, "no nearest face found, check the mesh coordinates")
        values[at] = row[xy] ? -hit.distance : hit.distance
      }
    }
  }
  const field = new Baked(values, cells, low, high, cellSize, padding * cellSize)
  const face = unresolved(mesh, field)
  if (face !== undefined) {
    let offset = 0
    const part = pieces.findIndex((piece) => {
      offset += piece.triangles.length / 3
      return face < offset
    })
    const keys = keysOf(copies[part]?.path ?? [])
    return yield* problem(
      { _tag: "Underresolved", triangle: face, suggestedCellSize: cellSize / 2, keys },
      `triangle ${face} of the union (${keys.join("/") || "part " + part}) has no samples on both sides. Reduce cellSize below ${cellSize}`,
    )
  }
  return field
})
