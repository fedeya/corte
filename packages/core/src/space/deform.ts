import { Plane } from "@corte/shapes/Grid"
import * as Result from "effect/Result"
import type { Mesh, Thing } from "../space.ts"
import type { Grid, Bounds } from "../deform.ts"
import { definition, type Registered } from "../scene/deformation.ts"
import { cross, dot, subtract, unit, point, type Vec } from "./math.ts"

const times = ([x, y, z]: Vec, n: number): Vec => [x * n, y * n, z * n]
const finite = (value: number) => Number.isFinite(Math.fround(value))

// Mesh files with a skin keep fit separate until after the pose. Evaluate the
// field in fitted units and take the new position back into bind coordinates.
export const restOf = (
  mesh: Mesh,
  placed = mesh.scene?.skin === undefined ? undefined : mesh.scene.fit,
  modelBounds?: Bounds,
) => {
  const { positions } = mesh
  const at = (i: number): Vec => [positions[3 * i] ?? 0, positions[3 * i + 1] ?? 0, positions[3 * i + 2] ?? 0]
  const fit = (p: Vec) => (placed === undefined ? p : point(placed, p))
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
  if (placed === undefined) {
    return {
      bounds,
      at,
      fit,
      bind: (p: Vec) => p,
      step: Math.max(bounds.x.length, bounds.y.length, bounds.z.length) * 1e-5,
    }
  }
  const column = (i: number): Vec => [placed[i] ?? 0, placed[i + 4] ?? 0, placed[i + 8] ?? 0]
  const x = column(0),
    y = column(1),
    z = column(2),
    origin = column(3)
  const a = cross(y, z),
    b = cross(z, x),
    c = cross(x, y)
  const determinant = dot(x, a)
  const bind = (p: Vec): Vec => {
    const q = subtract(p, origin)
    return times([dot(q, a), dot(q, b), dot(q, c)], 1 / determinant)
  }
  const step =
    (Math.max(bounds.x.length, bounds.y.length, bounds.z.length) * 1e-5) /
    Math.max(Math.hypot(...x), Math.hypot(...y), Math.hypot(...z))
  return { bounds, at, fit, bind, step }
}

type Rest = ReturnType<typeof restOf>
interface Sample {
  readonly position: Vec
  readonly x: Vec
  readonly y: Vec
  readonly z: Vec
}
const continuous = ({ bounds, at, fit, bind, step }: Rest, field: (point: Vec, bounds: Bounds) => Vec) => {
  const map = (p: Vec) => bind(field(fit(p), bounds))
  return (index: number): Sample => {
    const p = at(index)
    const diff = (a: number, b: number, c: number) =>
      times(subtract(map([p[0] + a, p[1] + b, p[2] + c]), map([p[0] - a, p[1] - b, p[2] - c])), 0.5 / step)
    return { position: map(p), x: diff(step, 0, 0), y: diff(0, step, 0), z: diff(0, 0, step) }
  }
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
  palette: Array<number>,
  skin: number,
  fail: (reason: string) => never,
) => {
  const base = palette.length / 16
  if (base + mesh.positions.length / 3 > 2 ** 21) {
    return fail(
      "The exposure exceeds 128 MiB of joints and moved vertices. Reduce the mesh resolution or share placements.",
    )
  }
  let sample: (index: number) => Sample
  if ("points" in value) {
    if (
      !Plane.is(mesh) ||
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
    sample = continuous(rest, bound.success)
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
    palette.push(...x, 0, ...y, 0, ...z, 0, ...position, skin)
    moved.set(position, 3 * i)
  }
  return { positions: moved, base: -2 - base }
}
