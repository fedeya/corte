import type { Composition } from "corte"
import { soundtrack } from "../../packages/core/src/internal/film-sound.ts"

/** What a prepared film's mix plays: each sound and line rendered as a WAV, from the frame it starts on. */
export const clipsOf = <E>(prepared: Composition.Prepared<E>) =>
  prepared.layout === undefined ? [] : soundtrack(prepared.layout, prepared.video.fps)
