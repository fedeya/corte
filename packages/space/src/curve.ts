import type { Curve, Vec3 } from "@corte/core/Space"
import { frameAt } from "@corte/geometry/internal/curve"
import { curveLength } from "@corte/geometry/Space"
import * as V from "@corte/runtime/Vector"
import * as Cause from "effect/Cause"
import type { Placement } from "./world.ts"

/**
 * A place on a curve, as `Space.onCurve` finds it, in the coordinates of the curve's points: a
 * placement and nothing else, so it's a thing's, a group's or a row of `h.instances`, with the
 * curve's top there for a camera's `up`. The way the curve goes is the placed thing's +z: a point
 * ahead in its axes is `Space.placement([place])([0, 0, 1])`, and a point further along the curve
 * is `Space.onCurve` a little further on.
 *
 * @category models
 */
export interface OnCurve extends Placement {
  /** The point on the curve. */
  readonly position: Vec3
  /** The turn, in degrees, that faces a thing's front, its +z, along the curve and its top, its +y, toward `up`. */
  readonly rotation: Vec3
  /**
   * The curve's top there, one long and square to the way it goes: carried along it without twisting
   * more than it turns, or level if the curve is. A thing given a `target` too leans its top
   * toward it.
   */
  readonly up: Vec3
}

/**
 * Where on `curve` a thing goes: `distance` along it in the units of its points, or `fraction` of
 * its length, 0 at its start and 1 at its end. Equal steps of distance are equal steps on the curve
 * however its points are spaced, so `distance: speed * seconds` moves at a steady speed;
 * `fraction` keeps its share when a revision makes the curve longer or shorter. An open curve
 * holds at its ends, so two cars a fixed distance apart close up at its start; a closed one goes
 * round and round, as CSS's `offset-distance` does, so a ride can run as long as the shot.
 *
 * Give the result to a thing or a group with `.placement(...)`, or as a row of
 * `h.instances.placements(...)`: its front, its +z, faces along the curve, and its top, its +y, is
 * the curve's top, the same one a tube or a sweep along the curve has, so a cart rides its rail
 * the right way up through a loop. At a corner, past the corner's point it faces the way out.
 *
 * It's in the coordinates the curve's points are in: give it to something in the same group as
 * the curve's tube. A camera is in the world's: `Space.placement([cart])` turns a point in the
 * cart's own axes into the world's, a seat above it, and the camera looks at a point above the
 * curve further on, with the curve's `up` as its own. For a curve in a moved or turned group, put
 * the group first, `Space.placement([group, cart])`, and turn `up` with it as a surface's normal
 * is turned, `Space.surfacePoint([group])({ point: cart.position, normal: cart.up }).normal`.
 *
 * ```ts
 * import { Space, Video } from "corte-video"
 *
 * const track = Space.curve(
 *   [
 *     [-4, 0, 0],
 *     [0, 0, -3],
 *     [4, 1, 0],
 *     [0, 3, 2],
 *   ],
 *   { closed: true },
 * )
 *
 * export const Ride = Space.view({
 *   name: "Ride",
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     // Three units a second, round and round.
 *     const distance = 3 * h.reads.time.age
 *     const cart = Space.onCurve(track, { distance })
 *     // A seat above the cart's back, in its own axes, looking down the track three units on.
 *     const seat = Space.placement([cart])([0, 0.5, -0.4])
 *     const ahead = Space.placement([Space.onCurve(track, { distance: distance + 3 })])([0, 0.4, 0])
 *     return h.world
 *       .camera({
 *         position: seat,
 *         target: ahead,
 *         up: cart.up,
 *         projection: { kind: "perspective", fov: 60 },
 *       })
 *       .children(
 *         h.tube.geometry({ curve: track, radius: 0.05 }).material({ color: "#9AA3AD" }),
 *         h.box.geometry({ width: 0.4, height: 0.3, depth: 0.6 }).placement(cart).material({ color: "#E8574A" }),
 *       )
 *   },
 * })
 * ```
 *
 * A `distance` or `fraction` that isn't a number throws `Cause.IllegalArgumentError`.
 *
 * @also follow path constraint, camera rail
 * @category worlds
 */
export const onCurve = (
  curve: Curve,
  at:
    | { readonly distance: number; readonly fraction?: never }
    | { readonly fraction: number; readonly distance?: never },
): OnCurve => {
  const [name, value] = at.distance === undefined ? ["fraction", at.fraction] : ["distance", at.distance]
  if (!Number.isFinite(value)) {
    throw new Cause.IllegalArgumentError(`Space.onCurve: ${name} must be a number, not ${value}`)
  }
  const frame = frameAt(curve, at.distance ?? at.fraction * curveLength(curve))
  return { position: frame.point, rotation: V.turnsOf(V.facing(frame.tangent, frame.up)), up: frame.up }
}
