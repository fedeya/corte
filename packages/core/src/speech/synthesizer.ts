import { Context, type Effect, Schema } from "effect"

/** A line for a voice to say. `model`, `voice`, `language` and `speed` mean what the synthesizer says they mean. */
export const Line = Schema.Struct({
  text: Schema.NonEmptyString,
  model: Schema.optionalKey(Schema.NonEmptyString),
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
 * Says lines out loud: local models, a cloud service, or a fake in a test. `Speech.layer` runs the
 * models `corte install speech` downloads, on this machine.
 */
export class Synthesizer extends Context.Service<Synthesizer, {
  /**
   * Names what says a line: the engine, model, voice and settings. It keys the cache, so a new
   * model or setting means a new take.
   */
  readonly id: (line: Line) => string
  /** Says the lines in order, each as a mono WAV. */
  readonly speak: (lines: ReadonlyArray<Line>) => Effect.Effect<ReadonlyArray<Uint8Array>, SpeechError>
}>()("corte/Speech/Synthesizer") {}
