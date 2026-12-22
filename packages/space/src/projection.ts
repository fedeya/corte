import type { Camera, SurfacePoint, Vec3 } from "@corte/core/Space"
import type { Placement } from "./world.ts"
import { perspectiveNear } from "@corte/core/internal/space-engine"
import * as V from "@corte/runtime/Vector"
import * as Schema from "effect/Schema"
import * as M from "./engine/math.ts"

/**
 * Where a part's coordinates go: into the world, or with `in`, into the coordinates of another
 * part. Both chains go from the outermost group in to the part, as the world nests them, and
 * `in` names the one whose coordinates come out: the hand a finger is drawn in, the arm a gripper
 * hangs from.
 *
 * @category models
 */
export interface PlacementOptions {
  readonly in?: ReadonlyArray<Placement>
}

// The matrix from a part's coordinates to the world's, or to another part's.
const chain = (placements: ReadonlyArray<Placement>, options: PlacementOptions | undefined): M.Affine => {
  const matrix = placements.reduce<M.Affine>((outer, inner) => M.placeIn(outer, inner), M.identity)
  if (options?.in === undefined) return matrix
  const into = options.in.reduce<M.Affine>((outer, inner) => M.placeIn(outer, inner), M.identity)
  return M.compose(M.inverse(into), matrix)
}

/**
 * Where a thing's own points land in the world, placed as the source places it: by the thing,
 * then by each group round it. `placements` go from the outermost group in to the thing, as the
 * world nests them. For one copy of a repeated group, include the chosen row after its
 * group, as in `Space.placement([deck, row, lens])`. Points of a mesh in, points of the
 * world out, to project or to measure: lines drawn over a model's edges, a label on its nose.
 * With `in`, the points come out in another part's coordinates instead, for something drawn inside
 * that part: where a cup in the world is in the hand that will hold it. A part flattened to no size
 * has no inside, and points in it aren't numbers.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * const camera: Space.Camera = { position: [0, 2, 10], projection: { kind: "perspective", fov: 35 } }
 * const cow: Space.Thing = { mesh: "cow", color: "#FFFFFF", position: [1, 0, 0], rotation: [0, 90, 0] }
 * const herd: Space.Group = { position: [-3, 0, 0], things: [cow] }
 *
 * // Where the cow's nose, a point of its mesh, lands in a 1920 by 1080 picture: to put a label on it.
 * const toWorld = Space.placement([herd, cow])
 * const nose = Space.project(camera, { x: 0, y: 0, width: 1920, height: 1080 }, toWorld([0, 1.1, -0.8]))
 *
 * // And where it is for a fly drawn inside the herd's group.
 * export const forFly = Space.placement([herd, cow], { in: [herd] })([0, 1.1, -0.8])
 * ```
 *
 * @also local to world
 * @category projection
 */
export const placement = (
  placements: ReadonlyArray<Placement>,
  options?: PlacementOptions,
): ((point: Vec3) => Vec3) => {
  const matrix = chain(placements, options)
  return (point) => M.point(matrix, point)
}

const Column = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite])

/**
 * A 4 by 4 matrix, four columns of four numbers, as WGSL's `mat4x4f` and SkSL's `float4x4` read it:
 * declare a GPU program's parameter with it, and `Space.matrix` makes one from where a part is.
 *
 * @also mat4, transform matrix
 * @category models
 */
export const Matrix = Schema.Tuple([Column, Column, Column, Column])

/**
 * A 4 by 4 matrix, as {@link Matrix} decodes it: four columns of four numbers.
 *
 * @category models
 */
export type Matrix = typeof Matrix.Type

/**
 * The matrix that does to a point what `Space.placement` does, for a GPU program to read as a
 * parameter: `(params.place * vec4f(p, 1.0)).xyz` takes a part's point into the world, or with
 * `in` into another part's coordinates. Given only `in`, it takes the world's points into that
 * part's own, the inverse of the part's placement: what a program asks of a part measured
 * standing still, such as a grid of how far its surface is, where the part is at this step. Two of these
 * a step apart give how fast a point of the part moves, for what meets it to carry along.
 *
 * ```ts
 * import { Space, Video } from "corte-video"
 * import { Schema } from "effect"
 *
 * // A drop is pushed out of a wall that turns as the film goes, read in the wall's own coordinates.
 * const wallAt = (now: Video.Now): Space.Placement => ({ rotation: [0, 30 * now.age, 0] })
 * export const Drops = Space.simulation("Drops", {
 *   params: Schema.Struct({ toWall: Space.Matrix }),
 *   state: { position: { size: 3 } },
 *   init: Space.wgsl`output.position = vec3f(f32(input.index) * 0.01, 2.0, 0.0);`,
 *   update: Space.wgsl`
 *     let local = (params.toWall * vec4f(state.position, 1.0)).xyz;
 *     output.position = state.position + vec3f(0.0, -input.deltaTime, 0.0) + select(vec3f(0.0), vec3f(0.0, 0.0, 0.01), abs(local.z) < 0.05);`,
 * })
 * export const run = Drops.simulate({
 *   toWall: (now) => Space.matrix([], { in: [wallAt(now)] }),
 *   count: 100,
 *   rate: 60,
 *   length: "4 seconds",
 * })
 * ```
 *
 * @also model matrix
 * @category projection
 */
export const matrix = (placements: ReadonlyArray<Placement>, options?: PlacementOptions): Matrix => {
  const m = chain(placements, options)
  const at = (index: number) => m[index] ?? 0
  return [
    [at(0), at(4), at(8), 0],
    [at(1), at(5), at(9), 0],
    [at(2), at(6), at(10), 0],
    [at(3), at(7), at(11), 1],
  ]
}

/**
 * Where a point of a part's surface lands, and which way the surface faces there, placed as the
 * source draws the part: by the part, then by each group round it, anchors, slides, hinges and
 * `target` included. `placements` go from the outermost group in to the part, as in
 * `Space.placement`, and so does `in`, for the coordinates of another part to give them in: the
 * hand a fingertip on the surface is drawn in. The world's otherwise. Give the point and its normal
 * in the part's own coordinates, the normal as a direction of any length; it comes back one long,
 * turned as the renderer turns the part's normals, so it stays square to a surface its groups
 * squash or stretch, and keeps to the side it was on when one mirrors it. A normal of no length
 * comes back with no length.
 *
 * It is what something resting on a moving part holds to: a fingertip on a key that is going
 * down, a foot on a platform that tilts, a label that stands off a panel. Hand it to
 * `Kinematics.reach3D` as a contact, with a clearance.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A key hinged at its back edge on a keyboard that is itself turned and raised. Its top, near
 * // its front, as the renderer draws it, pressed 3 degrees: in the world, and in a hand's coordinates.
 * const keyboard: Space.Placement = { position: [0, 0.8, 0], rotation: [0, 25, 0] }
 * const key = (angle: number): Space.Placement => ({
 *   position: [0.22, 0.1, -0.7],
 *   hinge: { axis: [1, 0, 0], angle, min: 0, max: 4 },
 * })
 * const hand: Space.Placement = { position: [0.3, 1.4, 0.4], rotation: [-12, 25, 0] }
 * const top: Space.SurfacePoint = { point: [0, 0, 1], normal: [0, 1, 0] }
 * export const inWorld = Space.surfacePoint([keyboard, key(3)])(top)
 * export const inHand = Space.surfacePoint([keyboard, key(3)], { in: [hand] })(top)
 * ```
 *
 * @category projection
 */
export const surfacePoint = (
  placements: ReadonlyArray<Placement>,
  options?: PlacementOptions,
): ((at: SurfacePoint) => SurfacePoint) => {
  const matrix = chain(placements, options)
  const turn = M.normalsOf(matrix).normal
  const k = (index: number) => turn[index] ?? 0
  return ({ point, normal: [x, y, z] }) => ({
    point: M.point(matrix, point),
    normal: V.unit([k(0) * x + k(1) * y + k(2) * z, k(3) * x + k(4) * y + k(5) * z, k(6) * x + k(7) * y + k(8) * z]),
  })
}

// Turns from directions, in a group's own axes: what a thing's `rotation` takes to stand along a
// line or span two points, so nobody guesses at degrees. To face a point, a thing has `target`.

/**
 * The `rotation` that stands a thing's +y along `direction`, in its group's axes: the axis
 * `Space.cylinder` and `Space.lathe` are made round, so a rod, a cone, a column or a beam lies
 * along a line. It tips the thing over the least it can, round a level line, without spinning it
 * round its own length; straight down, it's half a turn round x. A `direction` of no length leaves
 * it unturned, and one that isn't a number makes a `rotation` that isn't one, which the world
 * refuses. To point a thing's +y at a point of the world wherever its group carries it, give it a
 * `target` and `rotation: [90, 0, 0]`, which turns its +y to its front first.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * export const cone = (base: Space.Vec3): Space.Thing<"cone"> => ({
 *   mesh: "cone",
 *   position: base,
 *   rotation: Space.along([1, 1, 0]),
 *   color: "#E8574A",
 * })
 * ```
 *
 * @also orient to vector, align axis
 * @category worlds
 */
export const along = (direction: Vec3): Vec3 => {
  if (!direction.every(Number.isFinite)) return [Number.NaN, Number.NaN, Number.NaN]
  const y = V.unit(direction)
  if (y[0] === 0 && y[1] === 0 && y[2] === 0) return [0, 0, 0]
  return M.turnsOf(M.swing([0, 1, 0], y, [1, 0, 0]))
}

/**
 * Where a rod that spans two points goes, as `Space.between` places it: a placement with all three
 * parts, to spread into a thing.
 *
 * @category models
 */
export interface Span extends Placement {
  readonly position: Vec3
  readonly rotation: Vec3
  readonly scale: Vec3
}

/**
 * Where a rod from `a` to `b`, `width` thick, is placed, `a` and `b` in its group's coordinates:
 * halfway, its +y stood along from `a` to `b` as `Space.along` stands it, and scaled `width` across
 * and the distance between them along. Spread into a thing whose mesh is centered on its origin
 * and one unit long and wide, as `Space.cylinder()` and `Space.box()` are, it reaches from one to
 * the other: rails, struts, bones, the rods of a molecule.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * export const rod = (a: Space.Vec3, b: Space.Vec3): Space.Thing<"rod"> => ({
 *   mesh: "rod",
 *   ...Space.between(a, b, 0.1),
 *   color: "#D9DDE3",
 * })
 * ```
 *
 * @also connect two points
 * @category worlds
 */
export const between = (a: Vec3, b: Vec3, width: number): Span => {
  const span = V.subtract(b, a)
  return {
    position: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    rotation: along(span),
    scale: [width, Math.hypot(span[0], span[1], span[2]), width],
  }
}

/**
 * Where a point of the world lands in a box the world is drawn in: its x and y in the box's own
 * coordinates, and its depth, the distance in front of the camera. Nothing for a point behind a
 * perspective camera or outside the clipping planes. Labels, captions and 2D shapes follow 3D things with it.
 *
 * @also world to screen
 * @category projection
 */
export const project = (
  camera: Camera,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  point: readonly [number, number, number],
): { readonly x: number; readonly y: number; readonly depth: number } | undefined => {
  const view = M.viewOf(camera, box.width / box.height)
  const relative = V.subtract(point, view.eye)
  const [vx, vy, vz] = [V.dot(relative, view.right), V.dot(relative, view.up), V.dot(relative, view.forward)]
  if (view.perspective && vz <= 0) return undefined
  if (
    vz < (camera.projection.near ?? (view.perspective ? perspectiveNear : -Infinity)) ||
    vz > (camera.projection.far ?? Infinity)
  ) {
    return undefined
  }
  const factor = view.perspective ? (view.scale * box.height) / vz : view.scale * box.height
  return { x: box.x + box.width / 2 + vx * factor, y: box.y + box.height / 2 - vy * factor, depth: vz }
}
