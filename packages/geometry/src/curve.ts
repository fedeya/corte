import type { Vec3 } from "@corte/core/Space"
import { type ClosedCurve, Curve, curveProblem, measure, type OpenCurve } from "@corte/shapes/Spline"
import * as Cause from "effect/Cause"

/** Where a curve's top faces: toward `up` where it starts, or, `level`, all along it. */
interface Top {
  /** Where its top faces: +y by default, or +z where it starts upright. */
  readonly up?: Vec3
  /** Keep its top toward `up` all along, as near as the curve allows, rather than carry it with least twist. */
  readonly level?: boolean
}

/**
 * A smooth curve through `points`, in the order given: a cable's sag, a coaster's track, a camera's
 * flight, a bee's path round a flower. It passes through every point and bends smoothly between
 * them without overshooting where points bunch up (centripetal Catmull–Rom, as three.js draws
 * one by default), so a few points make a long smooth line. Give a point twice running for a
 * sharp corner there. Doubling straight back also makes a corner, facing the outgoing direction.
 * For straight pieces all along, give a tube `points` instead. `closed` comes
 * back round from the last point to the first, smooth there too: a ring, a loop of track; a last
 * point that repeats the first is where it comes back to.
 *
 * The same curve is a tube's or a sweep's path (`curve` in `Space.tube`, `Space.sweep` and
 * `h.tube.geometry`), and somewhere to put a thing or a camera by how far along it is
 * (`Space.onCurve`), at a steady speed whatever its points' spacing; `Space.curveLength` says
 * how long it is.
 *
 * Its top, which way a tube's texture, a sweep's shape and a rider on it face up, starts toward
 * `up`, +y by default or +z where the curve starts upright, and is carried along without twisting
 * more than the curve turns: through a loop or a corkscrew a rider stays the right way round, and
 * never flips. Carried that way over hills and bends, it leans as much as the curve twists, so a
 * track that climbs as it turns comes out banked. `level` keeps it toward `up` instead, as near
 * as the curve allows: a road, a river, a rail over gentle hills, a camera's flight with the
 * horizon level. Where a level curve runs along `up`, up the side of a loop, its top turns half
 * round: leave a curve with a loop unlevel.
 *
 * Fewer than two different points, fewer than three for a closed curve, or a coordinate that isn't
 * a number throw `Cause.IllegalArgumentError` saying what to change. For points read from data,
 * `Schema.decodeUnknownResult(Space.Curve)` gives the same message as a failure to handle; a tube
 * along a decoded curve, which may be closed or not, takes no `caps`.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A loop of track, round and over itself.
 * export const track = Space.curve(
 *   [
 *     [-4, 0, 0],
 *     [0, 0, -3],
 *     [4, 1, 0],
 *     [0, 3, 2],
 *     [-2, 1.5, 3],
 *   ],
 *   { closed: true },
 * )
 *
 * // A rail along it, and a cart two units along: the cart's front along the rail, its top the
 * // rail's top.
 * export const rail = Space.tube({ curve: track, radius: 0.06 })
 * export const cart = Space.onCurve(track, { distance: 2 })
 * ```
 *
 * @also spline, camera path
 * @category constructors
 */
export function curve(
  points: ReadonlyArray<Vec3>,
  options: { readonly closed: true } & Top,
): Curve & { readonly closed: true }
export function curve(
  points: ReadonlyArray<Vec3>,
  options?: { readonly closed?: false } & Top,
): Curve & { readonly closed: false }
export function curve(points: ReadonlyArray<Vec3>, options: { readonly closed: boolean } & Top): Curve
export function curve(
  points: ReadonlyArray<Vec3>,
  options: { readonly closed?: boolean } & Top = {},
): ClosedCurve | OpenCurve | Curve {
  const value = {
    points,
    closed: options.closed ?? false,
    ...(options.up === undefined ? {} : { up: options.up }),
    ...(options.level === undefined ? {} : { level: options.level }),
  }
  const problem = curveProblem(value)
  if (problem !== undefined) throw new Cause.IllegalArgumentError(`Space.curve: ${problem}`)
  return Curve.make(value)
}

/**
 * How long `curve` is, in the units of its points: from its first point to its last, or once
 * round if it's closed. A ride at a steady speed lasts its length over the speed, and a texture
 * that should repeat every so far along a tube repeats its length over that.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * const track = Space.curve([
 *   [0, 0, 0],
 *   [3, 1, 0],
 *   [6, 0, 2],
 * ])
 *
 * // Ties every half unit along a rail, however long a revision makes it.
 * export const rail = Space.tube({ curve: track, radius: 0.05, repeat: [1, Space.curveLength(track) / 0.5] })
 * ```
 *
 * @also arc length
 * @category measurements
 */
export const curveLength = (curve: Curve): number => measure(curve).length
