import type { Sound } from "../speech/speech.ts"
import * as Context from "effect/Context"
import * as Schema from "effect/Schema"
import * as Effect from "effect/Effect"
import * as Film from "../film/value.ts"
import type { Viewport } from "../scene.ts"
import type { Format, RenderOptions, Selection } from "./movie.ts"
import { findShot } from "../film/shots.ts"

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

// CPU capacity, also used for work that holds no full frames.
export const defaultConcurrency = Effect.sync(() =>
  Math.max(1, Math.min(16, globalThis.navigator?.hardwareConcurrency ?? 4)),
)

// Read when the render starts, after film preparation.
export const AvailableMemory = Context.Reference<Effect.Effect<number>>("corte/Movie/AvailableMemory", {
  defaultValue: () => Effect.sync(() => process.availableMemory()),
})

type Mode = "frames" | "record" | "incremental"

// Estimate the working set in units of an RGBA frame. Streaming pixels needs a surface and
// readback. Recording also keeps frames ahead of encoders and buffers for conversion. Holding
// RGBA for a cache write, compressing it and copying it to disk roughly doubles the cost again.
// On Showcase at 1080p, 16 slots took ~1.4 GiB plain and ~3 GiB incremental, including fixed costs.
// Reserve half the available memory for the rest of the film and other programs. Cap the frame
// budget even on large hosts so a 4K render doesn't fill every core with large buffers.
export const frameBudget = ({ width, height }: Viewport, mode: Mode, available: number) => {
  const copies = mode === "frames" ? 2 : mode === "record" ? 8 : 16
  const bytes = Math.min(1024 ** 3, available / 2)
  return Math.max(1, Math.floor(bytes / (width * height * 4 * copies)))
}

export const automatic = Effect.fnUntraced(function* (size: Viewport, mode: Mode) {
  const readMemory = yield* AvailableMemory
  return Math.min(yield* defaultConcurrency, frameBudget(size, mode, yield* readMemory))
})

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
  size: Viewport,
  options: Pick<RenderOptions, "output" | "concurrency" | "processes" | "incremental">,
) {
  const requested = yield* decodeCount(options.processes ?? 1)
  const processes = formatOf(options.output) === "gif" ? 1 : Math.min(requested, count)
  const explicit = options.concurrency === undefined ? undefined : yield* decodeCount(options.concurrency)
  const concurrency =
    explicit ??
    Math.max(1, Math.floor((yield* automatic(size, options.incremental ? "incremental" : "record")) / processes))
  // x264 can emit different bytes with a different thread count. Only the number of encoders
  // in parallel should vary with memory pressure, never the threads used to encode a piece.
  const encoderCores = Math.max(1, Math.round((yield* defaultConcurrency) / processes))
  const shares = Array.from({ length: processes }, (_, lane) => ({
    lane,
    from: Math.floor((count * lane) / processes),
    to: Math.floor((count * (lane + 1)) / processes),
  }))
  return { shares, concurrency, encoderCores }
})

// Both a finished file and a film send a batch. Missing entries would move every later
// transcript to the wrong interval, so validate the correspondence before assigning words.
export const transcribeBatch = Effect.fnUntraced(function* <E, R>(
  sounds: ReadonlyArray<Sound>,
  transcribe: ((sounds: ReadonlyArray<Sound>) => Effect.Effect<ReadonlyArray<string>, E, R>) | undefined,
) {
  if (transcribe === undefined || sounds.length === 0) return []
  const batch = Schema.Array(Schema.String).check(
    Schema.isBetweenLength(sounds.length, sounds.length, {
      message: `Return one transcript for each of the ${sounds.length} sounds, in order. Use an empty string for no words.`,
    }),
  )
  return yield* Schema.decodeEffect(batch)(yield* transcribe(sounds))
})
