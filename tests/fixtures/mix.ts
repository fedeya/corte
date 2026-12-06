import type { Composition } from "corte"
import { soundtrack } from "../../packages/core/src/internal/film-sound.ts"
import { pcm16 } from "../../packages/core/src/internal/wav.ts"

/**
 * What a prepared film's mix plays: each sound and line from the frame it starts on, with its samples
 * also as a 16-bit WAV, at their own rate and in their own channels, to read as a file's header and
 * samples are read.
 */
export const clipsOf = <E>(prepared: Composition.Prepared<E>) =>
  (prepared.layout === undefined ? [] : soundtrack(prepared.layout, prepared.video.fps)).map((clip) => ({
    ...clip,
    wav: pcm16(clip.channels, clip.sampleRate),
  }))
