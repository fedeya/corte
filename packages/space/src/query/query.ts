import type { Camera, SurfacePoint, Vec3 } from "@corte/core/Space"
import { perspectiveNear } from "@corte/core/internal/space-engine"
import { content } from "@corte/core/internal/world"
import * as V from "@corte/runtime/Vector"
import * as Function from "effect/Function"
import * as Option from "effect/Option"
import { type Pipeable, pipeArguments } from "effect/Pipeable"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as View from "effect/ui/View"
import * as M from "../engine/math.ts"
import type { Entry, Use } from "../vocabulary.ts"
import * as Copies from "./copies.ts"
import * as Geometry from "./geometry.ts"
import { type Copy, copiesOf, namesAt, UnhittablePartError } from "./parts.ts"

export { UnhittablePartError }

/**
 * A half line through the world: from `origin`, toward `direction`, a direction of any length.
 * Only what lies between `near` and `far` along it is met, both distances in the world's units
 * from `origin`: 0 and no end by default. A `near` below 0 reaches behind the origin too.
 *
 * @category queries
 */
export interface Ray {
  readonly origin: Vec3
  readonly direction: Vec3
  readonly near?: number
  readonly far?: number
}

/**
 * Where a ray met a surface, or the point of a surface nearest a point.
 *
 * `point` and `normal` are in the world. `normal` is the way the surface faces there as the
 * renderer lights it, from its mesh's normals, one long; `faceNormal` the way its triangle faces,
 * flat. `front` says whether the ray came at the triangle's front, the side its points turn
 * counterclockwise on, or for the nearest point whether the point is on that side. Both sides of
 * every triangle are met.
 *
 * `local` is the same point and normal in the coordinates of the part it's on, the thing as it's
 * drawn: hand it to `Space.surfacePoint` with the part's placements to follow that point of the part
 * as it moves. `distance` is along the ray from its origin, or to the point.
 *
 * Which part: `keys` are the keys of the elements round it and its own, outermost first, the
 * unkeyed left out; `copies` the row of each `h.instances` round it, outermost first; `surface` the
 * name of its mesh's surface there and `node` the model node it's in, when they have one;
 * `triangle` its triangle among the mesh's, as `Space.read` or the shape gives them; `uv` its
 * texture coordinates there, when the mesh has some.
 *
 * @category queries
 */
export interface Hit {
  readonly distance: number
  readonly point: Vec3
  readonly normal: Vec3
  readonly faceNormal: Vec3
  readonly front: boolean
  readonly local: SurfacePoint
  readonly keys: ReadonlyArray<string>
  readonly copies: ReadonlyArray<number>
  readonly surface?: string
  readonly node?: string
  readonly triangle: number
  readonly uv?: readonly [number, number]
}

const TypeId = "~corte/Space/Surfaces"

/**
 * The surfaces of some spatial parts, placed as the renderer draws them at one moment, ready for
 * rays and nearest points. Make them with `Space.surfaces`.
 *
 * @category queries
 */
export interface Surfaces extends Pipeable {
  readonly [TypeId]: typeof TypeId
  /** How many mesh copies they hold. */
  readonly copies: number
}

class Held implements Surfaces {
  readonly [TypeId] = TypeId
  readonly list: ReadonlyArray<Copy>
  readonly tree: Copies.Tree
  constructor(list: ReadonlyArray<Copy>) {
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
  get copies() {
    return this.list.length
  }
  pipe() {
    return pipeArguments(this, arguments)
  }
}

const isSurfaces = (value: unknown): value is Held => Predicate.hasProperty(value, TypeId)

type Part = Entry<Use, "node" | "world", unknown, boolean>

/**
 * The surfaces of spatial parts, the parts a view draws, placed as the renderer places them: their
 * groups, batches, anchors, slides, hinges and targets, a model's posed nodes and a mesh's
 * deformation included. The parts are where the world would put them as its own: give the
 * outermost group they're drawn in, or the whole world.
 *
 * A mesh's triangles are indexed once while the mesh lives, and a shape's while it keeps its
 * numbers, so surfaces made every frame only place what's indexed. A deformed mesh is indexed
 * again each time it's given.
 *
 * Copies a batch hides, with no opacity, and model nodes posed invisible aren't met; lights aren't
 * either. Holes a picture's clear parts cut aren't seen: a ray meets the triangle.
 *
 * Fails with `UnhittablePartError` for what's drawn where a query can't follow: a model file not
 * read yet, a skinned model or a posed one with morph targets, a deformed model, a shader that
 * moves vertices or cuts holes, sprites, ribbons, points, solid text, a rigid body before its
 * simulation, and a `Space.view` call.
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
 * export const landing = Space.surfaces(ground(10)).pipe(
 *   Result.map(Space.hit({ origin: [1, 10, -2], direction: [0, -1, 0] })),
 *   Result.map(Option.map((hit) => hit.point)),
 * )
 * ```
 *
 * @category queries
 */
export const surfaces = (parts: Part | ReadonlyArray<Part>): Result.Result<Surfaces, UnhittablePartError> => {
  const list = Array.isArray(parts) ? parts : [parts as Part]
  return Result.map(
    copiesOf(list.map((part) => View.toNode(part[content]))),
    (copies) => new Held(copies.filter((copy) => copy.inverse.every(Number.isFinite))),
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
  const faceNormal = turn(copy.turn, face)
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
    copies: copy.rows,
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
    const [meeting] = Geometry.cast(copy.index, copy.inverse, cast.origin, cast.direction, cast.near, limit, false)
    if (meeting === undefined || !(meeting.distance < limit)) return limit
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
 * export const top = Result.map(Space.surfaces(shelf), (surfaces) =>
 *   Space.hit(surfaces, { origin: [0, 5, 0], direction: [0, -1, 0] }).pipe(Option.map((hit) => hit.point)),
 * )
 * ```
 *
 * @category queries
 */
export const hit: {
  (ray: Ray): (surfaces: Surfaces) => Option.Option<Hit>
  (surfaces: Surfaces, ray: Ray): Option.Option<Hit>
} = Function.dual(2, (surfaces: Surfaces, ray: Ray): Option.Option<Hit> =>
  isSurfaces(surfaces) ? first(surfaces, ray) : Option.none(),
)

/**
 * Every surface a ray meets between its `near` and `far`, nearest first: each wall it passes
 * through, both sides of each. At one distance, they come in the order the parts were given.
 *
 * @category queries
 */
export const hits: {
  (ray: Ray): (surfaces: Surfaces) => ReadonlyArray<Hit>
  (surfaces: Surfaces, ray: Ray): ReadonlyArray<Hit>
} = Function.dual(2, (surfaces: Surfaces, ray: Ray): ReadonlyArray<Hit> =>
  isSurfaces(surfaces) ? all(surfaces, ray) : [],
)

/**
 * The point of the surfaces nearest a point of the world, measured in the world, so a part its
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
 * export const gap = Result.map(Space.surfaces(post), Space.nearest([1, 1, 0])).pipe(
 *   Result.map(Option.map((hit) => ({ distance: hit.distance, away: hit.normal }))),
 * )
 * ```
 *
 * @category queries
 */
export const nearest: {
  (point: Vec3, options?: { readonly within?: number }): (surfaces: Surfaces) => Option.Option<Hit>
  (surfaces: Surfaces, point: Vec3, options?: { readonly within?: number }): Option.Option<Hit>
} = Function.dual(
  (args) => isSurfaces(args[0]),
  (surfaces: Surfaces, point: Vec3, options?: { readonly within?: number }): Option.Option<Hit> => {
    if (!isSurfaces(surfaces) || !point.every(Number.isFinite)) return Option.none()
    const within = options?.within ?? Infinity
    if (!(within > 0)) return Option.none()
    let best: { copy: Copy; meeting: Geometry.Meeting } | undefined
    Copies.nearPoint(surfaces.tree, point, within, (which, limit) => {
      const copy = surfaces.list[which]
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
 * @category queries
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
