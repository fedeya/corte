import { Context, type Effect, Schema } from "effect"

/** A line for a voice to say. `voice`, `language` and `speed` mean what the engine says they mean. */
export const Line = Schema.Struct({
  text: Schema.NonEmptyString,
  voice: Schema.optionalKey(Schema.NonEmptyString),
  language: Schema.optionalKey(Schema.NonEmptyString),
  speed: Schema.optionalKey(Schema.Finite),
})
export type Line = typeof Line.Type

export class SpeechError extends Schema.TaggedError<SpeechError>()("SpeechError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/**
 * Says lines out loud: a local model, a cloud service, or a fake in a test. `Speech.layer` is
 * Supertonic 3, running on this machine.
 */
export class Synthesizer extends Context.Service<Synthesizer, {
  /** The engine, model and settings. It keys the cache: a new model or setting means new takes. */
  readonly id: string
  /** Says the lines in order, each as a mono WAV. */
  readonly speak: (lines: ReadonlyArray<Line>) => Effect.Effect<ReadonlyArray<Uint8Array>, SpeechError>
}>()("corte/Speech/Synthesizer") {}
