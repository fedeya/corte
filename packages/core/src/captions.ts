import { Effect, FileSystem, Path, Schema } from "effect"
import * as Audio from "./audio.ts"
import type { FrameIndex, Spec } from "./composition.ts"
import * as Scene from "./scene.ts"
import type * as Metrics from "./text/metrics.ts"

/** One subtitle: `text` shows on frames `[startFrame, endFrame)`. */
export const Cue = Schema.Struct({
  text: Schema.String,
  startFrame: Schema.Int,
  endFrame: Schema.Int,
})
export type Cue = typeof Cue.Type

/** The cue on screen at a frame, with how long it has been and will be there. Take it as a prop. */
export const Active = Schema.Struct({
  text: Schema.String,
  age: Schema.Int,
  remaining: Schema.Int,
})
export type Active = typeof Active.Type

export class CaptionError extends Schema.TaggedError<CaptionError>()("CaptionError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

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

const decodeClips = Schema.decodeUnknownEffect(Schema.Array(Audio.Clip))

/**
 * Cues for every clip with a `caption`, as long as its WAV or FLAC audio (cut by the clip's
 * `durationInFrames`, which other formats need). Each cue lingers a little, never into the next.
 */
export const cues = Effect.fn("Captions.cues")(function* ({ clips, fps, totalFrames, lingerFrames = Math.round(fps / 4) }: {
  readonly clips: ReadonlyArray<typeof Audio.Clip.Encoded>
  readonly fps: number
  readonly totalFrames: number
  readonly lingerFrames?: number
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const captioned = (yield* decodeClips(clips).pipe(
    Effect.mapError((cause) => new CaptionError({ message: `Invalid captioned clip: ${cause.message}`, cause })),
  )).filter((clip) => clip.caption !== undefined)
  const timed = yield* Effect.forEach(captioned, Effect.fnUntraced(function* (clip) {
    const startFrame = clip.startFrame ?? 0
    const source = clip.source
    if (source.kind === "speech") {
      return yield* new CaptionError({ message: `"${clip.caption}" is speech that was never synthesized: prepare the composition with a Speech.Synthesizer` })
    }
    const bytes = source.kind === "wav" ? source.bytes : yield* (typeof source.path === "string"
      ? Effect.succeed(path.resolve(source.path))
      : path.fromFileUrl(source.path)).pipe(
      Effect.flatMap((file) => fs.readFile(file)),
      Effect.mapError((cause) => new CaptionError({ message: `Cannot read the audio for "${clip.caption}"`, cause })),
    )
    const seconds = audioSeconds(bytes)
    // The voice sets the length; `durationInFrames` only cuts it short, as it cuts the audio.
    const spoken = seconds === undefined ? undefined : Math.max(1, Math.ceil((seconds - (clip.trimStartInFrames ?? 0) / fps) * fps))
    const frames = spoken === undefined ? clip.durationInFrames : Math.min(spoken, clip.durationInFrames ?? spoken)
    if (frames === undefined) {
      return yield* new CaptionError({
        message: `Cannot tell how long "${clip.caption}" lasts: give its clip a durationInFrames, or use WAV or FLAC audio`,
      })
    }
    return { clip, startFrame, frames }
  }))
  const ordered = [...timed].sort((a, b) => a.startFrame - b.startFrame)
  return ordered.map(({ clip, startFrame, frames }, index): Cue => ({
    text: clip.caption ?? "",
    startFrame,
    endFrame: Math.min(totalFrames, ordered[index + 1]?.startFrame ?? totalFrames, startFrame + frames + lingerFrames),
  })).filter((cue) => cue.endFrame > cue.startFrame)
})

/** The cue showing at `frame`, if any. */
export const at = (list: ReadonlyArray<Cue>, frame: number): Active | undefined => {
  const cue = list.find(({ startFrame, endFrame }) => frame >= startFrame && frame < endFrame)
  return cue === undefined ? undefined : { text: cue.text, age: frame - cue.startFrame, remaining: cue.endFrame - frame }
}

/** Where a burned-in caption is drawn: the frame, the video's size, and its fonts' metrics. */
export interface CaptionFrame {
  readonly frame: FrameIndex
  readonly video: Spec
  readonly fonts: Metrics.Fonts
}

/**
 * Burned-in captions, drawn once over every frame, transitions included: the same cues
 * `corte captions` exports. `draw` returns a frame to lay over the picture, transparent but for
 * the caption, such as `Captions.box()` or `VideoUI.overlay(Caption, …)`.
 */
export interface Options<E = never> {
  /** Frames a subtitle stays after its voice ends, at most until the next one starts. A quarter second by default. */
  readonly lingerFrames?: number
  readonly draw?: (caption: Active, at: CaptionFrame) => Effect.Effect<Scene.Frame, E>
}

/** The usual subtitle: the line, wrapped, on a rounded box centered near the bottom of the frame. */
export const box = ({
  fontSize = 44, fill = "#FFFFFF", family, background = "#000000", opacity = 0.8, bottom = 72,
}: {
  readonly fontSize?: number
  readonly fill?: Scene.Fill
  readonly family?: string
  readonly background?: Scene.Fill
  /** The box's opacity. */
  readonly opacity?: number
  /** Distance from the frame's bottom edge to the last line's baseline. */
  readonly bottom?: number
} = {}) => (caption: Active, at: CaptionFrame): Effect.Effect<Scene.Frame> => {
  const { width, height } = at.video
  return Effect.succeed(Scene.frame(at.video, Scene.group([Scene.text({
    x: width / 2, y: height - bottom, fontSize, fill, anchor: "middle", baseline: "last", maxWidth: width * 0.8,
    ...(family === undefined ? {} : { family }),
    box: { fill: background, opacity, padding: { x: fontSize * 0.5, y: fontSize * 0.3 }, radius: fontSize * 0.3 },
  }, caption.text)])))
}

const clock = (frame: number, fps: number, separator: "," | ".") => {
  const milliseconds = Math.round(frame / fps * 1000)
  const pad = (value: number, digits = 2) => String(value).padStart(digits, "0")
  return `${pad(Math.floor(milliseconds / 3_600_000))}:${pad(Math.floor(milliseconds / 60_000) % 60)}:` +
    `${pad(Math.floor(milliseconds / 1000) % 60)}${separator}${pad(milliseconds % 1000, 3)}`
}

export const toSrt = (list: ReadonlyArray<Cue>, fps: number) => list.map((cue, index) =>
  `${index + 1}\n${clock(cue.startFrame, fps, ",")} --> ${clock(cue.endFrame, fps, ",")}\n${cue.text}\n`).join("\n")

export const toVtt = (list: ReadonlyArray<Cue>, fps: number) => `WEBVTT\n\n${list.map((cue) =>
  `${clock(cue.startFrame, fps, ".")} --> ${clock(cue.endFrame, fps, ".")}\n${cue.text}\n`).join("\n")}`
