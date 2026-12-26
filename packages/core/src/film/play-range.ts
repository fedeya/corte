import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type * as Types from "effect/Types"
import type { PlayRange } from "../footage.ts"
import { rates } from "./footage-clip.ts"
import * as Placement from "./play-time.ts"
import * as Span from "@corte/runtime/Span"
import type { InvalidValueError } from "./timing.ts"
import * as Timeline from "./timeline.ts"

// Check every branch of a union, including saved options shared between calls.
export type ExactOptions<Allowed, O> = Types.NoExcessProperties<
  Allowed,
  Record<O extends unknown ? keyof O : never, never>
>

type Kind = "sound" | "footage"

export const rateOf = (kind: Kind, name: string, rate = 1): Effect.Effect<number, InvalidValueError> =>
  Number.isFinite(rate) && rate >= rates.minimum && rate <= rates.maximum
    ? Effect.succeed(rate)
    : Timeline.refuse(
        kind,
        `${name} plays at a rate of ${rate}: a rate is from ${rates.minimum} to ${rates.maximum}, 1 as it is and 2 twice as fast`,
      )

const read = (kind: Kind, name: string, field: string, input: Span.PictureSpan) => {
  const span = Span.parse(input)
  return Option.isSome(span) && Duration.isFinite(span.value)
    ? Effect.succeed(Duration.toSeconds(span.value))
    : Timeline.refuse(
        kind,
        `${name} plays with ${field} of ${String(input)}: use a finite time such as "2 seconds" or a Duration`,
      )
}

const seconds = (value: number) => Duration.format(Duration.seconds(value))

/** Resolve the source interval and its duration in the film together, before placing any media. */
export const rangeOf = Effect.fnUntraced(function* (kind: Kind, name: string, source: number, options: PlayRange) {
  const rate = yield* rateOf(kind, name, options.rate)
  if ("trimStart" in options) {
    return yield* Timeline.refuse(kind, `${name} uses trimStart: use from instead, as in { from: "1 second" }`)
  }
  if (kind === "footage" && ("sync" in options || "offset" in options)) {
    return yield* Timeline.refuse(kind, `${name} uses sync or offset: only Sound.play places a sound by a cue`)
  }
  if ("to" in options && "length" in options) {
    return yield* Timeline.refuse(
      kind,
      `${name} plays with both to and length: give its out point or its length in the film`,
    )
  }
  const from = "from" in options ? yield* read(kind, name, "from", options.from) : 0
  if (from < 0 || from >= source) {
    return yield* Timeline.refuse(
      kind,
      `${name} plays from ${String(options.from)}: a clip starts from 0 up to before its end, ${seconds(source)}`,
    )
  }
  let to = source
  let counted: Duration.Duration | undefined
  if ("length" in options) {
    const count = Span.frames(options.length)
    if (count !== undefined && kind === "footage") {
      counted = yield* Timeline.frameLength(yield* Timeline.Timeline, kind, name, yield* Timeline.now, count)
    }
    const film = counted === undefined ? yield* read(kind, name, "length", options.length) : Duration.toSeconds(counted)
    if (film <= 0) {
      return yield* Timeline.refuse(
        kind,
        `${name} plays for ${String(options.length)}: a clip's length is some time, finite and more than none`,
      )
    }
    to = Duration.toSeconds(Placement.outPoint(from, film, rate))
    if (to > source + Placement.atEnd) {
      return yield* Timeline.refuse(
        kind,
        `${name} plays for ${String(options.length)} at a rate of ${rate} from ${seconds(from)}: that's ${seconds(film * rate)} of it, past its end, ${seconds(source)}. Play it for ${seconds((source - from) / rate)} at most, or from earlier`,
      )
    }
  } else if ("to" in options) {
    const out = yield* read(kind, name, "to", options.to)
    if (out <= from || out > source + Placement.atEnd) {
      return yield* Timeline.refuse(
        kind,
        `${name} plays to ${String(options.to)}: a clip ends after where it starts, ${seconds(from)}, and by its end, ${seconds(source)}`,
      )
    }
    to = out
  }
  to = Duration.toSeconds(Duration.seconds(Math.min(to, source)))
  const length = counted ?? Placement.elapsed(from, to, rate)
  // A frame count places the end directly, even if the source ended just short.
  const at = (time: number) => (time === to ? length : Placement.elapsed(from, time, rate))
  if (Duration.isZero(length)) {
    return yield* Timeline.refuse(kind, `${name} plays for less than a nanosecond: select a longer range`)
  }
  const points = new Map<string, Duration.Duration | string>([
    ["start", Duration.zero],
    ["end", length],
  ])
  return { from, to, rate, at, length, points }
})

export type Range = Effect.Success<ReturnType<typeof rangeOf>>
