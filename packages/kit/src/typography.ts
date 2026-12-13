import type * as View from "effect/ui/View"
import * as Animation from "@corte/core/Animation"
import * as Easing from "@corte/core/Easing"
import type * as Moment from "@corte/core/Moment"
import type * as Scene from "@corte/core/Scene"
import type * as Text from "@corte/core/Text"
import * as Video from "@corte/core/Video"

type Tags<M> = Pick<Video.H<M>, "label" | "span">
type Label<M> = Video.H<M>["label"]
type Laid<M> = ReturnType<Label<M>["layout"]>

type Timing =
  | { readonly start?: Video.Edge; readonly stagger?: Moment.PictureSpan; readonly at?: never }
  | {
      readonly at: (part: string, index: number, count: number) => Video.Edge
      readonly start?: never
      readonly stagger?: never
    }

// Read each successive window from the preceding onset. Video.window counts the actual
// frames at this rate, including when two consecutive frames differ by a flick.
const partClock = (time: Video.Now, timing: Timing, step: Moment.PictureSpan) => {
  if (timing.at !== undefined) {
    const at = timing.at
    return (part: string, index: number, count: number) => ({
      ...time,
      age: Video.window({ start: at(part, index, count) })(time).age,
    })
  }
  const next = Video.window({ start: timing.stagger ?? step })
  let clock = { ...time, age: Video.window({ start: timing.start ?? "0 seconds" })(time).age }
  return (_part: string, index: number) => {
    if (index > 0) clock = { ...clock, age: next(clock).age }
    return clock
  }
}

const letters = new Intl.Segmenter("und", { granularity: "grapheme" })
const characters = (text: string) => Array.from(letters.segment(text), ({ segment }) => segment)
const words = new Intl.Segmenter("und", { granularity: "word" })

// Keep punctuation with its word and leave spaces in the label without spending a beat on them.
const wordParts = (text: string) => {
  const parts: Array<string> = []
  let prefix = ""
  for (const { segment, isWordLike } of words.segment(text)) {
    if (segment.trim() === "") {
      if (prefix !== "") parts.push(prefix)
      parts.push(segment)
      prefix = ""
    } else if (isWordLike) {
      parts.push(prefix + segment)
      prefix = ""
    } else {
      const last = parts.at(-1)
      if (last === undefined || last.trim() === "") prefix += segment
      else parts[parts.length - 1] = last + segment
    }
  }
  if (prefix !== "") parts.push(prefix)
  return parts
}

// A layout lists clusters in drawing order. Animate in source order and keep every code unit,
// including newlines, trailing spaces and text hidden by an ellipsis, as label.layout requires.
const laidParts = (layout: Text.Layout, by: "line" | "cluster") => {
  const ranges = by === "line" ? layout.lines : layout.clusters
  const parts: Array<string> = []
  let offset = 0
  for (const { start, end } of [...ranges].sort((a, b) => a.start - b.start)) {
    if (start > offset) parts.push(...characters(layout.text.slice(offset, start)))
    if (end > start) parts.push(layout.text.slice(start, end))
    offset = end
  }
  // The renderer needs the hidden tail too, but it takes no animation time.
  return { parts, tail: layout.text.slice(offset) }
}

type Entrance = Timing & {
  readonly time: Video.Now
  /** How long each part takes to settle. Defaults to half a second. */
  readonly length?: Moment.PictureSpan
  /** Pixels below the resting position at the start. Defaults to 48. */
  readonly distance?: number
  /** Starting blur in pixels. Defaults to 8. */
  readonly blur?: number
}
type Title = { readonly text: string; readonly layout?: never; readonly by?: "word" | "character" }
type SetTitle = { readonly layout: Text.Layout; readonly text?: never; readonly by: "line" | "cluster" }

/**
 * Lift a title out of a blur, one word at a time. The first starts at the shot's start, then
 * one every 100 ms. Set `start` and `stagger`, or give `at(part, index, count)` for individual marks.
 * Whitespace stays in the text without taking a turn. Characters are graphemes. For ligatures
 * use a layout and `by: "cluster"`. For lines, give the layout at the width the title has.
 *
 * ```ts
 * import { Typography, Video } from "corte-video"
 *
 * export const Title = Video.view({
 *   name: "Title",
 *   reads: { time: Video.Time },
 *   view: (h) => Typography.Rise(h, {
 *     text: "Hasta que amanezca", time: h.reads.time, stagger: "180 millis",
 *   }).geometry({ align: "center" }).style({ fontSize: 96, fill: "#FFFFFF" }),
 * })
 * ```
 *
 * @category titles
 */
export function Rise<M>(h: Tags<M>, options: Entrance & Title): Label<M>
export function Rise<M>(h: Tags<M>, options: Entrance & SetTitle): Laid<M>
export function Rise<M>(h: Tags<M>, options: Entrance & (Title | SetTitle)) {
  const { distance = 48, blur = 8, length = "0.5 seconds" } = options
  const clock = partClock(options.time, options, "100 millis")
  const { parts, tail } =
    options.layout !== undefined
      ? laidParts(options.layout, options.by)
      : { parts: options.by === "character" ? characters(options.text) : wordParts(options.text), tail: "" }
  const count = parts.filter((part) => part.trim() !== "").length
  let index = 0
  const spans = parts.map((part) => {
    if (part.trim() === "") return part
    const p = Animation.progress(
      clock(part, index++, count),
      { start: "0 seconds", length },
      { easing: Easing.easeOut },
    )
    if (p === 1) return part
    return h.span.style({ opacity: p, translate: { x: 0, y: distance * (1 - p) }, blur: blur * (1 - p) }).children(part)
  })
  return options.layout === undefined
    ? h.label.children(spans)
    : h.label.layout(options.layout).children(spans, tail || undefined)
}

type Cue = { readonly text: string; readonly start: Video.Edge }
type Typing = Timing & { readonly time: Video.Now; readonly cues?: never }
type Keystrokes = {
  readonly time: Video.Now
  readonly cues: ReadonlyArray<Cue>
  readonly text?: never
  readonly layout?: never
  readonly at?: never
  readonly start?: never
  readonly stagger?: never
}
type Message = { readonly text: string; readonly layout?: never }
type SetMessage = { readonly layout: Text.Layout; readonly text?: never }

/**
 * Type a message in place. The full text sets the line breaks from the first frame.
 * Each grapheme including a space takes one keystroke, 60 ms apart by default. Pass
 * `at(character, index, count)` instead of `start` and `stagger` for an irregular rhythm.
 * When the timeline supplies individual keystrokes, pass their text and start together in
 * `cues`. Each cue appears as a whole and stays. Include spaces and line breaks in the text.
 * Give a layout instead of text to type a ligature as one keystroke, in source order.
 *
 * ```ts
 * import { Typography, Video } from "corte-video"
 *
 * export const Message = Video.view({
 *   name: "Message",
 *   reads: { time: Video.Time },
 *   view: (h) => Typography.Typewriter(h, {
 *     text: "¿Hay alguien ahí?", time: h.reads.time, start: "1 second",
 *   }).style({ fontSize: 54, fill: "#BAFFC0" }),
 * })
 * ```
 *
 * @category titles
 */
export function Typewriter<M>(h: Tags<M>, options: (Typing & Message) | Keystrokes): Label<M>
export function Typewriter<M>(h: Tags<M>, options: Typing & SetMessage): Laid<M>
export function Typewriter<M>(h: Tags<M>, options: (Typing & (Message | SetMessage)) | Keystrokes) {
  const stroke = (text: string, on: boolean) => (on ? text : h.span.style({ opacity: 0 }).children(text))
  if (options.cues !== undefined) {
    return h.label.children(options.cues.map(({ text, start }) => stroke(text, Video.within(options.time, { start }))))
  }
  const clock = partClock(options.time, options, "60 millis")
  const { parts, tail } =
    options.layout !== undefined ? laidParts(options.layout, "cluster") : { parts: characters(options.text), tail: "" }
  const spans = parts.map((part, index) => stroke(part, clock(part, index, parts.length).age >= 0))
  return options.layout === undefined
    ? h.label.children(spans)
    : h.label.layout(options.layout).children(spans, tail || undefined)
}

// The pattern carries the requirements of the drawings in its tile through the label.
type Pattern<M, R> = ReturnType<ReturnType<Video.H<M>["pattern"]["geometry"]>["children"]> & {
  readonly requirements: R
}

/**
 * Light each part of a caption or lyric during its own window, from its start up to its end.
 * The label's fill shows between cues. Supply the exact text of each part, spaces included.
 * Repeated words have their own cues. Times come from the film, never estimated from the text.
 *
 * ```ts
 * import { Typography, Video } from "corte-video"
 *
 * export const Refrain = Video.view({
 *   name: "Refrain",
 *   reads: { time: Video.Time },
 *   view: (h) => Typography.Highlight(h, {
 *     time: h.reads.time, fill: "#FCFF00",
 *     cues: [
 *       { text: "Dale, ", start: "0 seconds", end: "0.3 seconds" },
 *       { text: "dale", start: "0.3 seconds", end: "1 second" },
 *     ],
 *   }).style({ fontSize: 72, fill: "#FFFFFF" }),
 * })
 * ```
 *
 * @category captions
 */
export const Highlight = <M, R = never>(
  h: Tags<M>,
  options: {
    readonly time: Video.Now
    readonly fill: Scene.Paint | Pattern<M, R>
    readonly cues: ReadonlyArray<Cue & { readonly end: Video.Edge }>
  },
): View.WithRequirements<Label<M>, R> =>
  h.label.children(
    options.cues.map(({ text, start, end }) =>
      Video.within(options.time, { start, end }) ? h.span.style({ fill: options.fill }).children(text) : text,
    ),
  )
