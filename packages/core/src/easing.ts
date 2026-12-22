import type * as Brand from "effect/Brand"
import * as Schema from "effect/Schema"

const Progress = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
const Preset = Schema.TaggedStruct("Preset", {
  name: Schema.Literals(["linear", "easeIn", "easeOut", "easeInOut", "backIn", "backOut", "elasticOut"]),
})
const CubicBezier = Schema.TaggedStruct("CubicBezier", {
  x1: Progress,
  y1: Schema.Finite,
  x2: Progress,
  y2: Schema.Finite,
})
const Steps = Schema.TaggedStruct("Steps", { count: Schema.Int.check(Schema.isGreaterThan(0)) })
const Spring = Schema.TaggedStruct("Spring", {
  overshoot: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThan(1)),
})

type Point<Curve> = readonly [at: number, value: number] | readonly [at: number, value: number, easing: Curve]
type Points<Curve> = readonly [
  start: readonly [0, 0],
  ...interior: Array<Point<Curve>>,
  end: readonly [1, 1] | readonly [1, 1, Curve],
]
interface Pieces<Curve> {
  readonly _tag: "Piecewise"
  readonly points: Points<Curve>
}
const brand = Schema.brand("corte/Easing")

/**
 * A curve from elapsed progress to eased progress. Use the same value for animation, a transition,
 * or audio automation. Every curve can be encoded as JSON, including one made of other curves.
 *
 * @category models
 */
export type Easing = (
  | typeof Preset.Type
  | typeof CubicBezier.Type
  | typeof Steps.Type
  | typeof Spring.Type
  | Pieces<Easing>
) &
  Brand.Brand<"corte/Easing">

/**
 * The JSON form of a curve, accepted by the `Easing` schema.
 *
 * @category models
 */
export type Encoded =
  | typeof Preset.Encoded
  | typeof CubicBezier.Encoded
  | typeof Steps.Encoded
  | typeof Spring.Encoded
  | Pieces<Encoded>

const Nested = Schema.suspend((): Schema.Codec<Easing, Encoded> => Easing)
const End = Schema.Literal(1)
const Piecewise = Schema.TaggedStruct("Piecewise", {
  points: Schema.TupleWithRest(Schema.Tuple([Schema.Tuple([Schema.Literal(0), Schema.Literal(0)])]), [
    Schema.Union([Schema.Tuple([Progress, Schema.Finite]), Schema.Tuple([Progress, Schema.Finite, Nested])]),
    Schema.Union([Schema.Tuple([End, End]), Schema.Tuple([End, End, Nested])]),
  ]).check(
    Schema.makeFilter((points) => {
      let before = 0
      for (const [at] of points) {
        if (at < before) return `An easing point at ${at} can't come after the one at ${before}`
        before = at
      }
      return true
    }),
  ),
})

/**
 * The schema for a curve in view props, a keyframe track, or a film's timeline. Use
 * `Schema.Struct({ easing: Easing.Easing })` to carry it through Effect UI and decode it from data.
 *
 * @category models
 */
export const Easing: Schema.Codec<Easing, Encoded> = Schema.Union([Preset, CubicBezier, Steps, Spring, Piecewise]).pipe(
  brand,
)

const PresetValue = Preset.pipe(brand)
const preset = (name: typeof Preset.Type.name): Easing => Object.freeze(PresetValue.make({ name }))

/**
 * Progress at a constant rate. The default for progress, keyframes, and audio ramps.
 *
 * @also no easing
 * @category presets
 */
export const linear = preset("linear")

/** Accelerates from rest along a cubic curve.
 * @category presets
 */
export const easeIn = preset("easeIn")

/** Decelerates to rest along a cubic curve.
 * @category presets
 */
export const easeOut = preset("easeOut")

/** Accelerates and then decelerates symmetrically along a cubic curve.
 * @category presets
 */
export const easeInOut = preset("easeInOut")

/**
 * Pulls back below 0 before moving forward.
 *
 * @also anticipation
 * @category presets
 */
export const backIn = preset("backIn")

/**
 * Runs past 1 and then settles back: about a tenth past, once, as CSS's `easeOutBack` does, a
 * pop. The window it's read over says how long that takes. Where nothing should pass its end, as
 * an opacity, use `easeOut`; for a swing back under, `Easing.spring`.
 *
 * @category presets
 */
export const backOut = preset("backOut")

/**
 * Overshoots and oscillates as it settles.
 *
 * @also wobble, jiggle, rubber band
 * @category presets
 */
export const elasticOut = preset("elasticOut")

const decodeBezier = Schema.decodeSync(CubicBezier.pipe(brand))

/**
 * A cubic Bézier from (0, 0) to (1, 1), with the same control points as CSS `cubic-bezier`.
 * Both x coordinates must be in [0, 1]. The y coordinates are finite and can overshoot.
 * Invalid control points throw a schema validation error.
 *
 * @also custom curve, css timing
 * @category constructors
 */
export const cubicBezier = (points: Omit<typeof CubicBezier.Type, "_tag">): Easing =>
  decodeBezier({ ...points, _tag: "CubicBezier" })

const decodePiecewise = Schema.decodeSync(Piecewise.pipe(brand))

/**
 * A curve through `[at, value]` points, from `[0, 0]` to `[1, 1]`, ordered by elapsed progress.
 * A point can carry the easing of the way to it as `[at, value, easing]`. A pair of points at the
 * same progress jumps to the later value there. The full curve still evaluates to 0 at 0 and 1
 * at 1, so a step at either endpoint holds on the outside. Invalid points throw a schema validation error.
 *
 * ```ts
 * import { Easing } from "corte-video"
 *
 * export const settle = Easing.piecewise([[0, 0], [0.7, 1.12, Easing.easeOut], [1, 1, Easing.easeInOut]])
 * ```
 *
 * @category constructors
 */
export const piecewise = (points: Points<Easing>): Easing => decodePiecewise({ _tag: "Piecewise", points })

const decodeSteps = Schema.decodeSync(Steps.pipe(brand))

/**
 * Holds progress for equally spaced intervals, jumping by `1 / count` at the end of each.
 * `steps(4)` jumps to 0.25 at 25% elapsed and reaches 1 at the end, like CSS `steps(4)`.
 * The curve stores the count in JSON. A count that isn't a positive safe integer throws a schema
 * validation error.
 * To show the final jump in a shot, end the motion on a frame the shot renders.
 *
 * ```ts
 * import { Animation, Easing, Video } from "corte-video"
 *
 * const shutter = Easing.steps(4)
 * export const opens = (now: Video.Now) => Animation.progress(now, { length: "1.2 seconds" }, { easing: shutter })
 * ```
 *
 * @also hold keyframes, stepped
 * @category constructors
 */
export const steps = (count: number): Easing => decodeSteps({ _tag: "Steps", count })

const decodeSpring = Schema.decodeSync(Spring.pipe(brand))

/**
 * Runs past 1, swings back and settles, as something on a spring does. `overshoot` is how far past
 * the end the first swing goes, as a part of the whole move: with `0.2` the curve peaks at 1.2,
 * comes back to 0.96 and rests on 1. Each swing is `overshoot` times the one before, so a larger
 * number also rings for longer, and the first peak comes sooner: at 33% of the window with `0.2`,
 * at 47% with `0.08`. `0` settles with no swing at all.
 *
 * The whole settling fits the window the curve is read over, so the motion is at rest when the
 * window closes, and the window's length says how long it takes. The curve stores only the number
 * in JSON. An `overshoot` that isn't finite, is below 0, or is 1 or more throws a schema
 * validation error.
 *
 * ```ts
 * import { Animation, Easing, Video } from "corte-video"
 *
 * const pop = Easing.spring({ overshoot: 0.2 })
 * export const scale = (now: Video.Now) => Animation.progress(now, { length: "0.8 seconds" }, { easing: pop })
 * ```
 *
 * @also bouncy, damped oscillation
 * @category constructors
 */
export const spring = (options: Omit<typeof Spring.Type, "_tag">): Easing =>
  decodeSpring({ ...options, _tag: "Spring" })

// A sampled curve stores the segment count plus one point in a JavaScript array.
const decodeSegmentCount = Schema.decodeSync(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 ** 32 - 2 })))

/**
 * Approximate a function by connecting equally spaced samples with straight lines. `segments`
 * defaults to 128. Increase it for a curve with fast changes. The ends are fixed at 0 and 1 and
 * only the interior is sampled. The returned curve stores the samples and can go through JSON.
 * The segment count must fit in an array of points. An invalid count or non-finite sample throws
 * a schema validation error.
 *
 * @category constructors
 */
export const sample = (
  curve: (progress: number) => number,
  { segments = 128 }: { readonly segments?: number } = {},
): Easing => {
  const count = decodeSegmentCount(segments)
  const interior = Array.from({ length: count - 1 }, (_, index): Point<Easing> => {
    const at = (index + 1) / count
    return [at, curve(at)]
  })
  return piecewise([[0, 0], ...interior, [1, 1]])
}

const backOvershoot = 1.70158
const presets = {
  linear: (t) => t,
  easeIn: (t) => t ** 3,
  easeOut: (t) => 1 - (1 - t) ** 3,
  easeInOut: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  backIn: (t) => (backOvershoot + 1) * t ** 3 - backOvershoot * t ** 2,
  backOut: (t) => 1 + (backOvershoot + 1) * (t - 1) ** 3 + backOvershoot * (t - 1) ** 2,
  elasticOut: (t) => 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1,
} satisfies Record<typeof Preset.Type.name, (progress: number) => number>

const bezierCoordinate = (t: number, first: number, second: number) =>
  3 * t * (1 - t) ** 2 * first + 3 * t ** 2 * (1 - t) * second + t ** 3

const bezierAt = ({ x1, y1, x2, y2 }: typeof CubicBezier.Type, progress: number): number => {
  if (x1 === y1 && x2 === y2) return progress
  // The x coordinate is monotonic, including when both handles are at an edge.
  // Find its parameter first, then read y at that same parameter.
  let low = 0
  let high = 1
  for (let i = 0; i < 32; i++) {
    const t = (low + high) / 2
    const x = bezierCoordinate(t, x1, x2)
    if (x === progress) return bezierCoordinate(t, y1, y2)
    if (x < progress) low = t
    else high = t
  }
  return bezierCoordinate((low + high) / 2, y1, y2)
}

const stepsAt = (count: number, progress: number): number => {
  const step = Math.floor(progress * count)
  // Multiplication can round across a jump. Compare with the normalized jump positions.
  const before = step / count
  const after = (step + 1) / count
  if (progress >= after) return after
  if (progress < before) return (step - 1) / count
  return before
}

// A spring's step from 0 to 1, each swing `overshoot` times the one before. A spring never quite
// stops, so progress is stretched to reach the end of its settling at 1: the swings die away as
// (1 - progress) ** 4, and the first one peaks at exactly 1 + overshoot.
const springAt = (overshoot: number, progress: number): number => {
  const decay = -4 * Math.log1p(-progress)
  if (overshoot === 0) return 1 - Math.exp(-decay) * (1 + decay)
  const turn = (-decay * Math.PI) / Math.log(overshoot)
  // The smallest progress can round the turn to 0, where sin(turn) / turn is 1.
  const swing = turn === 0 ? 1 : Math.sin(turn) / turn
  return 1 - Math.exp(-decay) * (Math.cos(turn) + decay * swing)
}

const piecewiseAt = (points: Points<Easing>, progress: number): number => {
  // Find the last point at or before progress, including the later point of a jump.
  let left = 0
  let right = points.length - 1
  while (right - left > 1) {
    const mid = Math.floor((left + right) / 2)
    const point = points[mid]
    if (point !== undefined && point[0] <= progress) left = mid
    else right = mid
  }
  const from = points[left]
  const to = points[right]
  if (from === undefined || to === undefined) return progress
  const part = (progress - from[0]) / (to[0] - from[0])
  const eased = to[2] === undefined ? part : evaluate(to[2], part)
  return from[1] * (1 - eased) + to[1] * eased
}

/**
 * Read a curve at elapsed `progress`. Inputs at or below 0 give 0; inputs at or above 1 give 1.
 * In between, an easing can go below 0, exceed 1, or move backwards.
 *
 * @category evaluation
 */
export const evaluate = (easing: Easing, progress: number): number => {
  if (!(progress > 0 && progress < 1)) return Math.min(1, Math.max(0, progress))
  switch (easing._tag) {
    case "Preset":
      return presets[easing.name](progress)
    case "CubicBezier":
      return bezierAt(easing, progress)
    case "Steps":
      return stepsAt(easing.count, progress)
    case "Spring":
      return springAt(easing.overshoot, progress)
    case "Piecewise":
      return piecewiseAt(easing.points, progress)
  }
}
