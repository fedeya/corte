import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Composition from "@corte/core/Composition"
import * as Moment from "@corte/core/Moment"
import * as Rate from "@corte/core/internal/rate"

// A position in a film as the command takes it: a frame, as before, or a moment, in seconds or as a
// timecode, which becomes a frame at the film's own rate once it has loaded. `--at 48`, `--at 1.6s`
// and `--at 00:00:01:18` are the same frame at 30 fps. A timecode is read as `Moment.formatTimecode`
// prints it, non-drop-frame: a timecode second counts the rate's nominal frames, 30 at 30000/1001.

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Sixty = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 59 }))

export const Position = Schema.Union([
  Schema.TaggedStruct("Frame", { index: NonNegativeInt }),
  Schema.TaggedStruct("Seconds", { seconds: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)) }),
  Schema.TaggedStruct("Timecode", { hours: NonNegativeInt, minutes: Sixty, seconds: Sixty, frames: NonNegativeInt }),
])
export type Position = typeof Position.Type

const frame = /^\d+$/
const seconds = /^\d+(\.\d+)?s$/
const timecode = /^\d+:\d{2}:\d{2}:\d+$/

const isPosition = (text: string) => frame.test(text) || seconds.test(text) || timecode.test(text)

const parse = (text: string): Position => {
  if (frame.test(text)) return { _tag: "Frame", index: Number(text) }
  if (seconds.test(text)) return { _tag: "Seconds", seconds: Number(text.slice(0, -1)) }
  const [hours = 0, minutes = 0, wholeSeconds = 0, frames = 0] = text.split(":").map(Number)
  return { _tag: "Timecode", hours, minutes, seconds: wholeSeconds, frames }
}

/** A position as it's written: `48`, `1.6s` or `00:00:01:18`. */
export const print = (position: Position): string => {
  const pad = (value: number) => String(value).padStart(2, "0")
  switch (position._tag) {
    case "Frame":
      return String(position.index)
    case "Seconds":
      return `${position.seconds}s`
    case "Timecode":
      return `${pad(position.hours)}:${pad(position.minutes)}:${pad(position.seconds)}:${pad(position.frames)}`
  }
}

const expected = "a frame (48), seconds (1.6s) or a timecode (00:00:01:18)"

/** One position: `48`, `1.6s` or `00:00:01:18`. */
export const PositionText = Schema.String.check(
  Schema.makeFilter((text) => isPosition(text) || `Expected ${expected}, got "${text}"`),
).pipe(Schema.decodeTo(Position, SchemaTransformation.transform({ decode: parse, encode: print })))

/** Up to 24 positions, comma separated: `0,0.4s,00:00:01:18`. */
export const PositionList = Schema.String.check(
  Schema.makeFilter((text) => {
    const items = text.split(",")
    return (items.length <= 24 && items.every(isPosition)) || `Expected up to 24 of ${expected}, comma separated`
  }),
).pipe(
  Schema.decodeTo(
    Schema.Array(Position),
    SchemaTransformation.transform({
      decode: (text: string): ReadonlyArray<Position> => text.split(",").map(parse),
      encode: (positions: ReadonlyArray<Position>) => positions.map(print).join(","),
    }),
  ),
)

// A range's two ends: every colon that leaves a position on each side. One or both may be a
// timecode, which has colons of its own, so a range of a timecode and a frame reads two ways.
const splits = (text: string): ReadonlyArray<readonly [string, string]> => {
  const parts = text.split(":")
  const found: Array<readonly [string, string]> = []
  for (let at = 1; at < parts.length; at++) {
    const start = parts.slice(0, at).join(":")
    const end = parts.slice(at).join(":")
    if (isPosition(start) && isPosition(end)) found.push([start, end])
  }
  return found
}

const ends = (text: string): readonly [string, string] | undefined => {
  const found = splits(text)
  return found.length === 1 ? found[0] : undefined
}

/**
 * From one position up to another, not counting it: `120:480`, `1s:3.5s`, `1s:00:00:03:00`. A
 * timecode next to a frame reads two ways, `00:00:00:10:60` as `00:00:00:10` to `60` or `00` to
 * `00:00:10:60`, and fails: say the frame in seconds, or both ends as timecodes.
 */
export const RangeText = Schema.String.check(
  Schema.makeFilter((text) => {
    const found = splits(text)
    if (found.length === 1) return true
    if (found.length === 0) return `Expected start:end, each ${expected}`
    return `The range "${text}" reads ${found.length} ways, ${found.map(([start, end]) => `${start} to ${end}`).join(" or ")}: say a frame in seconds (2s), or both ends as timecodes`
  }),
).pipe(
  Schema.decodeTo(
    Schema.Struct({ start: Position, end: Position }),
    SchemaTransformation.transform({
      decode: (text: string) => {
        const [start = "0", end = "0"] = ends(text) ?? []
        return { start: parse(start), end: parse(end) }
      },
      encode: ({ start, end }: { readonly start: Position; readonly end: Position }) => `${print(start)}:${print(end)}`,
    }),
  ),
)

export class TooFarError extends Schema.TaggedError<TooFarError>("corte/cli/TooFarError")("TooFarError", {
  position: Schema.String,
}) {
  override get message(): string {
    return `${this.position} is further into a film than corte counts`
  }
}

export class FrameOutOfSecondError extends Schema.TaggedError<FrameOutOfSecondError>("corte/cli/FrameOutOfSecondError")(
  "FrameOutOfSecondError",
  { position: Schema.String, fps: Moment.FrameRate },
) {
  override get message(): string {
    const nominal = Rate.nominal(this.fps)
    return nominal === this.fps
      ? `${this.position} names a frame past the ${nominal} a second this film has`
      : `${this.position} names a frame past the ${nominal} a timecode second counts at ${Rate.format(this.fps)}`
  }
}

export class ReversedRangeError extends Schema.TaggedError<ReversedRangeError>("corte/cli/ReversedRangeError")(
  "ReversedRangeError",
  { range: Schema.String, fps: Moment.FrameRate },
) {
  override get message(): string {
    return `The range ${this.range} ends before it starts, at ${Rate.format(this.fps)}`
  }
}

/** A position this film can't have: past what a moment holds, a timecode's frame past its rate, or a range that ends first. */
export class PositionError extends Schema.TaggedError<PositionError>("corte/cli/PositionError")("PositionError", {
  reason: Schema.Union([TooFarError, FrameOutOfSecondError, ReversedRangeError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

const fail = (reason: PositionError["reason"]) => Effect.fail(new PositionError({ reason }))

/**
 * The frame a position is at `fps`: a moment falls in the frame it's in, and a timecode counts the
 * rate's nominal frames a second, as `Moment.formatTimecode` prints it.
 */
export const toFrame = (
  position: Position,
  fps: Moment.FrameRate,
): Effect.Effect<Composition.FrameIndex, PositionError> => {
  switch (position._tag) {
    case "Frame":
      return Effect.succeed(Composition.FrameIndex.make(position.index))
    case "Seconds":
      return Option.match(Moment.make(Duration.seconds(position.seconds)), {
        onNone: () => fail(new TooFarError({ position: print(position) })),
        onSome: (moment) => Effect.succeed(Composition.FrameIndex.make(Moment.toFrame(moment, fps))),
      })
    case "Timecode": {
      const nominal = Rate.nominal(fps)
      return position.frames >= nominal
        ? fail(new FrameOutOfSecondError({ position: print(position), fps }))
        : Effect.succeed(
            Composition.FrameIndex.make(
              (position.hours * 3600 + position.minutes * 60 + position.seconds) * nominal + position.frames,
            ),
          )
    }
  }
}

/** A range as frames at `fps`: where it starts and how many frames it lasts. */
export const toSpan = Effect.fnUntraced(function* (
  range: { readonly start: Position; readonly end: Position },
  fps: Moment.FrameRate,
) {
  const startFrame = yield* toFrame(range.start, fps)
  const endFrame = yield* toFrame(range.end, fps)
  if (endFrame <= startFrame) {
    return yield* fail(new ReversedRangeError({ range: `${print(range.start)}:${print(range.end)}`, fps }))
  }
  return { startFrame, durationInFrames: endFrame - startFrame }
})

/** A frame as a person reads it: `frame 48 (00:00:01:18)`. */
export const describe = (frame: number, fps: Moment.FrameRate) =>
  `frame ${frame} (${Moment.formatTimecode(Moment.fromFrameUnsafe(frame, fps), fps)})`
