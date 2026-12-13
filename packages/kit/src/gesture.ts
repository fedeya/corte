import * as Easing from "@corte/core/Easing"
import type * as Moment from "@corte/core/Moment"
import * as Video from "@corte/core/Video"

// Each gesture reads the view's clock against the film's marks and says, for this frame, how far
// a tip stands off what it touches and how hard it pushes. Nothing carries between frames.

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

/**
 * When a press lands, gives, comes back and lifts. `down` is when the surface starts to give, the
 * attack of a note; `up` is when it starts back, its release. Lengths are spans of the film in
 * words, such as `"0.1 seconds"` or `"2 frames"`. `hover` is how far off the surface the tip waits
 * before it lands and after it lifts, in the units of the world it touches.
 *
 * @category models
 */
export interface PressOptions {
  readonly time: Video.Now
  readonly down: Video.Edge
  readonly up: Video.Edge
  readonly hover: number
  /** How long the tip takes to land, ending at `down`. Defaults to `"0.1 seconds"`. */
  readonly approach?: Moment.PictureSpan
  /** How long the surface takes to give all the way from `down`. Defaults to `"0.03 seconds"`. */
  readonly travel?: Moment.PictureSpan
  /** How long it takes to come back from `up`, with the tip still on it. Defaults to `"0.06 seconds"`. */
  readonly return?: Moment.PictureSpan
  /** How long the tip takes to lift off once the surface is back. Defaults to `"0.1 seconds"`. */
  readonly lift?: Moment.PictureSpan
}

/**
 * A press at this frame. `clearance` is how far off the surface the tip stands beyond resting on
 * it, from `hover` down to `0`: add it to the tip's own clearance, a pad's radius, for a contact.
 * `pressure` is how far the surface has given, from `0` to `1`: turn a key or close a jaw by it.
 * `touching` is whether the tip is on the surface, from when it lands until it starts to lift,
 * including while the surface comes back up under it.
 *
 * @category models
 */
export interface Press {
  readonly clearance: number
  readonly pressure: number
  readonly touching: boolean
}

/**
 * A press, as a fingertip plays a key or a jaw closes on a part: it lands on the surface, the
 * surface gives under it, comes back with it still there, and then it lifts. Contact and pressure
 * are apart, so the tip stays on a key until the key is back. Each part eases in and out, and the
 * same frame gives the same press whether drawn alone, out of order or between two frames.
 *
 * Copy it to change its shape: a press that skids, one that lands hard, a grasp that squeezes.
 *
 * ```ts
 * import { Kinematics, Space, type Moment, type Video } from "corte-video"
 * import { Gesture } from "corte-video/kit"
 *
 * // A key hinged at its back that a fingertip presses from `attack` to `release`.
 * export const playing = (time: Video.Now, attack: Moment.Moment, release: Moment.Moment) => {
 *   const press = Gesture.press({ time, down: attack, up: release, hover: 0.12 })
 *   const key: Space.Placement = {
 *     position: [0, 0.1, -0.7],
 *     anchor: [0, 0, -0.7],
 *     hinge: { axis: [-1, 0, 0], angle: 4 * press.pressure, min: 0, max: 4 },
 *   }
 *   const top = Space.surfacePoint([key])({ point: [0, 0.05, 0.55], normal: [0, 1, 0] })
 *   return Kinematics.reach3D({
 *     root: [0, 0.42, 0.95],
 *     links: [{ length: 0.24 }, { length: 0.15, jointAngle: { min: 0, max: 105 } }, { length: 0.11 }],
 *     bend: [0, 1, 0.3],
 *     target: { ...top, clearance: 0.04 + press.clearance },
 *   })
 * }
 * ```
 *
 * @category gestures
 */
export const press = (options: PressOptions): Press => {
  const { time, hover } = options
  const approach = seconds(time, options.approach ?? "0.1 seconds")
  const travel = seconds(time, options.travel ?? "0.03 seconds")
  const back = seconds(time, options.return ?? "0.06 seconds")
  const lift = seconds(time, options.lift ?? "0.1 seconds")
  const down = since(time, options.down)
  const up = since(time, options.up)
  const landed = through(down + approach, approach)
  const lifted = through(up - back, lift)
  return {
    clearance: hover * (1 - landed * (1 - lifted)),
    pressure: through(down, travel) * (1 - through(up, back)),
    touching: down >= 0 && up - back <= 0,
  }
}

/**
 * When a step leaves one foothold and plants on the next. `lift` is when the foot leaves, `plant`
 * when it lands, each a moment of the film or a span from the stretch's start. `height` is how
 * high the foot rises off the surfaces at the middle of the step, in the units of the world.
 *
 * @category models
 */
export interface StepOptions {
  readonly time: Video.Now
  readonly lift: Video.Edge
  readonly plant: Video.Edge
  readonly height: number
}

/**
 * A step at this frame. `travel` is how far the foot has gone from the foothold it left to the one
 * it plants on, from `0` to `1`, eased in and out: mix the two footholds by it. `clearance` is how
 * far above them it is, `0` on either and `height` midway. `planted` is whether it stands on one.
 *
 * @category models
 */
export interface Step {
  readonly travel: number
  readonly clearance: number
  readonly planted: boolean
}

/**
 * A step from one foothold to the next: the foot lifts, arcs over and plants, and stays planted on
 * whatever it stands on while that moves. Mix the two footholds by `travel` and hand the result to
 * `Kinematics.reach3D` with `clearance` added to the sole's, and the foot follows a platform that
 * slides or tilts under it before and after.
 *
 * ```ts
 * import { Kinematics, Space, type Moment, type Video } from "corte-video"
 * import { Gesture } from "corte-video/kit"
 *
 * // A foot steps from the floor onto a platform that slides past.
 * export const leg = (time: Video.Now, lift: Moment.Moment, plant: Moment.Moment, run: number) => {
 *   const step = Gesture.step({ time, lift, plant, height: 0.3 })
 *   const floor = Space.surfacePoint([])({ point: [0, 0, 0.2], normal: [0, 1, 0] })
 *   const platform = Space.surfacePoint([{ position: [run, 0.4, 0.6] }])({ point: [0, 0.1, 0], normal: [0, 1, 0] })
 *   const mix = (a: number, b: number) => a + (b - a) * step.travel
 *   return Kinematics.reach3D({
 *     root: [0, 1.2, 0.3],
 *     links: [{ length: 0.6 }, { length: 0.6, jointAngle: { min: 0, max: 150 } }],
 *     bend: [0, 0, 1],
 *     target: {
 *       point: [mix(floor.point[0], platform.point[0]), mix(floor.point[1], platform.point[1]), mix(floor.point[2], platform.point[2])],
 *       normal: [0, 1, 0],
 *       clearance: 0.05 + step.clearance,
 *     },
 *   })
 * }
 * ```
 *
 * @category gestures
 */
export const step = (options: StepOptions): Step => {
  const { time, height } = options
  const left = since(time, options.lift)
  const length = left - since(time, options.plant)
  const linear = length > 0 ? Math.min(1, Math.max(0, left / length)) : left < 0 ? 0 : 1
  return {
    travel: through(left, length),
    clearance: height * 4 * linear * (1 - linear),
    planted: linear === 0 || linear === 1,
  }
}
