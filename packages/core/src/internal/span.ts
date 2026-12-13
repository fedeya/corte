import * as Cause from "effect/Cause"
import * as Duration from "effect/Duration"
import * as Option from "effect/Option"

// A length of time as it's written in a film: in words or as a `Duration`, never a bare number,
// which Effect reads as milliseconds where a frame count or seconds were meant. Its own module so
// `Moment`, the view's clock and `Animation` share it without a cycle; it's public as `Moment.Span`.

/** `Moment.Span`. */
export type Span = Duration.Duration | `${number} ${Duration.Unit}`

/** A `Duration` in flicks: whole milliseconds are exact, as `"0.6 seconds"` is 423,360,000. */
export const flicksOf = (span: Duration.Duration): number => {
  const nanos = Duration.toNanos(span)
  return Option.isSome(nanos)
    ? // 705,600,000 flicks a second is 0.7056 a nanosecond: rounded half away from zero.
      Number((nanos.value * 7056n + (nanos.value < 0n ? -5000n : 5000n)) / 10_000n)
    : Number.NaN
}

/** Read the two forms a film can use, including at boundaries that report a typed error. */
export const parse = (span: Span): Option.Option<Duration.Duration> =>
  Duration.isDuration(span) ? Option.some(span) : typeof span === "string" ? Duration.fromInput(span) : Option.none()

/**
 * The `Duration` a span says. What the types refuse and plain JavaScript or a cast lets through, a
 * bare number most of all, is a mistake in the code: it throws, naming `what` took it and what to
 * write.
 */
export const durationOf = (span: Span, what: string): Duration.Duration => {
  const read = parse(span)
  if (Option.isSome(read)) return read.value
  throw new Cause.IllegalArgumentError(
    typeof span === "number" || typeof span === "bigint"
      ? `${what} takes a length of time in words, such as "0.4 seconds", or a Duration: the bare number ${String(span)} doesn't say whether it's seconds, frames or milliseconds`
      : `${what} takes a length of time in words, such as "0.4 seconds", or a Duration, not ${String(span)}`,
  )
}

/** A span in flicks, read as `durationOf` reads it. */
export const read = (span: Span, what: string): number => {
  const flicks = flicksOf(durationOf(span, what))
  if (!Number.isSafeInteger(flicks)) {
    throw new Cause.IllegalArgumentError(`${what} takes a length of time a film can have, not ${String(span)}`)
  }
  return flicks
}
