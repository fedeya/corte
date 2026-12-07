import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

/**
 * A line for a voice to say. `model`, `voice`, `language`, `speed` and `intensity` mean what the
 * synthesizer says they mean.
 *
 * @category lines
 */
export const Line = Schema.Struct({
  text: Schema.NonEmptyString,
  model: Schema.optionalKey(Schema.NonEmptyString),
  voice: Schema.optionalKey(Schema.NonEmptyString),
  language: Schema.optionalKey(Schema.NonEmptyString),
  speed: Schema.optionalKey(Schema.Finite),
  intensity: Schema.optionalKey(Schema.Finite),
})
export type Line = typeof Line.Type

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
 * Says lines out loud: local models, a cloud service, or a fake in a test. `Speech.layer` runs the
 * models `corte install speech` downloads, on this machine.
 *
 * @category services
 */
export class Synthesizer extends Context.Service<
  Synthesizer,
  {
    /**
     * Names what says a line: the engine, model, voice and settings. It keys the cache, so a new
     * model or setting means a new take.
     */
    readonly id: (line: Line) => string
    /** Says the lines in order, each as a mono WAV. */
    readonly speak: (lines: ReadonlyArray<Line>) => Effect.Effect<ReadonlyArray<Uint8Array>, SpeechError>
  }
>()("corte/Speech/Synthesizer") {}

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
