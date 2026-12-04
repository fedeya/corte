import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { FrameIndex, Spec } from "./composition.ts"
import type * as Cut from "./cut.ts"
import * as Rate from "./internal/rate.ts"
import type { FrameRate } from "./internal/rate.ts"
import type * as Assets from "./render/assets.ts"
import * as Scene from "./scene.ts"
import type * as Metrics from "./text/metrics.ts"

/**
 * One subtitle: `text` shows on frames `[startFrame, endFrame)`, said by `speaker` when its voice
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
 * Where a burned-in caption is drawn: the frame, the video's size, its fonts' metrics, and the film's
 * cut, for a caption styled by the shot it's over (`Cut.at(at.cut, …)`).
 *
 * @category drawing
 */
export interface CaptionFrame {
  readonly frame: FrameIndex
  readonly video: Spec
  readonly fonts: Metrics.Fonts
  readonly cut: Cut.Shape
}

/**
 * A film's captions, from the lines said with a caption: how long each stays after its line ends, at
 * most until the next starts, and, to burn them in, how one is drawn over the picture, once over
 * every frame, transitions included. `draw` returns a frame transparent but for the caption, such as
 * `Captions.box()` or `VideoUI.overlay(Caption)`. Without it, they're only exported, by
 * `corte captions`.
 *
 * @category drawing
 */
export interface Options<E = never> {
  /** How long a caption stays after its line: a quarter of a second by default, none or more. */
  readonly linger?: Duration.Input | undefined
  readonly draw?: ((caption: Active, at: CaptionFrame) => Effect.Effect<Scene.Frame, E>) | undefined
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
    font,
    background = "#000000",
    opacity = 0.8,
    bottom = 72,
    x,
    maxWidth,
    speaker = true,
  }: {
    readonly fontSize?: number | undefined
    readonly fill?: Scene.Fill | undefined
    /** The color of the speaker's name, before the line, when its voice names one. */
    readonly speakerFill?: Scene.Fill | undefined
    /** The face to set it in, declared in `assets.fonts`; the first of them by default. */
    readonly font?: Assets.FontFile | undefined
    readonly background?: Scene.Fill | undefined
    /** The box's opacity. */
    readonly opacity?: number | undefined
    /** Distance from the frame's bottom edge to the last line's baseline. */
    readonly bottom?: number | undefined
    /**
     * Where the caption is centered across: the frame's middle by default. In vertical video, the
     * middle of the safe area, clear of the buttons down the right.
     */
    readonly x?: number | undefined
    /**
     * How wide its lines wrap: 80 percent of the frame by default, and narrower round an `x` off the
     * middle, so its box stays in the frame.
     */
    readonly maxWidth?: number | undefined
    /** Whether to name the speaker before the line, when its voice names one: yes by default. */
    readonly speaker?: boolean | undefined
  } = {}) =>
  (caption: Active, at: CaptionFrame): Effect.Effect<Scene.Frame> => {
    const { width, height } = at.video
    const named = speaker ? caption.speaker : undefined
    const center = x ?? width / 2
    const widest = Math.min(width * 0.8, 2 * Math.min(center, width - center) - fontSize)
    const line = Scene.Text({
      x: center,
      y: height - bottom,
      fontSize,
      fill,
      anchor: "middle",
      baseline: "last",
      maxWidth: maxWidth ?? Math.max(fontSize, widest),
      family: font?.name,
      box: { fill: background, opacity, padding: { x: fontSize * 0.5, y: fontSize * 0.3 }, radius: fontSize * 0.3 },
      text: named === undefined ? caption.text : `${named}  ${caption.text}`,
      runs: named === undefined ? undefined : [{ text: `${named}  `, fill: speakerFill }, { text: caption.text }],
    })
    return Effect.succeed(Scene.Frame({ width, height, root: Scene.Group({ children: [line] }) }))
  }

// A frame's start to the nearest millisecond, counted exactly at any rate.
const clock = (frame: number, fps: FrameRate, separator: "," | ".") => {
  const milliseconds = Rate.millisOf(frame, fps)
  const pad = (value: number, digits = 2) => String(value).padStart(digits, "0")
  return (
    `${pad(Math.floor(milliseconds / 3_600_000))}:${pad(Math.floor(milliseconds / 60_000) % 60)}:` +
    `${pad(Math.floor(milliseconds / 1000) % 60)}${separator}${pad(milliseconds % 1000, 3)}`
  )
}

/**
 * SubRip: each cue's speaker, when it has one, goes before its line, as `SPEAKER: line`. Its frames
 * are counted at `fps`, the film's, `prepared.video.fps`.
 *
 * @category export
 */
export const toSrt = (list: ReadonlyArray<Cue>, fps: FrameRate) =>
  list
    .map(
      (cue, index) =>
        `${index + 1}\n${clock(cue.startFrame, fps, ",")} --> ${clock(cue.endFrame, fps, ",")}\n` +
        `${cue.speaker === undefined ? "" : `${cue.speaker}: `}${cue.text}\n`,
    )
    .join("\n")

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/**
 * WebVTT: each cue's speaker, when it has one, tags its voice, as `<v SPEAKER>line`. Its frames are
 * counted at `fps`, the film's, `prepared.video.fps`.
 *
 * @category export
 */
export const toVtt = (list: ReadonlyArray<Cue>, fps: FrameRate) =>
  `WEBVTT\n\n${list
    .map(
      (cue) =>
        `${clock(cue.startFrame, fps, ".")} --> ${clock(cue.endFrame, fps, ".")}\n` +
        `${cue.speaker === undefined ? "" : `<v ${escape(cue.speaker)}>`}${escape(cue.text)}\n`,
    )
    .join("\n")}`
