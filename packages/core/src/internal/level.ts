import * as Arr from "effect/Array"
import * as Duration from "effect/Duration"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Animation from "../animation.ts"

// A number in the mix that may move: a placement's gain or pan, as a number or as points over time,
// the way an animation's keyframes are, counted from where the placement starts and held at the
// last. A gain moves in decibels, so a fade sounds even; a pan moves as it is. An easing that
// overshoots is held to the value's range: a gain never below silence, a pan never past a side.

/**
 * A point of an envelope: `[at, value]`, or `[at, value, easing]` to ease the way to it, `at` counted
 * from where what it moves starts.
 *
 * @category models
 */
export type Point = readonly [at: Duration.Input, value: number, easing?: Animation.EasingName]

/**
 * A value moving over time: points `[at, value, easing?]`, in order, counted from where what it moves
 * starts. Before the first it holds the first's value, and after the last the last's; a point's
 * easing shapes the way to it, as `Animation.interpolate`'s do.
 *
 * @category models
 */
export type Envelope = readonly [Point, ...ReadonlyArray<Point>]

/**
 * A number, or one moving over time.
 *
 * @category models
 */
export type Level = number | Envelope

/**
 * How long a fade takes, eased if it says: `"0.5 seconds"`, or `{ over: "2 seconds", easing: "easeOut" }`.
 *
 * @category models
 */
export type Fade =
  | Duration.Input
  | { readonly over: Duration.Input; readonly easing?: Animation.EasingName | undefined }

const Moving = Schema.NonEmptyArray(
  Schema.Union([
    Schema.Tuple([Schema.Duration, Schema.Finite]),
    Schema.Tuple([Schema.Duration, Schema.Finite, Animation.EasingNames]),
  ]),
)

/**
 * A level as the timing keeps it: a number, or points `[at, value, easing?]`, `at` a Duration from
 * where what it moves starts.
 */
export const LevelSchema = Schema.Union([Schema.Finite, Moving])
export type Resolved = typeof LevelSchema.Type
type Step = (typeof Moving.Type)[number]

const step = (at: Duration.Duration, value: number, easing: Animation.EasingName | undefined): Step =>
  easing === undefined ? [at, value] : [at, value, easing]

/** A fade as the timing keeps it: how long, and its easing when it has one. */
export const FadeSchema = Schema.Struct({ over: Schema.Duration, easing: Schema.optionalKey(Animation.EasingNames) })
export type ResolvedFade = typeof FadeSchema.Type

/** The values a level may take: a gain's from 0 up, a pan's from -1 to 1. */
export interface Range {
  readonly minimum: number
  readonly maximum: number
}

export const gainRange: Range = { minimum: 0, maximum: Number.POSITIVE_INFINITY }
export const panRange: Range = { minimum: -1, maximum: 1 }

const inRange = (value: number, { minimum, maximum }: Range) =>
  Number.isFinite(value) && value >= minimum && value <= maximum

const isEasing = Schema.is(Animation.EasingNames)

const say = (value: unknown) => (Duration.isDuration(value) ? Duration.format(value) : String(value))

/**
 * A level as the timing keeps it, or why it can't be: a value out of `range`, a point whose time isn't
 * a finite Duration from 0 up, or points out of order. `what` names the value, as `"a gain"`.
 */
export const resolve = (level: Level, range: Range, what: string): Resolved | string => {
  if (typeof level === "number") return inRange(level, range) ? level : `${what} of ${level}`
  if (level.length === 0) return `${what} of no points: an envelope has one at least`
  const points: Array<Step> = []
  let before = Duration.zero
  for (const [at, value, easing] of level) {
    const time = Duration.fromInput(at)
    if (Option.isNone(time) || !Duration.isFinite(time.value) || Duration.isNegative(time.value)) {
      return `${what} with a point at ${say(at)}: a point's time is a Duration from 0 up`
    }
    if (Duration.isLessThan(time.value, before)) {
      return `${what} with a point at ${Duration.format(time.value)} after one at ${Duration.format(before)}: points go in order`
    }
    if (!inRange(value, range)) return `${what} with a point of ${value}`
    if (easing !== undefined && !isEasing(easing)) {
      return `${what} with a point eased by "${String(easing)}", which isn't an easing's name`
    }
    before = time.value
    points.push(step(time.value, value, easing))
  }
  const [first, ...rest] = points
  if (first === undefined) return `${what} of no points`
  // Points that all hold one value are that value: however they're eased, it doesn't move.
  return rest.every(([, value]) => value === first[1]) ? first[1] : [first, ...rest]
}

/** A fade as the timing keeps it, or why it can't be: a length that isn't a finite Duration from 0 up. */
export const resolveFade = (fade: Fade, what: string): ResolvedFade | string => {
  const given = typeof fade === "object" && fade !== null && "over" in fade ? fade : { over: fade, easing: undefined }
  const over = Duration.fromInput(given.over)
  if (Option.isNone(over) || !Duration.isFinite(over.value) || Duration.isNegative(over.value)) {
    return `${what} over ${say(given.over)}: a fade takes a finite Duration from 0 up`
  }
  if (given.easing !== undefined && !isEasing(given.easing)) {
    return `${what} eased by "${String(given.easing)}", which isn't an easing's name`
  }
  return given.easing === undefined ? { over: over.value } : { over: over.value, easing: given.easing }
}

// Quieter than this is silence: a gain moves in decibels down to it, and below it is nothing.
const floor = -60

const decibels = (gain: number) => (gain > 0 ? Math.max(floor, 20 * Math.log10(gain)) : floor)
const linear = (level: number) => (level <= floor ? 0 : 10 ** (level / 20))

/** Whether a level is silence all the way: a gain of 0, or of points all 0. */
export const isSilent = (level: Resolved) =>
  typeof level === "number" ? level === 0 : level.every(([, value]) => value === 0)

/** Whether a level stays where it is. */
export const isSteady = (level: Resolved): level is number => typeof level === "number"

/**
 * A level's value `seconds` after what it moves starts: a gain moving in decibels, anything else as
 * it is, held to `range` whatever its easings do.
 */
export const valueAt = (level: Resolved, range: Range, gain: boolean): ((seconds: number) => number) => {
  if (typeof level === "number") return () => level
  const [first, ...rest] = level.map(([at, value, easing]): Animation.Point =>
    easing === undefined
      ? [Duration.toSeconds(at), gain ? decibels(value) : value]
      : [Duration.toSeconds(at), gain ? decibels(value) : value, easing],
  )
  if (first === undefined) return () => 0
  const points: readonly [readonly [number, number], ...Array<Animation.Point>] = [[first[0], first[1]], ...rest]
  return (seconds) => {
    const value = Animation.interpolate(seconds, points)
    const heard = gain ? linear(value) : value
    return Math.min(range.maximum, Math.max(range.minimum, heard))
  }
}

/**
 * How far a fade has come `seconds` into it, as a gain from silence to 1, moving in decibels and
 * eased as it says: 0 at its start, 1 at its end and after.
 */
export const fadeAt = ({ over, easing }: ResolvedFade): ((seconds: number) => number) => {
  const length = Duration.toSeconds(over)
  const ease = Animation.Easing[easing ?? "linear"]
  return (seconds) => {
    if (seconds >= length) return 1
    if (seconds <= 0) return 0
    return Math.min(1, linear(floor - floor * ease(seconds / length)))
  }
}

/** A level as an error or `corte timeline` says it. */
export const describe = (level: Resolved): string =>
  typeof level === "number"
    ? String(level)
    : level
        .map(([at, value, easing]) => `${value} at ${Duration.format(at)}${easing === undefined ? "" : ` (${easing})`}`)
        .join(", then ")

/** A level's points `by` times as far apart: a nest played faster brings them closer. */
export const scaled = (level: Resolved, by: number): Resolved =>
  typeof level === "number" || by === 1
    ? level
    : Arr.map(level, ([at, value, easing]) => step(Duration.seconds(Duration.toSeconds(at) * by), value, easing))
