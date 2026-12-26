import * as Cause from "effect/Cause"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Moment from "../moment.ts"
import * as Rate from "./rate.ts"
import * as Span_ from "@corte/runtime/Span"

// The clock a view reads, and the windows it names on it. Plain data and arithmetic, apart from
// Effect UI: `Video` shares it with a frame's tree and draws by it, `Animation` animates by it, and
// `Cut` and `Look` read it outside any view. Public as `Video.Now`, `Video.since` and the rest.
//
// Everything here is counted in flicks, whole numbers: a frame's start, a mark and a span in words
// are all exact, so "is this frame at or past the mark?" never sees 0.39999….

const flicksPerSecond = Moment.flicksPerSecond

/**
 * Where a stretch of the film is at the frame being drawn. A shot is one stretch, a window
 * (`Video.during`) one inside it, with its own start.
 *
 * A view computes with seconds: `now.age` since the stretch began, `now.remaining` until it ends,
 * `Video.since(now, mark)` since a mark. A length of time is written in words, `"0.4 seconds"`,
 * and a point of the film is a `Moment`. A frame count follows this clock. `Video.frame(now)` is
 * there for what is a frame's own.
 *
 * @category shared state
 */
export const Now = Schema.Struct({
  /**
   * Seconds since the stretch began: 0 on its first frame, a frame's length more on each, below 0
   * when it's drawn early, as under a transition, and between two frames' when time is stretched,
   * as in slow motion.
   */
  age: Schema.Finite,
  /**
   * Seconds until the stretch ends: on its last frame, one frame's length, since it ends where the
   * next frame would start. With `age`, an entrance and an exit read alike, and how long the
   * stretch lasts is `age + remaining`.
   */
  remaining: Schema.Finite,
  /** Its frame rate: the film's, or the stretch's own, as a reel of 24 fps footage inside a film keeps. */
  fps: Moment.FrameRate,
  /**
   * The same instant in the film, a `Moment` from its start: what keeps time with the whole film,
   * such as a mark, the beat or a sound, reads this.
   */
  at: Moment.Moment,
})
export type Now = typeof Now.Type

// A clock's own time in whole flicks: how far into its stretch it is, and how far from its end.
const agedOf = (now: Now) => Math.round(now.age * flicksPerSecond)
const leftOf = (now: Now) => Math.round(now.remaining * flicksPerSecond)

// A whole number a hair off, as `0.1 * 30` is, is that whole number.
const whole = (value: number) => {
  const nearest = Math.round(value)
  return Math.abs(value - nearest) <= 1e-6 ? nearest : value
}

const mistake = (message: string) => new Cause.IllegalArgumentError(message)

/**
 * The stretch's frame being drawn, counted from its first, 0: a whole number, but between two when
 * time is stretched. For what is a frame's own: a frame counter, or grain that changes on every
 * frame, `Animation.random(seed, Video.frame(now))`. Ask for it here: `now.age * now.fps` is a hair
 * off a whole number on some frames. Not a unit of time: a motion written with it changes speed
 * with the film's frame rate.
 *
 * ```ts
 * import { Video } from "corte-video"
 *
 * export const Counter = Video.view({
 *   name: "Counter",
 *   reads: { time: Video.Time },
 *   view: (h) => h.label.children(`frame ${Video.frame(h.reads.time)}`),
 * })
 * ```
 *
 * @category timing
 */
export const frame = (now: Now): number => whole(now.age * now.fps)

/**
 * The moment held: the start of the pose `now` is in, counted from the stretch's start, so
 * whatever is drawn from it changes only from pose to pose. A pose lasts so many `frames`, an
 * animator's twos and threes, counted in frames on purpose, or there are `rate` of them a second
 * at any frame rate, After Effects' `posterizeTime`. A `Video.Now`, as `now` is, read with
 * `Video.since`, `Animation.progress` and the rest: its `age` and `at` are the pose's start, its
 * `remaining` what's left of the stretch from there, and its `fps` is still the film's. Which pose
 * it is, for a drawing that changes with each, is `Video.frame(held) / frames`, a whole number, or
 * `Math.round(held.age * rate)` at a rate.
 * Frames or a rate that aren't above 0 are a mistake in the code, and throw an
 * `IllegalArgumentError`.
 *
 * ```ts
 * import { Schema } from "effect"
 * import { Animation, Moment, Video } from "corte-video"
 *
 * // A walk on twos, cycling four drawings.
 * export const Walk = Video.view({
 *   name: "Walk",
 *   props: Schema.Struct({ go: Moment.Moment }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const held = Video.posterize(h.reads.time, { frames: 2 })
 *     const step = Animation.progress(held, { start: h.props.go, length: "2 seconds" })
 *     const drawing = (Video.frame(held) / 2) % 4
 *     return h.label.style({ translate: { x: step * 800, y: 0 } }).children(`walk ${drawing}`)
 *   },
 * })
 * ```
 *
 * @also stop motion, stepped animation
 * @category timing
 */
export const posterize = (
  now: Now,
  hold: { readonly frames: number; readonly rate?: never } | { readonly rate: number; readonly frames?: never },
): Now => {
  if (hold.frames !== undefined && hold.rate !== undefined) {
    throw mistake("Video.posterize holds a pose for a number of `frames`, or shows a `rate` of them a second, not both")
  }
  const count = hold.frames ?? hold.rate
  if (!(Number.isFinite(count) && count > 0)) {
    throw mistake(
      `Video.posterize holds a pose for a number of frames above 0, or shows a number of them a second above 0, not ${count}`,
    )
  }
  // How far back the pose began, in seconds, and where in the film that is.
  const [age, back, at] = (() => {
    if (hold.frames !== undefined) {
      const drawn = frame(now)
      const held = Math.floor(drawn / hold.frames) * hold.frames
      const at = Rate.shift(now.at.flicks - agedOf(now), held, now.fps)
      const back = (now.at.flicks - at) / flicksPerSecond
      return [now.age - back, back, at] as const
    }
    const held = Math.floor(whole(now.age * hold.rate)) / hold.rate
    return [held, now.age - held, now.at.flicks - Math.round((now.age - held) * flicksPerSecond)] as const
  })()
  return { age, remaining: now.remaining + back, fps: now.fps, at: Moment.fromFlicksUnsafe(at) }
}

/**
 * A moment to draw at, for `Video.at` and `VideoUI.prerender`, of something with a clock of its
 * own, as a reel inside the film: how far into it, in seconds, how long it lasts, and its rate. It
 * takes the reel's `length`, which is what's known of it, and gives a moment with what remains of
 * it. Its instant in the film, `at`, follows from its age unless given, as when a film inside the
 * film keeps its own time but stays at the outer film's instant. A film gets the moment of one of
 * its own shots from `Cut.time`, not from here.
 *
 * The rate is a plain number, as `Moment.FrameRate` decodes it: `fps: 24`, or `fps: 30000 / 1001`.
 * A rate that isn't a frame rate, such as `29.97`, an age that isn't a number, or a length below
 * zero is a mistake in the code, and throws an `IllegalArgumentError` that says which.
 *
 * ```ts
 * import { Video } from "corte-video"
 *
 * // A ten-second reel of 24 fps footage inside a film, at half speed.
 * const Reel = (h: Video.H, now: Video.Now) =>
 *   h.label.geometry({ align: "center" }).children(`reel ${Video.frame(now)}`)
 *
 * export const Screen = Video.view({
 *   name: "Screen",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     Video.at(
 *       h,
 *       { key: "reel", now: Video.makeNow({ age: h.reads.time.age / 2, length: "10 seconds", fps: 24 }) },
 *       (now) => Reel(h, now),
 *     ),
 * })
 * ```
 *
 * @category constructors
 */
export const makeNow = (options: {
  readonly age: number
  readonly length: Moment.PictureSpan
  readonly fps: number
  readonly at?: Moment.Moment
}): Now => {
  const fps = Option.getOrThrowWith(decodeRate(options.fps), () => mistake(Rate.problem(options.fps)))
  if (!Number.isFinite(options.age)) throw mistake(`Video.makeNow takes an age in seconds, not ${options.age}`)
  const drawn = whole(options.age * fps)
  const at = options.at ?? Moment.fromFlicksUnsafe(Rate.frameStart(drawn, fps))
  // Whole-frame ages and lengths must share their origin, including at rates
  // where the first flick of a frame is later than its nominal start.
  const age = Number.isSafeInteger(drawn)
    ? (at.flicks - Rate.shift(at.flicks, -drawn, fps)) / flicksPerSecond
    : options.age
  const start = at.flicks - Math.round(age * flicksPerSecond)
  const count = Span_.frames(options.length)
  const length =
    count === undefined ? Span_.read(options.length, "Video.makeNow's `length`") : Rate.shift(start, count, fps) - start
  if (!Number.isSafeInteger(length) || length < 0) {
    throw mistake(`Video.makeNow takes a length from zero up, not ${String(options.length)}`)
  }
  return { age, remaining: length / flicksPerSecond - age, fps, at }
}

/**
 * The clock of a stretch that runs over whole frames of the film, from its frame `first` up to,
 * not on, `last`, at `frame`: how a film times a shot, and itself. Its age is the time between
 * the two frames' starts, so a span of it and a mark of the film are counted from the same flicks.
 */
export const ofFrames = (
  frame: number,
  stretch: { readonly first: number; readonly last: number },
  fps: Moment.FrameRate,
): Now => {
  const at = Rate.frameStart(frame, fps)
  return {
    age: (at - Rate.frameStart(stretch.first, fps)) / flicksPerSecond,
    remaining: (Rate.frameStart(stretch.last, fps) - at) / flicksPerSecond,
    fps,
    at: Moment.fromFlicksUnsafe(at),
  }
}

const decodeRate = Schema.decodeUnknownOption(Moment.FrameRate)
const decodeNow = Schema.decodeUnknownResult(Now)

/** A moment someone built, checked where it's drawn: one that can't be is a mistake in the code. */
export const checked = (now: Now, what: string): Now => {
  const decoded = decodeNow(now)
  if (Result.isSuccess(decoded)) return decoded.success
  throw mistake(
    `${what} takes a Video.Now, as Video.makeNow and Cut.time build one: its age and what remains of it in seconds, its frame rate, fps, and its moment of the film, at. ${decoded.failure.message}`,
  )
}

// Flicks from where a frame's mark is read to `now`: a moment of the film is read as the frame it
// falls in, so this is 0 on that frame, whole frames from there on, and between two under a
// stretched clock.
const sinceMark = (now: Now, mark: Moment.Moment) =>
  now.at.flicks - Rate.frameStart(Moment.toFrame(mark, now.fps), now.fps)

/**
 * Seconds since `mark` at `now`, as the picture shows it: 0 on the frame the mark falls in, as a
 * shot starts on the frame its start falls in, below 0 before it, and whole frames of the film
 * apart from there on, whatever its frame rate. So a motion that starts on a mark the timeline
 * gave, a hit or a line, starts on the frame the hit is heard in, and lasts as long at 24 frames a
 * second as at 60. Under a stretched clock, as slow motion or a shutter's samples, it's between two
 * frames.
 *
 * It's a number for arithmetic: a turn of `t * 90` degrees, a shake that dies away. For how far
 * through a length of time from a mark and for whether something is on, name the window:
 * `Animation.progress` and `Video.within` take their lengths in words.
 *
 * ```ts
 * import { Schema } from "effect"
 * import { Animation, Easing, Moment, Video } from "corte-video"
 *
 * // A card that slams in from twice its size when the hit is heard, and shakes as it lands.
 * export const Card = Video.view({
 *   name: "Card",
 *   props: Schema.Struct({ hit: Moment.Moment }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { hit } = h.props
 *     const now = h.reads.time
 *     const scale = 2 - Animation.progress(now, { start: hit, length: "0.35 seconds" }, { easing: Easing.backOut })
 *     const t = Video.since(now, hit)
 *     const shake = t < 0 ? 0 : 10 * Math.exp(-t * 10) * Math.sin(t * 72)
 *     return h.label
 *       .geometry({ align: "center" })
 *       .style({ fontSize: 120, transform: { scale }, translate: { x: shake, y: 0 } })
 *       .children("30 fps")
 *   },
 * })
 * ```
 *
 * @category timing
 */
export const since = (now: Now, mark: Moment.Moment): number => {
  if (!Moment.isMoment(mark)) {
    throw mistake(
      `Video.since counts from a moment of the film, such as a mark the timeline returned, not from ${String(mark)}: seconds into the stretch are now.age`,
    )
  }
  return sinceMark(now, mark) / flicksPerSecond
}

/**
 * Where a window opens or closes: a moment of the film, such as a hit or the end of a line, or a
 * span of time into the stretch it's in, `"2 seconds"`.
 *
 * @category timing
 */
export type Edge = Moment.Moment | Moment.PictureSpan

/**
 * A stretch of time in a view, said one of four ways:
 *
 * - between a `start` and an `end`: `{ start: drop, end: land }`. Without a `start`, it opens with
 *   the stretch it's in; without an `end`, it closes with that stretch; `{}` is all of it.
 * - a `length` from a `start`: `{ start: hit, length: "0.4 seconds" }`, or `{ length: "2 seconds" }`
 *   for the stretch's first two seconds.
 * - a `length` up to an `end`: `{ end: line.start, length: "0.3 seconds" }`, the lead-in to a line.
 * - the `last` while of the stretch it's in: `{ last: "2 seconds" }`.
 *
 * A `start` and an `end` are each a moment of the film or a span of time into the stretch it's
 * in. A field that's there has a value: a mark that may be missing is told apart first, not
 * passed as `undefined`, which would mean the stretch's own start or end.
 *
 * A whole frame count, such as `"1 frame"` or `"2 frames"`, follows the current
 * clock's rate. Count forward from the start or back from the end, including for
 * `last`. A window saved with `Video.window` can be sampled at several rates.
 *
 * Every reader of a window counts it the same way:
 *
 * - A moment of the film is read as the frame it falls in, as a shot starts on the frame its
 *   start falls in: a window opens on its start's frame, and closes on its end's, so what arrives
 *   at its end arrives on the frame that mark's sound is heard in, and two windows that meet at a
 *   mark, `{ end: mark }` and `{ start: mark }`, never draw on the same frame.
 * - A time span is exact time from there. A window is open on every frame that starts before
 *   its end: its end is exclusive, as a shot's is, so `{ length: "2 seconds" }` and
 *   `{ start: "2 seconds" }` never draw on the same frame either. A span and a `length` aren't
 *   rounded to frames: `"0.1 seconds"` is three frames at 30 a second and 2.4 at 24, open on three.
 *
 * So a window from a mark is the plain arithmetic on `Video.since`, done exactly:
 * `Video.within(now, { start: mark, length: "0.4 seconds" })` is whether `Video.since(now, mark)`
 * is from 0 up to 0.4, and `Animation.progress` of it is that number over 0.4. On a window's last
 * open frame progress is short of 1, and a fade over it runs evenly out. Under a stretched clock,
 * as slow motion or a shutter's samples, a reader reads the instant between two frames, as
 * `Video.since` does. A window whose end is at or before its start, or whose `length` or `last`
 * is zero or below, as a revision that swaps two marks can make it, has no length: it's never
 * open, and progress through it jumps at its start.
 *
 * An end a window leaves out is its stretch's, not one of its own: the window is open for as long
 * as the stretch is drawn. A shot a transition fades out is drawn past its end, and what was on at
 * its last frame, `{ start: hit }` or `{ last: "1 second" }`, stays on through the fade; progress
 * through it holds at 1. `{ start: hit }` is so whether the hit has happened, however the shot ends.
 * What gives a window no length is what it says itself, so one with none stays closed there too:
 * `{ length: "0 seconds" }` draws nothing as its shot fades in, nor `{ last: "0 seconds" }` as it
 * fades out.
 *
 * A range is a window: a line, a sound, footage and a shot pass as they are,
 * `Video.during(h, line, …)`. It's how a view says when, not data: a view's props carry the marks,
 * `Moment.Moment` and `Moment.Range`, and the view names its windows from them. One written apart
 * from where it's used is annotated, so its length stays a span and not any string.
 *
 * ```ts
 * import { Animation, Video } from "corte-video"
 * import type { Moment } from "corte-video"
 *
 * export const dust = (now: Video.Now, land: Moment.Moment) => {
 *   const puff: Video.Window = { start: land, length: "0.1 seconds" }
 *   return Video.within(now, puff) ? 1 - Animation.progress(now, puff) : 0
 * }
 * ```
 *
 * @category timing
 */
export type Window =
  | { readonly start?: Edge; readonly end?: Edge; readonly length?: never; readonly last?: never }
  | { readonly start?: Edge; readonly length: Moment.PictureSpan; readonly end?: never; readonly last?: never }
  | { readonly end: Edge; readonly length: Moment.PictureSpan; readonly start?: never; readonly last?: never }
  | { readonly last: Moment.PictureSpan; readonly start?: never; readonly end?: never; readonly length?: never }

// Each reader of a window takes it two ways, the same to whoever calls it. The first is the window
// as it is, `Video.Window`: a range passed whole, a line or a shot, keeps its other fields, and a
// window a helper takes and passes on passes. The second is only for the compiler's message, as the
// checks on what a view reads are (`effect-ui/reads.ts`): a window written out that the first form
// refuses lacks a property named for what to change.

/** A window as it's written out, for the form of a reader that names what to change. */
export interface Written {
  readonly start?: Edge | undefined
  readonly end?: Edge | undefined
  readonly length?: Moment.PictureSpan | undefined
  readonly last?: Moment.PictureSpan | undefined
}
type Field = "start" | "end" | "length" | "last"
/** What a wrong argument lacks: a property named for the fix. */
export type Fix<Message extends string> = { readonly [K in Message]: never }
// A field the window is written with: a key it always has.
type Given<W, Key extends string> = Key extends keyof W
  ? W extends { readonly [K in Key]: W[Key] }
    ? true
    : false
  : false
type Unknown<W, Also extends string> = Exclude<keyof W, Field | Also> & string
type Missing<W> = { [K in keyof W & Field]: undefined extends W[K] ? K : never }[keyof W & Field]
// A field whose value isn't what it takes: a bare number for a length, most of all.
type Wrong<W> = {
  [K in keyof W & Field]: [Exclude<W[K], undefined>] extends [K extends "length" | "last" ? Moment.PictureSpan : Edge]
    ? never
    : K
}[keyof W & Field]
type Takes<K> = K extends "length" | "last"
  ? `\`${K & string}\` is a length of time in words, such as "0.4 seconds", or a Duration: a number doesn't say its unit`
  : `\`${K & string}\` is a moment of the film, or a span of time in words, such as "2 seconds": a number doesn't say its unit`
/** Nothing for a window written right; for one written wrong, the property that says what to change. */
export type Checked<W, Also extends string = never> = [Unknown<W, Also>] extends [never]
  ? [Wrong<W>] extends [never]
    ? [Missing<W>] extends [never]
      ? Given<W, "last"> extends true
        ? [Given<W, "start">, Given<W, "end">, Given<W, "length">] extends [false, false, false]
          ? unknown
          : Fix<"`last` is the last while of the stretch: it takes no `start`, `end` or `length`">
        : [Given<W, "start">, Given<W, "end">, Given<W, "length">] extends [true, true, true]
          ? Fix<"a `length` goes with one end: drop `start`, `end` or `length`">
          : unknown
      : Fix<`\`${Missing<W>}\` may be missing: a window's field that's there has a value, so tell the mark apart first`>
    : Fix<Takes<Wrong<W>>>
  : Fix<`\`${Unknown<W, Also>}\` isn't a window's field: it has a start, an end, a length or a last`>

// A window crosses the runtime before it sees its parent clock. Keep frame counts
// until we know the rate and which frame the window starts on.
const Distance = Schema.Union([Schema.Int, Schema.Struct({ frames: Schema.Int })])
type Distance = typeof Distance.Type
export const distance = (span: Moment.PictureSpan, what: string): Distance => {
  const frames = Span_.frames(span)
  if (frames !== undefined) return { frames }
  if (typeof span === "string" && / frames?$/.test(span)) {
    throw mistake(`${what} takes a whole frame count, such as "2 frames", not ${span}`)
  }
  return Span_.read(span, what)
}
const Bound = Schema.Union([
  Schema.TaggedStruct("Mark", { moment: Moment.Moment }),
  Schema.TaggedStruct("Into", { offset: Distance }),
])
/** A window read once, as a component's props carry it. */
export const Read = Schema.Struct({
  start: Schema.optional(Bound),
  end: Schema.optional(Bound),
  length: Schema.optional(Distance),
  last: Schema.optional(Distance),
})
export type Read = typeof Read.Type

const boundOf = (edge: Edge, what: string): typeof Bound.Type =>
  Moment.isMoment(edge)
    ? { _tag: "Mark", moment: edge }
    : { _tag: "Into", offset: distance(edge, `${what}, when it isn't a moment of the film,`) }

/**
 * Reads a window as it was written: only its `start`, `end`, `length` and `last`, so a range with
 * fields of its own passes. What the types refuse and a cast lets through is a mistake in the
 * code, and throws an `IllegalArgumentError` that says what to change.
 */
export const read = (window: Written): Read => {
  if (typeof window !== "object" || window === null) {
    throw mistake(
      `A window is said with a start, an end, a length or a last, such as { start: mark, length: "0.4 seconds" }, not with ${String(window)}`,
    )
  }
  const has = (field: Field) => Object.hasOwn(window, field)
  for (const field of ["start", "end", "length", "last"] as const) {
    if (has(field) && window[field] === undefined) {
      throw mistake(
        `A window's \`${field}\` may be missing: a window's field that's there has a value, so tell the mark apart first`,
      )
    }
  }
  if (has("last") && (has("start") || has("end") || has("length"))) {
    throw mistake("A window's `last` is the last while of the stretch: it takes no `start`, `end` or `length`")
  }
  if (has("start") && has("end") && has("length")) {
    throw mistake("A window's `length` goes with one end: drop `start`, `end` or `length`")
  }
  const { start, end, length, last } = window
  return {
    ...(start === undefined ? {} : { start: boundOf(start, "A window's `start`") }),
    ...(end === undefined ? {} : { end: boundOf(end, "A window's `end`") }),
    ...(length === undefined ? {} : { length: distance(length, "A window's `length`") }),
    ...(last === undefined ? {} : { last: distance(last, "A window's `last`") }),
  }
}

/** What tells a window from the others of its view: where it opens and how long it lasts. */
export const keyOf = ({ start, end, length, last }: Read): string => {
  const key = (d: Distance) => (typeof d === "number" ? String(d) : `${d.frames}f`)
  const bound = (edge: typeof Bound.Type | undefined) =>
    edge === undefined ? "" : edge._tag === "Mark" ? `@${edge.moment.flicks}` : key(edge.offset)
  return last === undefined
    ? `${bound(start)}${length === undefined ? "" : `+${key(length)}`}..${bound(end)}`
    : `-${key(last)}`
}

/**
 * Where `now` is in a window: flicks since it opened and flicks past where it closes, below 0 until
 * then, and whether each end is the window's own or the stretch's it's in.
 */
export interface Place {
  readonly opened: number
  readonly closed: number
  /** Whether the window says where it opens: one that doesn't opens with its stretch. */
  readonly starts: boolean
  /** Whether the window says where it closes: one that doesn't closes with its stretch. */
  readonly ends: boolean
  /**
   * Whether the window's own words give it no length: a `length` or a `last` of zero or less, or
   * an end at or before its start. It is never open, wherever its stretch is drawn.
   */
  readonly empty: boolean
}

// Move an edge, expressed as flicks since it passed. Frame lengths depend on the
// anchor: at 29 fps consecutive frames can differ by a flick.
export const move = (now: Now, since: number, by: Distance, direction: 1 | -1) => {
  if (typeof by === "number") return since - direction * by
  const target = Rate.shift(now.at.flicks - since, direction * by.frames, now.fps)
  if (!Number.isSafeInteger(target)) throw mistake(`${by.frames} frames goes beyond the time a film can have`)
  return now.at.flicks - target
}

const sinceBound = (now: Now, edge: typeof Bound.Type) =>
  edge._tag === "Mark" ? sinceMark(now, edge.moment) : move(now, agedOf(now), edge.offset, 1)

/** Finds `now` in a window of the stretch it's of. */
export const place = (now: Now, { start, end, length, last }: Read): Place => {
  if (last !== undefined) {
    const closed = -leftOf(now)
    const opened = move(now, closed, last, -1)
    return ordered(opened, closed, true, false, opened <= closed)
  }
  const opened = start === undefined ? undefined : sinceBound(now, start)
  const closed = end === undefined ? undefined : sinceBound(now, end)
  if (length !== undefined) {
    if (closed !== undefined) {
      const from = move(now, closed, length, -1)
      return ordered(from, closed, true, true, from <= closed)
    }
    const from = opened ?? agedOf(now)
    const until = move(now, from, length, 1)
    return ordered(from, until, opened !== undefined, true, from <= until)
  }
  return ordered(
    opened ?? agedOf(now),
    closed ?? -leftOf(now),
    opened !== undefined,
    closed !== undefined,
    // Two ends of its own, the second no later than the first: the time since it closed is no less
    // than the time since it opened.
    opened !== undefined && closed !== undefined && closed >= opened,
  )
}

// A window that would close before it opens has no length: it closes where it opens. Time since
// it closed is never more than time since it opened.
const ordered = (opened: number, closed: number, starts: boolean, ends: boolean, empty: boolean): Place => ({
  opened,
  closed: Math.min(opened, closed),
  starts,
  ends,
  empty,
})

/**
 * Whether the window is open where `now` is: from its start up to, not on, its end. An end it
 * leaves to its stretch isn't one of its own: whoever draws the stretch before its start or past
 * its end, as a transition draws the shot it leaves, draws what was open there. A window with no
 * length has nothing to draw there either: it is open nowhere.
 */
export const isOpen = ({ opened, closed, starts, ends, empty }: Place): boolean =>
  !empty && (!starts || opened >= 0) && (!ends || closed < 0)

/** How far through the window `now` is, from 0 to 1: one with no length jumps at its start. */
export const through = ({ opened, closed }: Pick<Place, "opened" | "closed">): number =>
  opened === closed ? (opened >= 0 ? 1 : 0) : Math.min(1, Math.max(0, opened / (opened - closed)))

/** How far through its own stretch `now` is, from 0 to 1. */
export const throughStretch = (now: Now): number => through({ opened: agedOf(now), closed: -leftOf(now) })

/**
 * The moment inside a window: its age counts from where the window opens and what remains of it to
 * where it closes. Drawn `age` seconds into it when one is given, as `Video.at` asks, and the
 * film's instant moves with it; at the same instant as `now` otherwise.
 */
export const inside = (now: Now, window: Read, age?: number): Now => {
  const { opened, closed } = place(now, window)
  if (age === undefined) {
    return { age: opened / flicksPerSecond, remaining: -closed / flicksPerSecond, fps: now.fps, at: now.at }
  }
  if (!Number.isFinite(age)) throw mistake(`Video.at draws a window at an age in seconds, not ${age}`)
  const start = now.at.flicks - opened
  const drawn = whole(age * now.fps)
  const at = Moment.fromFlicksUnsafe(Rate.shift(start, drawn, now.fps))
  const elapsed = Number.isSafeInteger(drawn) ? (at.flicks - start) / flicksPerSecond : age
  return { age: elapsed, remaining: (opened - closed) / flicksPerSecond - elapsed, fps: now.fps, at }
}

/**
 * Whether a window is open at `now`: on the frames `Video.during` would draw on. For what is on
 * or off without being drawn or not: a color, a weight, a count.
 *
 * ```ts
 * import { Video } from "corte-video"
 * import type { Moment } from "corte-video"
 *
 * // Lit for a tenth of a second from each kick, and while the line is said.
 * export const lit = (now: Video.Now, kicks: ReadonlyArray<Moment.Moment>, line: Moment.Range) =>
 *   Video.within(now, line) || kicks.some((kick) => Video.within(now, { start: kick, length: "0.1 seconds" }))
 * ```
 *
 * @category timing
 */
export function within(now: Now, window: Window): boolean
export function within<const W extends object>(now: Now, window: W & NoInfer<Checked<W>>): boolean
export function within(now: Now, window: Written): boolean {
  return isOpen(place(now, read(window)))
}

/**
 * Whether `now` is a clock at all: what an animation reader checks of its first argument, which
 * plain JavaScript, or a cast, can pass anything for.
 */
export const isClock = (now: Now): boolean =>
  typeof now === "object" && now !== null && "age" in now && "at" in now && !Moment.isMoment(now)

/**
 * Read a window once and sample it on any view clock. Like `Video.Now`, `age` is seconds
 * since the start and `remaining` seconds until the end. Either can be negative. Progress
 * runs from zero to one, jumping to one at the start of an empty window.
 * Use `Video.within` for visibility under a transition.
 *
 * ```ts
 * import { Video } from "corte-video"
 *
 * const finish = Video.window({ last: "1 second" })
 * export const fade = (now: Video.Now) => 1 - finish(now).progress
 * ```
 *
 * @category timing
 */
export function window(input: Window): (now: Now) => WindowSample
export function window<const W extends object>(input: W & NoInfer<Checked<W>>): (now: Now) => WindowSample
export function window(input: Written): (now: Now) => WindowSample {
  const bounds = read(input)
  return (now) => {
    const { opened, closed } = place(now, bounds)
    return new WindowSample({ ageFlicks: opened, remainingFlicks: 0 - closed })
  }
}

/**
 * A window on the current clock. Use `age` and `remaining` for seconds. For exact
 * comparisons between windows on the same clock, compare the whole flicks.
 *
 * @category timing
 */
export class WindowSample extends Schema.Class<WindowSample, { readonly brand: unique symbol }>("WindowSample")({
  ageFlicks: Schema.Int,
  remainingFlicks: Schema.Int,
}) {
  /** Seconds since the window opened, negative before it opens. */
  get age(): number {
    return this.ageFlicks / flicksPerSecond
  }

  /** Seconds until the window closes, negative after it closes. */
  get remaining(): number {
    return this.remainingFlicks / flicksPerSecond
  }

  /** Progress from zero to one, clamped at both ends. */
  get progress(): number {
    return through({ opened: this.ageFlicks, closed: -this.remainingFlicks })
  }
}
