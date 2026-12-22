import * as Schema from "effect/Schema"
import * as Video from "./effect-ui/vocabulary.ts"
import { FrameIndex } from "./time/frame-index.ts"
import type { OverlayView } from "./film/draw.ts"
import * as Rate from "./time/rate.ts"
import type { FrameRate } from "./time/rate.ts"
import type * as Moment from "./moment.ts"
import type * as Assets from "./assets/assets.ts"
import type * as Scene from "./scene.ts"

/**
 * One subtitle: `text` shows on frames `[startFrame, endFrame)`, said by `speaker` when its voice
 * names one. Pass `cue.startFrame` to `prepared.sceneAt` to inspect its first frame.
 *
 * @category cues
 */
export const Cue = Schema.Struct({
  text: Schema.String,
  startFrame: FrameIndex,
  endFrame: FrameIndex,
  speaker: Schema.optionalKey(Schema.String),
}).check(Schema.makeFilter(({ startFrame, endFrame }) => endFrame > startFrame || "A caption must end after it starts"))
export type Cue = typeof Cue.Type

/**
 * A film's captions follow the lines it plays, including speech from nests. Give `Film.make` a
 * `view` to burn them in above every overlay and transition. Without one the same cues are still
 * available for SRT and WebVTT.
 *
 * The view takes `Captions.Cue` as its props. Its `Video.Time` counts seconds from the cue's first
 * frame and down to its end, including any linger. `now.at` stays in film time for `Cut.at`.
 *
 * ```ts
 * import { Animation, Captions, Video } from "corte-video"
 *
 * const Caption = Video.view({
 *   name: "Caption",
 *   props: Captions.Cue,
 *   reads: { time: Video.Time },
 *   view: (h) => h.group
 *     .overlap({ padding: 64, align: { x: "center", y: "end" } })
 *     .style({ opacity: Animation.progress(h.reads.time, { length: "0.2 seconds" }) })
 *     .children(h.label.style({ fontSize: 44, fill: "#FFFFFF" }).children(h.props.text)),
 * })
 *
 * export const captions: Captions.Options = { view: Caption, linger: "0.4 seconds" }
 * ```
 *
 * @category drawing
 */
export interface Options {
  /** How long to stay after the line, up to the next caption or the film's end. Count film frames or give a time. Defaults to 250 ms. */
  readonly linger?: Moment.PictureSpan | undefined
  /**
   * A view with `props: Captions.Cue`, such as `Captions.box({ fontSize: 46 })`, or one of your
   * own that reads `h.props.text` and `h.props.speaker`. Its `Video.Time` starts at zero with each
   * caption and runs through its linger; `now.at` stays in film time. Without a view the captions
   * aren't drawn, and `corte captions Film.ts --output film.srt` still writes them as SRT or VTT.
   */
  readonly view?: OverlayView<Cue> | undefined
}

/**
 * The usual subtitle: the line, wrapped, on a rounded box centered near the bottom of the frame.
 *
 * @also burned in captions
 * @category drawing
 */
export const box = ({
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
  readonly fill?: Scene.Paint | undefined
  /** The color of the speaker's name, before the line, when its voice names one. */
  readonly speakerFill?: Scene.Paint | undefined
  /** The face to load for captions. Omit it to use the film’s default. */
  readonly font?: Assets.FontFile | undefined
  readonly background?: Scene.Paint | undefined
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
  Video.view({
    name: "CaptionBox",
    props: Cue,
    reads: { size: Video.Size },
    view: (h) => {
      const { width, height } = h.reads.size
      const { text } = h.props
      const named = speaker ? h.props.speaker : undefined
      const center = x ?? width / 2
      const widest = Math.min(width * 0.8, 2 * Math.min(center, width - center) - fontSize)
      return h.group.children(
        h.group
          .geometry({ at: { x: center, y: height - bottom }, anchor: { x: "center", y: "lastBaseline" } })
          .overlap({ padding: { x: fontSize * 0.5, y: fontSize * 0.3 } })
          .style({ fill: background, fillOpacity: opacity, radius: fontSize * 0.3 })
          .children(
            h.label
              .geometry({ maxWidth: maxWidth ?? Math.max(fontSize, widest) })
              .style({ fontSize, fill, textAlign: "center", font })
              .children(
                ...(named === undefined ? [] : [h.span.style({ fill: speakerFill }).children(`${named}  `)]),
                text,
              ),
          ),
      )
    },
  })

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
 * @also export subtitles, sidecar file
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
 * @also web subtitles, sidecar file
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
