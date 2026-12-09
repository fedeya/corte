import type * as Component from "effect/ui/Component"
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { FrameIndex, Spec } from "./composition.ts"
import type * as Cut from "./cut.ts"
import { drawCaption } from "./effect-ui/renderer.ts"
import type { Provided } from "./effect-ui/shared.ts"
import type * as VideoUI from "./effect-ui/video-ui.ts"
import type { View } from "./film.ts"
import type { ReadsOnly } from "./internal/reads.ts"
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
 * Where burned-in captions are drawn: `"film"` (above the whole frame, outside transitions) or
 * `"shot"` (inside each top-level shot's picture so transitions act on the caption with its shot).
 *
 * @category models
 */
export const Over = Schema.Literals(["film", "shot"])
export type Over = typeof Over.Type

/**
 * A film's captions, from the lines said with a caption: how long each stays after its line ends, at
 * most until the next starts, and, to burn them in, how one is drawn over the picture. `over`
 * decides whether burned-in captions are drawn once over the whole frame above transitions
 * (`"film"`, the default), or inside the shot whose line is speaking (`"shot"`) so transitions
 * fade, wipe, split or distort the caption with its shot. `draw` returns a frame transparent but
 * for the caption, such as `Captions.box()` or `Captions.view(Caption)`. Without it, they're only
 * exported, by `corte captions`.
 *
 * @category drawing
 */
export interface Options<E = never> {
  /** How long a caption stays after its line: a quarter of a second by default, none or more. */
  readonly linger?: Duration.Input | undefined
  /**
   * Where burned-in captions are drawn: `"film"` (default) draws them once over the whole frame,
   * above transitions; `"shot"` draws each top-level shot's caption inside that shot's picture on
   * every frame the shot is drawn (transitions included), so transitions act on it with the shot.
   * Once a shot exits through a transition, its caption exits with it rather than flashing back
   * onto the film layer; captions lingering past a hard cut, spoken outside any shot, or spoken
   * inside a `Film.nest` draw on the film layer. Note that `Cut.at(h.reads.cut, h.reads.time.at)`
   * switches at the cut frame; to keep a shot caption's style constant through a transition, style
   * by `caption.speaker` or `Cut.find`. Has no effect unless `draw` is also given.
   */
  readonly over?: Over | undefined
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
    // Its lines on a box sized to them, the box's last line's baseline `bottom` above the frame's foot.
    const line = Scene.Group({
      at: { x: center, y: height - bottom },
      anchor: { x: "center", y: "lastBaseline" },
      layout: { direction: "overlap", padding: { x: fontSize * 0.5, y: fontSize * 0.3 } },
      fill: background,
      ...(opacity === undefined ? {} : { fillOpacity: opacity }),
      radius: fontSize * 0.3,
      children: [
        Scene.Text({
          maxWidth: maxWidth ?? Math.max(fontSize, widest),
          fontSize,
          fill,
          textAlign: "center",
          family: font?.name,
          text: named === undefined ? caption.text : `${named}  ${caption.text}`,
          runs: named === undefined ? undefined : [{ text: `${named}  `, fill: speakerFill }, { text: caption.text }],
        }),
      ],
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

// What a caption reads: what a shot's view does, the film's moment, its fonts and its cut, and no key
// of its own.
type CaptionReads<S> = ReadsOnly<
  Exclude<S, Provided | Component.Shared<"CutProvider">>,
  "a caption reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut",
  "a caption needs no service and no atom: draw it from the caption and the cut"
>

/**
 * Burned-in captions drawn by a component, as `box` draws the usual subtitle, for `Film.composition`'s
 * `captions: { draw: Captions.view(Caption) }`. A component whose props are `{ caption }` takes the
 * caption on screen; one with props of its own maps it to them,
 * `Captions.view(Caption, (caption) => ({ caption, size: 44 }))`. Draw only the caption; the rest
 * of the frame stays transparent over the picture.
 *
 * A caption reads what a shot's view reads: the film's moment, its fonts and its cut, so one styled
 * by the shot it's over finds that shot with `Cut.at` and tells it with `Cut.is`. Its moment is the
 * film's, with `frame` counted from the film's start: `Video.since(now, shot.start)` counts the
 * frames since the cut. Over a transition, `Cut.at` gives the shot that enters from the frame its
 * cut falls on, halfway through: a caption styled by it changes there, at once.
 *
 * ```ts
 * import { Captions, Cut, Video } from "corte-video"
 * import { Option, Schema } from "effect"
 *
 * const Night = Video.view({
 *   name: "Night",
 *   view: (h) => h.group.style({ fill: "#0B0B1E" }),
 * })
 *
 * // White, and gold over the night shot.
 * const Caption = Video.view({
 *   name: "Caption",
 *   props: Schema.Struct({ caption: Captions.Active }),
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h, { caption }) => {
 *     const night = Option.exists(Cut.at(h.reads.cut, h.reads.time.at), Cut.is(Night))
 *     return h.group
 *       .overlap({ padding: 64, align: { x: "center", y: "end" } })
 *       .children(h.label.style({ fontSize: 44, fill: night ? "#FFD048" : "#FFFFFF" }).children(caption.text))
 *   },
 * })
 *
 * export const draw = Captions.view(Caption)
 * ```
 *
 * @category drawing
 */
export function view<const Name extends string, Model, Msg, Events, S = never>(
  component: View<Name, { readonly caption: Active }, Model, Msg, Events, S> & CaptionReads<S>,
): (caption: Active, at: CaptionFrame) => Effect.Effect<Scene.Frame, VideoUI.SceneTreeError>
export function view<const Name extends string, Props, Model, Msg, Events, S = never>(
  component: View<Name, Props, Model, Msg, Events, S> & CaptionReads<S>,
  props: (caption: Active) => Props,
): (caption: Active, at: CaptionFrame) => Effect.Effect<Scene.Frame, VideoUI.SceneTreeError>
// The overloads check what a caption reads; past them, it reads what a shot's view does, and a
// component that takes the caption alone gets it through its own Schema.
export function view<Props>(
  component: View<string, Props, unknown, unknown, unknown>,
  props?: (caption: Active) => Props,
): (caption: Active, at: CaptionFrame) => Effect.Effect<Scene.Frame, VideoUI.SceneTreeError> {
  return drawCaption(component, props)
}
