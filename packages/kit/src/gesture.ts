import * as Cause from "effect/Cause"
import * as Easing from "@corte/core/Easing"
import type * as Moment from "@corte/core/Moment"
import type { SurfacePoint, Vec3 } from "@corte/core/Space"
import * as Video from "@corte/core/Video"
import type * as Kinematics from "@corte/rigging/Kinematics"

// A gesture reads the view's clock against the film's marks and says, for this frame, where a tip
// holds and how hard it pushes. Nothing carries between frames.

// A length of the film in seconds at this clock, counted as a window counts it: "2 frames" is two
// of this clock's frames.
const seconds = (time: Video.Now, span: Moment.PictureSpan) => {
  const sample = Video.window({ length: span })(time)
  return sample.age + sample.remaining
}
// Seconds since an edge of the film, negative before it.
const since = (time: Video.Now, edge: Video.Edge) => Video.window({ start: edge })(time).age
// How far through a stretch `length` seconds long that began `age` seconds ago, eased in and out.
const through = (age: number, length: number) =>
  length > 0 ? Easing.evaluate(Easing.easeInOut, Math.min(1, Math.max(0, age / length))) : age < 0 ? 0 : 1
const mix = (a: Vec3, b: Vec3, share: number): Vec3 => [
  a[0] + (b[0] - a[0]) * share,
  a[1] + (b[1] - a[1]) * share,
  a[2] + (b[2] - a[2]) * share,
]

// Rotate the clearance direction on the unit sphere. Opposite normals have
// no preferred arc, so choose a stable perpendicular instead of going through zero.
const unit = ([x, y, z]: Vec3): Vec3 => {
  const length = Math.hypot(x, y, z)
  if (!(length > 0)) throw new Cause.IllegalArgumentError("Gesture.touch: give each surface a nonzero normal")
  return [x / length, y / length, z / length]
}
const turn = (a: Vec3, b: Vec3, t: number): Vec3 => {
  if (t === 0) return a
  if (t === 1) return b
  const [x, y, z] = unit(a)
  const [u, v, w] = unit(b)
  const dot = x * u + y * v + z * w
  const tangent: Vec3 = [u - dot * x, v - dot * y, w - dot * z]
  const sine = Math.hypot(...tangent)
  if (sine < 1e-12 && dot > 0) return [x, y, z]
  const [i, j, k] = unit(sine >= 1e-12 ? tangent : Math.abs(x) > Math.abs(z) ? [-y, x, 0] : [0, -z, y])
  const angle = Math.atan2(sine, dot) * t
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return [c * x + s * i, c * y + s * j, c * z + s * k]
}

/**
 * One surface a tip holds to, and when. `on` is the surface, as `Space.surfacePoint` gives it in the
 * coordinates the chain is solved in, or, for a surface that gives under the tip, a function of how
 * far it has given, from `0` to `1`: a key's top as the key goes down. `down` is when the tip is on
 * it and it starts to give, a note's attack or a foot's plant; `up` is when it starts back, a
 * release or a foot's lift, and a hold without one lasts. Each is a moment of the film or a span
 * from the stretch's start.
 *
 * @category models
 */
export interface Hold {
  /**
   * The surface, as `Space.surfacePoint` gives it in the chain's coordinates, or a function of how
   * far it has given, from 0 to 1, for one that goes down under the tip: a key's top.
   */
  readonly on: SurfacePoint | ((pressure: number) => SurfacePoint)
  /** When the tip is on it and it starts to give: a mark, such as a note's start, or a span into the stretch. */
  readonly down: Video.Edge
  /** When it starts back, a mark or a span into the stretch; without one, the hold lasts. */
  readonly up?: Video.Edge
}

/**
 * A tip's holds, in the order it makes them, one after another. `clearance` is how far the tip's
 * point stays off a surface it rests on, a fingertip pad's radius or a sole's thickness; `hover` is
 * how much higher it waits before its first hold and after its last, and how high it rises between
 * two. Both are in the units of the coordinates the surfaces are in. Lengths are spans of the film
 * in words, such as `"0.1 seconds"` or `"2 frames"`.
 *
 * @category models
 */
export interface TouchOptions {
  /** The view's moment, `h.reads.time`. */
  readonly time: Video.Now
  /** The surfaces the tip holds to, in the order it makes them, at least one. */
  readonly holds: readonly [Hold, ...ReadonlyArray<Hold>]
  /** How far the tip's point stays off a surface it rests on: a fingertip pad's radius, a sole's thickness. */
  readonly clearance: number
  /** How much higher it waits before its first hold and after its last, and rises between two. */
  readonly hover: number
  /** How long the tip takes to come down onto a surface, ending at its `down`. Defaults to `"0.08 seconds"`. */
  readonly approach?: Moment.PictureSpan
  /** How long a surface takes to give all the way from `down`. Defaults to `"0.03 seconds"`. */
  readonly travel?: Moment.PictureSpan
  /** How long a surface takes to come back from `up`, with the tip still on it. Defaults to `"0.07 seconds"`. */
  readonly release?: Moment.PictureSpan
  /** How long the tip takes to rise once the surface is back. Defaults to `"0.1 seconds"`. */
  readonly lift?: Moment.PictureSpan
}

/**
 * Where a tip is at this frame. `target` is the contact for `Kinematics.reach3D`: the surface the
 * tip is on or over, with its clearance plus however high it has risen. `pressures` say how far
 * each hold's surface has given, from `0` to `1`, in the order of the holds: turn a key or close a
 * jaw by its own. `touching` is whether the tip rests on a surface, from when it lands until it
 * starts to rise, while the surface comes back up under it too.
 *
 * @category models
 */
export interface Touch {
  /** The contact to give `Kinematics.reach3D` as its `target`. */
  readonly target: Kinematics.Contact & { readonly clearance: number }
  /** How far each hold's surface has given, from 0 to 1, in the order of the holds. */
  readonly pressures: ReadonlyArray<number>
  /** Whether the tip rests on a surface. */
  readonly touching: boolean
}

/**
 * A tip's touches through a performance: a fingertip playing one key and then the next, a foot
 * stepping from the floor onto a platform, a jaw closing on a part and letting it go. Before each
 * hold the tip comes down onto its surface, which gives under it from `down` and comes back from
 * `up` with the tip still on it; only then does the tip rise. Between two holds it rises to
 * `hover`, crosses to the next surface over the top and comes down on it in time for its `down`,
 * with no slide while it touches; when two holds are closer than a rise and a descent, it rises
 * and crosses at the same time. A return takes at most half the gap between holds, leaving
 * the rest for the crossing. Contact and pressure are apart, so a key that is back still has the
 * fingertip on it. Every part eases in and out, and the same frame gives the same touch whether
 * drawn alone, out of order or between two others.
 *
 * Copy it to change its shape: a press that skids, a step that drags its toe, a grip that squeezes.
 * Throws `IllegalArgumentError` when consecutive holds leave no time to cross.
 *
 * ```ts
 * import { Kinematics, Space, type Moment, type Video } from "corte-video"
 * import { Gesture } from "corte-video/kit"
 *
 * // A fingertip plays one key and then the one beside it, on a keyboard under a hand.
 * const pitch = 0.22
 * const hand: Space.Placement = { position: [0.2, 0.55, 1.05], rotation: [-12, 0, 0] }
 * const key = (note: number, pressure: number): Space.Placement => ({
 *   position: [note * pitch, 0.1, -0.7],
 *   hinge: { axis: [1, 0, 0], angle: 3.6 * pressure, min: 0, max: 3.6 },
 * })
 * const top = (note: number) => (pressure: number) =>
 *   Space.surfacePoint([key(note, pressure)], { in: [hand] })({ point: [0, 0, 0.95], normal: [0, 1, 0] })
 *
 * export const index = (time: Video.Now, notes: ReadonlyArray<Moment.Range>) => {
 *   const tip = Gesture.touch({
 *     time,
 *     clearance: 0.077,
 *     hover: 0.09,
 *     holds: [
 *       { on: top(0), down: notes[0]?.start ?? "0.5 seconds", up: notes[0]?.end ?? "1 second" },
 *       { on: top(1), down: notes[1]?.start ?? "1.5 seconds", up: notes[1]?.end ?? "2 seconds" },
 *     ],
 *   })
 *   const finger = Kinematics.reach3D({
 *     root: [0, 0, -0.5],
 *     lengths: [0.25, 0.16, 0.12],
 *     joints: [{ min: 0, max: 105 }, { min: -8, max: 85, share: 0.67 }],
 *     bend: [0, 1, 0.45],
 *     target: tip.target,
 *   })
 *   return { finger, keys: tip.pressures.map((pressure, note) => key(note, pressure)) }
 * }
 * ```
 *
 * @category gestures
 */
export const touch = (options: TouchOptions): Touch => {
  const { time, holds, clearance, hover } = options
  const approach = seconds(time, options.approach ?? "0.08 seconds")
  const travel = seconds(time, options.travel ?? "0.03 seconds")
  const back = seconds(time, options.release ?? "0.07 seconds")
  const lift = seconds(time, options.lift ?? "0.1 seconds")
  // Seconds since each hold's down and up.
  const marks = holds.map((hold) => ({
    down: since(time, hold.down),
    up: hold.up === undefined ? -Infinity : since(time, hold.up),
  }))
  marks.forEach(({ down, up }, index) => {
    if (down < up) {
      // Seconds since its up are more than since its down: it comes up first.
      throw new Cause.IllegalArgumentError(
        `Gesture.touch: hold ${index + 1} comes up ${(up - down).toFixed(3)} seconds before it goes down: give its down first`,
      )
    }
    const next = marks[index + 1]
    if (next !== undefined && up === -Infinity) {
      throw new Cause.IllegalArgumentError(
        `Gesture.touch: hold ${index + 1} has no up, so it lasts and hold ${index + 2} can't follow it: give it an up`,
      )
    }
    if (next !== undefined && next.down === up) {
      throw new Cause.IllegalArgumentError(
        `Gesture.touch: holds ${index + 1} and ${index + 2} meet at the same instant: leave time to cross between them`,
      )
    }
    if (next !== undefined && next.down > up) {
      throw new Cause.IllegalArgumentError(
        `Gesture.touch: hold ${index + 2} goes down ${(next.down - up).toFixed(3)} seconds before hold ${index + 1} comes up: a tip holds one surface at a time, so give them in order`,
      )
    }
  })
  // Keep the tip on the returning surface until its pressure reaches zero.
  // Use the same shortened return for motion, pressure and contact.
  const timed = marks.map(({ down, up }, index) => {
    const next = marks[index + 1]
    const release = next === undefined ? back : Math.min(back, (up - next.down) / 2)
    return {
      down,
      leaving: up - release,
      pressure: through(down - Math.max(0, up), travel) * (1 - through(up, release)),
    }
  })
  const pressures = timed.map(({ pressure }) => pressure)
  const surface = ({ on }: Hold, index: number) => (typeof on === "function" ? on(pressures[index] ?? 0) : on)
  const head = surface(holds[0], 0)
  const surfaces = holds.map(surface)
  const target = (from: number, to: number, across: number, risen: number): Touch["target"] => {
    const a = surfaces[from] ?? head
    const b = surfaces[to] ?? a
    const normal = turn(a.normal, b.normal, across)
    return { point: mix(a.point, b.point, across), normal, clearance: clearance + hover * risen }
  }
  const touching = timed.some(({ down, leaving }) => down >= 0 && leaving <= 0)
  const first = marks[0]
  // Before the first hold: over it, coming down onto it.
  if (first === undefined || first.down < 0) {
    const landed = through((first?.down ?? 0) + approach, approach)
    return { target: target(0, 0, 0, 1 - landed), pressures, touching }
  }
  const last = marks.length - 1
  for (let index = 0; index < last; index++) {
    const leaving = timed[index]?.leaving ?? 0
    const arriving = -(marks[index + 1]?.down ?? 0)
    if (leaving < 0 || arriving < 0) continue
    // Between two holds: up, across at the top, and down, all within the time between them.
    const between = leaving + arriving
    const fit = Math.min(1, between / (lift + approach))
    const [rise, fall] = [lift * fit, approach * fit]
    const level = Math.max(0, between - (lift + approach))
    const risen = through(leaving, rise) * (1 - through(leaving - rise - level, fall))
    const across = level > 0 ? through(leaving - rise, level) : through(leaving, between)
    return { target: target(index, index + 1, across, risen), pressures, touching }
  }
  // On a hold, or rising from the last one.
  let at = 0
  marks.forEach(({ down }, index) => {
    if (down >= 0) at = index
  })
  const risen = at === last ? through(timed[last]?.leaving ?? 0, lift) : 0
  return { target: target(at, at, 0, risen), pressures, touching }
}
