import { Effect, FileSystem, Path, Schema } from "effect"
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

const Hertz = Schema.Finite.check(Schema.isBetween({ minimum: 20, maximum: 20_000 }))
const Unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

/**
 * A sound effect on one clip, applied before the clip is mixed. `Audio.megaphone`, `radio`,
 * `telephone` and `hall` are chains of them, ready to use.
 */
export const Filter = Schema.Union([
  /** Cuts what is below `frequency`, in hertz: thinner, as through a small speaker. */
  Schema.Struct({ kind: Schema.Literal("highpass"), frequency: Hertz }),
  /** Cuts what is above `frequency`, in hertz: muffled, as through a wall. */
  Schema.Struct({ kind: Schema.Literal("lowpass"), frequency: Hertz }),
  /** Overdrive, from 0, clean, to 1, broken up. */
  Schema.Struct({ kind: Schema.Literal("drive"), amount: Unit }),
  /** Repeats `delay` seconds apart, each `decay` times as loud as the one before. */
  Schema.Struct({ kind: Schema.Literal("echo"), delay: Schema.Finite.check(Schema.isBetween({ minimum: 0.01, maximum: 2 })), decay: Unit }),
])
export type Filter = typeof Filter.Type

/** A voice through a megaphone: thin, loud and a little broken. */
export const megaphone: ReadonlyArray<Filter> = [
  { kind: "highpass", frequency: 550 }, { kind: "lowpass", frequency: 3400 }, { kind: "drive", amount: 0.6 },
]
/** A voice on the radio. */
export const radio: ReadonlyArray<Filter> = [
  { kind: "highpass", frequency: 250 }, { kind: "lowpass", frequency: 5000 }, { kind: "drive", amount: 0.2 },
]
/** A voice on the phone. */
export const telephone: ReadonlyArray<Filter> = [{ kind: "highpass", frequency: 400 }, { kind: "lowpass", frequency: 3200 }]
/** A voice in a big empty hall. */
export const hall: ReadonlyArray<Filter> = [{ kind: "echo", delay: 0.09, decay: 0.4 }]

/** Starts a clip when another ends: the clip whose `id` is `clip`, plus `gap` frames, which may be negative. */
export const After = Schema.Struct({
  clip: Schema.NonEmptyString,
  gap: Schema.optionalKey(Schema.Int),
})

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
  /** Sound effects on this clip alone, in order. */
  filters: Schema.optionalKey(Schema.Array(Filter)),
  /** A name other clips can come `after`. */
  id: Schema.optionalKey(Schema.NonEmptyString),
  /** Start when another clip ends instead of at `startFrame`: lines said one after another. */
  after: Schema.optionalKey(After),
})
export type Clip = typeof Clip.Type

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

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length))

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

/** Length in seconds of WAV or FLAC bytes, read from their headers; `undefined` when they don't say. */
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
 * nothing tells. Synthesized speech must be resolved to its WAV first.
 */
export const playedFrames = Effect.fn("Audio.playedFrames")(function* (clip: Clip, fps: number) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const source = clip.source
  if (source.kind === "speech") {
    return yield* new AudioError({ message: `"${source.text}" is speech that was never synthesized: prepare the composition with a Speech.Synthesizer` })
  }
  const bytes = source.kind === "wav" ? source.bytes : yield* (typeof source.path === "string"
    ? Effect.succeed(path.resolve(source.path))
    : path.fromFileUrl(source.path)).pipe(
    Effect.flatMap((file) => fs.readFile(file)),
    Effect.mapError((cause) => new AudioError({ message: `Cannot read the audio of ${String(source.path)}`, cause })),
  )
  const seconds = audioSeconds(bytes)
  const heard = seconds === undefined ? undefined : Math.max(1, Math.ceil((seconds - (clip.trimStartInFrames ?? 0) / fps) * fps))
  return heard === undefined ? clip.durationInFrames : Math.min(heard, clip.durationInFrames ?? heard)
})

const decodeClips = Schema.decodeUnknownEffect(Schema.Array(Clip))

/**
 * Starts every clip that comes `after` another when that one ends, plus its `gap`: lines said one
 * after another, however long each turns out. The clips they follow need an `id`, and audio whose
 * length is known: WAV, FLAC, or a synthesized line. A clip keeps the end of the window it was
 * given, so a line placed after the end of its scene is an error.
 */
export const place = Effect.fn("Audio.place")(function* (timeline: TimelineInput, fps: number) {
  if (!timeline.clips.some((clip) => clip.after !== undefined)) return timeline
  const clips = yield* decodeClips(timeline.clips).pipe(
    Effect.mapError((cause) => new AudioError({ message: `Invalid audio clip: ${cause.message}`, cause })),
  )
  const ids = new Map<string, number>()
  for (const [index, clip] of clips.entries()) {
    if (clip.id === undefined) continue
    if (ids.has(clip.id)) return yield* new AudioError({ message: `Two audio clips have the id "${clip.id}"` })
    ids.set(clip.id, index)
  }
  const starts: Array<number | undefined> = clips.map((clip) => clip.after === undefined ? clip.startFrame ?? 0 : undefined)
  const lengths = new Map<number, number>()
  const length = Effect.fnUntraced(function* (index: number) {
    const known = lengths.get(index)
    if (known !== undefined) return known
    const clip = clips[index]
    const frames = clip === undefined ? undefined : yield* playedFrames(clip, fps)
    if (frames === undefined) {
      return yield* new AudioError({ message: `Cannot tell how long the clip "${clip?.id}" lasts to start another after it: use WAV or FLAC audio, or give it a durationInFrames` })
    }
    lengths.set(index, frames)
    return frames
  })
  // Each pass places the clips whose clip to follow has a start; a pass that places none means a loop.
  for (let placed = true; placed;) {
    placed = false
    for (const [index, clip] of clips.entries()) {
      if (starts[index] !== undefined || clip.after === undefined) continue
      const followed = ids.get(clip.after.clip)
      if (followed === undefined) return yield* new AudioError({ message: `No audio clip has the id "${clip.after.clip}" to come after` })
      const start = starts[followed]
      if (start === undefined) continue
      starts[index] = Math.max(0, start + (yield* length(followed)) + (clip.after.gap ?? 0))
      placed = true
    }
  }
  const loop = clips.findIndex((_, index) => starts[index] === undefined)
  if (loop !== -1) return yield* new AudioError({ message: `The clips that come after "${clips[loop]?.after?.clip}" go round in a circle` })
  for (const [index, clip] of timeline.clips.entries()) {
    const start = starts[index] ?? 0
    if (clip.after !== undefined && clip.durationInFrames !== undefined && (clip.startFrame ?? 0) + clip.durationInFrames <= start) {
      return yield* new AudioError({
        message: `The clip after "${clip.after.clip}" would start at frame ${start}, after its scene ends at frame ${(clip.startFrame ?? 0) + clip.durationInFrames}`,
      })
    }
  }
  return {
    ...timeline,
    clips: timeline.clips.map((clip, index) => {
      const start = starts[index] ?? 0
      if (clip.after === undefined) return clip
      const { after: _after, ...rest } = clip
      // The window it was given ends where it ended: a sequence's scene.
      const end = clip.durationInFrames === undefined ? undefined : (clip.startFrame ?? 0) + clip.durationInFrames
      return { ...rest, startFrame: start, ...(end === undefined ? {} : { durationInFrames: end - start }) }
    }),
  }
})
