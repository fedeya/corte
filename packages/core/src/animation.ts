import * as Cause from "effect/Cause"
import * as Schema from "effect/Schema"
import * as Easing from "./easing.ts"
import * as Clock from "./internal/clock.ts"
import { hash } from "./internal/hash.ts"
import * as Moment from "./moment.ts"

/**
 * A point of a track for `interpolate`: `[at, value]`, or `[at, value, easing]` to ease the way to
 * it with its own curve. `at` is a number, or, for a track read with the view's `now`,
 * `Animation.Point<Video.Edge>`: a moment of the film or a span of time into the stretch `now` is
 * of, as a window's ends are.
 *
 * @category motion
 */
export type Point<At = number> =
  | readonly [at: At, value: number]
  | readonly [at: At, value: number, easing: Easing.Easing]

/**
 * A track of numbers for `interpolate`, as data: `[at, value]` first, then each `[at, value]` or
 * `[at, value, easing]` with an `Easing` value, in ascending order of `at`, every number finite.
 * Decode a track that comes from outside the code, a file or a model's answer, with it, and the
 * points it gives are what `interpolate` takes. It fails on a track that's empty, out of order, or
 * whose first point carries an easing.
 *
 * ```ts
 * import { Animation, Easing } from "corte-video"
 * import { Schema } from "effect"
 *
 * // A camera's zoom, its points in seconds.
 * const track = Schema.decodeUnknownSync(Animation.Track)([[0, 1], [0.4, 1.3, Easing.backOut], [0.4, 1.2]])
 * export const zoom = (seconds: number) => Animation.interpolate(seconds, track)
 * ```
 *
 * @category motion
 */
export const Track = Schema.TupleWithRest(Schema.Tuple([Schema.Tuple([Schema.Finite, Schema.Finite])]), [
  Schema.Union([
    Schema.Tuple([Schema.Finite, Schema.Finite]),
    Schema.Tuple([Schema.Finite, Schema.Finite, Easing.Easing]),
  ]),
]).check(
  Schema.makeFilter(([first, ...rest]) => {
    let before = first[0]
    for (const [at] of rest) {
      if (at < before) return `A point at ${at} can't come after the one at ${before}`
      before = at
    }
    return true
  }),
)

/**
 * A track for `interpolate`, written apart from where it's read: at least a point, the first
 * without an easing. Of numbers, as `Track` decodes one, or, for a track read with the view's
 * `now`, `Animation.Track<Video.Edge>`: a camera move a film keeps as a constant.
 *
 * ```ts
 * import { Animation, Easing, Video } from "corte-video"
 *
 * const zoom: Animation.Track<Video.Edge> = [
 *   ["0 seconds", 1],
 *   ["2 seconds", 1.4, Easing.easeInOut],
 * ]
 * export const zoomAt = (now: Video.Now) => Animation.interpolate(now, zoom)
 * ```
 *
 * @category motion
 */
export type Track<At = number> = readonly [readonly [at: At, value: number], ...Array<Point<At>>]

// A track written out whose first point carries an easing, or one that may be empty, as the
// array's own `.map` gives, lacks a property named for the fix; one built from data is checked
// where it's read.
type FirstPlain<Track> = Track extends readonly [infer First, ...ReadonlyArray<unknown>]
  ? First extends readonly [unknown, unknown, unknown]
    ? Clock.Fix<"an easing eases the way to its point: the first point takes none, put it on the next">
    : unknown
  : unknown
type HasPoint<Track> = Track extends readonly [unknown, ...ReadonlyArray<unknown>]
  ? unknown
  : Clock.Fix<"a track has a point: map a non-empty array with Effect's Array.map, or check Array.isReadonlyArrayNonEmpty first">

interface Options {
  /** Linear unless given. */
  readonly easing?: Easing.Easing
}

const mistake = (message: string) => new Cause.IllegalArgumentError(message)

// The value at `t` along a track whose points `place` puts on a line, in order: between two it
// eases with the second's easing, and of two at one place the second holds from there on.
const along = <At>(
  t: number,
  track: ReadonlyArray<Point<At>>,
  place: (at: At, before: number) => number,
  easing: Easing.Easing,
): number => {
  const [first] = track
  if (first === undefined) {
    throw mistake(
      "Animation.interpolate takes a track with a point: map a non-empty array with Effect's Array.map, or check Array.isReadonlyArrayNonEmpty first",
    )
  }
  if (first[2] !== undefined) {
    throw mistake(
      "Animation.interpolate's first point takes no easing: an easing eases the way to its point, so put it on the next",
    )
  }
  let from = place(first[0], Number.NEGATIVE_INFINITY)
  let value = first[1]
  let found: number | undefined = t < from ? value : undefined
  // Every point is placed, so a mistake past where `t` is still throws. Past every point at or
  // before `t`, of two at one place the second holds; a point ahead is always later than the one
  // before it here, so the span between them isn't empty.
  for (const to of track) {
    if (to === first) continue
    const at = place(to[0], from)
    found ??= t < at ? value + (to[1] - value) * Easing.evaluate(to[2] ?? easing, (t - from) / (at - from)) : undefined
    from = at
    value = to[1]
  }
  return found ?? value
}

const readEasing = (options: Options | undefined, what: string): Easing.Easing => {
  if (options !== undefined && isEasing(options)) throw mistake(`${what} takes its easing in an option: { easing }`)
  return options?.easing ?? Easing.linear
}
const isEasing = Schema.is(Easing.Easing)

/**
 * The value along a track of points, each `[at, value]` or `[at, value, easing]`. Between two
 * points it eases with the second point's easing, or with `easing`, linear unless given; before
 * the first and after the last it holds their values. An easing eases the way to its point, so the
 * first point takes none, and a track has a point: Effect's `Array.map` keeps a non-empty array
 * non-empty, where the array's own `.map` forgets it. Its first argument says along what.
 *
 * Given the view's `now`, the points are at the film's marks, in the order the film reaches them:
 * `Animation.progress` over a window is its case of two points, and it counts the same way, each
 * mark read as the frame it falls in, so the value of a point is seen on the frame that point's
 * sound is heard in. A point's span counts from the start of the stretch `now` is of: the shot's,
 * or a window's inside `Video.during`. When its points fall is the film's to say, so their order
 * never throws: a point that a revision moved before the one written ahead of it is a step where
 * that one is, as a window whose end comes before its start jumps. Two points in one frame are a
 * step.
 *
 * Given a number, the points are at numbers, in ascending order: an angle against a level, a
 * color against a count, a camera's keyframes decoded from a file with `Animation.Track`. Two
 * points at one `at` are a step: the value jumps there. Written out, a point before the one ahead
 * of it is a mistake in the code, and throws an `IllegalArgumentError` that names them; as data,
 * `Track` fails on it instead. Seconds since a mark are a number too, so a move that starts at a
 * mark, its points in seconds, is `Animation.interpolate(Video.since(now, mark), …)`, as one from
 * the stretch's start is `Animation.interpolate(now.age, [[0, 1], [2, 1.4]])`, the same as
 * `Animation.interpolate(now, [["0 seconds", 1], ["2 seconds", 1.4]])`. Nothing checks that a
 * number's points aren't frames, which is why a length of the film has the form above.
 *
 * ```ts
 * import { Array } from "effect"
 * import { Animation, Easing, Video } from "corte-video"
 * import type { Moment } from "corte-video"
 *
 * interface Word extends Moment.Range {
 *   readonly x: number
 * }
 *
 * // A ball that is over each word of a line as it's sung: the option eases every hop.
 * export const ball = (now: Video.Now, words: Array.NonEmptyReadonlyArray<Word>) =>
 *   Animation.interpolate(
 *     now,
 *     Array.map(words, (word): Animation.Point<Video.Edge> => [word.start, word.x]),
 *     { easing: Easing.easeInOut },
 *   )
 *
 * // A zoom in three moves: held, in to the drop, back out by the landing.
 * export const zoom = (now: Video.Now, drop: Moment.Moment, land: Moment.Moment) =>
 *   Animation.interpolate(now, [["0 seconds", 1], [drop, 1.2, Easing.easeIn], [land, 1]])
 *
 * // Anticipation from a mark: a small counter-move, then the jump. Its points are seconds.
 * export const lift = (now: Video.Now, mark: Moment.Moment) =>
 *   Animation.interpolate(Video.since(now, mark), [[0, 0], [0.1, -0.08, Easing.easeOut], [0.5, 1, Easing.backOut]])
 *
 * // A needle against a level in dB.
 * export const needle = (db: number) => Animation.interpolate(db, [[-60, 8], [-6, 540]])
 * ```
 *
 * @category motion
 */
export function interpolate<const Points extends ReadonlyArray<Point>>(
  t: number,
  track: Points & NoInfer<HasPoint<Points> & FirstPlain<Points>>,
  options?: Options,
): number
export function interpolate<const Points extends ReadonlyArray<Point<Clock.Edge>>>(
  now: Clock.Now,
  track: Points & NoInfer<HasPoint<Points> & FirstPlain<Points>>,
  options?: Options,
): number
export function interpolate(
  first: number | Clock.Now,
  track: ReadonlyArray<Point<number | Clock.Edge>>,
  options?: Options,
): number {
  const easing = readEasing(options, "Animation.interpolate")
  if (typeof first === "number") {
    return along(
      first,
      track,
      (at, before) => {
        if (typeof at !== "number") {
          throw mistake(
            "Animation.interpolate over a number takes points at numbers: for points at the film's marks or spans in words, pass the view's `now`",
          )
        }
        if (at < before) throw mistake(`A point at ${at} can't come after the one at ${before}`)
        return at
      },
      easing,
    )
  }
  if (!Clock.isClock(first)) {
    throw mistake(
      Moment.isMoment(first)
        ? "Animation.interpolate takes the view's `now`, not its moment `now.at`"
        : "Animation.interpolate takes the view's `now`, with points at the film's marks, or a number, with points at numbers",
    )
  }
  // Each point by how long ago the film reached it, so the track is read at 0. A point that falls
  // before the one written ahead of it is a step where that one is.
  return along(
    0,
    track,
    (at, before) => {
      if (typeof at === "number") {
        throw mistake(
          `Animation.interpolate over the view's \`now\` takes points at the film's marks or at spans in words, such as "0.4 seconds", not at the bare number ${at}: for points in seconds, pass now.age`,
        )
      }
      return Math.max(before, -Clock.place(first, Clock.read({ start: at })).opened)
    },
    easing,
  )
}

/**
 * How far along, from 0 to 1, clamped, through `easing`, linear unless given. Its first argument
 * says along what.
 *
 * Given the view's `now`, how far the film is through a window, from 0 where it opens to 1 where
 * it closes, counted as `Video.Window` says: 0 up to the frame its start falls in, 1 from the
 * frame its end falls in, so what arrives on a mark arrives on the frame that mark's sound is
 * heard in. A window with no length jumps: 0 before its start's frame, 1 from it. Without a
 * window, through the stretch the view is in; eased, that's the window `{}`. It's the way to say
 * how far through a length of the film: an entrance, an exit, a move between two marks. What runs
 * past its end and comes back is its `easing`: `Easing.backOut`, or a curve of the film's own.
 *
 * Given a number, how far it is from `from` to `to`: a level, an angle, a count of beats. Where
 * `to` isn't past `from` it jumps at `to`. The two don't mix: the film's time takes a window, a
 * number takes numbers.
 *
 * ```ts
 * import { Animation, Easing, Video } from "corte-video"
 * import type { Moment } from "corte-video"
 *
 * export const moves = (now: Video.Now, drop: Moment.Moment, land: Moment.Moment, line: Moment.Range) => ({
 *   // Into the shot, and out of it.
 *   enter: Animation.progress(now, { length: "0.8 seconds" }, { easing: Easing.easeOut }),
 *   leave: 1 - Animation.progress(now, { last: "0.4 seconds" }),
 *   // Between two marks, from a mark for a while, and up to a mark.
 *   fall: Animation.progress(now, { start: drop, end: land }, { easing: Easing.easeIn }),
 *   slam: 2 - Animation.progress(now, { start: land, length: "0.35 seconds" }, { easing: Easing.backOut }),
 *   lead: Animation.progress(now, { end: line.start, length: "0.3 seconds" }),
 *   // Through a line, and through the shot.
 *   read: Animation.progress(now, line),
 *   whole: Animation.progress(now),
 * })
 *
 * // How full a meter is, from a level between -60 and 0 dB, and a pop a beat long.
 * export const full = (level: number) => Animation.progress(level, { from: -60, to: 0 }, { easing: Easing.easeOut })
 * export const pop = (beats: number) => Animation.progress(beats, { from: 0, to: 1 }, { easing: Easing.backOut })
 * ```
 *
 * @category motion
 */
export function progress(t: number, span: Between, options?: Options): number
export function progress(now: Clock.Now): number
export function progress(now: Clock.Now, window: Clock.Window, options?: Options): number
export function progress<const W extends object>(
  now: Clock.Now,
  window: W & NoInfer<Clock.Checked<W>>,
  options?: Options,
): number
export function progress(first: number | Clock.Now, second?: Between | Clock.Written, options?: Options): number {
  const easing = readEasing(options, "Animation.progress")
  if (typeof first === "number") {
    if (
      typeof second !== "object" ||
      second === null ||
      !("from" in second) ||
      typeof second.from !== "number" ||
      typeof second.to !== "number"
    ) {
      throw mistake(
        "Animation.progress over a number takes { from, to } as numbers: for a length of the film in words, pass the view's `now` and a window",
      )
    }
    if ("easing" in second) {
      throw mistake(
        "Animation.progress takes its easing after the span: Animation.progress(t, { from, to }, { easing })",
      )
    }
    return Easing.evaluate(easing, between(first, second))
  }
  if (!Clock.isClock(first)) {
    throw mistake(
      Moment.isMoment(first)
        ? "Animation.progress takes the view's `now`, not its moment `now.at`"
        : "Animation.progress takes the view's `now` and a window, or a number and { from, to }: it has no data-last form",
    )
  }
  if (second === undefined) return Easing.evaluate(easing, Clock.throughStretch(first))
  if (typeof second === "object" && second !== null && ("from" in second || "to" in second)) {
    throw mistake(
      'Animation.progress over the view\'s `now` takes a window, such as { start: mark, length: "0.4 seconds" }: `from` and `to` are for a number',
    )
  }
  return Easing.evaluate(easing, Clock.through(Clock.place(first, Clock.read(second))))
}

/** Two numbers to say how far between: `from`, where it's 0, and `to`, where it's 1. */
interface Between {
  readonly from: number
  readonly to: number
}

// How far `t` is from `from` to `to`, unclamped: where `to` isn't past `from` it jumps at `to`.
const between = (t: number, { from, to }: Between): number => {
  if (to <= from) return t < to ? 0 : 1
  const length = to - from
  // Halve finite endpoints when their difference exceeds the range of a number.
  return length === Infinity && Number.isFinite(from) && Number.isFinite(to)
    ? (t / 2 - from / 2) / (to / 2 - from / 2)
    : (t - from) / length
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
