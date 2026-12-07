import * as Cause from "effect/Cause"
import * as Schema from "effect/Schema"
import { hash } from "./internal/hash.ts"

/**
 * Maps progress in [0, 1] to eased progress. Overshooting curves leave [0, 1] on the way.
 *
 * @category easing
 */
export type Easing = (progress: number) => number

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const backOvershoot = 1.70158

/**
 * The easings' names, as a Schema: for a view whose props carry an easing, which cross the runtime
 * as data, `props: Schema.Struct({ easing: Animation.EasingNames })`.
 *
 * @category easing
 */
export const EasingNames = Schema.Literals([
  "linear",
  "easeIn",
  "easeOut",
  "easeInOut",
  "backOut",
  "backIn",
  "elasticOut",
])

/**
 * The name of an easing: `"linear"`, `"easeOut"`, `"backOut"`, …, as `EasingNames` decodes it.
 *
 * @category easing
 */
export type EasingName = typeof EasingNames.Type

/**
 * The easings, by name: what `progress`, `interpolate` and `Moment.progress` take as a name, or
 * call yourself, `Animation.Easing.backOut(t)`.
 *
 * @category easing
 */
export const Easing = {
  linear: (t) => t,
  easeIn: (t) => t ** 3,
  easeOut: (t) => 1 - (1 - t) ** 3,
  easeInOut: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  /** Runs past the target, then settles back: good for things that land. */
  backOut: (t) => 1 + (backOvershoot + 1) * (t - 1) ** 3 + backOvershoot * (t - 1) ** 2,
  /** Pulls back first, then goes: good for things that leave. */
  backIn: (t) => (backOvershoot + 1) * t ** 3 - backOvershoot * t ** 2,
  elasticOut: (t) => (t === 0 || t === 1 ? t : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
} as const satisfies Record<EasingName, Easing>

const curveOf = (easing: Easing | EasingName): Easing => (typeof easing === "string" ? Easing[easing] : easing)

/**
 * A point of a track for `interpolate`: `[frame, value]`, or `[frame, value, easing]` to ease the way
 * to it with its own curve.
 *
 * @category motion
 */
export type Point = readonly [frame: number, value: number, easing?: Easing | EasingName]

/**
 * A track for `interpolate`, as data: `[frame, value]` first, then each `[frame, value]` or
 * `[frame, value, easing]` with the easing by name, in ascending frame order, every number finite.
 * Decode a track that comes from outside the code, a file or a model's answer, with it, and the
 * points it gives are what `interpolate` takes.
 *
 * ```ts
 * import { Animation } from "corte-video"
 * import { Schema } from "effect"
 *
 * const track = Schema.decodeUnknownSync(Animation.Track)([[0, 0], [12, 1, "backOut"], [12, 0.5]])
 * export const at = (frame: number) => Animation.interpolate(frame, track)
 * ```
 *
 * @category motion
 */
export const Track = Schema.TupleWithRest(Schema.Tuple([Schema.Tuple([Schema.Finite, Schema.Finite])]), [
  Schema.Union([
    Schema.Tuple([Schema.Finite, Schema.Finite]),
    Schema.Tuple([Schema.Finite, Schema.Finite, EasingNames]),
  ]),
]).check(
  Schema.makeFilter(([first, ...rest]) => {
    let before = first[0]
    for (const [frame] of rest) {
      if (frame < before) return `A point at frame ${frame} can't come after the one at frame ${before}`
      before = frame
    }
    return true
  }),
)

/**
 * A track, as `Track` decodes it: what `interpolate` takes, with each easing by name.
 *
 * @category motion
 */
export type Track = typeof Track.Type

/**
 * The value at `frame` along a track of points, each `[frame, value]` or `[frame, value, easing]`,
 * in ascending frame order. Between two points it eases with the second point's easing, or with
 * `easing`, linear unless given; the first has nothing before it to ease from, so it takes none.
 * Two points on one frame are a step: the value jumps there, and from that frame on it's the
 * second's. Before the first point and after the last, it holds their values. A frame may be
 * negative or between two, as a view's often is. A point before the one ahead of it is a mistake
 * in the code, and throws an `IllegalArgumentError` that names them; a track that comes as data is
 * decoded with `Track` first, which fails on it instead.
 *
 * ```ts
 * import { Animation } from "corte-video"
 *
 * // Anticipation: a small counter-move, then the jump, landing with an overshoot.
 * export const lift = (frame: number) =>
 *   Animation.interpolate(frame, [[84, 0], [87, -0.08, "easeOut"], [108, 1, "backOut"]])
 *
 * // On at frame 30, at once, off over the next ten.
 * export const flash = (frame: number) => Animation.interpolate(frame, [[30, 0], [30, 1], [40, 0]])
 * ```
 *
 * @category motion
 */
export const interpolate = (
  frame: number,
  points: readonly [readonly [frame: number, value: number], ...Array<Point>],
  easing: Easing | EasingName = "linear",
): number => {
  const [first] = points
  let from: readonly [number, number, (Easing | EasingName)?] = first
  for (const to of points.slice(1)) {
    if (to[0] < from[0]) {
      throw new Cause.IllegalArgumentError(`A point at frame ${to[0]} can't come after the one at frame ${from[0]}`)
    }
    from = to
  }
  if (frame < first[0]) return first[1]
  from = first
  // Past every point at or before `frame`, so of two on one frame the second holds from it on; a
  // point ahead is always later than the one before it here, so the span between them isn't empty.
  for (const to of points.slice(1)) {
    if (frame < to[0]) {
      return from[1] + (to[1] - from[1]) * curveOf(to[2] ?? easing)((frame - from[0]) / (to[0] - from[0]))
    }
    from = to
  }
  return from[1]
}

/**
 * Progress from 0 to 1 over `duration` frames starting at `start`: linear, or eased by `easing`,
 * as `Moment.progress` is. It holds 0 before `start` and 1 after the end. A `duration` of 0 or less
 * jumps at its end, as `Moment.progress` does: 0 before it, 1 from it.
 *
 * @category motion
 */
export const progress = (
  frame: number,
  start: number,
  duration: number,
  easing: Easing | EasingName = "linear",
): number => {
  const end = start + duration
  // A duration that isn't a number isn't 0 or less either: it gives NaN, as a frame that isn't one does.
  return curveOf(easing)(duration <= 0 ? (frame < end ? 0 : 1) : clamp01((frame - start) / duration))
}

/**
 * A damped spring from `from` to `to`, released at `delay`, in physical units:
 * the same stiffness and damping feel the same at any frame rate.
 *
 * @category motion
 */
export const spring = ({
  frame,
  fps,
  from = 0,
  to = 1,
  delay = 0,
  stiffness = 170,
  damping = 26,
  mass = 1,
}: {
  readonly frame: number
  readonly fps: number
  readonly from?: number
  readonly to?: number
  readonly delay?: number
  readonly stiffness?: number
  readonly damping?: number
  readonly mass?: number
}): number => {
  const t = (frame - delay) / fps
  if (t <= 0) return from
  const natural = Math.sqrt(stiffness / mass)
  const ratio = damping / (2 * Math.sqrt(stiffness * mass))
  const settled =
    ratio < 1
      ? (() => {
          const damped = natural * Math.sqrt(1 - ratio ** 2)
          return (
            1 -
            Math.exp(-ratio * natural * t) *
              (Math.cos(damped * t) + ((ratio * natural) / damped) * Math.sin(damped * t))
          )
        })()
      : ratio === 1
        ? 1 - Math.exp(-natural * t) * (1 + natural * t)
        : (() => {
            const root = natural * Math.sqrt(ratio ** 2 - 1)
            const fast = -ratio * natural - root
            const slow = -ratio * natural + root
            return 1 - (fast * Math.exp(slow * t) - slow * Math.exp(fast * t)) / (fast - slow)
          })()
  return from + (to - from) * settled
}

/**
 * A number in [0, 1) that is the same for the same seed and keys, on every render: the x of star
 * 7 is `random(seed, 7, 0)`, its y `random(seed, 7, 1)`. Frames are drawn in any order, so
 * randomness here is a function of what it's for, not the next number from a stream.
 *
 * @category randomness
 */
export const random = (seed: number, ...keys: ReadonlyArray<number>): number => hash(seed, keys) / 2 ** 32

/**
 * Smooth noise in [-1, 1) along `t`, the same for the same seed: a wiggle, a drift, a shake.
 * It passes through a random value at every whole `t` and eases between them, so
 * `noise(frame / 10, seed)` changes its mind about every ten frames. Add a few at different
 * speeds for something rougher.
 *
 * @category randomness
 */
export const noise = (t: number, seed = 0): number => {
  const cell = Math.floor(t)
  const into = t - cell
  const eased = into * into * into * (into * (into * 6 - 15) + 10)
  const from = random(seed, cell) * 2 - 1
  return from + (random(seed, cell + 1) * 2 - 1 - from) * eased
}

const segmenter = new Intl.Segmenter()

/**
 * `text` split into what reads as one character each: a letter with its accents, an emoji with its
 * skin tone, a flag. Splitting a string with `[...text]` cuts those in two.
 *
 * @category text
 */
export const graphemes = (text: string): ReadonlyArray<string> =>
  Array.from(segmenter.segment(text), ({ segment }) => segment)

/**
 * The part of `text` typed by `frame`, at `perFrame` characters a frame from `start`.
 *
 * @category text
 */
export const typewriter = (
  text: string,
  frame: number,
  { start = 0, perFrame = 1 }: { readonly start?: number; readonly perFrame?: number } = {},
) =>
  graphemes(text)
    .slice(0, Math.max(0, Math.floor((frame - start) * perFrame)))
    .join("")
