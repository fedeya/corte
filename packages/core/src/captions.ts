import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Audio from "./audio.ts"
import type { FrameIndex, Spec } from "./composition.ts"
import * as Scene from "./scene.ts"
import type * as Metrics from "./text/metrics.ts"

/**
 * One subtitle: `text` shows on frames `[startFrame, endFrame)`, said by `speaker` when the clip
 * names one.
 *
 * @category cues
 */
export const Cue = Schema.Struct({
  text: Schema.String,
  startFrame: Schema.Int,
  endFrame: Schema.Int,
  speaker: Schema.optionalKey(Schema.String),
})
export type Cue = typeof Cue.Type

/**
 * The cue on screen at a frame, with how long it has been and will be there. Take it as a prop.
 *
 * @category cues
 */
export const Active = Schema.Struct({
  text: Schema.String,
  age: Schema.Int,
  remaining: Schema.Int,
  speaker: Schema.optionalKey(Schema.String),
})
export type Active = typeof Active.Type

/**
 * Captions couldn't be timed or drawn: `message` says why, and `cause` holds what failed.
 *
 * @category errors
 */
export class CaptionError extends Schema.TaggedError<CaptionError>()("CaptionError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/**
 * Length in seconds of WAV or FLAC bytes, read from their headers; `undefined` when they don't say.
 *
 * @category cues
 */
export const audioSeconds = Audio.audioSeconds

const decodeClips = Schema.decodeUnknownEffect(Schema.Array(Audio.Clip))

/**
 * Cues for every clip with a `caption`, as long as its WAV or FLAC audio (cut by the clip's
 * `durationInFrames`, which other formats need). Each cue lingers a little, never into the next.
 *
 * @category cues
 */
export const cues = Effect.fn("Captions.cues")(function* ({
  clips,
  fps,
  totalFrames,
  lingerFrames = Math.round(fps / 4),
}: {
  readonly clips: ReadonlyArray<typeof Audio.Clip.Encoded>
  readonly fps: number
  readonly totalFrames: number
  readonly lingerFrames?: number
}) {
  const captioned = (yield* decodeClips(clips).pipe(
    Effect.mapError((cause) => new CaptionError({ message: `Invalid captioned clip: ${cause.message}`, cause })),
  )).filter((clip) => clip.caption !== undefined)
  const timed = yield* Effect.forEach(
    captioned,
    Effect.fnUntraced(function* (clip) {
      const startFrame = clip.startFrame ?? 0
      // The voice sets the length; `durationInFrames` only cuts it short, as it cuts the audio.
      const frames = yield* Audio.playedFrames(clip, fps).pipe(
        Effect.mapError(
          (cause) => new CaptionError({ message: `Cannot time "${clip.caption}": ${cause.message}`, cause }),
        ),
      )
      if (frames === undefined) {
        return yield* new CaptionError({
          message: `Cannot tell how long "${clip.caption}" lasts: give its clip a durationInFrames, or use WAV or FLAC audio`,
        })
      }
      return { clip, startFrame, frames }
    }),
  )
  const ordered = [...timed].sort((a, b) => a.startFrame - b.startFrame)
  return ordered
    .map(({ clip, startFrame, frames }, index): Cue => ({
      text: clip.caption ?? "",
      startFrame,
      endFrame: Math.min(
        totalFrames,
        ordered[index + 1]?.startFrame ?? totalFrames,
        startFrame + frames + lingerFrames,
      ),
      ...(clip.speaker === undefined ? {} : { speaker: clip.speaker }),
    }))
    .filter((cue) => cue.endFrame > cue.startFrame)
})

/**
 * The cue showing at `frame`, if any.
 *
 * @category cues
 */
export const at = (list: ReadonlyArray<Cue>, frame: number): Active | undefined => {
  const cue = list.find(({ startFrame, endFrame }) => frame >= startFrame && frame < endFrame)
  return cue === undefined
    ? undefined
    : {
        text: cue.text,
        age: frame - cue.startFrame,
        remaining: cue.endFrame - frame,
        ...(cue.speaker === undefined ? {} : { speaker: cue.speaker }),
      }
}

/**
 * Where a burned-in caption is drawn: the frame, the video's size, and its fonts' metrics.
 *
 * @category drawing
 */
export interface CaptionFrame {
  readonly frame: FrameIndex
  readonly video: Spec
  readonly fonts: Metrics.Fonts
  /** A `Sequence`'s named cues, in its frames. A film made from its timeline has none. */
  readonly cues: Audio.Cues
}

/**
 * Burned-in captions, drawn once over every frame, transitions included: the same cues
 * `corte captions` exports. `draw` returns a frame to lay over the picture, transparent but for
 * the caption, such as `Captions.box()` or `VideoUI.overlay(Caption, …)`.
 *
 * @category drawing
 */
export interface Options<E = never> {
  /** Frames a subtitle stays after its voice ends, at most until the next one starts. A quarter second by default. */
  readonly lingerFrames?: number
  readonly draw?: (caption: Active, at: CaptionFrame) => Effect.Effect<Scene.Frame, E>
}

/**
 * The usual subtitle: the line, wrapped, on a rounded box centered near the bottom of the frame.
 *
 * @category drawing
 */
export const box =
  ({
    fontSize = 44,
    fill = "#FFFFFF",
    speakerFill = "#FFD048",
    family,
    background = "#000000",
    opacity = 0.8,
    bottom = 72,
  }: {
    readonly fontSize?: number
    readonly fill?: Scene.Fill
    /** The color of the speaker's name, before the line, when the clip names one. */
    readonly speakerFill?: Scene.Fill
    readonly family?: string
    readonly background?: Scene.Fill
    /** The box's opacity. */
    readonly opacity?: number
    /** Distance from the frame's bottom edge to the last line's baseline. */
    readonly bottom?: number
  } = {}) =>
  (caption: Active, at: CaptionFrame): Effect.Effect<Scene.Frame> => {
    const { width, height } = at.video
    const line = Scene.text(
      {
        x: width / 2,
        y: height - bottom,
        fontSize,
        fill,
        anchor: "middle",
        baseline: "last",
        maxWidth: width * 0.8,
        ...(family === undefined ? {} : { family }),
        box: { fill: background, opacity, padding: { x: fontSize * 0.5, y: fontSize * 0.3 }, radius: fontSize * 0.3 },
      },
      caption.speaker === undefined ? caption.text : `${caption.speaker}  ${caption.text}`,
    )
    const named =
      caption.speaker === undefined
        ? line
        : { ...line, runs: [{ text: `${caption.speaker}  `, fill: speakerFill }, { text: caption.text }] as const }
    return Effect.succeed(Scene.frame(at.video, Scene.group([named])))
  }

const clock = (frame: number, fps: number, separator: "," | ".") => {
  const milliseconds = Math.round((frame / fps) * 1000)
  const pad = (value: number, digits = 2) => String(value).padStart(digits, "0")
  return (
    `${pad(Math.floor(milliseconds / 3_600_000))}:${pad(Math.floor(milliseconds / 60_000) % 60)}:` +
    `${pad(Math.floor(milliseconds / 1000) % 60)}${separator}${pad(milliseconds % 1000, 3)}`
  )
}

/**
 * SubRip: each cue's speaker, when it has one, goes before its line, as `SPEAKER: line`.
 *
 * @category export
 */
export const toSrt = (list: ReadonlyArray<Cue>, fps: number) =>
  list
    .map(
      (cue, index) =>
        `${index + 1}\n${clock(cue.startFrame, fps, ",")} --> ${clock(cue.endFrame, fps, ",")}\n` +
        `${cue.speaker === undefined ? "" : `${cue.speaker}: `}${cue.text}\n`,
    )
    .join("\n")

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/**
 * WebVTT: each cue's speaker, when it has one, tags its voice, as `<v SPEAKER>line`.
 *
 * @category export
 */
export const toVtt = (list: ReadonlyArray<Cue>, fps: number) =>
  `WEBVTT\n\n${list
    .map(
      (cue) =>
        `${clock(cue.startFrame, fps, ".")} --> ${clock(cue.endFrame, fps, ".")}\n` +
        `${cue.speaker === undefined ? "" : `<v ${escape(cue.speaker)}>`}${escape(cue.text)}\n`,
    )
    .join("\n")}`
