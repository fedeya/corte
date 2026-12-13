import type * as Schema from "effect/Schema"
import type * as Result from "effect/Result"
import type { Bounds, Grid, Point, UV, Call, Perspective, Resolution } from "../deform.ts"
import type { Mesh, Vec3 } from "../space.ts"

/**
 * A rectangular mesh whose vertices follow a deformation grid in row order.
 * Construct one with `Space.plane`. A copy with edited buffers is a plain mesh.
 *
 * @category meshes
 */
export class Plane implements Mesh {
  readonly #grid: Resolution
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly triangles: Uint32Array
  readonly uvs: Float32Array
  readonly doubleSided = true

  constructor(mesh: Mesh & { readonly uvs: Float32Array }, resolution: Resolution) {
    this.#grid = resolution
    this.positions = mesh.positions
    this.normals = mesh.normals
    this.triangles = mesh.triangles
    this.uvs = mesh.uvs
  }

  /** The resolution to use with `Deform.grid`. */
  get grid(): Resolution {
    return this.#grid
  }

  static is(mesh: Mesh): mesh is Plane {
    return #grid in mesh
  }
}

export const definition = Symbol.for("corte/Deform/definition")
export interface Registered {
  readonly name: string
  readonly [definition]: Definition
  readonly with: (input: never) => Call
}
export interface Definition<N extends string = string> {
  readonly name: N
  readonly encode: (input: unknown) => Result.Result<Schema.Json, Schema.SchemaError>
  readonly bind: (data: unknown) => Result.Result<(p: Vec3, b: Bounds) => Vec3, Schema.SchemaError>
}

export const interpolate = (g: typeof Grid.Encoded, { u, v }: UV): Point => {
  const i = Math.max(0, Math.min(g.columns - 1, Math.floor(u * g.columns)))
  const j = Math.max(0, Math.min(g.rows - 1, Math.floor(v * g.rows)))
  const a = j * (g.columns + 1) + i
  const s = u * g.columns - i,
    t = v * g.rows - j
  const p = g.points[s + t <= 1 ? a : a + g.columns + 2],
    q = g.points[a + 1],
    r = g.points[a + g.columns + 1]
  if (!p || !q || !r) throw new RangeError("Missing grid vertex")
  const mix = (axis: keyof Point) =>
    p[axis] * Math.abs(1 - s - t) + q[axis] * Math.min(s, 1 - t) + r[axis] * Math.min(t, 1 - s)
  return { across: mix("across"), down: mix("down"), depth: mix("depth") }
}

// Cardinal cubic interpolation through the controls. Extending each end by
// its own secant keeps a straight edge straight even at the first and last cell.
const cubic = (a: number | undefined, b: number, c: number, d: number | undefined, t: number) => {
  if (t === 0) return b
  if (t === 1) return c
  const l = a === undefined ? c - b : (c - a) / 2
  const r = d === undefined ? c - b : (d - b) / 2
  return b + t * (l + t * (3 * (c - b) - 2 * l - r + t * (l + r - 2 * (c - b))))
}

export const curved = (grid: Grid, { u, v }: UV): Point => {
  const x = u * grid.columns,
    y = v * grid.rows
  const i = Math.min(Math.floor(x), grid.columns - 1),
    j = Math.min(Math.floor(y), grid.rows - 1)
  const axis = (key: keyof Point) => {
    const row = (k: number) => {
      const offset = k * (grid.columns + 1) + i
      const b = grid.points[offset],
        c = grid.points[offset + 1]
      if (!b || !c) throw new RangeError("Missing control point")
      return cubic(
        i === 0 ? undefined : grid.points[offset - 1]?.[key],
        b[key],
        c[key],
        i + 1 === grid.columns ? undefined : grid.points[offset + 2]?.[key],
        x - i,
      )
    }
    return cubic(
      j === 0 ? undefined : row(j - 1),
      row(j),
      row(j + 1),
      j + 1 === grid.rows ? undefined : row(j + 2),
      y - j,
    )
  }
  return { across: axis("across"), down: axis("down"), depth: axis("depth") }
}

// Solve the unit square's projective map once. Positive denominators at
// all four vertices keep the vanishing line outside the sheet.
export const projection = ({
  topLeft: a,
  topRight: b,
  bottomLeft: c,
  bottomRight: d,
}: typeof Perspective.Encoded): readonly [number, number, number, number, number, number, number, number] => {
  const bx = b.across - d.across,
    by = b.down - d.down,
    cx = c.across - d.across,
    cy = c.down - d.down
  const sx = a.across - b.across - c.across + d.across,
    sy = a.down - b.down - c.down + d.down
  const det = bx * cy - by * cx
  const g = (sx * cy - sy * cx) / det,
    h = (bx * sy - by * sx) / det
  return [
    b.across * (1 + g) - a.across,
    c.across * (1 + h) - a.across,
    a.across,
    b.down * (1 + g) - a.down,
    c.down * (1 + h) - a.down,
    a.down,
    g,
    h,
  ] as const
}
export type Projection = ReturnType<typeof projection>
export const project = ([a, b, c, d, e, f, g, h]: Projection, { u, v }: UV): Point => {
  const weight = 1 + g * u + h * v
  return { across: (a * u + b * v + c) / weight, down: (d * u + e * v + f) / weight, depth: 0 }
}
export const validProjection = (corners: typeof Perspective.Encoded): boolean => {
  const matrix = projection(corners)
  const [a, b, c, d, e, f, g, h] = matrix
  return (
    matrix.every((n) => Number.isFinite(Math.fround(n))) &&
    Math.min(1 + Math.fround(g), 1 + Math.fround(h), 1 + Math.fround(g) + Math.fround(h)) > 0 &&
    (a - c * g) * (e - f * h) !== (b - c * h) * (d - f * g)
  )
}
