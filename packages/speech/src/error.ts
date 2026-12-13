import * as Schema from "effect/Schema"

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
