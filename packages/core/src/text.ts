import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Path from "./path.ts"
import * as Assets from "./render/assets.ts"
import type * as Drawn from "./render/drawn.ts"
import * as Laying from "./render/layout.ts"
import { layoutText, offsetsOf } from "./render/text-lines.ts"
import * as Scene from "./scene.ts"
import * as Metrics from "./text/metrics.ts"

/**
 * How text is laid out: its size and face, and how its lines are spaced, aligned, kept to and
 * shrunk, as a label's style says it. The rest of a label's style, its fill, its outline and its
 * effects, doesn't move a letter.
 *
 * @category models
 */
export const Style = Schema.Struct({
  fontSize: Scene.TextStyle.fields.fontSize,
  /** The face to measure. Omit it for the film’s default. */
  family: Scene.TextStyle.fields.family,
  letterSpacing: Scene.TextStyle.fields.letterSpacing,
  lineHeight: Scene.TextStyle.fields.lineHeight,
  textAlign: Scene.TextStyle.fields.textAlign,
  maxLines: Scene.TextStyle.fields.maxLines,
  minFontSize: Scene.TextStyle.fields.minFontSize,
})
export type Style = typeof Style.Type

/**
 * A stretch of text in a face or a size of its own.
 *
 * @category models
 */
export const Run = Schema.Struct({
  text: Scene.PlainText,
  family: Scene.RunStyle.fields.family,
  fontSize: Scene.RunStyle.fields.fontSize,
})
export type Run = typeof Run.Type

/**
 * A line of laid-out text, in its text's box: the stretch of the text it holds (`start` to `end`,
 * counted as JavaScript counts a string), its baseline, how high and low it reaches, and where it
 * starts across and how wide it is.
 *
 * @category models
 */
export const Line = Schema.Struct({
  text: Schema.String,
  start: Schema.Int,
  end: Schema.Int,
  baseline: Schema.Finite,
  top: Schema.Finite,
  bottom: Schema.Finite,
  left: Schema.Finite,
  width: Schema.Finite,
})
export type Line = typeof Line.Type

/**
 * What the shaper keeps together and draws as one, in its text's box: a letter with its accents,
 * a ligature of two letters, an emoji. Its `text` is the stretch it draws (`start` to `end` of the
 * text; an "…" a line was cut with starts and ends where the cut is), on `line`, starting at `x`
 * on the line's `baseline` and advancing `width`, `ascent` above and `descent` below it. Its
 * `outline` is its glyphs as a filled region in the same box.
 *
 * Find a word by its text with `Text.find`, not by counting clusters: a ligature joins two letters
 * in one font and not in another.
 *
 * @category models
 */
export const Cluster: Schema.Struct<{
  readonly text: typeof Schema.String
  readonly start: typeof Schema.Int
  readonly end: typeof Schema.Int
  readonly line: typeof Schema.Int
  readonly x: typeof Schema.Finite
  readonly baseline: typeof Schema.Finite
  readonly width: typeof Schema.Finite
  readonly ascent: typeof Schema.Finite
  readonly descent: typeof Schema.Finite
  readonly outline: Schema.Codec<Path.Region, string>
}> = Schema.Struct({
  text: Schema.String,
  start: Schema.Int,
  end: Schema.Int,
  line: Schema.Int,
  x: Schema.Finite,
  baseline: Schema.Finite,
  width: Schema.Finite,
  ascent: Schema.Finite,
  descent: Schema.Finite,
  outline: Path.Region,
})
export type Cluster = typeof Cluster.Type

/**
 * Text laid out as a label lays it out, and what it was laid out from: draw it with
 * `h.label.layout(layout)`, which sets the same text the same way, or draw its clusters' outlines.
 * Everything in it is in the text's box, `width` by `height`, from its top-left corner. `fontSize`
 * is the size it was set at, smaller than its style's when `minFontSize` shrank it to fit.
 *
 * @category models
 */
export const Layout = Schema.Struct({
  /** Explicit faces to load when a shot passes this layout to another view. */
  faces: Schema.optionalKey(Schema.Array(Assets.FontFile)),
  text: Schema.String,
  runs: Schema.optional(Schema.NonEmptyArray(Run)),
  style: Style,
  /** The width it wraps at, when it was given one. */
  wrap: Schema.optional(Schema.Finite),
  width: Schema.Finite,
  height: Schema.Finite,
  fontSize: Schema.Finite,
  lines: Schema.Array(Line),
  clusters: Schema.Array(Cluster),
})
export type Layout = typeof Layout.Type

/**
 * Why text can't be laid out: the film loaded no fonts, or a face the text asks for isn't
 * one it declared.
 *
 * @category errors
 */
export class TextLayoutError extends Schema.TaggedError<TextLayoutError>()("TextLayoutError", {
  reason: Schema.Literals(["NoFonts", "UndeclaredFont"]),
  font: Schema.optional(Schema.String),
}) {
  override get message(): string {
    return this.reason === "NoFonts"
      ? "No fonts are loaded to lay text out with: pass a font and read Video.Fonts, or set defaultFont in Film.make"
      : `The font "${this.font ?? ""}" is unavailable: use Video.Fonts in a view or load the face with Assets.fonts`
  }
}

/**
 * A stretch of text in a face or a size of its own, as a view gives it: its face a font value.
 *
 * @category models
 */
export interface RunInput {
  readonly text: string
  readonly family?: never
  readonly font?: Assets.FontFile | undefined
  readonly fontSize?: number | undefined
}

/**
 * How to lay text out, as a view gives it: the fonts it reads (`h.reads.fonts`), the face as a font
 * value, the size and the line style a label takes, and the width it wraps at. Without a width it
 * doesn't wrap.
 *
 * @category models
 */
export interface Options {
  readonly fonts: Metrics.Fonts
  readonly family?: never
  readonly font?: Assets.FontFile | undefined
  readonly fontSize: number
  readonly letterSpacing?: number | undefined
  readonly lineHeight?: number | undefined
  readonly textAlign?: Scene.Point | undefined
  readonly maxLines?: number | undefined
  readonly minFontSize?: number | undefined
  readonly width?: number | undefined
}

const regions = new Map<string, Path.Region>()
const decodeRegion = Schema.decodeSync(Path.Region)
/** Glyph outlines repeat frame after frame: each is read once. */
const regionOf = (svg: string): Path.Region => {
  const known = regions.get(svg)
  if (known !== undefined) return known
  const region = decodeRegion(svg === "" ? "M 0 0 Z" : svg)
  if (regions.size >= 4096) regions.clear()
  regions.set(svg, region)
  return region
}

const findText = (node: Drawn.Node): Drawn.Text | undefined => {
  if (node._tag === "Text") return node
  if (node._tag !== "Group") return undefined
  for (const child of node.children) {
    const found = findText(child)
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * Lays text out as a label with the same style and width lays it out, and returns its lines and
 * its clusters, with their outlines, in the text's box. Draw it with `h.label.layout(layout)`: the
 * label then sets exactly this text, so what's drawn over it stays on its letters whatever the
 * style says. `content` is a string, or stretches in faces and sizes of their own.
 *
 * ```ts
 * import { Animation, Assets, Text, Video } from "corte-video"
 * import { Result } from "effect"
 *
 * const Serif = Assets.font("Serif", new URL("./Serif.ttf", import.meta.url))
 *
 * // A word written stroke by stroke: each letter's outline drawn on over the first second.
 * export const Written = Video.view({
 *   name: "Written",
 *   reads: { time: Video.Time, fonts: Video.Fonts },
 *   view: (h) => {
 *     const laid = Text.layout("corte", { fonts: h.reads.fonts, font: Serif, fontSize: 240 })
 *     if (Result.isFailure(laid)) return h.group()
 *     const drawn = Animation.progress(h.reads.time, { length: "1 second" })
 *     return h.group
 *       .geometry({ align: "center", width: laid.success.width, height: laid.success.height })
 *       .children(
 *         ...laid.success.clusters.map((cluster) =>
 *           h.path
 *             .source(cluster.outline)
 *             .geometry({ at: { x: 0, y: 0 } })
 *             .style({ stroke: { paint: "#FFFAED", width: 3, dash: [2000, 2000], dashOffset: 2000 * (1 - drawn) } }),
 *         ),
 *       )
 *   },
 * })
 * ```
 *
 * @category constructors
 */
export const layout = (
  content: string | ReadonlyArray<string | RunInput>,
  options: Options,
): Result.Result<Layout, TextLayoutError> => {
  const { fonts } = options
  const faces = new Set<Assets.FontFile>()
  if (options.font !== undefined) faces.add(options.font)
  if (typeof content !== "string") {
    for (const part of content) {
      if (typeof part !== "string" && part.font !== undefined) faces.add(part.font)
    }
  }
  for (const face of faces) Metrics.request(fonts, face)
  const first =
    typeof content !== "string" && content.every((part) => typeof part !== "string" && part.font !== undefined)
      ? content[0]
      : undefined
  const base = options.font ?? (typeof first === "string" ? undefined : first?.font)
  if (fonts.defaultFamily === undefined && base === undefined) {
    return Result.fail(new TextLayoutError({ reason: "NoFonts" }))
  }
  const declared = (font: Assets.FontFile | undefined): Result.Result<string | undefined, TextLayoutError> =>
    font === undefined || Metrics.metricsOf(fonts, font.name) !== undefined
      ? Result.succeed(font?.name)
      : Result.fail(new TextLayoutError({ reason: "UndeclaredFont", font: font.name }))
  const family = declared(base)
  if (Result.isFailure(family)) return Result.fail(family.failure)
  const pieces =
    typeof content === "string" ? undefined : content.map((part) => (typeof part === "string" ? { text: part } : part))
  const runs: Array<Run> = []
  for (const piece of pieces ?? []) {
    const face = declared(piece.font)
    if (Result.isFailure(face)) return Result.fail(face.failure)
    runs.push({
      text: piece.text,
      ...(face.success === undefined ? {} : { family: face.success }),
      ...(piece.fontSize === undefined ? {} : { fontSize: piece.fontSize }),
    })
  }
  const text = typeof content === "string" ? content : runs.map((run) => run.text).join("")
  const [firstRun, ...otherRuns] = runs
  const style: Style = {
    fontSize: options.fontSize,
    ...(family.success === undefined ? {} : { family: family.success }),
    ...(options.letterSpacing === undefined ? {} : { letterSpacing: options.letterSpacing }),
    ...(options.lineHeight === undefined ? {} : { lineHeight: options.lineHeight }),
    ...(options.textAlign === undefined ? {} : { textAlign: options.textAlign }),
    ...(options.maxLines === undefined ? {} : { maxLines: options.maxLines }),
    ...(options.minFontSize === undefined ? {} : { minFontSize: options.minFontSize }),
  }
  const measured = laidOut({
    text,
    ...(firstRun === undefined ? {} : { runs: [firstRun, ...otherRuns] }),
    style,
    ...(options.width === undefined ? {} : { wrap: options.width }),
    fonts,
  })
  return Result.succeed(faces.size === 0 ? measured : { ...measured, faces: [...faces] })
}

/** Where a layout's text goes once laid out, from what it was laid out from. */
const laidOut = (input: {
  readonly text: string
  readonly runs?: readonly [Run, ...Array<Run>] | undefined
  readonly style: Style
  readonly wrap?: number | undefined
  readonly fonts: Metrics.Fonts
}): Layout => {
  const { text, runs, style, wrap, fonts } = input
  // The text alone in a frame, laid out by the same engine as a label, so it breaks, shrinks and
  // cuts its lines as one would.
  const node = Scene.Text({
    at: { x: 0, y: 0 },
    text,
    ...(runs === undefined ? {} : { runs }),
    ...style,
    fill: "#000000",
    ...(wrap === undefined ? {} : { width: wrap }),
  })
  const room = 1 << 20
  const laid = Laying.lay(
    Scene.Frame({ width: room, height: room, root: Scene.Group({ children: [node] }) }),
    fonts,
    new Map(),
  )
  const drawn = findText(laid.frame.root)
  const box = laid.boxes.get(node) ?? { x: 0, y: 0, width: 0, height: 0 }
  if (drawn === undefined) {
    return {
      text,
      ...(runs === undefined ? {} : { runs }),
      style,
      ...(wrap === undefined ? {} : { wrap }),
      width: box.width,
      height: box.height,
      fontSize: style.fontSize,
      lines: [],
      clusters: [],
    }
  }
  const layout = layoutText(drawn, fonts)
  const { lines, paragraph } = layout
  const spacing = drawn.letterSpacing ?? 0
  // The text as it's drawn is the text, or, cut short by `maxLines`, the start of it it keeps and a
  // "…": each character it keeps is the text's own, and the "…" sits, empty, where the text was cut.
  const shown = paragraph.text
  let kept = 0
  while (kept < shown.length && kept < text.length && shown[kept] === text[kept]) kept++
  const sourceAt = (index: number) => Math.min(index, kept)
  const offsets = offsetsOf(shown)
  // Laid out again by the same engine with each line's place, for each cluster's outline there.
  const outlined = Metrics.lay(fonts, layout.input, spacing, {
    width: drawn.maxWidth,
    origins: lines.map((line) => [line.left - box.x, line.baseline - box.y] as const),
  })
  const laidLines: Array<Line> = []
  const clusters: Array<Cluster> = []
  lines.forEach((line, lineIndex) => {
    const laid = outlined.lines[lineIndex]
    const from = offsets[laid?.start ?? 0] ?? 0
    // A line ends before the spaces or the "\n" it breaks at.
    const to = from + shown.slice(from, offsets[laid?.end ?? 0] ?? from).trimEnd().length
    const top = line.top - box.y
    const baseline = line.baseline - box.y
    laidLines.push({
      text: text.slice(sourceAt(from), sourceAt(to)),
      start: sourceAt(from),
      end: sourceAt(to),
      baseline,
      top,
      bottom: line.bottom - box.y,
      left: line.left - box.x,
      width: line.width,
    })
    for (const cluster of laid?.clusters ?? []) {
      const start = offsets[cluster.start] ?? to
      const end = offsets[cluster.end] ?? to
      if (start >= to) continue
      const piece = line.pieces.find(({ runIndex }) => runIndex === cluster.run) ?? line.pieces[0]
      clusters.push({
        text: shown.slice(start, end),
        start: sourceAt(start),
        end: Math.max(sourceAt(start), sourceAt(end)),
        line: lineIndex,
        x: line.left - box.x + cluster.x,
        baseline,
        width: cluster.advance,
        ascent: piece?.ascent ?? 0,
        descent: piece?.descent ?? 0,
        outline: regionOf(cluster.outline ?? ""),
      })
    }
  })
  return {
    text,
    ...(runs === undefined ? {} : { runs }),
    style,
    ...(wrap === undefined ? {} : { wrap }),
    width: box.width,
    height: box.height,
    fontSize: drawn.fontSize,
    lines: laidLines,
    clusters,
  }
}

/**
 * The clusters that draw the first `query` in a layout's text at or after `from`, in the order
 * they're drawn: none when it isn't there. Find a word this way, not by counting clusters.
 *
 * @category finding
 */
export const find = (layout: Layout, query: string, from = 0): ReadonlyArray<Cluster> => {
  const start = layout.text.indexOf(query, from)
  if (start < 0 || query === "") return []
  const end = start + query.length
  return layout.clusters.filter((cluster) => cluster.start < end && cluster.end > start)
}
