import * as Cause from "effect/Cause"
import * as Duration from "effect/Duration"
import * as Equal from "effect/Equal"
import * as Equivalence_ from "effect/Equivalence"
import * as Function from "effect/Function"
import * as Hash from "effect/Hash"
import * as Inspectable from "effect/Inspectable"
import * as Option from "effect/Option"
import * as Order_ from "effect/Order"
import * as Pipeable from "effect/Pipeable"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Rate from "./internal/rate.ts"
import * as Span_ from "./internal/span.ts"
import type { FrameRate } from "./internal/rate.ts"

// A point in a film, as `DateTime` is a point in real time: a whole number of flicks since the film
// began, behind an opaque value as `DateTime` and `Duration` are, so a moment is never taken for a
// number of frames or milliseconds. A flick is 1/705,600,000 of a second, the unit Oculus published
// for media timelines: one frame at every common rate (24, 25, 30, 48, 50, 60, 120) and one audio
// sample at 44.1 and 48 kHz are whole numbers of flicks, and so is a frame at 24000 / 1001,
// 30000 / 1001 and 60000 / 1001. At any rate, a frame starts at its first whole flick and frames are
// counted with exact integer division, so "has frame 48 reached the thud?" never sees 47.999…. A span between moments is a `Duration`, as everywhere in Effect.

/**
 * The key every `Moment` carries, which `isMoment` looks for.
 *
 * @category symbols
 */
export const TypeId = "~corte/Moment" as const

/**
 * Flicks in a second.
 *
 * @category constants
 */
export const flicksPerSecond = Rate.flicksPerSecond

export { FrameRate } from "./internal/rate.ts"

/**
 * A point in a film: whole flicks since it began. Read it through this module.
 *
 * @category models
 */
export interface Moment extends Equal.Equal, Pipeable.Pipeable, Inspectable.Inspectable {
  readonly [TypeId]: typeof TypeId
  /** Whole flicks since the film began. A JavaScript integer holds about 147 days of film. */
  readonly flicks: number
}

class MomentImpl extends Pipeable.Class implements Moment {
  readonly [TypeId] = TypeId
  readonly flicks: number

  constructor(flicks: number) {
    super()
    this.flicks = flicks
  }

  [Equal.symbol](that: unknown): boolean {
    return isMoment(that) && that.flicks === this.flicks
  }

  [Hash.symbol](): number {
    return Hash.number(this.flicks)
  }

  override toString(): string {
    return `${this.flicks / flicksPerSecond} seconds into the film`
  }

  toJSON() {
    return { _id: "Moment", seconds: this.flicks / flicksPerSecond, flicks: this.flicks } as const
  }

  [Inspectable.NodeInspectSymbol](): ReturnType<MomentImpl["toJSON"]> {
    return this.toJSON()
  }
}

/**
 * Whether a value is a `Moment`.
 *
 * @category guards
 */
export const isMoment = (u: unknown): u is Moment => Predicate.hasProperty(u, TypeId) && u[TypeId] === TypeId

/**
 * The moment `flicks` flicks into the film; `None` unless it's a safe integer.
 *
 * @category constructors
 */
export const fromFlicks = (flicks: number): Option.Option<Moment> =>
  Number.isSafeInteger(flicks) ? Option.some(new MomentImpl(flicks)) : Option.none()

/**
 * `fromFlicks`, throwing an `IllegalArgumentError` where `fromFlicks` gives `None`.
 *
 * @category constructors
 */
export const fromFlicksUnsafe = (flicks: number): Moment => checked(flicks, `${flicks} flicks`)

const checked = (flicks: number, what: string): Moment => {
  if (!Number.isSafeInteger(flicks)) throw new Cause.IllegalArgumentError(`${what} isn't a moment in a film`)
  return new MomentImpl(flicks)
}

/**
 * A moment, in a Schema: props, shared state and `Film.Timing` hold moments. As JSON it's its whole
 * number of flicks.
 */
export const Moment: Schema.declare<Moment> = Schema.declare(isMoment, {
  expected: "Moment",
  toCodecJson: () =>
    Schema.link<Moment>()(
      Schema.Int,
      SchemaTransformation.transform({ decode: fromFlicksUnsafe, encode: (moment) => moment.flicks }),
    ),
})

/**
 * The film's start.
 *
 * @category constructors
 */
export const zero: Moment = new MomentImpl(0)

/**
 * A length of time, as a film writes one: in words, `"0.4 seconds"`, or a `Duration`. Never a bare
 * number: Effect reads one as milliseconds, and in a film a number beside a moment is as likely
 * seconds or frames, so the types refuse it, and what gets past them throws. It may be negative,
 * `"-0.2 seconds"`, for what comes before.
 *
 * ```ts
 * import { Duration } from "effect"
 * import { Moment } from "corte-video"
 *
 * const lead: Moment.Span = "0.3 seconds"
 * const beat: Moment.Span = Duration.seconds(60 / 128)
 * export const cue = (hit: Moment.Moment) => [Moment.subtract(hit, lead), Moment.add(hit, beat)]
 * ```
 *
 * @category models
 */
export type Span = Span_.Span

/**
 * A span of time or a whole number of frames, as `"1 frame"` or `"3 frames"`.
 * A shot, transition or still counts the film's frames. A view counts its own clock's
 * frames, even inside a clip with a different rate. Use a time span for sound and for
 * motion that should last the same time at another rate.
 *
 * @category models
 */
export type PictureSpan = Span_.PictureSpan

/**
 * The moment `since` into the film, as `DateTime.make` makes a date: `"1.6 seconds"`, or a
 * `Duration`. Exact for whole milliseconds, to the nearest flick otherwise; `None` for an infinite
 * span, or one longer than a moment holds.
 *
 * @category constructors
 */
export const make = (since: Span): Option.Option<Moment> =>
  fromFlicks(Span_.flicksOf(Span_.durationOf(since, "Moment.make")))

/**
 * `make`, throwing an `IllegalArgumentError` where `make` gives `None`, as `DateTime.makeUnsafe` does.
 *
 * @category constructors
 */
export const makeUnsafe = (since: Span): Moment =>
  checked(Span_.flicksOf(Span_.durationOf(since, "Moment.makeUnsafe")), String(since))

/**
 * Where frame `frame` starts at a frame rate: its first whole flick, so the moment reads back as that
 * frame at any rate, 30000 / 1001 included. A frame between two, as slow motion draws, is the flick
 * at or after it. `None` for a frame that isn't finite. The rate is the film's, `now.fps` or
 * `video.fps`, or `Moment.FrameRate.make(30)` for a literal.
 *
 * @category constructors
 */
export const fromFrame = (frame: number, fps: FrameRate): Option.Option<Moment> =>
  Rate.isRate(fps) && Number.isFinite(frame) ? fromFlicks(Rate.frameStart(frame, fps)) : Option.none()

/**
 * `fromFrame`, throwing an `IllegalArgumentError` where `fromFrame` gives `None`.
 *
 * @category constructors
 */
export const fromFrameUnsafe = (frame: number, fps: FrameRate): Moment =>
  Option.getOrThrowWith(
    fromFrame(frame, fps),
    () =>
      new Cause.IllegalArgumentError(
        `Frame ${frame} at ${Rate.isRate(fps) ? Rate.format(fps) : Rate.problem(fps)} isn't a moment in a film`,
      ),
  )

/**
 * Seconds since the film began, for a view's arithmetic.
 *
 * @category converting
 */
export const toSeconds = (self: Moment): number => self.flicks / flicksPerSecond

/**
 * The time since the film began.
 *
 * @category converting
 */
export const toDuration = (self: Moment): Duration.Duration => Duration.seconds(toSeconds(self))

/**
 * The frame the moment falls in at a frame rate, counted exactly, at 30000 / 1001 as at 30. The rate
 * is the film's, `now.fps` or `video.fps`, or `Moment.FrameRate.make(30)`: a sample rate isn't one,
 * and doesn't type-check.
 *
 * ```ts
 * import { Moment } from "corte-video"
 *
 * const ntsc = Moment.FrameRate.make(30000 / 1001)
 * // Ten seconds of 29.97 fps is 299 frames and a bit: the moment is in frame 299.
 * export const frame = Moment.toFrame(Moment.makeUnsafe("10 seconds"), ntsc)
 * ```
 *
 * @category converting
 */
export const toFrame: { (fps: FrameRate): (self: Moment) => number; (self: Moment, fps: FrameRate): number } =
  Function.dual(2, (self: Moment, fps: FrameRate): number => Rate.frameOf(self.flicks, fps))

/**
 * The audio sample the moment falls in at `rate` samples a second, counted exactly; throws an
 * `IllegalArgumentError` for a rate that isn't a positive whole number. A frame's sound starts on
 * the sample nearest its start, which at a frame rate that doesn't divide the sample rate, such as
 * 30000 / 1001 at 48 kHz, can be one after `toSample(fromFrame(frame, fps), rate)`.
 *
 * @category converting
 */
export const toSample: { (rate: number): (self: Moment) => number; (self: Moment, rate: number): number } =
  Function.dual(2, (self: Moment, rate: number): number => countOf(self, rate))

/**
 * The moment as a timecode at a frame rate: hours, minutes, seconds and frames, `00:00:01:18`.
 *
 * It's non-drop-frame: a timecode second counts the rate's nominal frames, 30 at 30000 / 1001 and 24
 * at 24000 / 1001, so at 29.97 fps it runs 3.6 seconds an hour behind the clock. Drop-frame timecode
 * (`00:00:01;18`) isn't supported; OpenTimelineIO and DaVinci Resolve default to it at 29.97 and
 * 59.94, so set them to non-drop-frame to read corte's. `corte frame --at` reads a timecode the same
 * way.
 *
 * ```ts
 * import { Moment } from "corte-video"
 *
 * const ntsc = Moment.FrameRate.make(30000 / 1001)
 * // Frame 300 at 29.97 fps: "00:00:10:00", ten timecode seconds, 10.01 seconds of film.
 * export const timecode = Moment.formatTimecode(Moment.fromFrameUnsafe(300, ntsc), ntsc)
 * ```
 *
 * @category formatting
 */
export const formatTimecode: { (fps: FrameRate): (self: Moment) => string; (self: Moment, fps: FrameRate): string } =
  Function.dual(2, (self: Moment, fps: FrameRate): string => {
    const frames = Rate.frameOf(self.flicks, fps)
    const nominal = Rate.nominal(fps)
    const sign = frames < 0 ? "-" : ""
    const total = Math.abs(frames)
    const whole = Math.floor(total / nominal)
    const pad = (value: number, width = 2) => String(value).padStart(width, "0")
    return `${sign}${pad(Math.floor(whole / 3600))}:${pad(Math.floor(whole / 60) % 60)}:${pad(whole % 60)}:${pad(total % nominal, String(nominal - 1).length)}`
  })

/**
 * A stretch of the film between two moments, from `start` up to `end`: what the timeline returns
 * for a line, a sound, footage and a shot, and what a view takes in its props to draw by one. A
 * range is a window: `Video.during(h, line, …)`, `Animation.progress(now, line)`.
 *
 * ```ts
 * import { Schema } from "effect"
 * import { Animation, Moment, Video } from "corte-video"
 *
 * // A name tag that is on while its line is said.
 * export const Tag = Video.view({
 *   name: "Tag",
 *   props: Schema.Struct({ line: Moment.Range, name: Schema.String }),
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     Video.during(h, h.props.line, (now) =>
 *       h.label.style({ opacity: Animation.progress(now, { length: "0.2 seconds" }) }).children(h.props.name),
 *     ),
 * })
 * ```
 *
 * @category models
 */
export const Range = Schema.Struct({ start: Moment, end: Moment })
/**
 * A range, as `Range` decodes it.
 *
 * @category models
 */
export type Range = typeof Range.Type

/**
 * The moment a span later, as `DateTime.addDuration`. A span is a length of time in words,
 * `"0.5 seconds"`, or a `Duration`; a moment isn't one, nor is a bare number, so neither is added
 * by mistake. Throws an `IllegalArgumentError` past what a moment holds.
 *
 * @category math
 */
export const add: { (span: Span): (self: Moment) => Moment; (self: Moment, span: Span): Moment } = Function.dual(
  2,
  (self: Moment, span: Span): Moment =>
    checked(self.flicks + Span_.flicksOf(Span_.durationOf(span, "Moment.add")), `${String(self)} plus ${String(span)}`),
)

/**
 * The moment a span earlier; throws as `add` does.
 *
 * @category math
 */
export const subtract: { (span: Span): (self: Moment) => Moment; (self: Moment, span: Span): Moment } = Function.dual(
  2,
  (self: Moment, span: Span): Moment =>
    checked(
      self.flicks - Span_.flicksOf(Span_.durationOf(span, "Moment.subtract")),
      `${String(self)} minus ${String(span)}`,
    ),
)

/**
 * The span from `self` to `that`: negative when `that` comes first, as `DateTime.distance`.
 *
 * @category math
 */
export const distance: {
  (that: Moment): (self: Moment) => Duration.Duration
  (self: Moment, that: Moment): Duration.Duration
} = Function.dual(2, (self: Moment, that: Moment): Duration.Duration =>
  Duration.seconds((that.flicks - self.flicks) / flicksPerSecond),
)

/**
 * Earlier first.
 *
 * @category instances
 */
export const Order: Order_.Order<Moment> = Order_.mapInput(Order_.Number, (moment: Moment) => moment.flicks)

/**
 * Whether two moments are the same moment.
 *
 * @category instances
 */
export const Equivalence: Equivalence_.Equivalence<Moment> = Equivalence_.mapInput(
  Equivalence_.Number,
  (moment: Moment) => moment.flicks,
)

/**
 * Whether `self` comes before `that`.
 *
 * @category comparisons
 */
export const isLessThan = Order_.isLessThan(Order)
/**
 * Whether `self` comes before `that`, or is it.
 *
 * @category comparisons
 */
export const isLessThanOrEqualTo = Order_.isLessThanOrEqualTo(Order)
/**
 * Whether `self` comes after `that`.
 *
 * @category comparisons
 */
export const isGreaterThan = Order_.isGreaterThan(Order)
/**
 * Whether `self` comes after `that`, or is it.
 *
 * @category comparisons
 */
export const isGreaterThanOrEqualTo = Order_.isGreaterThanOrEqualTo(Order)
/**
 * Whether a moment is from `minimum` to `maximum`, both included.
 *
 * @category comparisons
 */
export const between = Order_.isBetween(Order)
/**
 * The earlier of two moments.
 *
 * @category comparisons
 */
export const min = Order_.min(Order)
/**
 * The later of two moments.
 *
 * @category comparisons
 */
export const max = Order_.max(Order)
/**
 * `self`, kept between `minimum` and `maximum`.
 *
 * @category comparisons
 */
export const clamp = Order_.clamp(Order)

// The count of `rate` a second that a moment falls in: exact, so a sample's first flick reads back as
// that sample, and the flick before it as the one before.
const countOf = (self: Moment, rate: number) => {
  if (!Number.isSafeInteger(rate) || rate <= 0) {
    throw new Cause.IllegalArgumentError(`${rate} a second isn't a rate to count a film in`)
  }
  return Number(Rate.floorDiv(BigInt(self.flicks) * BigInt(rate), BigInt(flicksPerSecond)))
}
