import * as M from "./math.ts"
import { isPlane, definition, type Registered } from "@corte/core/internal/space-engine"
import * as Result from "effect/Result"
import type { Mesh } from "@corte/core/Space"
import type { Thing } from "../world.ts"
import type { Grid, Bounds } from "@corte/core/Deform"
import { cross, dot, subtract, unit, type Vec } from "@corte/runtime/Vector"

const times = ([x, y, z]: Vec, n: number): Vec => [x * n, y * n, z * n]
const plus = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const finite = (value: number) => Number.isFinite(Math.fround(value))

// Sample at the fitted rest position. Only displacements and directions need
// to travel back into local coordinates, even when the rest pose collapses an axis.
export const restOf = (
  mesh: Mesh,
  placed = mesh.scene?.skin === undefined ? undefined : mesh.scene.fit,
  modelBounds?: Bounds,
  axes = placed ?? M.identity,
) => {
  const { positions } = mesh
  const at = (i: number): Vec => [positions[3 * i] ?? 0, positions[3 * i + 1] ?? 0, positions[3 * i + 2] ?? 0]
  const fit = (p: Vec) => (placed === undefined ? p : M.point(placed, p))
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length / 3; i++) {
    const p = fit(at(i))
    for (let k = 0; k < 3; k++) {
      low[k] = Math.min(low[k] ?? 0, p[k] ?? 0)
      high[k] = Math.max(high[k] ?? 0, p[k] ?? 0)
    }
  }
  const axis = (k: number) => {
    const lo = low[k] ?? 0,
      hi = high[k] ?? 0
    return { lo, hi, length: hi - lo }
  }
  const bounds = modelBounds ?? { x: axis(0), y: axis(1), z: axis(2) }
  const column = (i: number): Vec => [axes[i] ?? 0, axes[i + 4] ?? 0, axes[i + 8] ?? 0]
  const x = column(0),
    y = column(1),
    z = column(2)
  const a = cross(y, z),
    b = cross(z, x),
    c = cross(x, y)
  const determinant = dot(x, a)
  const bind = (v: Vec): Vec => (axes === M.identity ? v : times([dot(v, a), dot(v, b), dot(v, c)], 1 / determinant))
  const extent = Math.max(bounds.x.length, bounds.y.length, bounds.z.length)
  const step = extent === 0 ? 1e-5 : (extent * 1e-5) / Math.max(Math.hypot(...x), Math.hypot(...y), Math.hypot(...z))
  return { bounds, at, fit, bind, step, x: times(x, step), y: times(y, step), z: times(z, step) }
}

type Rest = ReturnType<typeof restOf>
interface Sample {
  readonly position: Vec
  readonly x: Vec
  readonly y: Vec
  readonly z: Vec
}
const continuous =
  ({ bounds, at, fit, bind, step, x, y, z }: Rest, field: (point: Vec, bounds: Bounds) => Vec) =>
  (index: number): Sample => {
    const p = at(index)
    const center = fit(p)
    const moved = field(center, bounds)
    const position = center === p ? moved : plus(p, bind(subtract(moved, center)))
    const diff = (delta: Vec) =>
      times(bind(subtract(field(plus(center, delta), bounds), field(subtract(center, delta), bounds))), 0.5 / step)
    return { position, x: diff(x), y: diff(y), z: diff(z) }
  }

const discrete = ({ bounds }: Rest, { columns, rows, points }: Grid) => {
  const w = bounds.x.length,
    h = bounds.y.length
  const at = (index: number): Vec => {
    const p = points[index]
    if (p === undefined) throw new RangeError("Missing plane vertex")
    return [(p.across - 0.5) * w, (0.5 - p.down) * h, p.depth * h]
  }
  return (index: number): Sample => {
    const i = index % (columns + 1),
      j = Math.floor(index / (columns + 1))
    const l = i > 0 ? 1 : 0,
      r = i < columns ? 1 : 0,
      t = j > 0 ? 1 : 0,
      b = j < rows ? 1 : 0
    const x = times(subtract(at(index + r), at(index - l)), columns / (w * (l + r)))
    const y = times(subtract(at(index - t * (columns + 1)), at(index + b * (columns + 1))), rows / (h * (t + b)))
    return { position: at(index), x, y, z: unit(cross(x, y)) }
  }
}

// Every surface points back to the same rest vertices, even when generating
// tangents split a corner. Joint and deformation records share the same
// exposure lifetime in the GPU palette. See skin.wgsl for their layout.
export const deform = (
  mesh: Mesh,
  rest: Rest,
  fields: ReadonlyArray<Registered>,
  value: NonNullable<Thing["deformation"]>,
  palette: Array<number> | undefined,
  skin: number,
  fail: (reason: string) => never,
  positions?: Float32Array,
) => {
  const base = (palette?.length ?? 0) / 16
  if (base + mesh.positions.length / 3 > 2 ** 21) {
    return fail(
      "The exposure exceeds 128 MiB of joints and moved vertices. Reduce the mesh resolution or share placements.",
    )
  }
  let sample: (index: number) => Sample
  if ("points" in value) {
    if (
      !isPlane(mesh) ||
      mesh.grid.columns !== value.columns ||
      mesh.grid.rows !== value.rows ||
      value.points.length * 3 !== mesh.positions.length
    ) {
      return fail("Give Space.plane the same grid resolution as the deformation")
    }
    sample = discrete(rest, value)
  } else {
    const field = fields.find((f) => f.name === value.name)
    if (field === undefined) return fail("No field called " + value.name + " belongs to this world")
    const bound = field[definition].bind(value.params)
    if (Result.isFailure(bound)) return fail(value.name + ": " + bound.failure.message)
    // The field sees the morphed point in the same fitted coordinates and
    // reference bounds as the original. Bones then carry the result.
    const at = (i: number): Vec => [positions?.[3 * i] ?? 0, positions?.[3 * i + 1] ?? 0, positions?.[3 * i + 2] ?? 0]
    sample = continuous(positions === undefined ? rest : { ...rest, at }, bound.success)
  }
  const moved = new Float32Array(mesh.positions.length)
  for (let i = 0; i < moved.length / 3; i++) {
    const { x, y, z, position } = sample(i)
    const volume = dot(x, cross(y, z))
    if (
      !position.every(finite) ||
      !x.every(finite) ||
      !y.every(finite) ||
      !z.every(finite) ||
      !finite(volume) ||
      !(Math.fround(volume) > 0)
    ) {
      return fail(
        "Non-finite, collapsed or inverted deformation at vertex " +
          i +
          ". Supply a smooth orientation-preserving field or an unfolded grid.",
      )
    }
    palette?.push(...x, 0, ...y, 0, ...z, 0, ...position, skin)
    moved.set(position, 3 * i)
  }
  return { positions: moved, base: -2 - base }
}
