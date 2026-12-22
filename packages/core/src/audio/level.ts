import * as Span from "@corte/runtime/Span"
import * as Duration from "effect/Duration"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Easing from "../easing.ts"

// A number in the mix that may move: a placement's gain or pan, as a number or as points over time,
// the way an animation's keyframes are, counted from where the placement starts and held at the
// last. A point is at a Duration from there, or at a point of what it moves, by name: a sound's
// `peak`, or the `end` of a line, so it follows what it's placed on when that's revised. A gain
// moves in decibels, so a fade sounds even; a pan moves as it is. An easing that overshoots is held
// to the value's range: a gain never below silence, a pan never past a side.

/**
 * A point of an envelope: `[at, value]`, or `[at, value, easing]` to ease the way to it. `at` is a
 * Duration from where what it moves starts, as `"1 second"`, or one of its points by name, as a
 * sound's `"peak"` or its `"end"`.
 *
 * @category models
 */
export type Point<At extends string = never> = readonly [at: Span.Span | At, value: number, easing?: Easing.Easing]

/**
 * A value moving over time: points `[at, value, easing?]`, in order, the first without an easing,
 * since nothing comes before it. Before the first it holds the first's value, and after the last the
 * last's; a point's easing shapes the way to it, as `Animation.interpolate`'s do. Written apart from
 * where it's used, annotate it, `const by: Mix.Envelope<"peak"> = [...]`, so its points stay points.
 *
 * @also automation curve, volume keyframes
 * @category models
 */
export type Envelope<At extends string = never> = readonly [
  readonly [at: Span.Span | At, value: number],
  ...ReadonlyArray<Point<At>>,
]

/**
 * A number, or one moving over time.
 *
 * @category models
 */
export type Level<At extends string = never> = number | Envelope<At>

/**
 * How long a fade takes, eased if it says: `"0.5 seconds"`, or `{ over: "2 seconds", easing: Easing.easeOut }`.
 *
 * @category models
 */
export type Fade = Span.Span | { readonly over: Span.Span; readonly easing?: Easing.Easing | undefined }

/**
 * The values a level may take, a gain's from 0 up and a pan's from -1 to 1, whole numbers only when
 * `whole`, and how to say so.
 */
export interface Range {
  readonly minimum: number
  readonly maximum: number
  readonly says: string
  readonly whole?: boolean
}

/**
 * How a level moves between its points: a gain in decibels, so a fade sounds even; a frequency or a
 * rate by its logarithm, so a sweep climbs as many octaves a second all the way; anything else, a
 * pan, an amount or a value already in decibels, in a straight line.
 */
export type Scale = "decibels" | "logarithm" | "linear"

export const gainRange: Range = { minimum: 0, maximum: Number.POSITIVE_INFINITY, says: "a gain is a number from 0 up" }
export const panRange: Range = { minimum: -1, maximum: 1, says: "a pan is from -1, left, to 1, right" }

/** A level as the timing keeps it: a value in `range`, or points from a Duration of 0 up, in order. */
export const levelSchema = (range: Range) => {
  const from = (range.whole === true ? Schema.Int : Schema.Finite).check(Schema.isGreaterThanOrEqualTo(range.minimum))
  const Value = Number.isFinite(range.maximum) ? from.check(Schema.isLessThanOrEqualTo(range.maximum)) : from
  const Moving = Schema.TupleWithRest(Schema.Tuple([Schema.Tuple([Schema.Duration, Value])]), [
    Schema.Union([Schema.Tuple([Schema.Duration, Value]), Schema.Tuple([Schema.Duration, Value, Easing.Easing])]),
  ]).check(
    Schema.makeFilter(([first, ...rest]) => {
      if (Duration.isNegative(first[0])) return `A point can't be at ${Duration.format(first[0])}, before its start`
      let before = first[0]
      for (const [at] of rest) {
        if (Duration.isLessThan(at, before)) {
          return `A point at ${Duration.format(at)} can't come after the one at ${Duration.format(before)}`
        }
        before = at
      }
      return true
    }),
  )
  return Schema.Union([Value, Moving])
}

/** A gain as the timing keeps it: from 0 up, or points of one. */
export const GainSchema = levelSchema(gainRange)
/** A pan as the timing keeps it: from -1 to 1, or points of one. */
export const PanSchema = levelSchema(panRange)
export type Resolved = typeof GainSchema.Type
type Step = Exclude<Resolved, number>[number]

/** A fade as the timing keeps it: how long, and its easing when it has one. */
export const FadeSchema = Schema.Struct({ over: Schema.Duration, easing: Schema.optionalKey(Easing.Easing) })
export type ResolvedFade = typeof FadeSchema.Type

/**
 * Where the points a level may name are, from where what it moves starts: a Duration, or why that
 * point can't be used there, as a sound's point its trim cuts.
 */
export type PointTimes = ReadonlyMap<string, Duration.Duration | string>

export const inRange = (value: number, { minimum, maximum, whole }: Range) =>
  Number.isFinite(value) && value >= minimum && value <= maximum && (whole !== true || Number.isInteger(value))

const decodeEasing = Schema.decodeUnknownResult(Easing.Easing)

const say = (value: unknown) =>
  Duration.isDuration(value) ? Duration.format(value) : typeof value === "string" ? `"${value}"` : String(value)

/**
 * A level as the timing keeps it, or why it can't be: a value out of `range`, a point whose time
 * isn't a finite Duration from 0 up or a point of `named`, points out of order, or an easing on the
 * first. `what` names the value, as `"a gain"`. Points that all hold one value are that value.
 */
export const resolve = (
  level: Level<string>,
  range: Range,
  what: string,
  named: PointTimes = new Map(),
): Resolved | string => {
  if (typeof level === "number") return inRange(level, range) ? level : `${what} of ${level}: ${range.says}`
  if (level.length === 0) return `${what} of no points: an envelope has one at least`
  const points: Array<Step> = []
  let before: { readonly time: Duration.Duration; readonly said: string } | undefined
  for (const [at, value, easing] of level) {
    const found = typeof at === "string" ? named.get(at) : undefined
    if (typeof found === "string") return `${what} with a point at "${String(at)}", ${found}`
    const time = found !== undefined ? Option.some(found) : Span.parse(at)
    if (Option.isNone(time) || !Duration.isFinite(time.value) || Duration.isNegative(time.value)) {
      const names = [...named.keys()].map((name) => `"${name}"`)
      const or = names.length === 0 ? "" : `, or a point by name: ${names.join(", ")}`
      return `${what} with a point at ${say(at)}: a point's time is a Duration from 0 up, as "1 second"${or}`
    }
    const said = found === undefined ? Duration.format(time.value) : `"${String(at)}" (${Duration.format(time.value)})`
    if (before !== undefined && Duration.isLessThan(time.value, before.time)) {
      return `${what} with a point at ${said} after one at ${before.said}: points go in order`
    }
    if (!inRange(value, range)) return `${what} with a point of ${value}: ${range.says}`
    if (easing !== undefined && before === undefined) {
      return `${what} with easing on its first point: an easing shapes the way to a point, so give it to the second`
    }
    before = { time: time.value, said }
    if (easing === undefined) {
      points.push([time.value, value])
    } else {
      const curve = decodeEasing(easing)
      if (Result.isFailure(curve)) {
        return `${what} at ${said} needs an Easing curve, such as Easing.easeOut: ${curve.failure.message}`
      }
      points.push([time.value, value, curve.success])
    }
  }
  const [first, ...rest] = points
  if (first === undefined) return `${what} of no points`
  // Points that all hold one value are that value: however they're eased, it doesn't move.
  if (rest.every(([, value]) => value === first[1])) return first[1]
  return [[first[0], first[1]], ...rest]
}

/**
 * Where a point named `name` may be so that each of `levels` keeps its points in order, the other
 * names at their `named` times: `around` if it may be there, or the nearest time it may be. For a
 * point whose time isn't known yet, as a line's end before its take: it's checked where it can be,
 * and the level again once it's known.
 */
export const placeable = (
  levels: ReadonlyArray<Level<string> | undefined>,
  name: string,
  named: PointTimes,
  around: Duration.Duration,
): Duration.Duration => {
  let earliest = Duration.zero
  let latest = Duration.infinity
  for (const level of levels) {
    if (level === undefined || typeof level === "number") continue
    const times = level.map(([at]) => {
      if (at === name) return undefined
      const found = typeof at === "string" ? named.get(at) : undefined
      if (typeof found === "string") return undefined
      const time = found !== undefined ? Option.some(found) : Span.parse(at)
      return Option.getOrUndefined(time)
    })
    for (const [index, [at]] of level.entries()) {
      if (at !== name) continue
      for (const time of times.slice(0, index)) if (time !== undefined) earliest = Duration.max(earliest, time)
      for (const time of times.slice(index + 1)) if (time !== undefined) latest = Duration.min(latest, time)
    }
  }
  return Duration.isGreaterThan(earliest, latest) ? around : Duration.max(earliest, Duration.min(latest, around))
}

/** A fade as the timing keeps it, or why it can't be: a length that isn't a finite Duration from 0 up. */
export const resolveFade = (fade: Fade, what: string): ResolvedFade | string => {
  const given = typeof fade === "object" && fade !== null && "over" in fade ? fade : { over: fade, easing: undefined }
  const over = Span.parse(given.over)
  if (Option.isNone(over) || !Duration.isFinite(over.value) || Duration.isNegative(over.value)) {
    return `${what} over ${say(given.over)}: a fade takes a finite Duration from 0 up, as "1 second"`
  }
  if (given.easing === undefined) return { over: over.value }
  const curve = decodeEasing(given.easing)
  if (Result.isFailure(curve)) return `${what} needs an Easing curve, such as Easing.easeOut: ${curve.failure.message}`
  return { over: over.value, easing: curve.success }
}

// Quieter than this is silence: a gain moves in decibels down to it, and below it is nothing.
const floor = -60
// Leave the Float32 mix enough precision for its limiter to attenuate an overshoot back to unity.
const ceiling = 20 * Math.log10(2 ** 23)

/** A gain in decibels, silence at the floor, -60 dB. */
export const decibels = (gain: number) => (gain > 0 ? Math.max(floor, 20 * Math.log10(gain)) : floor)
/** A gain from decibels, silence at the floor and held to the mixer's numeric headroom above it. */
export const fromDecibels = (level: number) => (level <= floor ? 0 : 10 ** (Math.min(ceiling, level) / 20))

/** Whether a level is silence all the way: a gain of 0, or of points all 0. */
export const isSilent = (level: Resolved) =>
  typeof level === "number" ? level === 0 : level.every(([, value]) => value === 0)

/** Whether a level stays where it is. */
export const isSteady = (level: Resolved): level is number => typeof level === "number"

/**
 * A level's value `seconds` after what it moves starts, moving by its `scale`, held to `range`
 * whatever its easings do.
 */
export const valueAt = (level: Resolved, { minimum, maximum }: Range, scale: Scale): ((seconds: number) => number) => {
  if (typeof level === "number") return () => level
  const heard = (value: number) =>
    scale === "decibels" ? decibels(value) : scale === "logarithm" ? Math.log(value) : value
  const back = (value: number) =>
    scale === "decibels" ? fromDecibels(value) : scale === "logarithm" ? Math.exp(value) : value
  const bounded = (value: number) => Math.min(maximum, Math.max(minimum, back(value)))
  const [first, ...rest] = level
  const start = Duration.toSeconds(first[0])
  let at = start
  let value = heard(first[1])
  const before = bounded(value)
  // The resolved points are already ordered. Prepare their spans and deltas once.
  const segments = rest.map(([time, target, easing]) => {
    const end = Duration.toSeconds(time)
    const to = heard(target)
    const segment = {
      start: at,
      end,
      duration: end - at,
      from: value,
      delta: to - value,
      easing: easing ?? Easing.linear,
    }
    at = end
    value = to
    return segment
  })
  const after = bounded(value)
  return (seconds) => {
    if (seconds < start) return before
    // Find the first segment ending strictly after this sample. A jump skips any
    // zero-length segments and starts from the last point at that time.
    let low = 0
    let high = segments.length
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2)
      const segment = segments[mid]
      if (segment !== undefined && seconds < segment.end) high = mid
      else low = mid + 1
    }
    const segment = segments[low]
    if (segment === undefined) return after
    const progress = (seconds - segment.start) / segment.duration
    return bounded(segment.from + segment.delta * Easing.evaluate(segment.easing, progress))
  }
}

/**
 * The gain `seconds` after a fade starts. Move between silence and 1 in decibels, running its
 * easing forwards in elapsed time whether it comes in or goes out.
 */
export const fadeAt = ({ over, easing }: ResolvedFade, direction: "in" | "out"): ((seconds: number) => number) => {
  const length = Duration.toSeconds(over)
  const curve = easing ?? Easing.linear
  const from = direction === "in" ? 0 : 1
  const to = 1 - from
  return (seconds) => {
    if (seconds >= length) return to
    if (seconds <= 0) return from
    const gain = from + (to - from) * Easing.evaluate(curve, seconds / length)
    return Math.min(1, fromDecibels(floor - floor * gain))
  }
}

/** How long a cut edge ramps between silence and full level, so a hard cut doesn't click. */
export const cutEdgeSeconds = 0.004

/**
 * Raised-cosine micro-fade at sample `offset` inside a `count`-sample span at `rate` Hz.
 * Applied only where corte cuts into or cuts off a waveform; returns `undefined` when neither edge
 * is cut so whole sounds pass through unchanged sample for sample.
 */
export const cutEdgeGain = (
  rate: number,
  count: number,
  cutIn: boolean,
  cutOut: boolean,
): ((offset: number) => number) | undefined => {
  if ((!cutIn && !cutOut) || count <= 0) return undefined
  const ramp = Math.round(cutEdgeSeconds * rate)
  const cap = cutIn && cutOut ? Math.max(1, Math.floor(count / 2)) : count
  const fadeIn = cutIn ? Math.min(ramp, cap) : 0
  const fadeOut = cutOut ? Math.min(ramp, cap) : 0
  if (fadeIn === 0 && fadeOut === 0) return undefined
  const tail = count - fadeOut
  return (offset) => {
    let gain = 1
    if (fadeIn > 0 && offset < fadeIn) {
      gain *= 0.5 * (1 - Math.cos((Math.PI * offset) / fadeIn))
    }
    if (fadeOut > 0 && offset >= tail) {
      gain *= 0.5 * (1 - Math.cos((Math.PI * (count - 1 - offset)) / fadeOut))
    }
    return gain
  }
}
