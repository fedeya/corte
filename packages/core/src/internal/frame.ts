import * as Schema from "effect/Schema"

// Its own module so the audio, animation and composition modules can share it without a cycle.
// It is public as `Composition.FrameIndex`.
/**
 * A frame number: a whole number from 0.
 *
 * @category models
 */
export const FrameIndex = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("FrameIndex"))
export type FrameIndex = typeof FrameIndex.Type
