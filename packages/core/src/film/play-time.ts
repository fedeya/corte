import * as Duration from "effect/Duration"
import * as Span from "@corte/runtime/Span"
import * as Moment from "../moment.ts"

// The allowance rangeOf already makes for a rounded file end, in seconds.
export const atEnd = 1e-6

export const outPoint = (from: number, length: number, rate: number) => Duration.seconds(from + length * rate)

// A source timestamp may be an exact clock tick written in nanoseconds. Recover
// that tick only when converting back reproduces the author's entire Duration.
const exactFlick = (seconds: number) => {
  const duration = Duration.seconds(seconds)
  const tick = Span.flicksOf(duration)
  return Number.isSafeInteger(tick) && Duration.equals(duration, Duration.seconds(tick / Moment.flicksPerSecond))
    ? tick
    : undefined
}

// Scale a difference in one clock. Subtracting rounded nanoseconds first can
// shift a cut by several flicks at slow speed. Conversely, two distinct source
// nanoseconds can map to one flick. In that case keep both in nanoseconds.
export const elapsed = (from: number, time: number, rate: number) => {
  const start = exactFlick(from)
  const end = exactFlick(time)
  const seconds = start === undefined || end === undefined ? time - from : (end - start) / Moment.flicksPerSecond
  return Duration.seconds(seconds / rate)
}

interface Interval {
  readonly start: Moment.Moment
  readonly end: Moment.Moment
  readonly from: Duration.Duration
  readonly to: Duration.Duration
  readonly rate: number
}

export const validEnd = ({ start, end, from, to, rate }: Interval) => {
  if (!Duration.isFinite(from) || !Duration.isFinite(to)) return false
  const first = Duration.toSeconds(from)
  const length = elapsed(first, Duration.toSeconds(to), rate)
  const expected = Span.flicksOf(length)
  const actual = end.flicks - start.flicks
  if (actual > 0) {
    if (actual === expected) return true
    // An edit counted in frames places end first. Repeat frameLength's
    // conversion, without needing the original fps. Only a file-end clamp
    // can shorten the resulting source interval, never lengthen it.
    const counted = Duration.toSeconds(Moment.distance(start, end))
    const excess = Duration.toNanosUnsafe(outPoint(first, counted, rate)) - Duration.toNanosUnsafe(to)
    if (excess >= 0n && excess <= Duration.toNanosUnsafe(Duration.seconds(atEnd))) return true
  }
  return {
    path: ["end"],
    issue: `Expected end at ${start.flicks + expected} flicks for this source interval and rate, received ${end.flicks}. Place the clip again with Footage.play.`,
  }
}
