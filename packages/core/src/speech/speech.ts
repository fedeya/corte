import { pcm16 } from "@corte/runtime/Wav"
import type * as Sound from "../sound.ts"

export { type Sound, SpeechError, Transcriber } from "./line.ts"
export { Voice } from "./voice.ts"

/**
 * A take made in TypeScript, as a voice's `speak` returns one: a 16-bit WAV of one channel, or a left
 * and a right, from samples from -1 to 1 at `sampleRate` a second, clipped past them, as
 * `Sound.fromSamples` takes them for a sound. A shorter channel is padded with silence.
 *
 * ```ts
 * import { Speech } from "corte-video"
 * import { Effect } from "effect"
 *
 * // A voice that hums a second of A for whatever it's given to say.
 * class Hum extends Speech.Voice<Hum>()("film/Hum") {}
 *
 * const a = Float32Array.from({ length: 48_000 }, (_, sample) => 0.2 * Math.sin((2 * Math.PI * 440 * sample) / 48_000))
 *
 * export const cast = Hum.toLayer({ speak: (lines) => Effect.succeed(lines.map(() => Speech.wav({ sampleRate: 48_000, channels: [a] }))) })
 * ```
 *
 * @category lines
 */
export const wav = ({
  sampleRate,
  channels,
}: {
  readonly sampleRate: number
  readonly channels: Sound.Channels
}): Uint8Array => pcm16(channels, sampleRate)
