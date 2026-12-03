import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { FrameIndex } from "./internal/frame.ts"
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
 * The easings by name, for keyframes written as data.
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
 * The name of an easing in `EasingNames`, as keyframes written as data give it.
 *
 * @category easing
 */
export type EasingName = typeof EasingNames.Type

// `satisfies` on the literal checks it has exactly these names.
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

/**
 * The value at `frame` along `[frame, value]` points in ascending frame order.
 * Before the first point and after the last, it holds their values.
 *
 * @category motion
 */
export const interpolate = (
  frame: number,
  points: readonly [readonly [number, number], ...Array<readonly [number, number]>],
  easing: Easing | EasingName = "linear",
): number => {
  const curve = typeof easing === "string" ? Easing[easing] : easing
  const [first] = points
  if (frame <= first[0]) return first[1]
  let from = first
  for (const to of points.slice(1)) {
    if (frame <= to[0]) return from[1] + (to[1] - from[1]) * curve((frame - from[0]) / (to[0] - from[0]))
    from = to
  }
  return from[1]
}

/**
 * Eased progress from 0 to 1 over `duration` frames starting at `start`.
 *
 * @category motion
 */
export const progress = (frame: number, start: number, duration: number, easing: Easing | EasingName = "easeOut") =>
  (typeof easing === "string" ? Easing[easing] : easing)(clamp01((frame - start) / duration))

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
 * The start frame of the `index`th item when each one starts `each` frames after the previous.
 *
 * @category motion
 */
export const stagger = (index: number, each: number, start = 0) => start + index * each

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

const Point = Schema.Struct({ frame: FrameIndex, value: Schema.Finite, easing: Schema.optionalKey(EasingNames) })

const Track = Schema.NonEmptyArray(Point).check(
  Schema.makeFilter((points) => {
    const late = points.findIndex((point, index) => index > 0 && point.frame <= (points[index - 1]?.frame ?? -1))
    return late === -1 || `Keyframe ${points[late]?.frame} must come after frame ${points[late - 1]?.frame}`
  }),
)
type Points = readonly [typeof Point.Encoded, ...Array<typeof Point.Encoded>]

const sampler =
  ([first, ...rest]: typeof Track.Type) =>
  (frame: FrameIndex): number => {
    if (frame <= first.frame) return first.value
    let from = first
    for (const to of rest) {
      if (frame <= to.frame) {
        const time = (frame - from.frame) / (to.frame - from.frame)
        return from.value + (to.value - from.value) * Easing[to.easing ?? "linear"](time)
      }
      from = to
    }
    return from.value
  }

/**
 * Sample a track at any frame. Easing belongs to the keyframe being approached. Fails with a
 * `SchemaError`.
 *
 * @category motion
 */
export const keyframes = (points: Points) => Schema.decodeEffect(Track)(points).pipe(Effect.map(sampler))

/**
 * `keyframes` for literal tracks declared at module level; throws on an invalid track.
 *
 * @category motion
 */
export const keyframesUnsafe = (points: Points) => sampler(Schema.decodeSync(Track)(points))
