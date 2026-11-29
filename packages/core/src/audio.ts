import { Effect, Schema } from "effect"
import { FrameIndex } from "./internal/frame.ts"

const FileUrl = Schema.URL.check(
  Schema.makeFilter((url) => url.protocol === "file:" || "Expected a file: URL"),
)

const Source = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("file"),
    path: Schema.Union([Schema.NonEmptyString, FileUrl]),
  }),
  Schema.Struct({
    kind: Schema.Literal("wav"),
    bytes: Schema.Uint8Array,
  }),
  /** A line for a synthesized voice to say: see `Speech.say`. It becomes a WAV before anything plays it. */
  Schema.Struct({
    kind: Schema.Literal("speech"),
    text: Schema.NonEmptyString,
    model: Schema.optionalKey(Schema.NonEmptyString),
    voice: Schema.optionalKey(Schema.NonEmptyString),
    language: Schema.optionalKey(Schema.NonEmptyString),
    speed: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0.5, maximum: 2 }))),
  }),
])

export const Clip = Schema.Struct({
  source: Source,
  startFrame: Schema.optionalKey(FrameIndex),
  trimStartInFrames: Schema.optionalKey(FrameIndex),
  durationInFrames: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("AudioFrameCount"))),
  gain: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  role: Schema.optionalKey(Schema.Literals(["music", "voice"])),
  /** What the clip says, for burned-in subtitles and SRT/VTT export. */
  caption: Schema.optionalKey(Schema.NonEmptyString),
})

export const Timeline = Schema.Struct({
  clips: Schema.Array(Clip),
  duckMusic: Schema.optionalKey(Schema.Boolean),
})
export type TimelineInput = typeof Timeline.Encoded

export class AudioError extends Schema.TaggedError<AudioError>()("AudioError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/**
 * A composition's audio: a timeline, or an Effect that builds one, such as a score synthesized
 * in TypeScript. The Effect runs once, the first time the audio or the captions are needed.
 */
export type Declaration = TimelineInput | Effect.Effect<TimelineInput, unknown>

const describe = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)

/** The timeline a declaration stands for. */
export const resolve = (declaration: Declaration | undefined): Effect.Effect<TimelineInput | undefined, AudioError> =>
  declaration === undefined ? Effect.succeed(undefined)
  : Effect.isEffect(declaration) ? declaration.pipe(Effect.mapError((cause) =>
    new AudioError({ message: `Could not prepare the audio timeline: ${describe(cause)}`, cause })))
  : Effect.succeed(declaration)
