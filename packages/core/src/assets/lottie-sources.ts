import type { VectorVideo } from "./assets.ts"

/**
 * What each Lottie the film loaded is drawn from: its JSON as checked, then each picture's id and
 * bytes, for a frame's key in the frame cache, which changes when any of them does.
 */
export const lottieSources = new WeakMap<VectorVideo, ReadonlyArray<Uint8Array>>()
