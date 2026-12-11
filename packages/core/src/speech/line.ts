import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

/**
 * A line as a voice says it. Every voice is asked for its text, its pace and how it's acted, which
 * is `Speech.Voice.Line`; a model's voice adds the model, voice and language it's cast with.
 */
export interface Line {
  readonly text: string
  readonly model?: string
  readonly voice?: string
  readonly language?: string
  readonly speed?: number
  readonly intensity?: number
}

/**
 * A line couldn't be said or heard: a model isn't installed, or one failed. `message` says why, and
 * `cause` holds what failed.
 *
 * @category errors
 */
export class SpeechError extends Schema.TaggedError<SpeechError>()("SpeechError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/**
 * A sound to write down: one channel of samples, and its language when it's known.
 *
 * @category hearing
 */
export interface Sound {
  readonly samples: Float32Array
  readonly sampleRate: number
  /** An ISO 639-1 code, such as `en` or `es`; without one, the model tells. */
  readonly language?: string | undefined
}

/**
 * Hears speech and writes it down: a local model, a cloud service, or a fake in a test.
 * `Speech.transcriber` runs the model `corte install hearing` downloads, on this machine.
 *
 * @category services
 */
export class Transcriber extends Context.Service<
  Transcriber,
  {
    /** What each sound says, in order. */
    readonly transcribe: (sounds: ReadonlyArray<Sound>) => Effect.Effect<ReadonlyArray<string>, SpeechError>
  }
>()("corte/Speech/Transcriber") {}
