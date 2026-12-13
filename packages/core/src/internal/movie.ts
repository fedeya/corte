import * as Schema from "effect/Schema"
import * as Effect from "effect/Effect"
import * as Film from "./film-value.ts"
import type { Format, Selection } from "../render/movie.ts"
import { findShot } from "./shots.ts"

// What `corte render` and the Movie module decide a render with, apart from the public module: the
// format an output path asks for, the frames a render covers, how many frames are in the works,
// and the loudness a mix is measured against.

// The format an output path asks for, by its extension; `undefined` for one corte can't write.
export const formatOf = (output: string): Format | undefined => {
  const extension = /\.([a-z0-9]+)$/i.exec(output)?.[1]?.toLowerCase()
  return extension === "mp4" || extension === "mov" || extension === "webm" || extension === "gif"
    ? extension
    : undefined
}

// Formats that carry an alpha channel: their frames are rasterized over transparency, not black.
export const transparent = (format: Format) => format === "mov" || format === "webm"

// The frames a render or a soundtrack covers, in the film's own: a shot's, a span of the
// film's or of that shot's, or all of them (`undefined`). A span that runs outside fails
// with the frame that's out of range.
export const select = Effect.fnUntraced(function* <E>(prepared: Film.Prepared<E>, { shot, span }: Selection) {
  const named = shot === undefined ? undefined : yield* findShot(prepared, shot)
  if (span === undefined) return named
  const base = named ?? { startFrame: Film.FrameIndex.make(0), durationInFrames: prepared.video.durationInFrames }
  const outside =
    span.startFrame < 0 || !Number.isInteger(span.startFrame)
      ? span.startFrame
      : span.durationInFrames < 1 || !Number.isInteger(span.durationInFrames)
        ? span.startFrame
        : span.startFrame + span.durationInFrames > base.durationInFrames
          ? span.startFrame + span.durationInFrames - 1
          : undefined
  if (outside !== undefined) {
    return yield* new Film.FrameError({
      reason: new Film.FrameOutOfRangeError({ frame: outside, durationInFrames: base.durationInFrames }),
    })
  }
  return {
    startFrame: Film.FrameIndex.make(base.startFrame + span.startFrame),
    durationInFrames: span.durationInFrames,
  }
})

// One frame in flight per core, up to 16.
export const defaultConcurrency = Effect.sync(() =>
  Math.max(1, Math.min(16, globalThis.navigator?.hardwareConcurrency ?? 4)),
)

// Under this many dB over what plays under it, a line is hard to make out.
export const clearMargin = 6
// Platforms play videos at about this loudness, in LUFS.
export const platformLoudness = -14

/** How many frames can be in flight, or processes can draw them.
 * @category rendering
 */
export const Concurrency = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }))
const decodeCount = Schema.decodeUnknownEffect(Concurrency)

// The same division feeds the progress display and the renderer. A GIF uses a single palette.
export const plan = Effect.fnUntraced(function* (
  count: number,
  options: {
    readonly output: string
    readonly concurrency?: number | undefined
    readonly processes?: number | undefined
  },
) {
  const cores = yield* defaultConcurrency
  const requested = yield* decodeCount(options.processes ?? 1)
  const processes = formatOf(options.output) === "gif" ? 1 : Math.min(requested, count)
  const concurrency = yield* decodeCount(options.concurrency ?? Math.max(1, Math.round(cores / processes)))
  const shares = Array.from({ length: processes }, (_, lane) => ({
    lane,
    from: Math.floor((count * lane) / processes),
    to: Math.floor((count * (lane + 1)) / processes),
  }))
  return { shares, concurrency }
})
