import type { Camera, Vec3 } from "@corte/core/Space"
import type { Placement } from "./world.ts"
import { perspectiveNear } from "@corte/core/internal/space-engine"
import * as V from "@corte/runtime/Vector"
import * as M from "./engine/math.ts"

/**
 * Where a thing's own points land in the world, placed as the source places it: by the thing,
 * then by each group round it. `placements` go from the outermost group in to the thing, as the
 * world nests them. For one copy of a repeated group, include the chosen row after its
 * group, as in `Space.placement([deck, row, lens])`. Points of a mesh in, points of the
 * world out, to project or to measure: lines drawn over a model's edges, a label on its nose.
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
 * ```
 *
 * @category projection
 */
export const placement = (placements: ReadonlyArray<Placement>): ((point: Vec3) => Vec3) => {
  const matrix = placements.reduce<M.Affine>((outer, inner) => M.placeIn(outer, inner), M.identity)
  return (point) => M.point(matrix, point)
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
