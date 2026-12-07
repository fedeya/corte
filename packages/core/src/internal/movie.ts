import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Composition from "../composition.ts"
import type { Format, Selection } from "../render/movie.ts"
import { findScene } from "./scenes.ts"

// What `corte render` and the Movie module decide a render with, apart from the public module: the
// format an output path asks for, the frames a render covers, how many frames are in flight, and the
// loudness a mix is measured against.

// The format an output path asks for, by its extension; `undefined` for one corte can't write.
export const formatOf = (output: string): Format | undefined => {
  const extension = /\.([a-z0-9]+)$/i.exec(output)?.[1]?.toLowerCase()
  return extension === "mp4" || extension === "mov" || extension === "webm" || extension === "gif"
    ? extension
    : undefined
}

// Formats that carry an alpha channel: their frames are rasterized over transparency, not black.
export const transparent = (format: Format) => format === "mov" || format === "webm"

// The frames a render or a soundtrack covers, in the composition's own: a scene's, a span of the
// composition's or of that scene's, or all of them (`undefined`). A span that runs outside fails
// with the frame that's out of range.
export const select = Effect.fnUntraced(function* <E>(prepared: Composition.Prepared<E>, { scene, span }: Selection) {
  const named = scene === undefined ? undefined : yield* findScene(prepared, scene)
  if (span === undefined) return named
  const base = named ?? {
    startFrame: Composition.FrameIndex.make(0),
    durationInFrames: prepared.video.durationInFrames,
  }
  const outside =
    span.startFrame < 0 || !Number.isInteger(span.startFrame)
      ? span.startFrame
      : span.durationInFrames < 1 || !Number.isInteger(span.durationInFrames)
        ? span.startFrame
        : span.startFrame + span.durationInFrames > base.durationInFrames
          ? span.startFrame + span.durationInFrames - 1
          : undefined
  if (outside !== undefined) {
    return yield* new Composition.FrameError({
      reason: new Composition.FrameOutOfRangeError({ frame: outside, durationInFrames: base.durationInFrames }),
    })
  }
  return {
    startFrame: Composition.FrameIndex.make(base.startFrame + span.startFrame),
    durationInFrames: span.durationInFrames,
  }
})

// One frame in flight per core, up to 16.
export const defaultConcurrency = Effect.sync(() =>
  Math.max(1, Math.min(16, globalThis.navigator?.hardwareConcurrency ?? 4)),
)

// How many frames a process renders at once, which `Movie.render` and `corte render` set from the
// frames' concurrency; unset, one per core. FFmpeg takes as many threads, so each process of a
// render split in several takes only its share of the cores: left to choose, FFmpeg takes every
// core in each, and twice the memory, for nothing.
export const FramesInFlight = Context.Reference<number | undefined>("corte/internal/FramesInFlight", {
  defaultValue: () => undefined,
})

// Frames of a movie being written that start a closed group of pictures, one an encoder's frames
// don't refer across, so the movie can be cut there and its pieces joined to others without encoding
// again: how `corte render --incremental` keeps a movie's encoded pieces. Unset, the encoder places them.
export const KeyframesAt = Context.Reference<ReadonlyArray<number> | undefined>("corte/internal/KeyframesAt", {
  defaultValue: () => undefined,
})

// Under this many dB over what plays under it, a line is hard to make out.
export const clearMargin = 6
// Platforms play videos at about this loudness, in LUFS.
export const platformLoudness = -14
