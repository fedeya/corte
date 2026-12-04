import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import { FrameIndex } from "./internal/frame.ts"
import { pcm16 } from "./internal/wav.ts"

const FileUrl = Schema.URL.check(Schema.makeFilter((url) => url.protocol === "file:" || "Expected a file: URL"))

const Source = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("file"), path: Schema.Union([Schema.NonEmptyString, FileUrl]) }),
  Schema.Struct({
    kind: Schema.Literal("wav"),
    bytes: Schema.Uint8Array,
    /** What made it, for `corte timeline` to list it by: a film's sounds carry their own name. */
    name: Schema.optionalKey(Schema.NonEmptyString),
  }),
])

const Hertz = Schema.Finite.check(Schema.isBetween({ minimum: 20, maximum: 20_000 }))
const Unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

/**
 * A sound effect on one clip, applied before the clip is mixed. `Audio.megaphone`, `radio`,
 * `telephone` and `hall` are chains of them, ready to use.
 *
 * @category filters
 */
export const Filter = Schema.Union([
  /** Cuts what is below `frequency`, in hertz: thinner, as through a small speaker. */
  Schema.Struct({ kind: Schema.Literal("highpass"), frequency: Hertz }),
  /** Cuts what is above `frequency`, in hertz: muffled, as through a wall. */
  Schema.Struct({ kind: Schema.Literal("lowpass"), frequency: Hertz }),
  /** Overdrive, from 0, clean, to 1, broken up. */
  Schema.Struct({ kind: Schema.Literal("drive"), amount: Unit }),
  /** Repeats `delay` seconds apart, each `decay` times as loud as the one before. */
  Schema.Struct({
    kind: Schema.Literal("echo"),
    delay: Schema.Finite.check(Schema.isBetween({ minimum: 0.01, maximum: 2 })),
    decay: Unit,
  }),
])
export type Filter = typeof Filter.Type

/**
 * A voice through a megaphone: thin, loud and a little broken.
 *
 * @category filters
 */
export const megaphone: ReadonlyArray<Filter> = [
  { kind: "highpass", frequency: 550 },
  { kind: "lowpass", frequency: 3400 },
  { kind: "drive", amount: 0.6 },
]
/**
 * A voice on the radio.
 *
 * @category filters
 */
export const radio: ReadonlyArray<Filter> = [
  { kind: "highpass", frequency: 250 },
  { kind: "lowpass", frequency: 5000 },
  { kind: "drive", amount: 0.2 },
]
/**
 * A voice on the phone.
 *
 * @category filters
 */
export const telephone: ReadonlyArray<Filter> = [
  { kind: "highpass", frequency: 400 },
  { kind: "lowpass", frequency: 3200 },
]
/**
 * A voice in a big empty hall.
 *
 * @category filters
 */
export const hall: ReadonlyArray<Filter> = [{ kind: "echo", delay: 0.09, decay: 0.4 }]

/**
 * One clip of a composition's audio: its sound, where it starts, how much of it plays and how
 * loud, and what it says, for captions and for `corte listen`.
 *
 * @category clips
 */
export const Clip = Schema.Struct({
  source: Source,
  startFrame: Schema.optionalKey(FrameIndex),
  trimStartInFrames: Schema.optionalKey(FrameIndex),
  durationInFrames: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("AudioFrameCount"))),
  gain: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  role: Schema.optionalKey(Schema.Literals(["music", "voice"])),
  /** What the clip says, for burned-in subtitles and SRT/VTT export. */
  caption: Schema.optionalKey(Schema.NonEmptyString),
  /** Who says it: subtitles can name them, and WebVTT tags the line with their voice. */
  speaker: Schema.optionalKey(Schema.NonEmptyString),
  /**
   * What a voice says, and in what language, as an ISO 639-1 code: what `corte listen` checks it
   * can make out in the mix, when the caption says something else, such as a translation.
   */
  script: Schema.optionalKey(
    Schema.Struct({ text: Schema.NonEmptyString, language: Schema.optionalKey(Schema.NonEmptyString) }),
  ),
  /** Sound effects on this clip alone, in order. */
  filters: Schema.optionalKey(Schema.Array(Filter)),
})
export type Clip = typeof Clip.Type

/**
 * A composition's audio as data: its clips, and whether music ducks under the voices.
 *
 * @category timelines
 */
export const Timeline = Schema.Struct({ clips: Schema.Array(Clip), duckMusic: Schema.optionalKey(Schema.Boolean) })
/**
 * A timeline as it's written, before it's decoded: what a composition's `audio` gives.
 *
 * @category timelines
 */
export type TimelineInput = typeof Timeline.Encoded

/**
 * The audio couldn't be built or mixed: `message` says why, and `cause` holds what failed.
 *
 * @category errors
 */
export class AudioError extends Schema.TaggedError<AudioError>()("AudioError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/**
 * A composition's audio: a timeline, or an Effect that builds one, such as a score synthesized
 * in TypeScript. The Effect runs once, the first time the audio or the captions are needed.
 *
 * @category timelines
 */
export type Declaration = TimelineInput | Effect.Effect<TimelineInput, unknown>

// A tagged error with no message field has an empty `message`: its tag says more.
const describe = (cause: unknown) => (cause instanceof Error && cause.message !== "" ? cause.message : String(cause))

/**
 * The timeline a declaration stands for.
 *
 * @category timelines
 */
export const resolve = (declaration: Declaration | undefined): Effect.Effect<TimelineInput | undefined, AudioError> =>
  declaration === undefined
    ? Effect.undefined
    : Effect.isEffect(declaration)
      ? declaration.pipe(
          Effect.mapError(
            (cause) => new AudioError({ message: `Could not prepare the audio timeline: ${describe(cause)}`, cause }),
          ),
        )
      : Effect.succeed(declaration)

const ascii = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length))

const headerSeconds = (bytes: Uint8Array): number | undefined => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length >= 42 && ascii(bytes, 0, 4) === "fLaC") {
    // STREAMINFO: 20-bit sample rate, then 36-bit total sample count, from byte 18.
    const sampleRate = (view.getUint8(18) << 12) | (view.getUint8(19) << 4) | (view.getUint8(20) >> 4)
    const samples = (view.getUint8(21) & 0x0f) * 2 ** 32 + view.getUint32(22)
    return sampleRate === 0 || samples === 0 ? undefined : samples / sampleRate
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") {
    let byteRate = 0
    for (let at = 12; at + 8 <= bytes.length;) {
      const id = ascii(bytes, at, 4)
      const size = view.getUint32(at + 4, true)
      // The byte rate is the fmt chunk's 8th to 11th bytes, after the chunk's own 8-byte header.
      if (id === "fmt " && at + 20 <= bytes.length) byteRate = view.getUint32(at + 16, true)
      // Streamed WAVs leave the data size at its maximum; the bytes on hand are the length.
      if (id === "data" && byteRate > 0) return Math.min(size, bytes.length - at - 8) / byteRate
      at += 8 + size + (size % 2)
    }
  }
  return undefined
}

/**
 * Sound made in TypeScript as a 16-bit WAV, for a clip's `{ kind: "wav", bytes }`: one channel, or
 * a left and a right, as samples from -1 to 1, clipped past them. A score synthesized for a whole
 * film goes in as one clip; a shorter channel is padded with silence. 48 kHz unless `sampleRate` says.
 *
 * ```ts
 * import { Audio } from "corte"
 *
 * // Two seconds of A on the left and E on the right.
 * const tone = (hertz: number) =>
 *   Float32Array.from({ length: 2 * 48_000 }, (_, sample) => 0.2 * Math.sin((2 * Math.PI * hertz * sample) / 48_000))
 *
 * const audio: Audio.TimelineInput = {
 *   clips: [{ source: { kind: "wav", bytes: Audio.wav({ channels: [tone(440), tone(660)] }) }, role: "music" }],
 * }
 * ```
 *
 * @category clips
 */
export const wav = ({
  channels,
  sampleRate = 48_000,
}: {
  readonly channels: readonly [Float32Array] | readonly [Float32Array, Float32Array]
  readonly sampleRate?: number
}): Uint8Array => pcm16(channels, sampleRate)

/**
 * Length in seconds of WAV or FLAC bytes, read from their headers; `undefined` when they don't say.
 *
 * @category lengths
 */
export const audioSeconds = (bytes: Uint8Array): number | undefined => {
  try {
    return headerSeconds(bytes)
  } catch {
    // A header cut short says nothing about the length.
    return undefined
  }
}

/**
 * How many frames a clip plays: its WAV or FLAC audio from `trimStartInFrames`, cut by its
 * `durationInFrames`. Other formats are only as long as `durationInFrames` says; `undefined` when
 * nothing tells.
 *
 * @category lengths
 */
export const playedFrames = Effect.fn("Audio.playedFrames")(function* (clip: Clip, fps: number) {
  const heard = yield* heardFrames(clip, fps)
  return heard === undefined ? clip.durationInFrames : Math.min(heard, clip.durationInFrames ?? heard)
})

/**
 * How many frames a clip's WAV or FLAC audio lasts from `trimStartInFrames`, however long its
 * window.
 *
 * @category lengths
 */
export const heardFrames = Effect.fn("Audio.heardFrames")(function* (clip: Clip, fps: number) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const source = clip.source
  const bytes =
    source.kind === "wav"
      ? source.bytes
      : yield* (
          typeof source.path === "string" ? Effect.succeed(path.resolve(source.path)) : path.fromFileUrl(source.path)
        ).pipe(
          Effect.flatMap((file) => fs.readFile(file)),
          Effect.mapError(
            (cause) => new AudioError({ message: `Cannot read the audio of ${String(source.path)}`, cause }),
          ),
        )
  const seconds = audioSeconds(bytes)
  return seconds === undefined
    ? undefined
    : Math.max(1, Math.ceil((seconds - (clip.trimStartInFrames ?? 0) / fps) * fps))
})

const decodeClips = Schema.decodeUnknownEffect(Schema.Array(Clip))

const invalidClips = (cause: Schema.SchemaError) =>
  new AudioError({ message: `Invalid audio clip: ${cause.message}`, cause })

/**
 * Something in a timeline that is likely a mistake, at the frame where it happens.
 *
 * @category timelines
 */
export interface Problem {
  readonly frame: number
  readonly message: string
}

/**
 * What a timeline likely gets wrong: voices of different speakers talking over each other,
 * and voices cut short by their clip's `durationInFrames`. A speaker over themselves is taken as meant.
 *
 * @category timelines
 */
export const problems = Effect.fn("Audio.problems")(function* (timeline: TimelineInput | undefined, fps: number) {
  const clips = timeline === undefined ? [] : yield* decodeClips(timeline.clips).pipe(Effect.mapError(invalidClips))
  const voices = yield* Effect.forEach(
    clips.filter((clip) => clip.role === "voice"),
    Effect.fnUntraced(function* (clip) {
      const start = clip.startFrame ?? 0
      const heard = yield* heardFrames(clip, fps)
      const played = heard === undefined ? clip.durationInFrames : Math.min(heard, clip.durationInFrames ?? heard)
      return { clip, start, end: played === undefined ? undefined : start + played, heard }
    }),
  )
  const who = (clip: Clip) => {
    const line = clip.caption ?? clip.script?.text ?? "a voice"
    return clip.speaker === undefined ? `"${line}"` : `${clip.speaker} ("${line}")`
  }
  const found: Array<Problem> = []
  for (const voice of voices) {
    const window = voice.clip.durationInFrames
    if (voice.heard !== undefined && window !== undefined && voice.heard > window) {
      found.push({
        frame: voice.start + window,
        message: `${who(voice.clip)} is cut short: it runs ${voice.heard - window} frames past its clip's durationInFrames`,
      })
    }
  }
  for (const [index, first] of voices.entries()) {
    for (const second of voices.slice(index + 1)) {
      if (first.end === undefined || second.end === undefined) continue
      const overlap = Math.min(first.end, second.end) - Math.max(first.start, second.start)
      const sameSpeaker = first.clip.speaker !== undefined && first.clip.speaker === second.clip.speaker
      if (overlap > 0 && !sameSpeaker) {
        found.push({
          frame: Math.max(first.start, second.start),
          message: `${who(first.clip)} and ${who(second.clip)} talk over each other for ${overlap} frames`,
        })
      }
    }
  }
  return [...found].sort((a, b) => a.frame - b.frame)
})
