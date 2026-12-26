import * as Cause from "effect/Cause"
import * as Option from "effect/Option"
import type * as View from "effect/ui/View"
import * as Animation from "@corte/core/Animation"
import * as Easing from "@corte/core/Easing"
import type * as Moment from "@corte/core/Moment"
import * as Path from "@corte/core/Path"
import type * as Scene from "@corte/core/Scene"
import type * as Text from "@corte/core/Text"
import * as Video from "@corte/core/Video"
import * as Geometry from "@corte/geometry/Path"
import * as Points from "@corte/geometry/Points"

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
 * import { Video } from "corte-video"
 * import { Typography } from "corte-video/kit"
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
 * @also word by word, blur in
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
 * import { Video } from "corte-video"
 * import { Typography } from "corte-video/kit"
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
 * @also typing effect, type on, character reveal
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
 * import { Video } from "corte-video"
 * import { Typography } from "corte-video/kit"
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
 * @also karaoke, word highlighting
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

type Transition<M, R> = {
  /** Finite, clamped to 0 through 1. Use Animation.progress for a window on the film's clock. */
  readonly progress: number
  /** Applied to each drawing in its own coordinates. */
  readonly fill: Scene.Paint | Pattern<M, R>
}
type Drawing = Text.Layout | Path.Region
type DrawingTags<M> = Pick<Video.H<M>, "group" | "path" | "label">
type Group<M, R> = View.WithRequirements<Video.H<M>["group"], R>

const amount = (name: string, value: number, positive = false) => {
  if (!Number.isFinite(value) || value < 0 || (positive && value === 0)) {
    throw new Cause.IllegalArgumentError(
      `Typography needs a finite ${positive ? "positive" : "non-negative"} ${name} in pixels`,
    )
  }
  return value
}

const bounds = (drawing: Drawing) => {
  if ("clusters" in drawing) return { x: 0, y: 0, width: drawing.width, height: drawing.height }
  const path = Geometry.boundary(drawing)
  return Option.isSome(path) ? Geometry.bounds(path.value) : { x: 0, y: 0, width: 0, height: 0 }
}

const stage = <M, R>(h: DrawingTags<M>, from: Drawing, to: Drawing, { progress, fill }: Transition<M, R>) => {
  if (!Number.isFinite(progress)) throw new Cause.IllegalArgumentError("Typography needs finite progress")
  const p = Math.min(1, Math.max(0, progress))
  const a = bounds(from)
  const b = bounds(to)
  const width = Math.max(a.width, b.width)
  const height = Math.max(a.height, b.height)
  const offset = (box: typeof a) => ({ x: (width - box.width) / 2 - box.x, y: (height - box.height) / 2 - box.y })
  const start = offset(a)
  const end = offset(b)
  const still = (opacity = 1) => {
    const drawing = p < 0.5 ? from : to
    const at = p < 0.5 ? start : end
    return "clusters" in drawing
      ? h.label.layout(drawing).geometry({ at }).style({ fill, opacity })
      : h.path.source(drawing).geometry({ at }).style({ fill, opacity })
  }
  return { p, width, height, start, end, still, group: h.group.geometry({ width, height }) }
}

// Outlines are in layout coordinates. Compare the actual commands relative to the
// baseline origin so a moved glyph matches, even when its shaping depends on its neighbors.
const sameInk = (a: Text.Cluster, b: Text.Cluster) => {
  const dx = b.x - a.x
  const dy = b.baseline - a.baseline
  if (dx === 0 && dy === 0) return Path.toSvg(a.outline) === Path.toSvg(b.outline)
  const left = Geometry.boundary(a.outline)
  const right = Geometry.boundary(b.outline)
  if (Option.isNone(left) || Option.isNone(right)) return Option.isNone(left) && Option.isNone(right)
  const source = Geometry.commands(left.value)
  const target = Geometry.commands(right.value)
  if (source.length !== target.length) return false
  for (const [i, command] of source.entries()) {
    const other = target[i]
    if (other === undefined || command.length !== other.length) return false
    for (const [j, part] of command.entries()) {
      const next = other[j]
      if (typeof part !== "object") {
        if (part !== next) return false
        continue
      }
      // Allow one thousandth of a pixel for rounding in the serialized coordinates.
      if (
        typeof next !== "object" ||
        Math.abs(part.x + dx - next.x) >= 0.001 ||
        Math.abs(part.y + dy - next.y) >= 0.001
      ) {
        return false
      }
    }
  }
  return true
}

/**
 * Move shared letters between two titles. Match the first occurrence of each shaped cluster
 * to the first in the other layout, then the second to the second, in source order. Letters
 * crossing in opposite directions take opposite arcs. Unpaired ink fades out or in.
 * The group centers both layouts in the larger width and height. Place it like any group.
 * Non-finite progress or a negative or non-finite arc raises `Cause.IllegalArgumentError`.
 *
 * ```ts
 * import { Animation, Text, Video } from "corte-video"
 * import { Typography } from "corte-video/kit"
 *
 * export const Switch = (h: Video.H, time: Video.Now, from: Text.Layout, to: Text.Layout) =>
 *   Typography.Rearrange(h, {
 *     from, to, fill: "#FFDA90", arc: 80,
 *     progress: Animation.progress(time, { start: "1 second", length: "700 millis" }),
 *   }).geometry({ align: "center" })
 * ```
 *
 * @category titles
 */
export const Rearrange = <M, R = never>(
  h: DrawingTags<M> & Pick<Video.H<M>, "layer">,
  options: Transition<M, R> & {
    readonly from: Text.Layout
    readonly to: Text.Layout
    /** Maximum lift in pixels. Defaults to half the larger type size. */
    readonly arc?: number
  },
): Group<M, R> => {
  const { from, to, fill } = options
  const arc = amount("arc", options.arc ?? Math.max(from.fontSize, to.fontSize) / 2)
  const { p, start, end, still, group } = stage(h, from, to, options)
  if (p === 0 || p === 1 || from === to) return group.children(still())

  const order = (layout: Text.Layout) => [...layout.clusters].sort((a, b) => a.start - b.start)
  const targets = new Map<string, Array<Text.Cluster>>()
  for (const c of order(to).reverse()) {
    const matches = targets.get(c.text)
    if (matches === undefined) targets.set(c.text, [c])
    else matches.push(c)
  }
  // A percentage paint belongs to the whole label, even when only one glyph moves.
  const draw = (layout: Text.Layout, c: Text.Cluster, x: number, y: number, opacity: number) =>
    h.path
      .source(c.outline)
      .geometry({ at: { x: 0, y: 0 }, width: layout.width, height: layout.height })
      .style({ fill, opacity, translate: { x, y } })
  const moving = order(from).map((a) => {
    const b = targets.get(a.text)?.pop()
    if (b === undefined) return draw(from, a, start.x, start.y - arc * p, 1 - p)
    const dx = end.x + b.x - start.x - a.x
    const dy = end.y + b.baseline - start.y - a.baseline
    const lift = Math.sign(dx) * Math.min(arc, Math.abs(dx) / 2) * Math.sin(Math.PI * p)
    const x = start.x + dx * p
    const y = start.y + dy * p - lift
    const samePaint =
      typeof fill === "string" ||
      (from.width === to.width && from.height === to.height && a.x === b.x && a.baseline === b.baseline)
    if (samePaint && sameInk(a, b)) return draw(from, a, x, y, 1)
    // Add the two weighted coverages in isolation, then composite the result once.
    return h.layer
      .geometry({ at: { x: 0, y: 0 } })
      .children(
        draw(from, a, x, y, 1 - p),
        draw(to, b, x + a.x - b.x, y + a.baseline - b.baseline, p).style({ blend: "plus" }),
      )
  })
  return group.children(
    moving,
    Array.from(targets.values())
      .flat()
      .map((c) => draw(to, c, end.x, end.y + arc * (1 - p), p)),
  )
}

const dots = (drawing: Drawing, offset: Scene.Translation, spacing: number) => {
  const regions = "clusters" in drawing ? drawing.clusters.map((c) => c.outline) : [drawing]
  return regions
    .flatMap((region) => Points.inside(region, { spacing }))
    .map(({ x, y }) => ({ x: x + offset.x, y: y + offset.y }))
    .sort((a, b) => a.x - b.x || a.y - b.y)
}

/**
 * Break a title or filled shape into dots and gather them into another. Both drawings are
 * centered in the larger width and height, using layout boxes for text and ink bounds for
 * shapes. At progress 0 and 1 the original drawings appear. Ink finer than the grid
 * may miss the dots. An empty grid dissolves to or from the center.
 *
 * Progress, spacing and scatter must be finite, spacing positive and scatter non-negative.
 * As in `Points.inside`, each shape or cluster bounding box may cover at most one million
 * grid sites, including holes. Increase spacing for larger boxes. Invalid values or grids
 * over that limit raise `Cause.IllegalArgumentError`.
 *
 * ```ts
 * import { Animation, Path, Text, Video } from "corte-video"
 * import { Typography } from "corte-video/kit"
 *
 * export const Logo = (h: Video.H, time: Video.Now, title: Text.Layout, mark: Path.Region) =>
 *   Typography.ParticleMorph(h, {
 *     from: title, to: mark, fill: "#DDFFEE", spacing: 4,
 *     progress: Animation.progress(time, { length: "2 seconds" }),
 *   }).geometry({ align: "center" })
 * ```
 *
 * @also text to particles, text dissolve, disintegrate
 * @category titles
 */
export const ParticleMorph = <M, R = never>(
  h: DrawingTags<M> & Pick<Video.H<M>, "instances" | "ellipse">,
  options: Transition<M, R> & {
    readonly from: Drawing
    readonly to: Drawing
    /** Pixels between samples. Defaults to 4 or 1/800 of the longer side, whichever is larger. */
    readonly spacing?: number
    /** Maximum detour in pixels. Defaults to a quarter of the group height. */
    readonly scatter?: number
    /** Repeatable variation of the flight paths. Defaults to 0. */
    readonly seed?: number
  },
): Group<M, R> => {
  const { from, to, fill, seed = 0 } = options
  const { p, width, height, start, end, still, group } = stage(h, from, to, options)
  const spacing = amount("spacing", options.spacing ?? Math.max(4, width / 800, height / 800), true)
  const scatter = amount("scatter", options.scatter ?? height / 4)
  if (p === 0 || p === 1) return group.children(still())
  const a = dots(from, start, spacing)
  const b = dots(to, end, spacing)
  const count = Math.max(a.length, b.length)
  const center = { x: width / 2, y: height / 2 }
  const wave = Math.sin(Math.PI * p)
  const fade = Math.min(1, 8 * p, 8 * (1 - p))
  const opacity = a.length === 0 ? p : b.length === 0 ? 1 - p : 1
  const pad = scatter + spacing
  const copies = Array.from({ length: count }, (_, i) => {
    const left = a[Math.floor((i * a.length) / count)] ?? center
    const right = b[Math.floor((i * b.length) / count)] ?? center
    // Neighbors follow the same swirl, with a seeded spread around it.
    const angle =
      Math.PI * (2 * p + (3 * i) / count + left.y / Math.max(1, height) + 0.48 * Animation.random(seed, i, 0))
    const radius = wave * scatter * (0.4 + 0.6 * Animation.random(seed, i, 1))
    return {
      x: pad + left.x + (right.x - left.x) * p + radius * Math.cos(angle),
      y: pad + left.y + (right.y - left.y) * p + radius * Math.sin(angle),
    }
  })
  return group.children(
    fade < 1 ? still(1 - fade) : undefined,
    count === 0
      ? undefined
      : h.instances
          .geometry({ at: { x: -pad, y: -pad }, width: width + pad * 2, height: height + pad * 2 })
          .placements(copies)
          .style({ opacity: fade * opacity })
          .children(h.ellipse.geometry({ width: spacing, height: spacing }).style({ fill })),
  )
}
