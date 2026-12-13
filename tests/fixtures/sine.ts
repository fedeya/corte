import { sampleRate } from "../../packages/audio/src/signal.ts"

/** `seconds` of a sine at `frequency`, `amplitude` at its peak, in one channel. */
export const sine = (frequency: number, seconds = 1, amplitude = 0.5) =>
  Float32Array.from(
    { length: Math.round(seconds * sampleRate) },
    (_, index) => amplitude * Math.sin((2 * Math.PI * frequency * index) / sampleRate),
  )
