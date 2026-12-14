import { Camera, SurfacePoint, type Vec3 } from "@corte/core/Space"
import { perspectiveNear } from "@corte/core/internal/space-engine"
import { content } from "@corte/core/internal/world"
import * as V from "@corte/runtime/Vector"
import * as Function from "effect/Function"
import * as Option from "effect/Option"
import * as Pipeable from "effect/Pipeable"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as View from "effect/ui/View"
import { type Grid, grid } from "../data.ts"
import * as M from "../engine/math.ts"
import type { Entry, Use } from "../vocabulary.ts"
import * as Copies from "./copies.ts"
import * as Geometry from "./geometry.ts"
import { DistanceFieldError, UnhittablePartError } from "./errors.ts"
import { type Copy, copiesOf, namesAt } from "./parts.ts"

export { DistanceFieldError, UnhittablePartError }

const Vector = Camera.fields.position

/**
 * A half line: from `origin`, toward `direction`, a direction of any length, in the coordinates the
 * parts it's asked of are given in. Only what lies between `near` and `far` along it is met, both
 * distances inclusive, in those units from `origin`: 0 and no end by default. A `near` below 0 reaches behind
 * the origin too. `Space.ray` makes the one a camera sees along.
 *
 * @category models
 */
export const Ray = Schema.Struct({
  origin: Vector,
  direction: Vector,
  // A ray reaches as far behind its origin and ahead of it as it likes: no end is Infinity.
  // @effect-diagnostics-next-line schemaNumber:off
  near: Schema.optionalKey(Schema.Number),
  // @effect-diagnostics-next-line schemaNumber:off
  far: Schema.optionalKey(Schema.Number),
})

/**
 * A ray, as {@link Ray} decodes it.
 *
 * @category models
 */
export type Ray = typeof Ray.Type

/**
 * Where a ray met a surface, or the point of a surface nearest a point.
 *
 * `point`, `normal` and `distance` are in the coordinates the parts were given in: the world's when
 * they're the world, or parts the world holds as they are, and otherwise those of the group they're
 * drawn in. `normal` is the way the surface faces there as the renderer lights it, from its mesh's
 * normals, one long; `faceNormal` the way its triangle faces, flat. `front` says whether the ray
 * came at the triangle's front, the side its points turn counterclockwise on, or for the nearest
 * point whether the point is on that side. Both sides of every triangle are met. `distance` is
 * along the ray from its origin, or to the point.
 *
 * `local` is the same point and normal in the coordinates of the part it's on, as it's drawn: hand
 * it to `Space.surfacePoint` with the part's placements to follow that point of the part as it
 * moves.
 *
 * Which part: `keys` are the keys of the elements round it and its own, outermost first, the
 * unkeyed left out; `rows` the row of each `h.instances` round it, outermost first; `surface` the
 * name of its mesh's surface there and `node` the model node it's in, when they have one;
 * `triangle` its triangle among the mesh's, as `Space.read` or the shape gives them; `uv` its
 * texture coordinates there, when the mesh has some.
 *
 * @category models
 */
export const Hit = Schema.Struct({
  distance: Schema.Finite,
  point: Vector,
  normal: Vector,
  faceNormal: Vector,
  front: Schema.Boolean,
  local: SurfacePoint,
  keys: Schema.Array(Schema.String),
  rows: Schema.Array(Schema.Int),
  surface: Schema.optionalKey(Schema.String),
  node: Schema.optionalKey(Schema.String),
  triangle: Schema.Int,
  uv: Schema.optionalKey(Schema.Tuple([Schema.Finite, Schema.Finite])),
})

/**
 * A hit, as {@link Hit} decodes it.
 *
 * @category models
 */
export type Hit = typeof Hit.Type

const TypeId = "~corte/Space/Hittable"

/**
 * Spatial parts placed as the renderer draws them at one moment, their triangles indexed, ready
 * for rays and nearest points. Make them with `Space.hittable`.
 *
 * @category models
 */
export interface Hittable extends Pipeable.Pipeable {
  readonly [TypeId]: typeof TypeId
}

class Held extends Pipeable.Class implements Hittable {
  readonly [TypeId] = TypeId
  readonly list: ReadonlyArray<Copy>
  readonly tree: Copies.Tree
  constructor(list: ReadonlyArray<Copy>) {
    super()
    this.list = list
    const boxes = new Float64Array(list.length * 6)
    list.forEach((copy, i) => {
      const { low, high } = copy.index
      const lo = [Infinity, Infinity, Infinity]
      const hi = [-Infinity, -Infinity, -Infinity]
      for (let bits = 0; bits < 8; bits++) {
        const corner = M.point(copy.matrix, [
          bits & 1 ? high[0] : low[0],
          bits & 2 ? high[1] : low[1],
          bits & 4 ? high[2] : low[2],
        ])
        for (let axis = 0; axis < 3; axis++) {
          lo[axis] = Math.min(lo[axis] ?? 0, corner[axis] ?? 0)
          hi[axis] = Math.max(hi[axis] ?? 0, corner[axis] ?? 0)
        }
      }
      boxes.set([...lo, ...hi], i * 6)
    })
    this.tree = Copies.build(boxes)
  }
  toJSON() {
    return { _id: "Hittable", copies: this.list.length }
  }
  override toString() {
    return `Hittable(${this.list.length} copies)`
  }
}

// Every hittable is made by `Space.hittable`, as a `Held`.
const isHittable = (value: Hittable): value is Held => "tree" in value

/**
 * Spatial parts, the parts a view draws, ready for rays and nearest points, placed as the renderer
 * places them: their groups, batches, anchors, slides, hinges and targets, a model's posed nodes
 * and a mesh's deformation included. The parts are where the world would put them as its own, so
 * what's met is in the world's coordinates when they're the world, or parts it holds as they are;
 * give the outermost group they're drawn in, or the whole world.
 *
 * A mesh's triangles are indexed once while the mesh lives, a shape's while it keeps its numbers,
 * and a mesh bent by a field while it keeps the field's numbers, so parts made hittable every frame
 * only place what's indexed.
 *
 * Copies a batch hides, with no opacity, and model nodes posed invisible aren't met; lights aren't
 * either. Flattening a part along one axis keeps the triangles that still have area. Holes a
 * picture's clear parts cut aren't seen: a ray meets the triangle.
 *
 * Fails with `UnhittablePartError` for what's drawn where a query can't follow: a model file not
 * read yet, a skinned model or a posed one with morph targets, a deformed model, a shader that
 * moves vertices or cuts holes, sprites, ribbons, points, solid text, a rigid body before its
 * simulation, solid operations in the tree, copies placed from columns a `Space.compute` writes, and a
 * `Space.view` call. `h.detail` is hit at its finest level, the part the coarser levels stand in for. A view has no error channel: unwrap it with
 * `Result.getOrThrow`, as `Space.nodePlacement`'s, or with `Effect.fromResult` in a timeline.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Option, Result } from "effect"
 *
 * const ground = (tilt: number) =>
 *   Space.tags.group.rotation([tilt, 0, 0]).children(
 *     Space.tags.box.key("deck").geometry({ width: 8, height: 0.2, depth: 8 }),
 *   )
 *
 * // Where a ball dropped at x = 1, z = -2 lands on the deck tilted 10 degrees.
 * export const landing = Space.hittable(ground(10)).pipe(
 *   Result.map(Space.hit({ origin: [1, 10, -2], direction: [0, -1, 0] })),
 *   Result.map(Option.map((hit) => hit.point)),
 * )
 * ```
 *
 * @category constructors
 */
export const hittable = (
  parts: Entry<Use, "node" | "world", unknown, boolean> | ReadonlyArray<Entry<Use, "node" | "world", unknown, boolean>>,
): Result.Result<Hittable, UnhittablePartError> => {
  const list = "length" in parts ? parts : [parts]
  return Result.map(
    copiesOf(list.map((part) => View.toNode(Predicate.hasProperty(part, content) ? part[content] : part))),
    (copies) => new Held(copies),
  )
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(v[0], v[1], v[2])
  return length > 0 ? [v[0] / length, v[1] / length, v[2] / length] : [0, 0, 0]
}
const turn = (k: M.Affine, v: Vec3): Vec3 => {
  const c = (i: number) => k[i] ?? 0
  return unit([
    c(0) * v[0] + c(1) * v[1] + c(2) * v[2],
    c(3) * v[0] + c(4) * v[1] + c(5) * v[2],
    c(6) * v[0] + c(7) * v[1] + c(8) * v[2],
  ])
}

// What a meeting with one copy says, in the world and in its part's own coordinates.
const describe = (copy: Copy, meeting: Geometry.Meeting, side: (face: Vec3, point: Vec3) => boolean): Hit => {
  const { mesh } = copy.index
  const t = meeting.triangle
  const vertex = (k: number) => mesh.triangles[t * 3 + k] ?? 0
  const [ia, ib, ic] = [vertex(0), vertex(1), vertex(2)]
  const at = (array: ArrayLike<number>, i: number, width: number, axis: number) => array[i * width + axis] ?? 0
  const a: Vec3 = [at(mesh.positions, ia, 3, 0), at(mesh.positions, ia, 3, 1), at(mesh.positions, ia, 3, 2)]
  const b: Vec3 = [at(mesh.positions, ib, 3, 0), at(mesh.positions, ib, 3, 1), at(mesh.positions, ib, 3, 2)]
  const c: Vec3 = [at(mesh.positions, ic, 3, 0), at(mesh.positions, ic, 3, 1), at(mesh.positions, ic, 3, 2)]
  const p = meeting.point
  // The point's weights on the triangle's corners.
  const v0 = V.subtract(b, a)
  const v1 = V.subtract(c, a)
  const v2 = V.subtract(p, a)
  const d00 = V.dot(v0, v0)
  const d01 = V.dot(v0, v1)
  const d11 = V.dot(v1, v1)
  const d20 = V.dot(v2, v0)
  const d21 = V.dot(v2, v1)
  const denominator = d00 * d11 - d01 * d01
  const wb = denominator === 0 ? 0 : (d11 * d20 - d01 * d21) / denominator
  const wc = denominator === 0 ? 0 : (d00 * d21 - d01 * d20) / denominator
  const wa = 1 - wb - wc
  const face = unit(V.cross(v0, v1))
  const normals = copy.normals ?? mesh.normals
  const blend = (array: ArrayLike<number>, width: number, axis: number) =>
    wa * at(array, ia, width, axis) + wb * at(array, ib, width, axis) + wc * at(array, ic, width, axis)
  const interpolated = unit([blend(normals, 3, 0), blend(normals, 3, 1), blend(normals, 3, 2)])
  const smooth = interpolated[0] === 0 && interpolated[1] === 0 && interpolated[2] === 0 ? face : interpolated
  const point = M.point(copy.matrix, p)
  // Winding follows the placed edges, even under a mirror. Only shading normals
  // use the renderer's sign correction in copy.turn.
  const faceNormal = unit(V.cross(M.direction(copy.matrix, v0), M.direction(copy.matrix, v1)))
  const triangle = copy.offset + t
  const names = namesAt(copy.whole)(triangle)
  const uvs = mesh.uvs
  return {
    distance: meeting.distance,
    point,
    normal: turn(copy.turn, smooth),
    faceNormal,
    front: side(faceNormal, point),
    local: { point: M.point(copy.own, p), normal: turn(copy.ownTurn, smooth) },
    keys: copy.keys,
    rows: copy.rows,
    ...names,
    triangle,
    ...(uvs === undefined || uvs.length === 0 ? {} : { uv: [blend(uvs, 2, 0), blend(uvs, 2, 1)] as const }),
  }
}

interface Cast {
  readonly origin: Vec3
  readonly direction: Vec3
  readonly near: number
  readonly far: number
  /** How far `origin` was moved back along the ray, to reach behind it. */
  readonly behind: number
}

// A ray made ready: one long, and started where its `near` is when that's behind its origin, at
// most as far back as the surfaces reach.
const ready = (surfaces: Held, ray: Ray): Cast | undefined => {
  // What the types refuse, a ray without its points, meets nothing here either.
  if (!Array.isArray(ray.origin) || !Array.isArray(ray.direction)) return undefined
  const direction = unit(ray.direction)
  if (!ray.origin.every(Number.isFinite) || (direction[0] === 0 && direction[1] === 0 && direction[2] === 0)) {
    return undefined
  }
  let near = ray.near ?? 0
  const far = ray.far ?? Infinity
  if (Number.isNaN(near) || Number.isNaN(far) || near > far) return undefined
  if (near >= 0) return { origin: ray.origin, direction, near, far, behind: 0 }
  const { tree } = surfaces
  if (tree.count === 0) return undefined
  let reach = 0
  for (let bits = 0; bits < 8; bits++) {
    const corner: Vec3 = [
      (bits & 1 ? tree.high[0] : tree.low[0]) ?? 0,
      (bits & 2 ? tree.high[1] : tree.low[1]) ?? 0,
      (bits & 4 ? tree.high[2] : tree.low[2]) ?? 0,
    ]
    reach = Math.min(reach, V.dot(V.subtract(corner, ray.origin), direction))
  }
  near = Math.max(near, reach - 1)
  const behind = -near
  return {
    origin: [
      ray.origin[0] - direction[0] * behind,
      ray.origin[1] - direction[1] * behind,
      ray.origin[2] - direction[2] * behind,
    ],
    direction,
    near: 0,
    far: far + behind,
    behind,
  }
}

const first = (surfaces: Held, ray: Ray): Option.Option<Hit> => {
  const cast = ready(surfaces, ray)
  if (cast === undefined) return Option.none()
  let best: { copy: Copy; meeting: Geometry.Meeting } | undefined
  Copies.alongRay(surfaces.tree, cast.origin, cast.direction, cast.far, (which, limit) => {
    const copy = surfaces.list[which]
    if (copy === undefined) return limit
    const [meeting] = Geometry.cast(
      copy.index,
      copy.matrix,
      copy.inverse,
      cast.origin,
      cast.direction,
      cast.near,
      limit,
      false,
    )
    if (meeting === undefined || meeting.distance > limit) return limit
    if (best !== undefined && meeting.distance === limit) return limit
    best = { copy, meeting }
    return meeting.distance
  })
  if (best === undefined) return Option.none()
  const { copy, meeting } = best
  return Option.some(
    describe(copy, { ...meeting, distance: meeting.distance - cast.behind }, (face) => V.dot(face, cast.direction) < 0),
  )
}

const all = (surfaces: Held, ray: Ray): ReadonlyArray<Hit> => {
  const cast = ready(surfaces, ray)
  if (cast === undefined) return []
  const found: Array<{ which: number; copy: Copy; meeting: Geometry.Meeting }> = []
  Copies.alongRay(surfaces.tree, cast.origin, cast.direction, cast.far, (which, limit) => {
    const copy = surfaces.list[which]
    if (copy === undefined) return limit
    for (const meeting of Geometry.cast(
      copy.index,
      copy.matrix,
      copy.inverse,
      cast.origin,
      cast.direction,
      cast.near,
      limit,
      true,
    )) {
      found.push({ which, copy, meeting })
    }
    return limit
  })
  // Nearest first; at one distance, in the order the parts were given, then by triangle.
  found.sort(
    (x, y) => x.meeting.distance - y.meeting.distance || x.which - y.which || x.meeting.triangle - y.meeting.triangle,
  )
  return found.map(({ copy, meeting }) =>
    describe(copy, { ...meeting, distance: meeting.distance - cast.behind }, (face) => V.dot(face, cast.direction) < 0),
  )
}

/**
 * The first surface a ray meets, nearest its origin, or nothing when it meets none between its
 * `near` and `far`, or its direction has no length.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Option, Result } from "effect"
 *
 * const shelf = Space.tags.box.key("shelf").position([0, 1, 0]).geometry({ width: 2, height: 0.1, depth: 1 })
 * export const top = Result.map(Space.hittable(shelf), (parts) =>
 *   Space.hit(parts, { origin: [0, 5, 0], direction: [0, -1, 0] }).pipe(Option.map((hit) => hit.point)),
 * )
 * ```
 *
 * @category projection
 */
export const hit: {
  (ray: Ray): (hittable: Hittable) => Option.Option<Hit>
  (hittable: Hittable, ray: Ray): Option.Option<Hit>
} = Function.dual(2, (hittable: Hittable, ray: Ray): Option.Option<Hit> =>
  isHittable(hittable) ? first(hittable, ray) : Option.none(),
)

/**
 * Every surface a ray meets between its `near` and `far`, nearest first: each wall it passes
 * through, both sides of each. At one distance, they come in the order the parts were given.
 *
 * @category projection
 */
export const hits: {
  (ray: Ray): (hittable: Hittable) => ReadonlyArray<Hit>
  (hittable: Hittable, ray: Ray): ReadonlyArray<Hit>
} = Function.dual(2, (hittable: Hittable, ray: Ray): ReadonlyArray<Hit> =>
  isHittable(hittable) ? all(hittable, ray) : [],
)

/**
 * The point of the parts nearest a point, measured in the coordinates they were given in, so a part its
 * groups squash is measured as it's drawn: nothing when they hold no triangles, or none comes
 * nearer than `within`. Its `distance` is to the point, and `front` says whether the point is on
 * the front of the triangle it's nearest.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Option, Result } from "effect"
 *
 * const post = Space.tags.cylinder.geometry({ radius: 0.2, height: 3 })
 * // How far a fly at [1, 1, 0] is from the post, and which way to push it out.
 * export const gap = Result.map(Space.hittable(post), Space.nearest([1, 1, 0])).pipe(
 *   Result.map(Option.map((hit) => ({ distance: hit.distance, away: hit.normal }))),
 * )
 * ```
 *
 * @category projection
 */
export const nearest: {
  (point: Vec3, options?: { readonly within?: number }): (hittable: Hittable) => Option.Option<Hit>
  (hittable: Hittable, point: Vec3, options?: { readonly within?: number }): Option.Option<Hit>
} = Function.dual(
  (args) => Predicate.hasProperty(args[0], TypeId),
  (hittable: Hittable, point: Vec3, options?: { readonly within?: number }): Option.Option<Hit> => {
    if (!isHittable(hittable) || !point.every(Number.isFinite)) return Option.none()
    const within = options?.within ?? Infinity
    if (!(within > 0)) return Option.none()
    let best: { copy: Copy; meeting: Geometry.Meeting } | undefined
    Copies.nearPoint(hittable.tree, point, within, (which, limit) => {
      const copy = hittable.list[which]
      if (copy === undefined) return limit
      const meeting = Geometry.nearest(copy.index, copy.matrix, copy.inverse, copy.even, point, limit)
      if (meeting === undefined) return limit
      best = { copy, meeting }
      return meeting.distance
    })
    if (best === undefined) return Option.none()
    const { copy, meeting } = best
    return Option.some(describe(copy, meeting, (face, at) => V.dot(face, V.subtract(point, at)) >= 0))
  },
)

// The way a copy's triangle faces in the world, flat: its front is the side its points turn
// counterclockwise on.
const faceOf = (copy: Copy, t: number): Vec3 => {
  const { mesh } = copy.index
  const corner = (k: number): Vec3 => {
    const i = (mesh.triangles[t * 3 + k] ?? 0) * 3
    return [mesh.positions[i] ?? 0, mesh.positions[i + 1] ?? 0, mesh.positions[i + 2] ?? 0]
  }
  const a = corner(0)
  return unit(
    V.cross(M.direction(copy.matrix, V.subtract(corner(1), a)), M.direction(copy.matrix, V.subtract(corner(2), a))),
  )
}

/** How far a point is from a surface, below 0 on its back, and the way out of it there. */
interface Signed {
  readonly distance: number
  readonly way: Vec3
}

// A point measured to one copy's surface.
const signedTo = (copy: Copy, meeting: Geometry.Meeting, point: Vec3): Signed => {
  const at = M.point(copy.matrix, meeting.point)
  const face = faceOf(copy, meeting.triangle)
  const off = V.subtract(point, at)
  const front = V.dot(face, off) >= 0
  const length = Math.hypot(off[0], off[1], off[2])
  // Away from the surface outside, toward it inside: either way, the way out.
  const way = length > 1e-9 ? scale(off, (front ? 1 : -1) / length) : face
  return { distance: front ? meeting.distance : -meeting.distance, way }
}

// The signed distance to the parts taken whole, as the nearest of their own: outside, to the
// nearest surface; inside one or more, the deepest. Only copies whose box holds the point can hold
// it, so only they are measured past the nearest surface.
const signedAt = (held: Held, point: Vec3): Signed | undefined => {
  let best: { copy: Copy; meeting: Geometry.Meeting } | undefined
  Copies.nearPoint(held.tree, point, Infinity, (which, limit) => {
    const copy = held.list[which]
    if (copy === undefined) return limit
    const meeting = Geometry.nearest(copy.index, copy.matrix, copy.inverse, copy.even, point, limit)
    if (meeting === undefined) return limit
    best = { copy, meeting }
    return meeting.distance
  })
  if (best === undefined) return undefined
  const nearestCopy = best.copy
  let found = signedTo(nearestCopy, best.meeting, point)
  Copies.nearPoint(held.tree, point, Number.MIN_VALUE, (which, limit) => {
    const copy = held.list[which]
    if (copy === undefined || copy === nearestCopy) return limit
    const meeting = Geometry.nearest(copy.index, copy.matrix, copy.inverse, copy.even, point, Infinity)
    if (meeting === undefined) return limit
    const own = signedTo(copy, meeting, point)
    if (own.distance < found.distance) found = own
    return limit
  })
  return found
}

/**
 * How finely `Space.distanceField` measures: `cell`, the side of a cell, in the units the parts
 * are given in, and `margin`, how far past the parts the grid reaches on every side: three cells
 * by default, and one at least, so a read past the grid is outside the parts.
 *
 * @category models
 */
export interface DistanceFieldOptions {
  readonly cell: number
  readonly margin?: number | undefined
}

// The most cells a grid of distances holds: 16 bytes each, 128 MiB in all, what a GPU binds.
const mostCells = 2 ** 23

const measure = (hittable: Hittable, options: DistanceFieldOptions): Result.Result<Grid<3, 4>, DistanceFieldError> => {
  const { cell } = options
  const margin = options.margin ?? 3 * cell
  const refused = (issue: string) => Result.fail(new DistanceFieldError({ issue }))
  if (!(Number.isFinite(cell) && cell > 0)) {
    return refused(`cell is ${cell}: give the side of a cell, a finite length above 0`)
  }
  if (!(Number.isFinite(margin) && margin >= cell)) {
    return refused(`margin is ${margin}: give at least one cell, ${cell}, so a read past the grid is outside the parts`)
  }
  if (!isHittable(hittable) || hittable.tree.count === 0) {
    return refused("the parts hold no triangles to measure from")
  }
  const { tree } = hittable
  // The parts' box grown by the margin, in whole cells, centered on the parts.
  const span = (axis: 0 | 1 | 2) => {
    const from = tree.low[axis] ?? 0
    const to = tree.high[axis] ?? 0
    // A box a whole number of cells long, give or take rounding, takes that number.
    const cells = Math.max(1, Math.ceil((to - from + 2 * margin) / cell - 1e-6))
    const low = (from + to) / 2 - (cells * cell) / 2
    return { cells, low, high: low + cells * cell }
  }
  const [sx, sy, sz] = [span(0), span(1), span(2)]
  const cells = [sx.cells, sy.cells, sz.cells] as const
  const low: Vec3 = [sx.low, sy.low, sz.low]
  const high: Vec3 = [sx.high, sy.high, sz.high]
  const count = sx.cells * sy.cells * sz.cells
  if (count > mostCells) {
    return refused(
      `a cell of ${cell} makes ${cells.join(" × ")} cells over the parts, more than ${mostCells}: give a larger cell`,
    )
  }
  const values = new Float32Array(count * 4)
  let k = 0
  for (let z = 0; z < sz.cells; z++) {
    for (let y = 0; y < sy.cells; y++) {
      for (let x = 0; x < sx.cells; x++) {
        const point: Vec3 = [sx.low + (x + 0.5) * cell, sy.low + (y + 0.5) * cell, sz.low + (z + 0.5) * cell]
        const found = signedAt(hittable, point)
        if (found !== undefined) values.set([...found.way, found.distance], k)
        k += 4
      }
    }
  }
  return Result.succeed(grid(values, { cells, low, high, size: 4 }))
}

/**
 * A signed distance field of the parts: how far each point round them is from their surface, and
 * which way is out, as a grid a GPU program reads. Each cell holds the way out (x, y, z, one long)
 * and the distance to the nearest surface (w), below 0 inside. `${field.sample}(p)` reads it
 * anywhere, blended between cells, and a simulation or compute pushes what's inside back out along
 * it. Give it to a `Space.input.grid` of 3 dimensions and size 4, with the default `"clamp"` edge:
 * past the grid, a read holds its edge, outside the parts.
 *
 * The grid covers the parts' box and `margin` more on every side, in cubes `cell` on a side, in
 * the coordinates the parts were given in. Measure a part that moves standing still, and read the
 * field where it is at each step: `(params.toPart * vec4f(p, 1.0)).xyz` with `toPart` the
 * `Space.matrix([], { in: [placement] })` of that step, turning the way out back with the part's
 * own `Space.matrix([placement])`. Inside is behind a surface, the side its triangles turn
 * clockwise on, as `Space.nearest`'s `front` says, so a closed part has an inside and a plane its
 * underside. Parts that overlap join as distance fields join solids, each point measured to the
 * part it's deepest in: inside where any is, and outside to the nearest surface, so the surface a
 * drop meets is the whole's; deep inside two at once, the distance falls short of the whole's. What
 * is thinner than a cell may not show: give a cell smaller than the thinnest part a drop should
 * meet.
 *
 * Fails with `DistanceFieldError` for a cell or a margin below one cell, more than 2²³ cells, or
 * parts with no triangles.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Result, Schema } from "effect"
 *
 * const crate = Space.tags.box.geometry({ width: 2, height: 1, depth: 1 }).position([0, 0.5, 0])
 * export const field = Space.hittable(crate).pipe(Result.flatMap(Space.distanceField({ cell: 0.1 })))
 *
 * const crateField = Space.input.grid("crate", { dimensions: 3, size: 4 })
 * // Drops that fall on the crate stay on its surface and slide off it.
 * export const Drops = Space.simulation("Drops", {
 *   params: Schema.Struct({ seed: Schema.Finite }),
 *   state: { position: { size: 3, bounds: { low: [-2, 0, -1.2], high: [2, 4, 1.2] } }, velocity: { size: 3 } },
 *   init: Space.wgsl`
 *     let s = u32(params.seed);
 *     output.position = vec3f(random(input.index, s) * 4.0 - 2.0, 4.0, random(input.index, s + 1u) * 2.4 - 1.2);
 *     output.velocity = vec3f(0.0);`,
 *   update: Space.wgsl`
 *     var v = state.velocity + vec3f(0.0, -9.8, 0.0) * input.seconds;
 *     var p = state.position + v * input.seconds;
 *     let out = ${crateField.sample}(p);
 *     if (out.w < 0.0) {
 *       let n = normalize(out.xyz);
 *       p -= n * out.w;
 *       v -= n * min(dot(v, n), 0.0);
 *     }
 *     output.position = p;
 *     output.velocity = v;`,
 * })
 * ```
 *
 * @category constructors
 */
export const distanceField: {
  (options: DistanceFieldOptions): (hittable: Hittable) => Result.Result<Grid<3, 4>, DistanceFieldError>
  (hittable: Hittable, options: DistanceFieldOptions): Result.Result<Grid<3, 4>, DistanceFieldError>
} = Function.dual(2, measure)

/**
 * The ray from a camera through a point of the box the world is drawn in, as `Space.project`
 * takes the box: what the camera sees at that point lies along it, between its clipping planes.
 * From the camera's position for a perspective camera; for an orthographic one, from where the
 * point is on the camera's plane, straight ahead. `Space.project` of a point the ray meets gives
 * the box's point back.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * const camera: Space.Camera = { position: [0, 2, 8], projection: { kind: "perspective", fov: 40 } }
 * // What the camera sees at the middle of a 1920 by 1080 picture.
 * export const middle = Space.ray(camera, { x: 0, y: 0, width: 1920, height: 1080 }, { x: 960, y: 540 })
 * ```
 *
 * @category projection
 */
export const ray = (
  camera: Camera,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  at: { readonly x: number; readonly y: number },
): Ray => {
  const view = M.viewOf(camera, box.width / box.height)
  const across = (at.x - box.x - box.width / 2) / (view.scale * box.height)
  const down = -(at.y - box.y - box.height / 2) / (view.scale * box.height)
  const { near, far } = camera.projection
  if (view.perspective) {
    const direction = unit(add(view.forward, add(scale(view.right, across), scale(view.up, down))))
    // The clipping planes are depths straight ahead: farther along a ray that leans.
    const lean = 1 / V.dot(direction, view.forward)
    return {
      origin: view.eye,
      direction,
      near: (near ?? perspectiveNear) * lean,
      ...(far === undefined ? {} : { far: far * lean }),
    }
  }
  return {
    origin: add(view.eye, add(scale(view.right, across), scale(view.up, down))),
    direction: view.forward,
    near: near ?? -Infinity,
    ...(far === undefined ? {} : { far }),
  }
}
