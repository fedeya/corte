import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as DrawnBy from "../internal/drawn-by.ts"
import * as Filters from "../internal/filters.ts"
import * as Measure from "../internal/measure.ts"
import * as Vector from "../internal/vector.ts"
import { FrameIndex } from "../internal/frame.ts"
import * as SvgPath from "../internal/path-data.ts"
import type * as Pixels from "../pixels.ts"
import * as Scene from "../scene.ts"
import * as Metrics from "../text/metrics.ts"
import type * as Assets from "./assets.ts"
import type * as Rasterizer from "./rasterizer.ts"

const assetKinds = { font: "Font", image: "Image", video: "Video", source: "Source of pixels" } as const

/**
 * A frame names a font, image, video or source of pixels its composition never declared.
 *
 * @category errors
 */
export class MissingAsset extends Schema.TaggedError<MissingAsset>()("MissingAsset", {
  kind: Schema.Literals(["font", "image", "video", "source"]),
  /** The key it was asked for by, which the composition's assets don't declare. */
  key: Schema.String,
}) {
  override get message(): string {
    return `${assetKinds[this.kind]} "${this.key}" is not declared in the composition assets`
  }
}

/**
 * A frame resvg would abort the process on, and corte couldn't keep it from. resvg draws a group with
 * an opacity, a blend, a clip, a mask or a filter on pixels of its own, and panics when that group
 * lands more than twice the frame's size away from the pixels it joins, such as when a shadow is
 * cast from more than twice the frame's width. Only SVG written for resvg fails with it; Skia has no
 * such limit. `Svg.render` fails with it, and a render, a strip or `corte frame` adds the frame.
 *
 * @category errors
 */
export class OutOfReachError extends Schema.TaggedError<OutOfReachError>("corte/Svg/OutOfReachError")(
  "OutOfReachError",
  {
    /**
     * Where the node is in the frame, as `corte inspect` prints the frame: `r`, the root, then a
     * child's index (`.2`), a mask's (`~0`) or, under a pixels node, an input's (`:0`) at every
     * level down.
     */
    node: Schema.String,
    /** What the node is: its tag in the scene IR, `Group`, `Text`, `Image`, and so on. */
    kind: Schema.String,
    /** The pixels resvg would draw it on, in the frame's pixels, or in its input's for a node in one. */
    box: Schema.Struct({ left: Schema.Finite, top: Schema.Finite, right: Schema.Finite, bottom: Schema.Finite }),
    /** The frame it happened in, once a render, a strip or `corte frame` knows it. */
    frame: Schema.optionalKey(FrameIndex),
  },
) {
  override get message(): string {
    const { left, top, right, bottom } = this.box
    const round = (value: number) => Math.round(value)
    // A node in a pixels node's input is drawn on the input's own pixels, and its box is in them.
    const within = this.node.includes(":") ? "the pixels node's input it's in" : "the frame"
    // An SVG image draws groups of its own, which can lie as far from each other as a frame's.
    const image = this.kind === "Image"
    return (
      `${this.frame === undefined ? "A frame" : `Frame ${this.frame}`} can't be drawn with resvg: the ${this.kind} ` +
      `at ${this.node}${image ? ", or a group in the SVG it draws," : ""} (corte inspect --json prints the ` +
      `frame's tree) is drawn on pixels from (${round(left)}, ${round(top)}) to (${round(right)}, ` +
      `${round(bottom)}), more than twice the size of ${within} from the pixels it joins, under the opacity, ` +
      "blend, clip, mask, blur or shadow of a group around it. Bring what " +
      `lies far outside ${within} nearer it or leave it out, or shorten that shadow's offset or that blur` +
      `${image ? "; in an SVG, what lies far outside its viewport too" : ""}.`
    )
  }

  /** The same error, naming the frame it happened in. */
  inFrame(frame: FrameIndex): OutOfReachError {
    return new OutOfReachError({ node: this.node, kind: this.kind, box: this.box, frame })
  }
}

/**
 * Text that names no font, in a film that declares none and couldn't download Google's Inter, which
 * it would be set in by default: `assets.fonts` needs a font to set it in, or Inter needs to download. `Svg.render` fails with it, and a render, a strip or `corte frame` adds the frame.
 *
 * @category errors
 */
export class TextWithoutFontError extends Schema.TaggedError<TextWithoutFontError>("corte/Svg/TextWithoutFontError")(
  "TextWithoutFontError",
  {
    /** Where the text is in the frame, as `corte inspect` prints the frame. */
    node: Schema.String,
    /** What it says. */
    text: Schema.String,
    /** The frame it happened in, once a render, a strip or `corte frame` knows it. */
    frame: Schema.optionalKey(FrameIndex),
    /** Why Google's Inter, which a film that declares no font is set in, isn't there. */
    unavailable: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    const said = JSON.stringify(this.text.length > 40 ? `${this.text.slice(0, 39)}…` : this.text)
    const where = this.frame === undefined ? "" : ` in frame ${this.frame}`
    const why =
      this.unavailable === undefined
        ? ""
        : `, and Google's Inter, which it would be set in, didn't download (${this.unavailable})`
    return `Text ${said} at ${this.node}${where} has no font: assets.fonts declares none${why}. Connect once to download Inter, or declare a font`
  }

  /** The same error, naming the frame it happened in. */
  inFrame(frame: FrameIndex): TextWithoutFontError {
    const { node, text, unavailable } = this
    return new TextWithoutFontError({ node, text, frame, ...(unavailable === undefined ? {} : { unavailable }) })
  }
}

/**
 * How the SVG refers to the frame's pixels: each backend embeds or registers them its own way.
 *
 * @category models
 */
export interface Hrefs {
  /** A picture's href, or, for an SVG image, the markup the frame draws inline, `Svg.inline`. */
  readonly image: (asset: Scene.AssetId) => string | Inline | undefined
  readonly video: (asset: Scene.AssetId, time: number) => string | undefined
}

/**
 * An SVG image as a frame draws it inline: its size and its markup, each picture it embeds given
 * the href its backend gives it.
 *
 * @category models
 */
export interface Inline {
  readonly width: number
  readonly height: number
  readonly markup: string
}

/**
 * An SVG image, ready to draw inline: its drawing, each picture it embeds given the href `href`
 * gives it, by its index in the drawing's `pictures`. A backend makes it once for each SVG image,
 * and gives it from `Hrefs.image`.
 *
 * @category rendering
 */
export const inline = (image: Assets.VectorImage, href: (index: number) => string): Inline => ({
  width: image.width,
  height: image.height,
  markup: Vector.withHrefs(image.drawing.content, href),
})

/** Per-frame `<defs>`: gradients, clips, masks and filters, each under an id unique to the frame. */
interface Definitions {
  readonly entries: Array<string>
}

/**
 * A layer drawn to pixels: their image href, and the box they cover in the layer group's own
 * coordinates.
 *
 * @category models
 */
export interface Layer {
  readonly href: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly sampling: Scene.Sampling
  readonly opacity?: number
}

/**
 * A frame's layers, drawn: `resolveLayers` makes them, and `render` shows each in place of its
 * group's children. Keyed by where each layer group is in the frame.
 *
 * @category models
 */
export type Layers = ReadonlyMap<string, Layer>

const noLayers: Layers = new Map()

// Where a node is in its frame: the root, then a child's index, a mask's or an input's, at every
// level down.
const rootPath = "r"
const childPath = (path: string, index: number) => `${path}.${index}`
const maskPath = (path: string, index: number) => `${path}~${index}`
const inputPath = (path: string, index: number) => `${path}:${index}`

/** The tag of the node at `path` under `root`. */
const kindAt = (root: Scene.Node, path: string): string => {
  let node: Scene.Node | undefined = root
  for (const [, step, index] of path.matchAll(/([.~])(\d+)/g)) {
    if (node?._tag !== "Group") return "node"
    node = step === "." ? node.children[Number(index)] : node.mask?.[Number(index)]
  }
  return node?._tag ?? "node"
}

const outOfReach = (root: Scene.Node, { path, box }: Pixmap) =>
  new OutOfReachError({ node: path, kind: kindAt(root, path), box })

interface Context {
  readonly fonts: Metrics.Fonts
  readonly hrefs: Hrefs
  readonly defs: Definitions
  readonly layers: Layers
  /** Where the node being drawn is in the frame. */
  readonly path: string
  /** Where the node's drawing lands in the frame, and where it can still show. */
  readonly sight: Sight
  /**
   * How far, in the frame's pixels, a group resvg draws on pixels of its own may land from the
   * pixels it joins; nothing when the frame isn't for resvg.
   */
  readonly reach: Reach | undefined
  /**
   * Whether shadows move by whole pixels. resvg drops an offset's fraction, toward zero, so for it
   * an offset measured on the frame is rounded to the nearest pixel instead.
   */
  readonly wholeOffsets: boolean
  /** The frame's root, to say what a node out of reach is. */
  readonly root: Scene.Node
}

/** Errors drawing a node can fail with. */
type DrawError = MissingAsset | OutOfReachError | TextWithoutFontError

const escapeXml = (value: string): string =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

/** Adds a definition and returns its id, for what refers to it by `#id`. */
const identify = (defs: Definitions, prefix: string, body: (id: string) => string) => {
  const id = `${prefix}${defs.entries.length}`
  defs.entries.push(body(id))
  return id
}

const define = (defs: Definitions, prefix: string, body: (id: string) => string) =>
  `url(#${identify(defs, prefix, body)})`

const stops = (gradient: Scene.Gradient) =>
  gradient.stops
    .map(
      ({ offset, color, opacity }) =>
        `<stop offset="${offset}" stop-color="${color}"${opacity === undefined ? "" : ` stop-opacity="${opacity}"`}/>`,
    )
    .join("")

const paint = (fill: Scene.Fill, defs: Definitions): string => {
  if (typeof fill === "string") return fill
  return fill._tag === "Linear"
    ? define(
        defs,
        "g",
        (id) =>
          `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
          `x1="${fill.from.x}" y1="${fill.from.y}" x2="${fill.to.x}" y2="${fill.to.y}">${stops(fill)}</linearGradient>`,
      )
    : define(
        defs,
        "g",
        (id) =>
          `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
          `cx="${fill.center.x}" cy="${fill.center.y}" r="${fill.radius}"` +
          (fill.radiusY === undefined || fill.radius === 0
            ? ""
            : ` gradientTransform="translate(${fill.center.x} ${fill.center.y}) ` +
              `scale(1 ${fill.radiusY / fill.radius}) translate(${-fill.center.x} ${-fill.center.y})"`) +
          `>${stops(fill)}</radialGradient>`,
      )
}

const strokeOf = (stroke: Scene.Stroke | undefined) =>
  stroke === undefined || stroke.width === 0
    ? ""
    : ` stroke="${stroke.color}" stroke-width="${stroke.width}"` +
      (stroke.cap === undefined ? "" : ` stroke-linecap="${stroke.cap}"`) +
      (stroke.join === undefined ? "" : ` stroke-linejoin="${stroke.join}"`) +
      (stroke.miterLimit === undefined ? "" : ` stroke-miterlimit="${stroke.miterLimit}"`) +
      (stroke.dash === undefined ? "" : ` stroke-dasharray="${stroke.dash.join(" ")}"`) +
      (stroke.dashOffset === undefined ? "" : ` stroke-dashoffset="${stroke.dashOffset}"`) +
      (stroke.opacity === undefined ? "" : ` stroke-opacity="${stroke.opacity}"`)

const shape = ({ fill, fillOpacity, stroke, opacity }: Scene.ShapeStyle, defs: Definitions) =>
  [
    ` fill="${fill === undefined ? "none" : paint(fill, defs)}"`,
    fillOpacity === undefined ? "" : ` fill-opacity="${fillOpacity}"`,
    strokeOf(stroke),
    opacity === undefined ? "" : ` opacity="${opacity}"`,
  ].join("")

// Text names fonts by the composition's keys; renderers pick faces by family, weight and style.
const faceOf = (fonts: Metrics.Fonts, key: string) => {
  const metrics = fonts.families[key]
  return metrics === undefined ? Effect.fail(new MissingAsset({ kind: "font", key })) : Effect.succeed(metrics)
}

// The face text is set in: the one it names, or the default; a film that declares no font has none.
const textFaceOf = (fonts: Metrics.Fonts, family: string | undefined, node: string, text: string) => {
  const key = family ?? fonts.defaultFamily
  return key === undefined
    ? Effect.fail(
        new TextWithoutFontError({
          node,
          text,
          ...(fonts.unavailable === undefined ? {} : { unavailable: fonts.unavailable }),
        }),
      )
    : faceOf(fonts, key)
}

const faceAttributes = ({ face }: Metrics.Metrics) =>
  ` font-family="${escapeXml(Vector.cssFamily(face.family))}" font-weight="${face.weight}"${face.style === "normal" ? "" : ` font-style="${face.style}"`}`

// Text layout: lines, wrapping and boxes, from the declared fonts' metrics (kerning aside).

const paddingOf = (box: Scene.TextBox | undefined) => {
  const padding = box?.padding ?? 0
  return typeof padding === "number" ? { x: padding, y: padding } : padding
}

interface Piece {
  readonly run: Scene.Run
  readonly runIndex: number
  readonly text: string
}

interface Placed {
  readonly run: Scene.Run
  readonly text: string
  readonly size: number
  readonly key: string | undefined
  readonly ascent: number
  readonly descent: number
  readonly pad: { readonly x: number; readonly y: number }
  readonly width: number
  /** Where the piece starts, and its baseline, once the line is placed. */
  readonly x: number
  readonly baseline: number
}

interface Line {
  readonly pieces: ReadonlyArray<Placed>
  readonly badges: boolean
  readonly left: number
  readonly width: number
  readonly baseline: number
  readonly top: number
  readonly bottom: number
}

/** Where every piece of every line goes, and the box the text covers. */
const layoutText = (node: Scene.Text, fonts: Metrics.Fonts) => {
  const { x, fontSize, anchor, letterSpacing = 0, lineHeight = 1.2, maxWidth, baseline: from = "first" } = node
  const lineKey = node.family ?? fonts.defaultFamily
  const extentOf = (key: string | undefined, size: number) => {
    const metrics = Metrics.metricsOf(fonts, key)
    return { ascent: (metrics?.ascent ?? 0.9) * size, descent: (metrics?.descent ?? 0.25) * size }
  }
  const runs: ReadonlyArray<Scene.Run> = node.runs ?? [{ text: node.text }]
  const measure = (run: Scene.Run, text: string) => {
    const size = run.fontSize ?? fontSize
    const key = run.family ?? lineKey
    return { size, key, width: Metrics.width(fonts, text, size, key, letterSpacing) }
  }

  // Split into lines at "\n", then wrap each at spaces. A badge is one unbreakable piece.
  const lines: Array<Array<Piece>> = [[]]
  runs.forEach((run, runIndex) => {
    const parts = run.box === undefined ? run.text.split("\n") : [run.text.replaceAll("\n", " ")]
    parts.forEach((part, index) => {
      if (index > 0) lines.push([])
      if (part !== "") lines.at(-1)?.push({ run, runIndex, text: part })
    })
  })
  const wrapped =
    maxWidth === undefined
      ? lines
      : lines.flatMap((pieces) => {
          const words = pieces.flatMap((piece) =>
            piece.run.box !== undefined
              ? [piece]
              : (piece.text.match(/\s+|\S+/g) ?? []).map((text) => ({ ...piece, text })),
          )
          const result: Array<Array<Piece>> = [[]]
          let width = 0
          const isBlank = (piece: Piece) => piece.run.box === undefined && piece.text.trim() === ""
          for (const word of words) {
            const blank = isBlank(word)
            const pad = word.run.box === undefined ? 0 : paddingOf(word.run.box).x * 2
            const wordWidth = measure(word.run, word.text).width + pad
            const current = result.at(-1) ?? []
            // A line breaks only after a word: spaces it starts with stay on it, as they're drawn.
            if (!blank && current.some((piece) => !isBlank(piece)) && width + wordWidth > maxWidth) {
              // Spaces where a line breaks belong to neither line.
              for (let last = current.at(-1); last !== undefined && isBlank(last); last = current.at(-1)) current.pop()
              result.push([word])
              width = wordWidth
              continue
            }
            // Spaces at the start of a line the text wrapped onto belong to neither line.
            if (blank && current.length === 0 && result.length > 1) continue
            current.push(word)
            width += wordWidth
          }
          return result
        })

  // Text that grows upward puts its last line on `y`.
  const y = node.y - (from === "last" ? (wrapped.length - 1) * fontSize * lineHeight : 0)
  const placed = wrapped.map((pieces, index): Line => {
    // Consecutive words of one run draw as one stretch again.
    const merged: Array<Piece> = []
    for (const piece of pieces) {
      const last = merged.at(-1)
      if (last !== undefined && last.runIndex === piece.runIndex && piece.run.box === undefined) {
        merged[merged.length - 1] = { ...last, text: last.text + piece.text }
      } else merged.push(piece)
    }
    const baseline = y + index * fontSize * lineHeight
    const line = extentOf(lineKey, fontSize)
    const middle = (line.descent - line.ascent) / 2
    const measured = merged.map((piece) => {
      const { size, key, width } = measure(piece.run, piece.text)
      return { ...piece, size, key, width, ...extentOf(key, size), pad: paddingOf(piece.run.box) }
    })
    const width = measured.reduce(
      (total, { width, run, pad }) => total + width + (run.box === undefined ? 0 : pad.x * 2),
      0,
    )
    const left = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x
    let cursor = left
    const placedPieces = measured.map((entry): Placed => {
      const badge = entry.run.box !== undefined
      if (badge) cursor += entry.pad.x
      const start = cursor
      cursor += entry.width + (badge ? entry.pad.x : 0)
      return { ...entry, x: start, baseline: badge ? baseline + middle - (entry.descent - entry.ascent) / 2 : baseline }
    })
    // A badge reaches past its glyphs by its padding.
    const extents =
      placedPieces.length === 0
        ? [{ top: baseline - line.ascent, bottom: baseline + line.descent }]
        : placedPieces.map(({ run, baseline, ascent, descent, pad }) => {
            const reach = run.box === undefined ? 0 : pad.y
            return { top: baseline - ascent - reach, bottom: baseline + descent + reach }
          })
    return {
      pieces: placedPieces,
      badges: placedPieces.some(({ run }) => run.box !== undefined),
      left,
      width,
      baseline,
      top: Math.min(...extents.map(({ top }) => top)),
      bottom: Math.max(...extents.map(({ bottom }) => bottom)),
    }
  })
  // A line in the middle can reach past the first and the last, by a run larger than theirs. A
  // letter spacing below a glyph's advance runs a line back to the left of where it starts, but each
  // glyph is still drawn rightward from where it's placed, up to an em of its size.
  const left = Math.min(...placed.map((line) => Math.min(line.left, line.left + line.width)))
  const right = Math.max(
    ...placed.map((line) =>
      line.width >= 0 ? line.left + line.width : line.left + Math.max(0, ...line.pieces.map(({ size }) => size)),
    ),
  )
  const top = Math.min(...placed.map((line) => line.top))
  const bottom = Math.max(...placed.map((line) => line.bottom))
  return {
    lines: placed,
    simple: placed.length === 1 && !(placed[0]?.badges ?? false),
    bounds: { left, top, width: right - left, bottom },
  }
}

const rectAround = (
  box: Scene.TextBox,
  area: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  defs: Definitions,
) => {
  const pad = paddingOf(box)
  return (
    `<rect x="${area.left - pad.x}" y="${area.top - pad.y}" width="${area.width + pad.x * 2}" ` +
    `height="${area.height + pad.y * 2}" rx="${box.radius ?? 0}"${shape(box, defs)}/>`
  )
}

/** The box a text covers, its own box's padding and its badges' included, from its layout. */
const textBounds = (node: Scene.Text, { bounds }: ReturnType<typeof layoutText>): Bounds => {
  const extra = node.box === undefined ? { x: 0, y: 0 } : paddingOf(node.box)
  return {
    left: bounds.left - extra.x,
    top: bounds.top - extra.y,
    right: bounds.left + bounds.width + extra.x,
    bottom: bounds.bottom + extra.y,
  }
}

/** Whether text's lines fit its `maxHeight`, and each line its `maxWidth`, as it's drawn. */
const textFits = (node: Scene.Text, fonts: Metrics.Fonts) => {
  const { maxWidth, maxHeight } = node
  if (maxWidth === undefined && maxHeight === undefined) return true
  const layout = layoutText(node, fonts)
  const { top, bottom } = textBounds(node, layout)
  return (
    (maxHeight === undefined || bottom - top <= maxHeight + 1e-6) &&
    (maxWidth === undefined || layout.lines.every(({ width }) => width <= maxWidth + 1e-6))
  )
}

/**
 * A measure of a node with the film's fonts, made once per node: drawing a frame measures a node
 * for every stack above it, and a sized stack measures a growing child twice.
 */
const measuredOnce = <Node extends object, Measure extends object>(
  measure: (node: Node, fonts: Metrics.Fonts) => Measure,
) => {
  const byFonts = new WeakMap<Metrics.Fonts, WeakMap<Node, Measure>>()
  return (node: Node, fonts: Metrics.Fonts): Measure => {
    const known = byFonts.get(fonts) ?? new WeakMap<Node, Measure>()
    byFonts.set(fonts, known)
    const cached = known.get(node)
    if (cached !== undefined) return cached
    const measured = measure(node, fonts)
    known.set(node, measured)
    return measured
  }
}

/**
 * Text that fits, as `maxHeight` and `minFontSize` ask: shrunk, its runs and spacing with it, until
 * its lines fit `maxHeight` and each word `maxWidth`, but not below `minFontSize`, where it
 * overflows. Text that fits already, or that asks for neither, is the same node.
 */
const fitText = measuredOnce((node: Scene.Text, fonts: Metrics.Fonts): Scene.Text => {
  const { fontSize, letterSpacing, maxHeight, minFontSize } = node
  if ((maxHeight === undefined && minFontSize === undefined) || fontSize === 0) return node
  const scaled = (share: number): Scene.Text => {
    const run = (given: Scene.Run): Scene.Run =>
      given.fontSize === undefined ? given : { ...given, fontSize: given.fontSize * share }
    const sized = {
      ...node,
      fontSize: fontSize * share,
      ...(letterSpacing === undefined ? {} : { letterSpacing: letterSpacing * share }),
    }
    if (node.runs === undefined) return sized
    const [first, ...rest] = node.runs
    return { ...sized, runs: [run(first), ...rest.map(run)] }
  }
  const fits = (share: number) => textFits(scaled(share), fonts)
  if (fits(1)) return node
  const smallest = Math.min(1, (minFontSize ?? fontSize / 2) / fontSize)
  if (!fits(smallest)) return scaled(smallest)
  // The largest size that fits, to a hundredth of a percent.
  let low = smallest
  let high = 1
  for (let step = 0; step < 14; step++) {
    const middle = (low + high) / 2
    if (fits(middle)) low = middle
    else high = middle
  }
  return scaled(low)
})

/**
 * How far fitted text may paint past the box its lines are measured to cover: glyphs past the
 * metrics, badges past the line, the strokes of the text, its box and its badges, and characters its
 * font's table doesn't list.
 */
const textReach = (node: Scene.Text, fonts: Metrics.Fonts): Spread => {
  const { fontSize, stroke, box } = node
  // Glyphs can reach past the metrics a line is measured with, badges past the line, and the
  // strokes of the text's box and its badges past the boxes.
  const runs = node.runs ?? []
  const largest = Math.max(fontSize, ...runs.map((run) => run.fontSize ?? 0))
  const badgeReach = Math.max(
    0,
    ...runs.map(({ box }) =>
      box === undefined ? 0 : Math.max(paddingOf(box).x, paddingOf(box).y) + strokeReach(box.stroke),
    ),
  )
  const ink = largest / 2 + badgeReach + Math.max(strokeReach(stroke), strokeReach(box?.stroke))
  // A character the font's table doesn't list is measured at the table's average, which a wide one
  // (Œ, an ideograph) runs past: to tell whether it shows, each counts as 2 em wide instead.
  const whole: ReadonlyArray<Scene.Run> = node.runs ?? [{ text: node.text }]
  const unlisted = whole.reduce((reach, run) => {
    const metrics = Metrics.metricsOf(fonts, run.family ?? node.family)
    if (metrics === undefined) return reach
    const size = run.fontSize ?? fontSize
    let unknown = 0
    for (const character of run.text) if (character !== "\n" && metrics.advances[character] === undefined) unknown++
    return reach + unknown * Math.max(0, 2 - metrics.fallback) * size
  }, 0)
  return { x: ink + unlisted, y: ink }
}

const drawText = Effect.fnUntraced(function* (given: Scene.Text, context: Context) {
  const { fonts, defs } = context
  const node = fitText(given, fonts)
  const { x, y, fontSize, fill, opacity = 1, anchor, letterSpacing, stroke, box } = node
  // Text too small or too faded to show sets nothing, so it needs no font, as `Svg.layout` and
  // `corte check` pass it by.
  if (fontSize === 0 || opacity === 0) return undefined
  const lineFace = yield* textFaceOf(fonts, node.family, context.path, node.text)
  // Every font the text names must be declared, whether or not it shows in this frame.
  yield* Effect.forEach(node.runs ?? [], ({ family }) => (family === undefined ? Effect.void : faceOf(fonts, family)), {
    discard: true,
  })
  const layout = layoutText(node, fonts)
  const seen = visible(context, grow(textBounds(node, layout), textReach(node, fonts)), opacity)
  if (seen === undefined) return undefined
  const styled = node.runs !== undefined
  const span = Effect.fnUntraced(function* (piece: Placed, position: string) {
    const { run } = piece
    const runFace = run.family === undefined ? "" : faceAttributes(yield* faceOf(fonts, run.family))
    const runSize = run.fontSize === undefined ? "" : ` font-size="${run.fontSize}"`
    const runFill = run.fill === undefined ? "" : ` fill="${paint(run.fill, defs)}"`
    const runOpacity = run.opacity === undefined ? "" : ` opacity="${run.opacity}"`
    const attributes = `${position}${runSize}${runFill}${runFace}${runOpacity}`
    return attributes === "" ? escapeXml(piece.text) : `<tspan${attributes}>${escapeXml(piece.text)}</tspan>`
  })
  // One line without badges flows as SVG text, so the renderer's own shaping sets its width.
  // Several lines start a chunk each at `x`, still anchored by the renderer. Lines with badges place
  // every piece themselves.
  const body =
    layout.simple && !styled
      ? escapeXml(node.text)
      : layout.simple
        ? (yield* Effect.forEach(layout.lines[0]?.pieces ?? [], (piece) => span(piece, ""))).join("")
        : (yield* Effect.forEach(
            layout.lines,
            Effect.fnUntraced(function* (line) {
              if (line.badges) {
                return (yield* Effect.forEach(line.pieces, (piece) =>
                  span(piece, ` x="${piece.x}" y="${piece.baseline}"`),
                )).join("")
              }
              const pieces = yield* Effect.forEach(line.pieces, (piece) => span(piece, ""))
              return `<tspan x="${x}" y="${line.baseline}"${anchor === undefined || anchor === "start" ? "" : ` text-anchor="${anchor}"`}>${pieces.join("")}</tspan>`
            }),
          )).join("")
  const align = !layout.simple || anchor === undefined || anchor === "start" ? "" : ` text-anchor="${anchor}"`
  const position = layout.simple ? ` x="${x}" y="${y}"` : ""
  const { bounds } = layout
  const textBox =
    box === undefined
      ? ""
      : rectAround(
          box,
          { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.bottom - bounds.top },
          defs,
        )
  const badges = layout.lines
    .flatMap(({ pieces }) => pieces)
    .flatMap(({ run, x, baseline, ascent, descent, width }) =>
      run.box === undefined
        ? []
        : [rectAround(run.box, { left: x, top: baseline - ascent, width, height: ascent + descent }, defs)],
    )
    .join("")
  const boxed = textBox !== "" || badges !== ""
  // Keep spaces as written: a caption or a code line means its double spaces.
  const text =
    `<text${position} font-size="${fontSize}" fill="${paint(fill, defs)}"${boxed ? "" : ` opacity="${opacity}"`}` +
    `${faceAttributes(lineFace)}${align}${letterSpacing === undefined ? "" : ` letter-spacing="${letterSpacing}"`}` +
    `${strokeOf(stroke)} xml:space="preserve">${body}</text>`
  // A label fades as one: its text with its box and badges.
  return drawnLeaf(
    boxed ? `<g${opacity === 1 ? "" : ` opacity="${opacity}"`}>${textBox}${badges}${text}</g>` : text,
    seen,
    opacity,
    context.path,
  )
})

// Text along a curve: the renderer sets each glyph on the curve, so nothing is measured here.
const drawTextAlong = Effect.fnUntraced(function* (node: Scene.TextPath, context: Context) {
  const { fonts, defs } = context
  const { x, y, fontSize, fill, opacity = 1, anchor, letterSpacing, stroke, path } = node
  // Text too small or too faded to show sets nothing, so it needs no font, as `Svg.layout` and
  // `corte check` pass it by.
  if (fontSize === 0 || opacity === 0) return undefined
  const face = yield* textFaceOf(fonts, node.family, context.path, node.text)
  const bounds = boundsOf(node, fonts)
  const seen = visible(context, bounds === undefined ? undefined : grow(bounds, strokeReach(stroke)), opacity)
  if (seen === undefined) return undefined
  const curve = identify(defs, "t", (id) => `<path id="${id}" d="${escapeXml(path.d)}"/>`)
  return drawnLeaf(
    `<text transform="translate(${x} ${y})" font-size="${fontSize}" fill="${paint(fill, defs)}" opacity="${opacity}"` +
      `${faceAttributes(face)}${anchor === undefined || anchor === "start" ? "" : ` text-anchor="${anchor}"`}` +
      `${letterSpacing === undefined ? "" : ` letter-spacing="${letterSpacing}"`}${strokeOf(stroke)} xml:space="preserve">` +
      `<textPath xlink:href="#${curve}" startOffset="${(path.offset ?? 0) * 100}%">${escapeXml(node.text)}</textPath></text>`,
    seen,
    opacity,
    context.path,
  )
})

// Bounds: the box a node covers in its parent's coordinates, for stacks.

/**
 * A box, from its left and top edges to its right and bottom ones.
 *
 * @category models
 */
export interface Bounds {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

const union = (all: ReadonlyArray<Bounds | undefined>): Bounds | undefined => {
  const present = all.filter((bounds) => bounds !== undefined)
  return present.length === 0
    ? undefined
    : {
        left: Math.min(...present.map(({ left }) => left)),
        top: Math.min(...present.map(({ top }) => top)),
        right: Math.max(...present.map(({ right }) => right)),
        bottom: Math.max(...present.map(({ bottom }) => bottom)),
      }
}

// Every point a path's commands visit, control points included, the ones `S` and `T` reflect too,
// and the box of each arc's whole ellipse, with its radii scaled up as SVG scales radii too small
// to reach its end: a bounding box that may be a little generous around curves and arcs, never short.
const pathPoints = (d: string): ReadonlyArray<readonly [number, number]> => {
  const points: Array<readonly [number, number]> = []
  let x = 0
  let y = 0
  let start: readonly [number, number] = [0, 0]
  // The last segment's second control point, for `S` to reflect after a cubic, `T` after a quadratic.
  let cubic: readonly [number, number] | undefined
  let quadratic: readonly [number, number] | undefined
  const reflected = (control: readonly [number, number] | undefined): readonly [number, number] =>
    control === undefined ? [x, y] : [2 * x - control[0], 2 * y - control[1]]
  const valid = SvgPath.scan(d, (command, values) => {
    const upper = command.toUpperCase()
    const relative = command === command.toLowerCase()
    const base = (dx: number, dy: number): readonly [number, number] => (relative ? [x + dx, y + dy] : [dx, dy])
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0, x3 = 0, y3 = 0] = values
    let nextCubic: readonly [number, number] | undefined
    let nextQuadratic: readonly [number, number] | undefined
    switch (upper) {
      case "M":
      case "L": {
        const point = base(x1, y1)
        points.push(point)
        ;[x, y] = point
        if (upper === "M") start = point
        break
      }
      case "H": {
        x = relative ? x + x1 : x1
        points.push([x, y])
        break
      }
      case "V": {
        y = relative ? y + x1 : x1
        points.push([x, y])
        break
      }
      case "C": {
        const two = base(x2, y2)
        const end = base(x3, y3)
        points.push(base(x1, y1), two, end)
        nextCubic = two
        ;[x, y] = end
        break
      }
      case "S": {
        const one = reflected(cubic)
        const two = base(x1, y1)
        const end = base(x2, y2)
        points.push(one, two, end)
        nextCubic = two
        ;[x, y] = end
        break
      }
      case "Q": {
        const control = base(x1, y1)
        const end = base(x2, y2)
        points.push(control, end)
        nextQuadratic = control
        ;[x, y] = end
        break
      }
      case "T": {
        const control = reflected(quadratic)
        const end = base(x1, y1)
        points.push(control, end)
        nextQuadratic = control
        ;[x, y] = end
        break
      }
      case "A": {
        const [radiusX = 0, radiusY = 0, rotation = 0, large = 0, sweep = 0, endX = 0, endY = 0] = values
        const end = base(endX, endY)
        points.push(end, ...arcBox([x, y], end, { radiusX, radiusY, rotation, large, sweep }))
        ;[x, y] = end
        break
      }
      case "Z":
        ;[x, y] = start
        break
    }
    cubic = nextCubic
    quadratic = nextQuadratic
  })
  return valid ? points : []
}

// The corners of the box around an arc's whole ellipse, its center found as SVG finds it (SVG 1.1,
// F.6.5 and F.6.6): none when it's a line, as with a zero radius or the same start and end.
const arcBox = (
  [fromX, fromY]: readonly [number, number],
  [toX, toY]: readonly [number, number],
  arc: { radiusX: number; radiusY: number; rotation: number; large: number; sweep: number },
): ReadonlyArray<readonly [number, number]> => {
  let rx = Math.abs(arc.radiusX)
  let ry = Math.abs(arc.radiusY)
  if (rx === 0 || ry === 0 || (fromX === toX && fromY === toY)) return []
  const angle = (arc.rotation * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const halfX = (fromX - toX) / 2
  const halfY = (fromY - toY) / 2
  const x1 = cos * halfX + sin * halfY
  const y1 = -sin * halfX + cos * halfY
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
  if (lambda > 1) {
    rx *= Math.sqrt(lambda)
    ry *= Math.sqrt(lambda)
  }
  const sign = arc.large === arc.sweep ? -1 : 1
  const over = rx * rx * y1 * y1 + ry * ry * x1 * x1
  const coefficient = sign * Math.sqrt(Math.max(0, (rx * rx * ry * ry - over) / over))
  const centerX1 = (coefficient * rx * y1) / ry
  const centerY1 = (-coefficient * ry * x1) / rx
  const centerX = cos * centerX1 - sin * centerY1 + (fromX + toX) / 2
  const centerY = sin * centerX1 + cos * centerY1 + (fromY + toY) / 2
  const reachX = Math.hypot(rx * cos, ry * sin)
  const reachY = Math.hypot(rx * sin, ry * cos)
  return [
    [centerX - reachX, centerY - reachY],
    [centerX + reachX, centerY + reachY],
  ]
}

const pathBounds = (d: string): Bounds | undefined => {
  const points = pathPoints(d)
  if (points.length === 0) return undefined
  // In a loop, not spread as arguments: a path can hold more points than a call takes arguments.
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return { left, top, right, bottom }
}

// Transforms: one affine map per group, which the SVG, the bounds and the layers all agree on.

/**
 * An affine map as SVG writes one: x' = a x + c y + e, y' = b x + d y + f.
 *
 * @category models
 */
export interface Affine {
  readonly a: number
  readonly b: number
  readonly c: number
  readonly d: number
  readonly e: number
  readonly f: number
}

const identity: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

const moved = (x: number, y: number): Affine => ({ a: 1, b: 0, c: 0, d: 1, e: x, f: y })

/** `outer` after `inner`: a point goes through `inner` first. */
const compose = (outer: Affine, inner: Affine): Affine => ({
  a: outer.a * inner.a + outer.c * inner.b,
  b: outer.b * inner.a + outer.d * inner.b,
  c: outer.a * inner.c + outer.c * inner.d,
  d: outer.b * inner.c + outer.d * inner.d,
  e: outer.a * inner.e + outer.c * inner.f + outer.e,
  f: outer.b * inner.e + outer.d * inner.f + outer.f,
})

const degrees = (angle: number) => (angle * Math.PI) / 180

// A transform and a clip have no tag: each is one of two shapes, told apart by the key only one of
// them has, which counts only when it's set.

/** Whether a transform is a matrix rather than parts. */
const isMatrix = (transform: Scene.Transform): transform is Scene.Matrix =>
  "matrix" in transform && transform.matrix !== undefined

/** Whether a clip is a path rather than a rectangle. */
const isClipPath = (clip: Scene.Clip): clip is typeof Scene.ClipPath.Type => "d" in clip && clip.d !== undefined

/** A transform as a map of points, and as the SVG operations that write it. */
interface SvgTransform {
  readonly affine: Affine
  readonly operations: ReadonlyArray<string>
}

/**
 * A transform's map and the SVG operations that write it, in one order: around the origin, a
 * point is scaled, slanted by skewX and then skewY, then turned. SVG applies its list from the
 * right, so the operations are written turn first.
 */
const transformOf = (transform: Scene.Transform): SvgTransform => {
  if (isMatrix(transform)) {
    const [a, b, c, d, e, f] = transform.matrix
    return { affine: { a, b, c, d, e, f }, operations: [`matrix(${a} ${b} ${c} ${d} ${e} ${f})`] }
  }
  const { scale, scaleX, scaleY, skewX, skewY, rotation, origin } = transform
  const across = (scale ?? 1) * (scaleX ?? 1)
  const down = (scale ?? 1) * (scaleY ?? 1)
  const turn = degrees(rotation ?? 0)
  const parts: ReadonlyArray<readonly [Affine, string | undefined]> = [
    [moved(origin?.x ?? 0, origin?.y ?? 0), origin === undefined ? undefined : `translate(${origin.x} ${origin.y})`],
    [
      { a: Math.cos(turn), b: Math.sin(turn), c: -Math.sin(turn), d: Math.cos(turn), e: 0, f: 0 },
      rotation === undefined ? undefined : `rotate(${rotation})`,
    ],
    [
      { a: 1, b: Math.tan(degrees(skewY ?? 0)), c: 0, d: 1, e: 0, f: 0 },
      skewY === undefined ? undefined : `skewY(${skewY})`,
    ],
    [
      { a: 1, b: 0, c: Math.tan(degrees(skewX ?? 0)), d: 1, e: 0, f: 0 },
      skewX === undefined ? undefined : `skewX(${skewX})`,
    ],
    [
      { a: across, b: 0, c: 0, d: down, e: 0, f: 0 },
      scaleX === undefined && scaleY === undefined
        ? scale === undefined
          ? undefined
          : `scale(${scale})`
        : `scale(${across} ${down})`,
    ],
    [
      moved(-(origin?.x ?? 0), -(origin?.y ?? 0)),
      origin === undefined ? undefined : `translate(${-origin.x} ${-origin.y})`,
    ],
  ]
  return {
    affine: parts.reduce((outer, [inner]) => compose(outer, inner), identity),
    operations: parts.flatMap(([, operation]) => (operation === undefined ? [] : [operation])),
  }
}

/** What a group's translate and transform do to its children, in the order `drawGroup` writes them. */
const affineOf = ({ translate, transform }: Scene.Group): Affine => {
  const shift = translate === undefined ? identity : moved(translate.x, translate.y)
  return transform === undefined ? shift : compose(shift, transformOf(transform).affine)
}

/** The most a map stretches anything, in any direction: its largest singular value. */
const stretchOf = ({ a, b, c, d }: Affine) => {
  const sum = a * a + b * b + c * c + d * d
  const determinant = a * d - b * c
  return Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * determinant * determinant))) / 2)
}

/**
 * The map that undoes this one, or nothing for one that flattens the plane to a line or a point. A
 * map that only shrinks the plane a great deal still has one: a group inside can scale it back up.
 */
const invert = ({ a, b, c, d, e, f }: Affine): Affine | undefined => {
  const determinant = a * d - b * c
  const back = {
    a: d / determinant,
    b: -b / determinant,
    c: -c / determinant,
    d: a / determinant,
    e: (c * f - d * e) / determinant,
    f: (b * e - a * f) / determinant,
  }
  return Object.values(back).every(Number.isFinite) ? back : undefined
}

const isIdentity = ({ a, b, c, d, e, f }: Affine) => a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0

const matrix = ({ a, b, c, d, e, f }: Affine) => `matrix(${a} ${b} ${c} ${d} ${e} ${f})`

/** A `transform` attribute for a map, or none for the identity. */
const transformTo = (map: Affine) => (isIdentity(map) ? "" : ` transform="${matrix(map)}"`)

/** The box a map takes a box to: the one around its four corners. */
const through = (bounds: Bounds, { a, b, c, d, e, f }: Affine): Bounds => {
  const xs = [bounds.left, bounds.right].flatMap((x) => [bounds.top, bounds.bottom].map((y) => a * x + c * y + e))
  const ys = [bounds.left, bounds.right].flatMap((x) => [bounds.top, bounds.bottom].map((y) => b * x + d * y + f))
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }
}

/** Along both axes, or each by its own. */
type Spread = number | { readonly x: number; readonly y: number }

const grow = (bounds: Bounds, by: Spread): Bounds => {
  const { x, y } = typeof by === "number" ? { x: by, y: by } : by
  return { left: bounds.left - x, top: bounds.top - y, right: bounds.right + x, bottom: bounds.bottom + y }
}

const shift = (bounds: Bounds, x: number, y: number): Bounds => ({
  left: bounds.left + x,
  top: bounds.top + y,
  right: bounds.right + x,
  bottom: bounds.bottom + y,
})

/** The box around both. */
const hull = (one: Bounds, other: Bounds): Bounds => ({
  left: Math.min(one.left, other.left),
  top: Math.min(one.top, other.top),
  right: Math.max(one.right, other.right),
  bottom: Math.max(one.bottom, other.bottom),
})

/** Where two boxes overlap, or nothing when they only touch or are apart. */
const meet = (one: Bounds, other: Bounds): Bounds | undefined => {
  const met = {
    left: Math.max(one.left, other.left),
    top: Math.max(one.top, other.top),
    right: Math.min(one.right, other.right),
    bottom: Math.min(one.bottom, other.bottom),
  }
  return met.left < met.right && met.top < met.bottom ? met : undefined
}

// Sight: where a node lands in the frame, and whether it can show there. A frame draws only what
// can change one of its pixels; resvg, the default rasterizer, aborts the whole process on some
// groups that can't.

/** Where a node's drawing lands in the frame, and where it can still show. */
interface Sight {
  /** From the coordinates the node is drawn in to the frame's pixels. */
  readonly toFrame: Affine
  /**
   * The frame's pixels the node's drawing can still change: the frame, grown by the blurs and
   * shadows around the node, which spread what's beside the frame into it, and cut by its clips.
   */
  readonly view: Bounds
}

/** How far a group resvg draws on pixels of its own may land from their corner, along each axis. */
interface Reach {
  readonly x: number
  readonly y: number
}

/**
 * How far a stroke can reach past its path: half its width, out to a miter's tip at its limit (SVG's
 * default is 4), or a square cap's corner.
 */
const strokeReach = (stroke: Scene.Stroke | undefined) => {
  if (stroke === undefined) return 0
  const mitered = stroke.join === undefined || stroke.join === "miter"
  return (stroke.width / 2) * Math.max(Math.SQRT2, mitered ? (stroke.miterLimit ?? 4) : 1)
}

/**
 * A node drawn: its markup, where it is in the frame, the box resvg counts it as covering, in the
 * frame's pixels, and the groups in it resvg draws on pixels of their own, outermost ones only.
 */
interface Drawn {
  readonly svg: string
  readonly path: string
  readonly box: Bounds
  readonly pixmaps: ReadonlyArray<Pixmap>
}

/**
 * A group resvg draws on pixels of its own before they join the pixels around it: one with an
 * opacity, a blend, a clip, a mask or a filter, or a shape with an opacity of its own.
 */
interface Pixmap {
  /** The box resvg gives its pixels, in the frame's pixels. */
  readonly box: Bounds
  readonly path: string
}

/** A shape with neither a fill nor a stroke: it paints nothing, nor casts a shadow. */
const unpainted = ({ fill, stroke }: Scene.ShapeStyle) => fill === undefined && stroke === undefined

/** Where a leaf lands in the frame, if it can show there: it isn't faded out and its ink meets the view. */
const visible = ({ sight }: Context, ink: Bounds | undefined, opacity: number | undefined): Bounds | undefined => {
  if (opacity === 0 || ink === undefined) return undefined
  const box = through(ink, sight.toFrame)
  return meet(box, sight.view) === undefined ? undefined : box
}

const drawnLeaf = (svg: string, box: Bounds, opacity: number | undefined, path: string): Drawn => ({
  svg,
  path,
  box,
  pixmaps: opacity !== undefined && opacity < 1 ? [{ box, path }] : [],
})

/**
 * resvg draws each `Pixmap` on pixels of its own, as big as its box, then draws the groups inside it
 * on more pixels, placed by where their box is on those. Before it does, it cuts the box to a region
 * from twice the frame's size before the pixels' corner to twice after: what lies past the region is
 * cut off, and a box wholly out of it leaves nothing, on which resvg panics (`geom.rs`) instead of
 * drawing nothing, which aborts the process. Whether the part of a box in `view` lands in the region,
 * or for a box out of view, that it meets the region at all, with an eighth of the frame to spare for
 * the boxes corte measures and resvg measures a little differently.
 */
const fits = (reach: Reach, box: Bounds, corner: { readonly x: number; readonly y: number }, view: Bounds) => {
  const region = {
    left: corner.x - reach.x,
    top: corner.y - reach.y,
    right: corner.x + reach.x,
    bottom: corner.y + reach.y,
  }
  const seen = meet(box, view)
  return seen === undefined
    ? meet(box, region) !== undefined
    : seen.left >= region.left && seen.right <= region.right && seen.top >= region.top && seen.bottom <= region.bottom
}

/** Where resvg puts the corner of a group's pixels: two pixels out, to keep antialiasing, unless filtered. */
const cornerOf = (box: Bounds, filtered: boolean) => ({
  x: Math.floor(box.left) - (filtered ? 0 : 2),
  y: Math.floor(box.top) - (filtered ? 0 : 2),
})

/**
 * The box a group's children cover in its own coordinates, where its stack puts them, inside its
 * clip: each child's box as `measure` takes it, `boundsOf` unless said otherwise.
 */
const contentOf = (
  group: Scene.Group,
  fonts: Metrics.Fonts,
  measure: (node: Scene.Node, fonts: Metrics.Fonts) => Bounds | undefined = boundsOf,
): Bounds | undefined => {
  const backdrop = backdropOf(group, fonts)
  const inner =
    group.stack === undefined
      ? union(group.children.map((child) => measure(child, fonts)))
      : union([
          backdrop === undefined ? undefined : measure(backdrop, fonts),
          ...stackPlacement(group, fonts).placed.map(({ child, offset }) => {
            const ink = measure(child, fonts)
            return ink === undefined ? undefined : shift(ink, offset.x, offset.y)
          }),
        ])
  const { clip } = group
  return inner === undefined || clip === undefined || isClipPath(clip)
    ? inner
    : {
        left: Math.max(inner.left, clip.x),
        top: Math.max(inner.top, clip.y),
        right: Math.min(inner.right, clip.x + clip.width),
        bottom: Math.min(inner.bottom, clip.y + clip.height),
      }
}

/**
 * The box a node covers in its parent's coordinates, as the stack places it.
 *
 * @category rendering
 */
export const boundsOf = (node: Scene.Node, fonts: Metrics.Fonts): Bounds | undefined => {
  switch (node._tag) {
    case "Rect":
    case "Image":
    case "Video":
    case "Pixels": {
      const { x, y, width, height } = node
      return { left: x, top: y, right: x + width, bottom: y + height }
    }
    case "Ellipse": {
      const { cx, cy, rx, ry } = node
      return { left: cx - rx, top: cy - ry, right: cx + rx, bottom: cy + ry }
    }
    case "Path":
      return pathBounds(node.d)
    case "TextPath": {
      if (node.fontSize === 0) return undefined
      const { x, y, fontSize, path } = node
      const curve = pathBounds(path.d)
      // The curve's box, grown by a line on every side: the glyphs stand on it and lean out of it.
      return curve === undefined ? undefined : grow(shift(curve, x, y), fontSize)
    }
    case "Text": {
      if (node.fontSize === 0) return undefined
      const fitted = fitText(node, fonts)
      return textBounds(fitted, layoutText(fitted, fonts))
    }
    case "Group": {
      const content = contentOf(node, fonts)
      return content === undefined ? undefined : through(content, affineOf(node))
    }
  }
}

/** Whether a node is faded out: it shows nothing, nor does anything it holds. */
const fadedOut = (node: Scene.Node) => node.opacity === 0

/**
 * The box of what a node draws in its parent's coordinates, as `boundsOf` measures it, a line's
 * with no area, but without what shows nothing: what's faded out, a shape with neither fill nor
 * stroke, what its group's mask lets nothing of through. That still takes its place in a stack.
 */
const shownOf = (node: Scene.Node, fonts: Metrics.Fonts): Bounds | undefined => {
  if (fadedOut(node)) return undefined
  if (node._tag === "Group") {
    // Scaled to nothing, as a render leaves it out, it shows nothing.
    if (invert(affineOf(node)) === undefined) return undefined
    const content = throughMask(node, contentOf(node, fonts, shownOf), fonts)
    return content === undefined ? undefined : through(content, affineOf(node))
  }
  return (node._tag === "Rect" || node._tag === "Ellipse" || node._tag === "Path") && unpainted(node)
    ? undefined
    : boundsOf(node, fonts)
}

/** Where two boxes meet, an edge or a corner included: a line's box has no area. */
const touch = (one: Bounds, other: Bounds): Bounds | undefined => {
  const met = {
    left: Math.max(one.left, other.left),
    top: Math.max(one.top, other.top),
    right: Math.min(one.right, other.right),
    bottom: Math.min(one.bottom, other.bottom),
  }
  return met.left <= met.right && met.top <= met.bottom ? met : undefined
}

/**
 * What a group's children cover that its clip and its mask let through, in the group's coordinates,
 * where both are drawn: `contentOf` cuts it by a rectangle's clip already, this by a path's box, and
 * by what its mask paints, nothing through a mask that paints nothing.
 */
const throughMask = (group: Scene.Group, content: Bounds | undefined, fonts: Metrics.Fonts) => {
  const { clip } = group
  const path = clip !== undefined && isClipPath(clip) ? pathBounds(clip.d) : undefined
  const clipped =
    content === undefined || clip === undefined || !isClipPath(clip)
      ? content
      : path === undefined
        ? undefined
        : touch(content, path)
  if (clipped === undefined || group.mask === undefined) return clipped
  const mask = union(group.mask.map((node) => paintedOf(node, fonts)))
  return mask === undefined ? undefined : touch(clipped, mask)
}

/**
 * The box of what a node may paint in its parent's coordinates, as a render culls it: what `shownOf`
 * measures, grown by its strokes, by what its glyphs and badges reach past their metrics, and by a
 * group's blur and shadow, and nothing for a shape with neither fill nor stroke.
 */
const paintedOf = (node: Scene.Node, fonts: Metrics.Fonts): Bounds | undefined => {
  if (fadedOut(node)) return undefined
  switch (node._tag) {
    case "Group": {
      if (invert(affineOf(node)) === undefined) return undefined
      const content = throughMask(node, contentOf(node, fonts, paintedOf), fonts)
      if (content === undefined) return undefined
      // Its blur spreads it by three deviations, and its shadow casts it by its offset and spreads
      // that by three of its own, as `drawGroup` measures them, here in its own coordinates.
      const { blur = 0, shadow } = node
      const blurred = grow(content, 3 * Math.max(0, blur))
      const filtered =
        shadow === undefined
          ? blurred
          : hull(blurred, grow(shift(blurred, shadow.x, shadow.y), 3 * Math.max(0, shadow.blur)))
      return through(filtered, affineOf(node))
    }
    // A rectangle's corners and an ellipse's curve take a stroke no further than half its width,
    // whatever its joins: only a path's sharp turns can reach to its miter limit.
    case "Rect":
    case "Ellipse": {
      const bounds = unpainted(node) ? undefined : boundsOf(node, fonts)
      const reach = node.stroke === undefined ? 0 : node.stroke.width / 2
      return bounds === undefined ? undefined : grow(bounds, reach)
    }
    case "Path": {
      const bounds = unpainted(node) ? undefined : boundsOf(node, fonts)
      return bounds === undefined ? undefined : grow(bounds, strokeReach(node.stroke))
    }
    case "TextPath": {
      const bounds = boundsOf(node, fonts)
      return bounds === undefined ? undefined : grow(bounds, strokeReach(node.stroke))
    }
    case "Text": {
      if (node.fontSize === 0) return undefined
      const fitted = fitText(node, fonts)
      return grow(textBounds(fitted, layoutText(fitted, fonts)), textReach(fitted, fonts))
    }
    default:
      return boundsOf(node, fonts)
  }
}

/** A padding's space on each side: a side's own, or its axis's, or 0. */
const insetOf = (padding: Scene.Padding | undefined) => {
  if (padding === undefined) return { top: 0, right: 0, bottom: 0, left: 0 }
  if (typeof padding === "number") return { top: padding, right: padding, bottom: padding, left: padding }
  const { x = 0, y = 0 } = padding
  return { top: padding.top ?? y, right: padding.right ?? x, bottom: padding.bottom ?? y, left: padding.left ?? x }
}

/**
 * The box a node takes in a stack, in its own coordinates, before its own `translate` and
 * `transform`, which move it from its place without moving the rest: a stack's box, what a group's
 * children cover, or what a shape or text covers.
 */
const layoutBoundsOf = (node: Scene.Node, fonts: Metrics.Fonts): Bounds | undefined => {
  if (node._tag !== "Group") return boundsOf(node, fonts)
  return node.stack === undefined ? contentOf(node, fonts) : stackPlacement(node, fonts).box
}

/** The rect a stack's `box` draws behind its children, in its own coordinates. */
const backdropOf = (group: Scene.Group, fonts: Metrics.Fonts): Scene.Node | undefined => {
  const style = group.stack?.box
  const box = style === undefined ? undefined : stackPlacement(group, fonts).box
  return style === undefined || box === undefined
    ? undefined
    : Scene.Rect({ ...style, x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top })
}

/** A group with the stack it's laid out as decided by the stack it's in. */
const withStack = ({ stack: _, ...group }: Scene.Group, stack: Scene.Stack): Scene.Group => ({ ...group, stack })

/** A group turned and scaled about a point of its own. */
const withOrigin = (
  { transform: _, ...group }: Scene.Group,
  transform: Scene.TransformParts,
  origin: Scene.Translation,
): Scene.Group => ({ ...group, transform: { ...transform, origin } })

/** A child the stack sizes across, as `align: "stretch"` does: a stack, a rect or a picture. */
const stretched = (child: Scene.Node, key: "width" | "height", size: number): Scene.Node => {
  switch (child._tag) {
    case "Group":
      return child.stack === undefined || child.stack[key] !== undefined
        ? child
        : withStack(child, { ...child.stack, [key]: size })
    case "Rect":
    case "Image":
    case "Video":
      return { ...child, [key]: size }
    default:
      return child
  }
}

/** Where a stack puts a child: the child as the stack decides it, the box it takes, and the move to its place. */
interface Slotted {
  readonly child: Scene.Node
  readonly bounds: Bounds | undefined
  readonly offset: { readonly x: number; readonly y: number }
}

/**
 * A stack laid out: its box, in its own coordinates, placed on its origin as `align` and `justify`
 * say, or nothing when it holds nothing and has no size; and where each child goes in it.
 */
interface StackLayout {
  readonly box: Bounds | undefined
  readonly placed: ReadonlyArray<Slotted>
}

const stackPlacement = measuredOnce((group: Scene.Group, fonts: Metrics.Fonts): StackLayout => {
  const {
    direction = "column",
    gap = 0,
    align = "start",
    justify = "start",
    width,
    height,
    padding,
  } = group.stack ?? {}
  const column = direction === "column"
  const main = (bounds: Bounds) => (column ? bounds.bottom - bounds.top : bounds.right - bounds.left)
  const cross = (bounds: Bounds) => (column ? bounds.right - bounds.left : bounds.bottom - bounds.top)
  const inset = insetOf(padding)
  const innerWidth = width === undefined ? undefined : Math.max(0, width - inset.left - inset.right)
  const innerHeight = height === undefined ? undefined : Math.max(0, height - inset.top - inset.bottom)
  const innerMain = column ? innerHeight : innerWidth
  const innerCross = column ? innerWidth : innerHeight
  const mainKey = column ? "height" : "width"
  const crossKey = column ? "width" : "height"

  // What the box decides of each child: text in a column wraps at its width, inside its own box's
  // padding, and what stretches takes its size across.
  const shaped = group.children.map((child): Scene.Node => {
    if (child._tag === "Text") {
      const wrapAt =
        innerCross === undefined ? undefined : innerCross - (child.box === undefined ? 0 : paddingOf(child.box).x * 2)
      return column && wrapAt !== undefined && wrapAt > 0 && child.maxWidth === undefined
        ? { ...child, maxWidth: wrapAt }
        : child
    }
    return align === "stretch" && innerCross !== undefined ? stretched(child, crossKey, innerCross) : child
  })
  // Along a size: text that fits takes a share of the space the rest leaves, and stacks that grow
  // what is left after it, by their shares, whatever they hold, as CSS's `flex: 1` does.
  const shareOf = (child: Scene.Node) =>
    innerMain !== undefined && child._tag === "Group" ? (child.stack?.grow ?? 0) : 0
  const fits = (child: Scene.Node) =>
    column &&
    innerMain !== undefined &&
    child._tag === "Text" &&
    child.minFontSize !== undefined &&
    child.maxHeight === undefined &&
    // Text at no size takes no place, nor a gap.
    child.fontSize > 0
  const fixed = shaped.map((child) => ({
    child,
    bounds: shareOf(child) > 0 || fits(child) ? undefined : layoutBoundsOf(child, fonts),
  }))
  const taking = fixed.filter(({ child, bounds }) => bounds !== undefined || shareOf(child) > 0 || fits(child))
  const spaceLeft = (measured: ReadonlyArray<{ readonly bounds: Bounds | undefined }>) =>
    Math.max(
      0,
      (innerMain ?? 0) -
        measured.reduce((sum, { bounds }) => sum + (bounds === undefined ? 0 : main(bounds)), 0) -
        gap * Math.max(0, taking.length - 1),
    )
  // Text that fits shares the space as water fills it, between the height it takes at its smallest
  // size and the height it takes at its own: each rises to one level, as high as the space allows,
  // what needs less than it stays at its own size, and what can't shrink to it keeps its smallest.
  const heightOf = (child: Scene.Text, maxHeight: number) => {
    const bounds = layoutBoundsOf({ ...child, maxHeight }, fonts)
    return bounds === undefined ? 0 : main(bounds)
  }
  const ranges = fixed.flatMap(({ child }) => {
    if (!fits(child) || child._tag !== "Text") return []
    const natural = layoutBoundsOf(child, fonts)
    const highest = natural === undefined ? 0 : main(natural)
    return [{ child, lowest: Math.min(heightOf(child, 0), highest), highest }]
  })
  const filled = (level: number) =>
    ranges.reduce((sum, { lowest, highest }) => sum + Math.min(highest, Math.max(lowest, level)), 0)
  const room = spaceLeft(fixed)
  let level = Math.max(0, ...ranges.map(({ highest }) => highest))
  if (filled(level) > room) {
    // The highest level that fills no more than the room, to a millionth of the tallest.
    let low = 0
    for (let step = 0; step < 20; step++) {
      const middle = (low + level) / 2
      if (filled(middle) <= room) low = middle
      else level = middle
    }
    level = low
  }
  const withText = fixed.map(({ child, bounds }) => {
    const range = ranges.find((entry) => entry.child === child)
    if (range === undefined || child._tag !== "Text") return { child, bounds }
    const maxHeight = Math.max(level, range.lowest, 1e-3)
    const fitted: Scene.Node = { ...child, maxHeight }
    return { child: fitted, bounds: layoutBoundsOf(fitted, fonts) }
  })
  const shares = withText.reduce((sum, { child }) => sum + shareOf(child), 0)
  const forGrowth = spaceLeft(withText)
  const grown = withText.map(({ child, bounds }) => {
    const share = shareOf(child)
    if (child._tag !== "Group" || child.stack === undefined || share === 0) return { child, bounds }
    const sizedAlong = withStack(child, { ...child.stack, [mainKey]: (forGrowth * share) / shares })
    return { child: sizedAlong, bounds: layoutBoundsOf(sizedAlong, fonts) }
  })
  // Across, the box is its size, or as big as the biggest it holds; without a size, what stretches
  // takes that once it's known.
  const crossSpace = innerCross ?? Math.max(0, ...grown.map(({ bounds }) => (bounds === undefined ? 0 : cross(bounds))))
  const measured =
    align === "stretch" && innerCross === undefined
      ? grown.map(({ child, bounds }) => {
          const across = stretched(child, crossKey, crossSpace)
          return across === child ? { child, bounds } : { child: across, bounds: layoutBoundsOf(across, fonts) }
        })
      : grown

  const sized = measured.filter(({ bounds }) => bounds !== undefined)
  const count = sized.length
  const total =
    sized.reduce((sum, { bounds }) => sum + (bounds === undefined ? 0 : main(bounds)), 0) + gap * Math.max(0, count - 1)
  // The box: its size, or what it holds, with its padding; nothing for an empty stack without one.
  // A size it's given stays its size, even where its padding leaves nothing inside.
  const [mainSize, crossSize] = column ? [height, width] : [width, height]
  const boxMain = mainSize ?? total + (column ? inset.top + inset.bottom : inset.left + inset.right)
  const boxCross = crossSize ?? crossSpace + (column ? inset.left + inset.right : inset.top + inset.bottom)
  const empty = count === 0 && width === undefined && height === undefined
  // The box on the origin, as `anchor` places text.
  const alongOrigin = justify === "center" ? -boxMain / 2 : justify === "end" ? -boxMain : 0
  const acrossOrigin = align === "center" ? -boxCross / 2 : align === "end" ? -boxCross : 0
  const free = innerMain === undefined ? 0 : innerMain - total
  const spare = Math.max(0, free)
  const spread =
    justify === "between"
      ? { before: 0, between: count > 1 ? spare / (count - 1) : 0 }
      : justify === "around"
        ? { before: count > 0 ? spare / count / 2 : 0, between: count > 0 ? spare / count : 0 }
        : justify === "evenly"
          ? { before: spare / (count + 1), between: spare / (count + 1) }
          : { before: justify === "center" ? free / 2 : justify === "end" ? free : 0, between: 0 }
  let cursor = alongOrigin + (column ? inset.top : inset.left) + spread.before
  const crossStart = acrossOrigin + (column ? inset.left : inset.top)
  const placed = measured.map(({ child, bounds }): Slotted => {
    if (bounds === undefined) return { child, bounds, offset: { x: 0, y: 0 } }
    const span = cross(bounds)
    const across = crossStart + (align === "center" ? (crossSpace - span) / 2 : align === "end" ? crossSpace - span : 0)
    const along = cursor
    cursor += main(bounds) + gap + spread.between
    const offset = column
      ? { x: across - bounds.left, y: along - bounds.top }
      : { x: along - bounds.left, y: across - bounds.top }
    // A group turned or scaled without an origin turns about the middle of its place, as in CSS.
    const turned =
      child._tag === "Group" &&
      child.transform !== undefined &&
      !isMatrix(child.transform) &&
      child.transform.origin === undefined
        ? withOrigin(child, child.transform, {
            x: (bounds.left + bounds.right) / 2,
            y: (bounds.top + bounds.bottom) / 2,
          })
        : child
    return { child: turned, bounds, offset }
  })
  const [x, y] = column ? [acrossOrigin, alongOrigin] : [alongOrigin, acrossOrigin]
  const box = empty
    ? undefined
    : { left: x, top: y, right: x + (column ? boxCross : boxMain), bottom: y + (column ? boxMain : boxCross) }
  return { box, placed }
})

/** A `<g>` a group writes that resvg draws on pixels of its own. */
interface Wrapper {
  readonly box: Bounds
  /** Whether it's filtered: resvg then puts its pixels' corner on its box's. */
  readonly filtered: boolean
  /** What else resvg draws on its pixels: a mask's pixmaps. */
  readonly holds: ReadonlyArray<Pixmap>
}

/** A blur's standard deviation along the frame's axes, as SVG writes it: one number when they match. */
const deviation = ({ x, y }: { readonly x: number; readonly y: number }) => (x === y ? `${x}` : `${x} ${y}`)

/**
 * How a group's blur and shadow spread what it draws, measured on the frame's pixels: `outward`, where
 * what's drawn in a box can show once filtered, and `inward`, where what's drawn can still show in a
 * box. `wholeOffsets` rounds a shadow's offset to whole pixels, as a rasterizer that needs them does.
 */
const filtersOf = (node: Scene.Group, inside: Affine, wholeOffsets: boolean) => {
  // Filters work on the frame's pixels, so their blurs and shadows are measured there: a length
  // along each of the frame's axes is this many pixels once drawn, and a shadow's offset goes
  // through the map. Exact under any scale and turn that keeps both axes alike; under a skew or an
  // uneven scale that is turned, the blur stays square to the frame.
  const { a, b, c, d } = inside
  const { blur, shadow } = node
  const along = (length: number) => ({ x: length * Math.hypot(a, c), y: length * Math.hypot(b, d) })
  const blurred = blur !== undefined && blur > 0 ? along(blur) : undefined
  const offset = (length: number) => (wholeOffsets ? Math.round(length) : length)
  const cast =
    shadow === undefined
      ? undefined
      : {
          x: offset(a * shadow.x + c * shadow.y),
          y: offset(b * shadow.x + d * shadow.y),
          deviation: along(shadow.blur),
        }
  // A blur spreads what's drawn by three of its deviations, past which it adds less than a level to
  // any channel, and a shadow casts it by its offset and spreads it by three of its own: the blur
  // after the colors, and the shadow last.
  const spread = { x: 3 * (blurred?.x ?? 0), y: 3 * (blurred?.y ?? 0) }
  const castSpread = { x: 3 * (cast?.deviation.x ?? 0), y: 3 * (cast?.deviation.y ?? 0) }
  /** Where what's drawn in a box can show once filtered. */
  const outward = (box: Bounds) => {
    const spreadOut = grow(box, spread)
    return cast === undefined ? spreadOut : hull(spreadOut, grow(shift(spreadOut, cast.x, cast.y), castSpread))
  }
  /** Where what's drawn can still show in a box once filtered. */
  const inward = (box: Bounds) => {
    const spreadIn = grow(box, spread)
    return cast === undefined
      ? spreadIn
      : hull(spreadIn, grow(shift(box, -cast.x, -cast.y), { x: spread.x + castSpread.x, y: spread.y + castSpread.y }))
  }
  return { blurred, cast, outward, inward }
}

const drawGroup = Effect.fnUntraced(function* (
  node: Scene.Group,
  context: Context,
): Effect.fn.Return<Drawn | undefined, DrawError> {
  const { translate, transform, opacity, clip, shadow, blend, color, mask, stack, children } = node
  const { defs, sight, reach } = context
  // Faded out, or scaled to nothing, a group shows nothing.
  if (opacity === 0) return undefined
  const inside = compose(sight.toFrame, affineOf(node))
  const back = invert(inside)
  if (back === undefined) return undefined

  const { blurred, cast, outward, inward } = filtersOf(node, inside, context.wholeOffsets)
  // The clip cuts what's drawn before the filter spreads it; a group clipped out of view shows nothing.
  const clipBox =
    clip === undefined
      ? undefined
      : isClipPath(clip)
        ? pathBounds(clip.d)
        : { left: clip.x, top: clip.y, right: clip.x + clip.width, bottom: clip.y + clip.height }
  if (clip !== undefined && clipBox === undefined) return undefined
  const reached = inward(sight.view)
  const view = clipBox === undefined ? reached : meet(reached, through(clipBox, inside))
  if (view === undefined) return undefined

  const masks =
    mask === undefined
      ? undefined
      : (yield* Effect.forEach(mask, (child, index) =>
          draw(child, { ...context, path: maskPath(context.path, index), sight: { toFrame: inside, view } }),
        )).filter((drawn) => drawn !== undefined)
  // A mask with nothing in view lets nothing through, so what it covers isn't drawn, nor needs a
  // font, as `Svg.layout` and `corte check` pass it by.
  if (masks !== undefined && masks.length === 0) return undefined

  const operations: Array<string> = []
  if (translate !== undefined) operations.push(`translate(${translate.x} ${translate.y})`)
  if (transform !== undefined) operations.push(...transformOf(transform).operations)
  // A layer drawn to pixels shows them instead of its children; everything else about the group
  // applies to them as it would to the children.
  const layer = context.layers.get(context.path)
  const placed =
    layer !== undefined
      ? []
      : stack === undefined
        ? children.map((child) => ({ child, offset: undefined }))
        : stackPlacement(node, context.fonts).placed.map(({ child, offset }) => ({ child, offset }))
  const drawnChildren =
    layer !== undefined
      ? [
          drawnLeaf(
            drawLayer(layer),
            through(
              { left: layer.x, top: layer.y, right: layer.x + layer.width, bottom: layer.y + layer.height },
              inside,
            ),
            layer.opacity,
            context.path,
          ),
        ]
      : yield* Effect.forEach(
          placed,
          Effect.fnUntraced(function* ({ child, offset }, index) {
            const slot = offset !== undefined && (offset.x !== 0 || offset.y !== 0) ? offset : undefined
            const drawn = yield* draw(child, {
              ...context,
              path: childPath(context.path, index),
              sight: { toFrame: slot === undefined ? inside : compose(inside, moved(slot.x, slot.y)), view },
            })
            return drawn === undefined || slot === undefined
              ? drawn
              : { ...drawn, svg: `<g transform="translate(${slot.x} ${slot.y})">${drawn.svg}</g>` }
          }),
        )
  // A stack's box goes behind its children, and is the stack's own, at its path.
  const backdrop = layer === undefined ? backdropOf(node, context.fonts) : undefined
  const behind =
    backdrop === undefined ? undefined : yield* draw(backdrop, { ...context, sight: { toFrame: inside, view } })
  const contents = [behind, ...drawnChildren].filter((drawn) => drawn !== undefined)
  const [first, ...rest] = contents
  // Nothing left to show: the group draws nothing, and resvg gets no empty group to place.
  if (first === undefined) return undefined
  const content = rest.reduce((box, { box: next }) => hull(box, next), first.box)

  const effects: Array<string> = []
  // Colors first, as CSS filters do, so the blur and the shadow take the adjusted colors.
  if (color?.saturate !== undefined && color.saturate !== 1) {
    effects.push(`<feColorMatrix type="saturate" values="${color.saturate}"/>`)
  }
  if (color?.hueRotate !== undefined && color.hueRotate !== 0) {
    effects.push(`<feColorMatrix type="hueRotate" values="${color.hueRotate}"/>`)
  }
  const brightness = color?.brightness ?? 1
  const contrast = color?.contrast ?? 1
  if (brightness !== 1 || contrast !== 1) {
    // Brightness scales each channel; contrast then scales it around the middle gray.
    const slope = brightness * contrast
    const intercept = 0.5 - 0.5 * contrast
    effects.push(
      `<feComponentTransfer>${["R", "G", "B"]
        .map((channel) => `<feFunc${channel} type="linear" slope="${slope}" intercept="${intercept}"/>`)
        .join("")}</feComponentTransfer>`,
    )
  }
  if (blurred !== undefined) effects.push(`<feGaussianBlur stdDeviation="${deviation(blurred)}"/>`)
  if (shadow !== undefined && cast !== undefined) {
    effects.push(
      `<feDropShadow dx="${cast.x}" dy="${cast.y}" stdDeviation="${deviation(cast.deviation)}" ` +
        `flood-color="${shadow.color}" flood-opacity="${shadow.opacity ?? 1}"/>`,
    )
  }
  // The content in view, and a filter's region: the pixels its content in view spreads to, and what
  // reaches the frame's from beside it, in the frame's pixels. A filter with an empty region shows nothing.
  const shown = meet(content, view)
  if (shown === undefined) return undefined
  const region = effects.length === 0 ? undefined : meet(outward(shown), reached)
  if (effects.length > 0 && region === undefined) return undefined

  // A group is written in its own coordinates, as SVG has it, unless it filters or that would leave
  // what it holds out of resvg's reach. It's then written in the frame's coordinates: it undoes the
  // transforms around it, and draws its children through all of them, so a filter works on the
  // frame's pixels and every box resvg draws on pixels of its own is square to the frame.
  const faded = (opacity !== undefined && opacity < 1) || (blend !== undefined && blend !== "normal")
  const maskPixmaps = (masks ?? []).flatMap(({ pixmaps }) => pixmaps)
  const childPixmaps = contents.flatMap(({ pixmaps }) => pixmaps)
  // In its own coordinates, resvg keeps a group's box square to the group's axes, and turns it with the group.
  const settled = through(through(content, back), inside)
  const local: ReadonlyArray<Wrapper> = [
    ...(faded ? [{ box: settled, filtered: false, holds: [] }] : []),
    ...(masks === undefined ? [] : [{ box: settled, filtered: false, holds: maskPixmaps }]),
    ...(clip === undefined ? [] : [{ box: settled, filtered: false, holds: [] }]),
  ]
  /** The wrappers resvg draws on pixels of their own in the frame's coordinates, outermost first, the content bounded to `bound` or not. */
  const framed = (bound: Bounds | undefined): ReadonlyArray<Wrapper> => {
    const box = bound ?? content
    return [
      // A filter takes the group's opacity and blend, and its box is its region.
      ...(region !== undefined
        ? [{ box: region, filtered: true, holds: [] }]
        : faded
          ? [{ box, filtered: false, holds: [] }]
          : []),
      ...(masks === undefined ? [] : [{ box, filtered: false, holds: maskPixmaps }]),
      ...(clip === undefined ? [] : [{ box, filtered: false, holds: [] }]),
      ...(bound === undefined ? [] : [{ box: bound, filtered: true, holds: [] }]),
    ]
  }
  /**
   * Where a pixmap would land out of resvg's reach, if one would. Inside a bound, only what's in the
   * bound needs to: the bound cuts the rest.
   */
  const stranded = (chain: ReadonlyArray<Wrapper>, bound?: Bounds): Pixmap | undefined => {
    if (reach === undefined) return undefined
    let corner: { readonly x: number; readonly y: number } | undefined
    for (const wrapper of chain) {
      if (corner !== undefined && !fits(reach, wrapper.box, corner, view)) {
        // Too big for the pixels around it: it's the child that lies too far that's out of reach.
        const around = corner
        return (
          contents.find((child) => !fits(reach, child.box, around, view)) ?? { path: context.path, box: wrapper.box }
        )
      }
      corner = cornerOf(wrapper.box, wrapper.filtered)
      const at = corner
      const out = wrapper.holds.find((pixmap) => !fits(reach, pixmap.box, at, view))
      if (out !== undefined) return out
    }
    const innermost = corner
    return innermost === undefined
      ? undefined
      : childPixmaps.find((pixmap) => !fits(reach, pixmap.box, innermost, bound ?? view))
  }
  const inFrame = region !== undefined || stranded(local) !== undefined
  // A group that reaches far before the frame puts its pixels' corner there, which can leave the
  // groups inside it, in view, out of resvg's reach. It then draws its content through a filter
  // that does nothing, over the pixels in view, so its pixels start at the view instead.
  const bound = inFrame && stranded(framed(undefined)) !== undefined ? shown : undefined
  const chain = inFrame ? framed(bound) : local
  const out = stranded(chain, bound)
  if (out !== undefined) return yield* outOfReach(context.root, out)

  const look = [
    opacity === undefined ? "" : ` opacity="${opacity}"`,
    blend === undefined || blend === "normal" ? "" : ` style="mix-blend-mode:${blend}"`,
  ].join("")
  // From the group's own coordinates to the frame's, as the transforms around it and its own write it.
  const forward = [...(isIdentity(sight.toFrame) ? [] : [matrix(sight.toFrame)]), ...operations].join(" ")
  const within = (svg: string) => (inFrame && forward !== "" ? `<g transform="${forward}">${svg}</g>` : svg)
  // The clip and the mask live in the group's own coordinates, so they apply inside its transforms.
  let inner = within(contents.map(({ svg }) => svg).join(""))
  if (bound !== undefined) {
    const id = identify(
      defs,
      "b",
      (id) =>
        `<filter id="${id}" filterUnits="userSpaceOnUse" x="${bound.left}" y="${bound.top}" ` +
        `width="${bound.right - bound.left}" height="${bound.bottom - bound.top}" color-interpolation-filters="sRGB"><feOffset/></filter>`,
    )
    inner = `<g filter="url(#${id})">${inner}</g>`
  }
  if (clip !== undefined) {
    const framing = inFrame && forward !== "" ? ` transform="${forward}"` : ""
    const reference = define(defs, "c", (id) =>
      isClipPath(clip)
        ? `<clipPath id="${id}"><path d="${escapeXml(clip.d)}"${framing}/></clipPath>`
        : `<clipPath id="${id}"><rect x="${clip.x}" y="${clip.y}" width="${clip.width}" height="${clip.height}" rx="${clip.radius ?? 0}"${framing}/></clipPath>`,
    )
    inner = `<g clip-path="${reference}">${inner}</g>`
  }
  if (masks !== undefined) {
    const reference = define(
      defs,
      "m",
      (id) =>
        `<mask id="${id}" mask-type="alpha" maskUnits="userSpaceOnUse" ` +
        `x="-100000" y="-100000" width="200000" height="200000">${within(masks.map(({ svg }) => svg).join(""))}</mask>`,
    )
    inner = `<g mask="${reference}">${inner}</g>`
  }
  const [outermost] = chain
  const drawn = (svg: string): Drawn => ({
    svg,
    path: context.path,
    box: outermost?.box ?? (inFrame ? content : settled),
    pixmaps: outermost === undefined ? childPixmaps : [{ box: outermost.box, path: context.path }],
  })
  if (!inFrame) {
    return drawn(`<g${operations.length === 0 ? "" : ` transform="${operations.join(" ")}"`}${look}>${inner}</g>`)
  }
  // A filter's region is a box of the frame. resvg filters on pixels as big as the region and keeps
  // every group inside within two frames of their corner, so a region in the group's own units,
  // turned and grown with it, could start far enough off the frame to cut what's inside short, or
  // make resvg abort.
  if (region !== undefined) {
    const reference = define(
      defs,
      "f",
      (id) =>
        `<filter id="${id}" filterUnits="userSpaceOnUse" x="${region.left}" y="${region.top}" ` +
        `width="${region.right - region.left}" height="${region.bottom - region.top}" color-interpolation-filters="sRGB">` +
        `${effects.join("")}</filter>`,
    )
    inner = `<g filter="${reference}"${look}>${inner}</g>`
  } else if (look !== "") inner = `<g${look}>${inner}</g>`
  // What undoes the transforms around the group: its own, after what undoes them all.
  return drawn(isIdentity(sight.toFrame) ? inner : `<g${transformTo(compose(affineOf(node), back))}>${inner}</g>`)
})

// SVG's default, `contain`, letterboxes the picture inside the box; `cover` fills it and crops.
const aspect = {
  contain: "",
  cover: ` preserveAspectRatio="xMidYMid slice"`,
  fill: ` preserveAspectRatio="none"`,
} as const
// Both renderers read `optimizeSpeed` as nearest-neighbor sampling.
const sampled = { smooth: "", pixelated: ` image-rendering="optimizeSpeed"` } as const

const drawLayer = ({ href, x, y, width, height, sampling, opacity }: Layer) =>
  `<image x="${x}" y="${y}" width="${width}" height="${height}"${aspect.fill}${sampled[sampling]}` +
  `${opacity === undefined ? "" : ` opacity="${opacity}"`} xlink:href="${href}"/>`

// What resvg draws on pixels of its own inside an SVG image: usvg writes it back as groups, paths
// and pictures, so its markup says where each group with an opacity, a blend, a clip, a mask or a
// filter lies, and the nested `<svg>` that clips an SVG it embeds.

/** A group an SVG image's markup draws on pixels of its own: the box it covers, in the image's units, and the ones inside it. */
interface Isolated {
  readonly box: Bounds
  readonly inside: ReadonlyArray<Isolated>
}

const numbersIn = (text: string) =>
  [...text.matchAll(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)].map(([number]) => Number(number))

const valueOf = (attributes: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1]

const numberOf = (attributes: string, name: string, otherwise: number) => {
  const value = Number.parseFloat(valueOf(attributes, name) ?? "")
  return Number.isFinite(value) ? value : otherwise
}

// An SVG `transform` list, as usvg writes it (`matrix(…)`), or as an embedded picture had it.
const transformIn = (attributes: string): Affine =>
  [...(valueOf(attributes, "transform") ?? "").matchAll(/(\w+)\s*\(([^)]*)\)/g)].reduce<Affine>(
    (affine, [, name, args = ""]) => {
      const [p = 0, q, r = 0, s = 0, t = 0, u = 0] = numbersIn(args)
      const step: Affine =
        name === "matrix"
          ? { a: p, b: q ?? 0, c: r, d: s, e: t, f: u }
          : name === "translate"
            ? moved(p, q ?? 0)
            : name === "scale"
              ? { a: p, b: 0, c: 0, d: q ?? p, e: 0, f: 0 }
              : name === "rotate"
                ? compose(
                    moved(q ?? 0, r),
                    compose(
                      {
                        a: Math.cos((p * Math.PI) / 180),
                        b: Math.sin((p * Math.PI) / 180),
                        c: -Math.sin((p * Math.PI) / 180),
                        d: Math.cos((p * Math.PI) / 180),
                        e: 0,
                        f: 0,
                      },
                      moved(-(q ?? 0), -r),
                    ),
                  )
                : identity
      return compose(affine, step)
    },
    identity,
  )

/** How a viewBox fits a viewport, as `preserveAspectRatio` says: its default centers it whole. */
const fitting = (
  viewBox: readonly [number, number, number, number],
  viewport: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  preserve: string,
): Affine => {
  const [minX, minY, width, height] = viewBox
  if (width <= 0 || height <= 0) return moved(viewport.x, viewport.y)
  const [given = "", slice] = preserve.trim().split(/\s+/)
  const align = given === "" ? "xMidYMid" : given
  const sx = viewport.width / width
  const sy = viewport.height / height
  if (align === "none") return { a: sx, b: 0, c: 0, d: sy, e: viewport.x - minX * sx, f: viewport.y - minY * sy }
  const scale = slice === "slice" ? Math.max(sx, sy) : Math.min(sx, sy)
  const along = (axis: "x" | "y", room: number) =>
    align.includes(`${axis === "x" ? "xMid" : "YMid"}`)
      ? room / 2
      : align.includes(`${axis === "x" ? "xMax" : "YMax"}`)
        ? room
        : 0
  return {
    a: scale,
    b: 0,
    c: 0,
    d: scale,
    e: viewport.x - minX * scale + along("x", viewport.width - width * scale),
    f: viewport.y - minY * scale + along("y", viewport.height - height * scale),
  }
}

/** What an SVG image's markup covers, and the groups in it drawn on pixels of their own, outermost first. */
interface Isolation {
  readonly box: Bounds | undefined
  readonly inside: ReadonlyArray<Isolated>
}

const isolatedIn = (markup: string): Isolation => {
  // Filters' regions, by id: usvg writes each one's, in its group's box or in its units.
  const regions = new Map<
    string,
    { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly own: boolean }
  >()
  for (const [, attributes = ""] of markup.matchAll(/<filter\b([^>]*)>/g)) {
    const id = valueOf(attributes, "id")
    if (id === undefined) continue
    regions.set(id, {
      x: numberOf(attributes, "x", -0.1),
      y: numberOf(attributes, "y", -0.1),
      width: numberOf(attributes, "width", 1.2),
      height: numberOf(attributes, "height", 1.2),
      own: valueOf(attributes, "filterUnits") === "userSpaceOnUse",
    })
  }
  interface Open {
    readonly toImage: Affine
    readonly isolated: boolean
    readonly filter: string | undefined
    box: Bounds | undefined
    readonly inside: Array<Isolated>
  }
  const root: Open = { toImage: identity, isolated: false, filter: undefined, box: undefined, inside: [] }
  const open: Array<Open> = [root]
  const add = (box: Bounds | undefined) => {
    const top = open.at(-1) ?? root
    top.box = union([top.box, box])
  }
  // What's defined rather than drawn: clips, masks, filters, patterns and gradients.
  const drawing = markup.replaceAll(/<defs\b[^>]*\/>|<defs\b[\s\S]*?<\/defs>/g, "")
  for (const [, closing, name = "", attributes = "", empty] of drawing.matchAll(/<(\/?)(\w+)\b([^>]*?)(\/?)>/g)) {
    const around = open.at(-1) ?? root
    if (name === "g" || name === "svg") {
      if (closing === "/") {
        const done = open.pop()
        if (done === undefined || done === root) continue
        const parent = open.at(-1) ?? root
        const region = done.filter === undefined ? undefined : regions.get(done.filter)
        const box =
          done.box === undefined || region === undefined
            ? done.box
            : region.own
              ? through(
                  { left: region.x, top: region.y, right: region.x + region.width, bottom: region.y + region.height },
                  done.toImage,
                )
              : {
                  left: done.box.left + region.x * (done.box.right - done.box.left),
                  top: done.box.top + region.y * (done.box.bottom - done.box.top),
                  right: done.box.left + (region.x + region.width) * (done.box.right - done.box.left),
                  bottom: done.box.top + (region.y + region.height) * (done.box.bottom - done.box.top),
                }
        if (box !== undefined) {
          if (done.isolated) parent.inside.push({ box, inside: done.inside })
          else parent.inside.push(...done.inside)
        }
        parent.box = union([parent.box, box])
        continue
      }
      const viewBox = numbersIn(valueOf(attributes, "viewBox") ?? "")
      const own =
        name === "svg"
          ? viewBox.length === 4
            ? fitting(
                [viewBox[0] ?? 0, viewBox[1] ?? 0, viewBox[2] ?? 0, viewBox[3] ?? 0],
                {
                  x: numberOf(attributes, "x", 0),
                  y: numberOf(attributes, "y", 0),
                  width: numberOf(attributes, "width", viewBox[2] ?? 0),
                  height: numberOf(attributes, "height", viewBox[3] ?? 0),
                },
                valueOf(attributes, "preserveAspectRatio") ?? "",
              )
            : moved(numberOf(attributes, "x", 0), numberOf(attributes, "y", 0))
          : transformIn(attributes)
      const style = valueOf(attributes, "style") ?? ""
      const filter = /url\(#([^)]+)\)/.exec(valueOf(attributes, "filter") ?? "")?.[1]
      const entered: Open = {
        toImage: compose(around.toImage, own),
        // A nested `<svg>` clips to its viewport.
        isolated:
          name === "svg" ||
          /\s(?:opacity|clip-path|mask|filter)="/.test(` ${attributes}`) ||
          /mix-blend-mode:\s*(?!normal)\w|isolation:\s*isolate/.test(style),
        filter,
        box: undefined,
        inside: [],
      }
      if (empty === "/") continue
      open.push(entered)
      continue
    }
    if (closing === "/") continue
    const toImage = compose(around.toImage, transformIn(attributes))
    if (name === "path") {
      const bounds = pathBounds(valueOf(attributes, "d") ?? "")
      if (bounds === undefined) continue
      const stroked = (valueOf(attributes, "stroke") ?? "none") !== "none"
      const width = stroked ? numberOf(attributes, "stroke-width", 1) : 0
      const reach = (width / 2) * Math.max(Math.SQRT2, numberOf(attributes, "stroke-miterlimit", 4))
      add(through(grow(bounds, reach), toImage))
    } else if (name === "image") {
      const x = numberOf(attributes, "x", 0)
      const y = numberOf(attributes, "y", 0)
      add(
        through(
          {
            left: x,
            top: y,
            right: x + numberOf(attributes, "width", 0),
            bottom: y + numberOf(attributes, "height", 0),
          },
          toImage,
        ),
      )
    }
  }
  return { box: root.box, inside: root.inside }
}

/** An SVG image's markup, read for resvg: from its units to the image's, what's inside its root, and its groups. */
interface Unwrapped {
  readonly toImage: Affine
  readonly inside: string
  readonly box: Bounds | undefined
  readonly isolated: ReadonlyArray<Isolated>
}

const unwrap = ({ width, height, markup }: Inline): Unwrapped => {
  const [, attributes = "", inside = markup] = /^\s*<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(markup) ?? []
  const viewBox = numbersIn(valueOf(attributes, "viewBox") ?? "")
  const toImage =
    viewBox.length === 4
      ? fitting(
          [viewBox[0] ?? 0, viewBox[1] ?? 0, viewBox[2] ?? 0, viewBox[3] ?? 0],
          { x: 0, y: 0, width, height },
          valueOf(attributes, "preserveAspectRatio") ?? "",
        )
      : identity
  const { box, inside: isolated } = isolatedIn(inside)
  return { toImage, inside, box, isolated }
}

// Each SVG image, read once: a backend makes its `Inline` once.
const unwrapped = new WeakMap<Inline, Unwrapped>()

// An SVG image, drawn inline as vectors at any size, `fit` in its box as a picture's is. Skia draws
// it as an `<svg>` of its own, which clips it to its viewport. resvg would draw each `<svg>` on
// pixels of its own as big as what it draws, in view or not, and cut what's in view short beyond its
// reach: there it's drawn through a filter that does nothing, whose region is the part of its
// viewport in view, so its pixels start in view, and each group inside it drawn on pixels of its own
// must land within resvg's reach of the pixels around it.
const drawInline = Effect.fnUntraced(function* (
  image: Inline,
  { x, y, width, height, opacity, fit }: Scene.Image | Scene.Video,
  context: Context,
): Effect.fn.Return<Drawn | undefined, OutOfReachError> {
  const { width: naturalWidth, height: naturalHeight, markup } = image
  if (width === 0 || height === 0) return undefined
  const placement = { left: x, top: y, right: x + width, bottom: y + height }
  const seen = visible(context, placement, opacity)
  if (seen === undefined) return undefined
  const look = opacity === undefined ? "" : ` opacity="${opacity}"`
  const { reach, sight, defs } = context
  if (reach === undefined) {
    const svg =
      `<svg x="${x}" y="${y}" width="${width}" height="${height}" viewBox="0 0 ${naturalWidth} ${naturalHeight}"` +
      `${aspect[fit ?? "contain"]}>${markup}</svg>`
    return {
      svg: look === "" ? svg : `<g${look}>${svg}</g>`,
      path: context.path,
      box: seen,
      pixmaps: [{ box: seen, path: context.path }],
    }
  }
  const known = unwrapped.get(image)
  const read = known ?? unwrap(image)
  if (known === undefined) unwrapped.set(image, read)
  const placed = fitting(
    [0, 0, naturalWidth, naturalHeight],
    { x, y, width, height },
    { contain: "", cover: "xMidYMid slice", fill: "none" }[fit ?? "contain"],
  )
  // Where it shows, in the node's units: its viewport, and its own, in view.
  const back = invert(sight.toFrame)
  const shown = meet(
    meet(placement, through({ left: 0, top: 0, right: naturalWidth, bottom: naturalHeight }, placed)) ?? placement,
    back === undefined ? placement : through(sight.view, back),
  )
  if (shown === undefined) return undefined
  const region = through(shown, sight.toFrame)
  const toFrame = compose(sight.toFrame, compose(placed, read.toImage))
  // Each group drawn on pixels of its own lands in reach of the pixels around it, the filter's first.
  const view = meet(region, sight.view) ?? region
  const stranded = (
    isolated: ReadonlyArray<Isolated>,
    corner: { readonly x: number; readonly y: number },
  ): Bounds | undefined => {
    for (const group of isolated) {
      const box = through(group.box, toFrame)
      if (!fits(reach, box, corner, view)) return box
      const out = stranded(group.inside, cornerOf(box, false))
      if (out !== undefined) return out
    }
    return undefined
  }
  const out = stranded(read.isolated, cornerOf(region, true))
  if (out !== undefined) return yield* outOfReach(context.root, { path: context.path, box: out })
  const id = identify(
    defs,
    "b",
    (id) =>
      `<filter id="${id}" filterUnits="userSpaceOnUse" x="${shown.left}" y="${shown.top}" ` +
      `width="${shown.right - shown.left}" height="${shown.bottom - shown.top}" color-interpolation-filters="sRGB"><feOffset/></filter>`,
  )
  return {
    svg: `<g filter="url(#${id})"${look}><g${transformTo(compose(placed, read.toImage))}>${read.inside}</g></g>`,
    path: context.path,
    box: region,
    pixmaps: [{ box: region, path: context.path }],
  }
})

const draw = Effect.fnUntraced(function* (
  node: Scene.Node,
  context: Context,
): Effect.fn.Return<Drawn | undefined, DrawError> {
  const { defs, hrefs, path } = context
  // Each leaf is drawn only where it can show: not faded out, not empty, painted, and with its ink,
  // stroke included, in view.
  switch (node._tag) {
    case "Group":
      return yield* drawGroup(node, context)
    case "Rect": {
      const { x, y, width, height, radius, radiusY, stroke, opacity } = node
      if (width === 0 || height === 0 || unpainted(node)) return undefined
      const seen = visible(
        context,
        grow({ left: x, top: y, right: x + width, bottom: y + height }, strokeReach(stroke)),
        opacity,
      )
      if (seen === undefined) return undefined
      const corners = ` rx="${radius ?? radiusY ?? 0}"${radiusY === undefined ? "" : ` ry="${radiusY}"`}`
      return drawnLeaf(
        `<rect x="${x}" y="${y}" width="${width}" height="${height}"${corners}${shape(node, defs)}/>`,
        seen,
        opacity,
        path,
      )
    }
    case "Ellipse": {
      const { cx, cy, rx, ry, stroke, opacity } = node
      if (rx === 0 || ry === 0 || unpainted(node)) return undefined
      const seen = visible(
        context,
        grow({ left: cx - rx, top: cy - ry, right: cx + rx, bottom: cy + ry }, strokeReach(stroke)),
        opacity,
      )
      if (seen === undefined) return undefined
      return drawnLeaf(
        `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"${shape(node, defs)}/>`,
        seen,
        opacity,
        path,
      )
    }
    case "Path": {
      const { d, fillRule, stroke, opacity } = node
      if (unpainted(node)) return undefined
      const bounds = pathBounds(d)
      const seen = visible(context, bounds === undefined ? undefined : grow(bounds, strokeReach(stroke)), opacity)
      if (seen === undefined) return undefined
      const rule = fillRule === undefined ? "" : ` fill-rule="${fillRule}"`
      return drawnLeaf(`<path d="${escapeXml(d)}"${rule}${shape(node, defs)}/>`, seen, opacity, path)
    }
    case "Text":
      return yield* drawText(node, context)
    case "TextPath":
      return yield* drawTextAlong(node, context)
    case "Image":
    case "Video": {
      const { asset, x, y, width, height, opacity, fit, sampling } = node
      const href = node._tag === "Image" ? hrefs.image(asset) : hrefs.video(asset, node.time)
      if (href === undefined) {
        return yield* new MissingAsset({ kind: node._tag === "Image" ? "image" : "video", key: asset })
      }
      if (typeof href !== "string") return yield* drawInline(href, node, context)
      if (width === 0 || height === 0) return undefined
      const seen = visible(context, { left: x, top: y, right: x + width, bottom: y + height }, opacity)
      if (seen === undefined) return undefined
      return drawnLeaf(
        `<image x="${x}" y="${y}" width="${width}" height="${height}"${aspect[fit ?? "contain"]}` +
          `${sampled[sampling ?? "smooth"]}${opacity === undefined ? "" : ` opacity="${opacity}"`} xlink:href="${href}"/>`,
        seen,
        opacity,
        path,
      )
    }
    case "Pixels": {
      // Drawn by its source in `resolveLayers`; a rasterizer that doesn't resolve them shows nothing.
      const drawn = context.layers.get(path)
      if (drawn === undefined) return undefined
      const seen = visible(
        context,
        { left: drawn.x, top: drawn.y, right: drawn.x + drawn.width, bottom: drawn.y + drawn.height },
        drawn.opacity,
      )
      return seen === undefined ? undefined : drawnLeaf(drawLayer(drawn), seen, drawn.opacity, path)
    }
  }
})

/**
 * A node as a frame lays it out, for an agent to check what it can't see: where it lands, in the
 * frame's pixels; for text in lines, the size it's drawn at once fitted, and whether it fits its
 * `maxWidth` and `maxHeight` there; for a stack with a size, its box and whether what it holds
 * draws past it, where the clips around it let that show: what's faded out doesn't.
 *
 * @category rendering
 */
export interface Laid {
  /**
   * Where it is in the frame's tree, as errors name it: `r.0.2` is the third child of the root's
   * first, `r.0~1` the second node of its mask, and `r.3:0.1` the second thing the first texture
   * of the pixels node `r.3` draws.
   */
  readonly node: string
  /** What it is: its tag in the scene IR, `Group`, `Text`, `Image`, and so on. */
  readonly kind: Scene.Node["_tag"]
  /**
   * What it covers, in the frame's pixels, inside the clips around it; nothing for what draws
   * nothing. In a texture, in the texture's pixels.
   */
  readonly box: Bounds | undefined
  /**
   * For text: what it says, the size it's drawn at once fitted, whether it fits its `maxWidth` and
   * `maxHeight`, the box its lines cover without its own box's padding, cut by the same clips and
   * whole, where they are whatever cuts them, and the characters its fonts lack, when it has any.
   * Text along a curve has no lines to fit: only what it says, its size and the characters its font
   * lacks.
   */
  readonly text?: {
    readonly text: string
    readonly fontSize: number
    readonly fits: boolean
    readonly lines: Bounds | undefined
    readonly whole: Bounds | undefined
    readonly missing?: ReadonlyArray<string>
    /** It names no font and the film declares none, so it can't be drawn. */
    readonly fontless?: true
  }
  readonly stack?: { readonly box: Bounds; readonly overflows: boolean }
  /** For an image or a video, the asset it draws. */
  readonly asset?: Scene.AssetId
  /**
   * For an image or a video, where its picture lands, so a point of it can be found on the frame:
   * the box it fills in its own coordinates, how it fills it, `contain` (centered whole), `cover`
   * (centered, cropped to the box) or `fill` (stretched), and the map from those coordinates to the
   * frame's pixels, as SVG writes one, `x' = a x + c y + e`, `y' = b x + d y + f`; for a video, the
   * time it shows, in seconds into the video. In a texture, to the texture's pixels.
   */
  readonly picture?: {
    readonly box: Bounds
    readonly fit: Scene.Fit
    readonly transform: Affine
    readonly time?: number
  }
  /**
   * For what a texture draws, the pixels node it's an input of, the texture's name and its size: a
   * source draws it on the frame as it likes, so its boxes are in the texture's pixels.
   */
  readonly texture?: { readonly node: string; readonly name: string; readonly width: number; readonly height: number }
  /**
   * The view instances it starts, outermost first: each view's name, and what tells its instance
   * apart from another of the same view, the path of the range Effect UI wraps it in where its
   * nodes sit, or this node's. An instance of several nodes is each of them. Nothing for what a
   * frame built by hand holds.
   */
  readonly views?: ReadonlyArray<{ readonly name: string; readonly instance: string }>
  /**
   * For a node that starts a view instance, what it paints, in the frame's pixels: its box with
   * its strokes, blur and shadows, which its box leaves out.
   */
  readonly painted?: Bounds
}

/**
 * What a group lets show, given where it is (`inside`, from its own coordinates to the frame's
 * pixels) and what the groups above let show (`seen`, in the frame's pixels): what it holds, cut by
 * its clip and its mask, and its mask, cut by its clip. Nothing when it shows nothing: scaled to
 * nothing, clipped away whole, or under a mask that paints nothing there. `layout` and `layersIn`
 * both pass by what this says shows nothing, so a frame draws what `corte check` read of it.
 */
const sightOf = (node: Scene.Group, inside: Affine, seen: Bounds | undefined, fonts: Metrics.Fonts) => {
  // Scaled to nothing, as a render leaves it out, it shows nothing, nor does anything it holds.
  const back = invert(inside)
  if (back === undefined) return undefined
  const { clip } = node
  const clipped =
    clip === undefined
      ? undefined
      : isClipPath(clip)
        ? pathBounds(clip.d)
        : { left: clip.x, top: clip.y, right: clip.x + clip.width, bottom: clip.y + clip.height }
  // Its blur and shadow bring what it draws past the groups above into view, as a render draws it:
  // by half a pixel more, a shadow's offset rounded or not.
  const { blurred, cast, inward } = filtersOf(node, inside, false)
  const around =
    seen === undefined || (blurred === undefined && cast === undefined) ? seen : grow(inward(seen), { x: 0.5, y: 0.5 })
  const within = (region: Bounds | undefined) =>
    region === undefined
      ? around
      : around === undefined
        ? through(region, inside)
        : meet(through(region, inside), around)
  // Clipped away whole, it shows nothing.
  if (clipped !== undefined && within(clipped) === undefined) return undefined
  // What it shows, in its own coordinates: what its clip and its mask both let through, as a render
  // draws it. A mask that paints nothing there, empty or faded out, lets nothing through; its
  // strokes paint too, past its shapes.
  const painted = node.mask === undefined ? undefined : union(node.mask.map((child) => paintedOf(child, fonts)))
  if (node.mask !== undefined && painted === undefined) return undefined
  const region = clipped === undefined ? painted : painted === undefined ? clipped : meet(clipped, painted)
  if ((clipped !== undefined || painted !== undefined) && region === undefined) return undefined
  const children = within(region)
  if (region !== undefined && children === undefined) return undefined
  // A mask is drawn in the group's coordinates, stack or not, cut by the clip, not by itself.
  return { back, region, children, mask: within(clipped) }
}

/**
 * Where each node of a frame lands once its stacks are laid out and its text is fitted, in the
 * frame's pixels, root first and a group's mask after what it holds, cut by the clips around it:
 * what `corte inspect --json` prints as `layout`. What a fade or a clip hides whole is left out.
 * What a pixels node's textures draw follows the node, in each texture's pixels.
 *
 * @category rendering
 */
// What a group does to what it holds as it draws it: cuts it to its clip and its mask, then blurs it
// and casts its shadow, all in its own coordinates, which `inside` maps to the frame's.
interface Filter {
  readonly inside: Affine
  readonly region: Bounds | undefined
  readonly blur: number
  readonly shadow: Scene.Group["shadow"]
}

// Where a box in the frame's pixels shows once the groups around it draw it, innermost first, as
// `drawGroup` does and `paintedOf` measures a group's own: cut, then spread. Nothing for what the
// cuts leave nothing of.
const spread = (box: Bounds, filters: ReadonlyArray<Filter>): Bounds | undefined =>
  filters.reduceRight<Bounds | undefined>((reach, { inside, region, blur, shadow }) => {
    const back = invert(inside)
    if (reach === undefined || back === undefined) return undefined
    const own = through(reach, back)
    const cut = region === undefined ? own : touch(own, region)
    if (cut === undefined) return undefined
    const blurred = grow(cut, 3 * Math.max(0, blur))
    const filtered =
      shadow === undefined
        ? blurred
        : hull(blurred, grow(shift(blurred, shadow.x, shadow.y), 3 * Math.max(0, shadow.blur)))
    return through(filtered, inside)
  }, box)

export const layout = (scene: Scene.Frame, fonts: Metrics.Fonts): ReadonlyArray<Laid> => {
  const found: Array<Laid> = []
  // `seen`: where the groups above clip what they hold to, in the frame's pixels.
  const visit = (
    node: Scene.Node,
    path: string,
    outside: Affine,
    seen: Bounds | undefined,
    texture: Laid["texture"],
    // The blurs and shadows of the groups around it, outermost first, each in its group's
    // coordinates: they spread what it paints.
    filters: ReadonlyArray<Filter>,
    // The node it was laid out from, when it's a copy: a stack's stretches and fits.
    source: Scene.Node = node,
  ): void => {
    if (fadedOut(node)) return
    const ink = boundsOf(node, fonts)
    const drawn = ink === undefined ? undefined : through(ink, outside)
    const box = drawn === undefined || seen === undefined ? drawn : meet(drawn, seen)
    // The view instances that start here, and what they paint.
    const starts = DrawnBy.of(source)
    // A range is shared by the nodes at its top, siblings, and by every copy of it a film places,
    // as a nest played twice: where its nodes sit in this frame tells the copies apart.
    const parent = path.replace(/[.~][^.~]*$/, "")
    const views = starts.map(({ view, range }) => ({
      name: view,
      instance: range === undefined ? path : `${parent} ${range}`,
    }))
    const paint = starts.length === 0 ? undefined : paintedOf(node, fonts)
    // Cut and spread by each group around it in turn: a clip cuts before its group's shadow casts.
    const painted = paint === undefined ? undefined : spread(through(paint, outside), filters)
    const add = (entry: Laid) => {
      const viewed = views.length === 0 ? entry : { ...entry, views, ...(painted === undefined ? {} : { painted }) }
      found.push(texture === undefined ? viewed : { ...viewed, texture })
    }
    // Along a curve, its characters are checked as any text's; it has no lines to fit or keep in.
    if (node._tag === "TextPath") {
      const metrics = Metrics.metricsOf(fonts, node.family)
      const missing = metrics === undefined ? [] : Metrics.missing(metrics, node.text)
      const text = {
        text: node.text,
        fontSize: node.fontSize,
        fits: true,
        lines: undefined,
        whole: undefined,
        ...(missing.length === 0 ? {} : { missing }),
        ...(node.family === undefined && fonts.defaultFamily === undefined && node.fontSize > 0
          ? { fontless: true as const }
          : {}),
      }
      add({ node: path, kind: node._tag, box, text })
      return
    }
    if (node._tag === "Text") {
      const fitted = fitText(node, fonts)
      const { bounds } = layoutText(fitted, fonts)
      const own = through(
        { left: bounds.left, top: bounds.top, right: bounds.left + bounds.width, bottom: bounds.bottom },
        outside,
      )
      const lines = seen === undefined ? own : meet(own, seen)
      // Each run in its own font, or the text's.
      const missing = [
        ...new Set(
          (node.runs ?? [{ text: node.text }]).flatMap((run) => {
            const metrics = Metrics.metricsOf(fonts, run.family ?? node.family)
            return metrics === undefined ? [] : Metrics.missing(metrics, run.text)
          }),
        ),
      ]
      const fontless = node.family === undefined && fonts.defaultFamily === undefined && fitted.fontSize > 0
      const text = {
        text: node.text,
        fontSize: fitted.fontSize,
        fits: textFits(fitted, fonts),
        lines,
        whole: own,
        ...(missing.length === 0 ? {} : { missing }),
        ...(fontless ? { fontless: true as const } : {}),
      }
      add({ node: path, kind: node._tag, box, text })
      return
    }
    if (node._tag !== "Group") {
      add({
        node: path,
        kind: node._tag,
        box,
        ...(node._tag === "Image" || node._tag === "Video"
          ? {
              asset: node.asset,
              picture: {
                box: { left: node.x, top: node.y, right: node.x + node.width, bottom: node.y + node.height },
                fit: node.fit ?? "contain",
                transform: outside,
                ...(node._tag === "Video" ? { time: node.time } : {}),
              },
            }
          : {}),
      })
      // A texture draws what it holds to pixels of its own, cut at its edges; what the clips around
      // the node hide whole shows none of them.
      if (node._tag === "Pixels" && box !== undefined) {
        node.inputs?.forEach(({ name, width, height, children }, input) => {
          // As the frame's own, its boxes aren't cut at its edges, so what runs past them shows.
          const into = { node: path, name, width, height }
          children.forEach((child, index) =>
            visit(child, childPath(inputPath(path, input), index), identity, undefined, into, []),
          )
        })
      }
      return
    }
    const inside = compose(outside, affineOf(node))
    const sight = sightOf(node, inside, seen, fonts)
    if (sight === undefined) return
    const { back, region, children: shownWithin } = sight
    const { blur = 0, shadow } = node
    const within =
      region !== undefined || blur > 0 || shadow !== undefined
        ? [...filters, { inside, region, blur, shadow }]
        : filters
    // A mask is drawn in the group's coordinates, stack or not, cut by the clip, not by itself.
    const visitMask = () =>
      node.mask?.forEach((child, index) => visit(child, maskPath(path, index), inside, sight.mask, texture, filters))
    if (node.stack === undefined) {
      add({ node: path, kind: node._tag, box })
      node.children.forEach((child, index) =>
        visit(child, childPath(path, index), inside, shownWithin, texture, within),
      )
      visitMask()
      return
    }
    const laid = stackPlacement(node, fonts)
    const { width, height, padding } = node.stack
    if (laid.box !== undefined && (width !== undefined || height !== undefined)) {
      // What it holds overflows it past its padding, along a side it has a size on, where the clips
      // around it, its own included, let what's past it show.
      const inset = insetOf(padding)
      const inner = {
        left: laid.box.left + inset.left,
        top: laid.box.top + inset.top,
        right: laid.box.right - inset.right,
        bottom: laid.box.bottom - inset.bottom,
      }
      // What's past it shows more than half a pixel of the frame along the side it runs past, and
      // across it as much, or as little as a line drawn along that way has. It's measured in the
      // stack's own coordinates, where its clip and its mask cut it, and the clips around it are
      // brought back into them: a box around each, turned, can meet where they don't.
      const pixels = { x: Math.hypot(inside.a, inside.b), y: Math.hypot(inside.c, inside.d) }
      const around = seen === undefined ? undefined : through(seen, back)
      const shows = (past: Bounds, along: "x" | "y") => {
        const cut = region === undefined ? past : touch(past, region)
        const shown = cut === undefined || around === undefined ? cut : touch(cut, around)
        if (shown === undefined) return false
        const width = (shown.right - shown.left) * pixels.x
        const height = (shown.bottom - shown.top) * pixels.y
        return along === "x"
          ? width > 0.5 && (height > 0.5 || past.bottom === past.top)
          : height > 0.5 && (width > 0.5 || past.right === past.left)
      }
      const overflows = laid.placed.some(({ child, bounds, offset }) => {
        // Where it draws: its place, moved by its own `translate` and `transform`, where it shows
        // something. What shows nothing takes its place, but doesn't run past the box. A group
        // without a size of its own reaches as far as what it shows, moved by their own: past its
        // own box, it's this stack that it overflows. One with a size overflows that itself. Strokes
        // are left out, as the stack leaves them out placing what it holds.
        const shown = shownOf(child, fonts)
        if (bounds === undefined || shown === undefined) return false
        const sized = child._tag === "Group" && (child.stack?.width !== undefined || child.stack?.height !== undefined)
        const own =
          child._tag !== "Group" ? touch(bounds, shown) : sized ? touch(through(bounds, affineOf(child)), shown) : shown
        if (own === undefined) return false
        const placed = shift(own, offset.x, offset.y)
        const across =
          width !== undefined &&
          ((placed.left < inner.left - 0.5 && shows({ ...placed, right: Math.min(placed.right, inner.left) }, "x")) ||
            (placed.right > inner.right + 0.5 && shows({ ...placed, left: Math.max(placed.left, inner.right) }, "x")))
        const down =
          height !== undefined &&
          ((placed.top < inner.top - 0.5 && shows({ ...placed, bottom: Math.min(placed.bottom, inner.top) }, "y")) ||
            (placed.bottom > inner.bottom + 0.5 && shows({ ...placed, top: Math.max(placed.top, inner.bottom) }, "y")))
        return across || down
      })
      add({ node: path, kind: node._tag, box, stack: { box: through(laid.box, inside), overflows } })
    } else add({ node: path, kind: node._tag, box })
    laid.placed.forEach(({ child, offset }, index) =>
      visit(
        child,
        childPath(path, index),
        compose(inside, moved(offset.x, offset.y)),
        shownWithin,
        texture,
        within,
        node.children[index] ?? child,
      ),
    )
    visitMask()
  }
  visit(scene.root, rootPath, identity, undefined, undefined, [])
  return found
}

/**
 * Every video frame a scene shows, so a backend can fetch them before it draws. Layers already
 * drawn to pixels show none of theirs.
 *
 * @category rendering
 */
export const videoFrames = (
  scene: Scene.Frame,
  layers: Layers = noLayers,
): ReadonlyArray<{ readonly asset: Scene.AssetId; readonly time: number }> => {
  const found: Array<{ readonly asset: Scene.AssetId; readonly time: number }> = []
  const visit = (node: Scene.Node, path: string): void => {
    if (node._tag === "Video") found.push({ asset: node.asset, time: node.time })
    if (node._tag === "Group") {
      if (!layers.has(path)) node.children.forEach((child, index) => visit(child, childPath(path, index)))
      node.mask?.forEach((child, index) => visit(child, maskPath(path, index)))
    }
  }
  visit(scene.root, rootPath)
  return found
}

// Layers: groups drawn to pixels of their own, which the frame then shows as images.

const hasBitmaps = (node: Scene.Node): boolean =>
  node._tag === "Pixels" ||
  (node._tag === "Group" &&
    (node.layer !== undefined || node.children.some(hasBitmaps) || (node.mask?.some(hasBitmaps) ?? false)))

/** What a frame draws to pixels before its SVG: a layer group, or pixels from a source. */
type Placement =
  | {
      readonly kind: "layer"
      readonly node: Scene.Group
      readonly layer: Scene.Layer
      readonly path: string
      /** From the layer's own coordinates to the frame's pixels. */
      readonly toFrame: Affine
    }
  | {
      readonly kind: "pixels"
      readonly node: Scene.Pixels
      readonly path: string
      /** From the coordinates the node's box is in to the frame's pixels. */
      readonly toFrame: Affine
    }

/** The layers and pixels a frame draws itself. The ones inside its layers are theirs to draw. */
const layersIn = (root: Scene.Group, fonts: Metrics.Fonts): ReadonlyArray<Placement> => {
  const found: Array<Placement> = []
  // `seen`: what the groups above let show, in the frame's pixels. What shows nothing isn't drawn,
  // nor what it holds, as `layout` passes it by: faded out, clipped away, or under a mask that paints
  // nothing.
  const visit = (node: Scene.Node, path: string, outside: Affine, seen: Bounds | undefined): void => {
    if (fadedOut(node)) return
    if (node._tag === "Pixels") found.push({ kind: "pixels", node, path, toFrame: outside })
    if (node._tag !== "Group") return
    const inside = compose(outside, affineOf(node))
    const sight = sightOf(node, inside, seen, fonts)
    if (sight === undefined) return
    // A layer's mask is drawn in the frame, over its pixels.
    node.mask?.forEach((child, index) => visit(child, maskPath(path, index), inside, sight.mask))
    if (node.layer !== undefined) {
      found.push({ kind: "layer", node, layer: node.layer, path, toFrame: inside })
      return
    }
    const placed =
      node.stack === undefined
        ? node.children.map((child) => ({ child, offset: { x: 0, y: 0 } }))
        : stackPlacement(node, fonts).placed
    placed.forEach(({ child, offset }, index) =>
      visit(child, childPath(path, index), compose(inside, moved(offset.x, offset.y)), sight.children),
    )
  }
  if (hasBitmaps(root)) visit(root, rootPath, identity, undefined)
  return found
}

// Grid edges that land on a whole pixel stay there, whatever the floating point says.
const tolerance = 1e-6

/**
 * Where a layer's pixels go: a frame as big as the one the layer is in, so a rasterizer draws it on
 * the surface it already has, with the layer's children on a grid of `resolution` pixels a unit.
 * The grid covers what the frame can show of the layer, from the layer's own origin.
 */
const planLayer = (
  { node, layer, toFrame }: Extract<Placement, { readonly kind: "layer" }>,
  { width, height }: Scene.Viewport,
) => {
  const { a, b, c, d, e, f } = toFrame
  const determinant = a * d - b * c
  // Scaled to nothing, the layer shows nothing.
  if (!(Math.abs(determinant) > 1e-12)) return undefined
  // The frame's corners in the layer's own coordinates.
  const corners = [
    [0, 0],
    [width, 0],
    [0, height],
    [width, height],
  ].map(
    ([x = 0, y = 0]) => [(d * (x - e) - c * (y - f)) / determinant, (a * (y - f) - b * (x - e)) / determinant] as const,
  )
  const left = Math.min(...corners.map(([x]) => x))
  const right = Math.max(...corners.map(([x]) => x))
  const top = Math.min(...corners.map(([, y]) => y))
  const bottom = Math.max(...corners.map(([, y]) => y))
  // Never finer than the frame shows the layer in any direction, and at least one pixel across.
  let resolution = Math.max(
    Math.min(layer.resolution ?? 1, stretchOf(toFrame)),
    1 / Math.max(right - left, bottom - top),
  )
  const grid = (share: number) => ({
    x: Math.floor(left * share + tolerance),
    y: Math.floor(top * share + tolerance),
    columns: Math.max(1, Math.ceil(right * share - tolerance) - Math.floor(left * share + tolerance)),
    rows: Math.max(1, Math.ceil(bottom * share - tolerance) - Math.floor(top * share + tolerance)),
  })
  let cells = grid(resolution)
  // A turned layer can need more pixels than the frame has: it gets as many as fit.
  if (cells.columns > width || cells.rows > height) {
    resolution = Math.min(resolution, Math.max(1, width - 1) / (right - left), Math.max(1, height - 1) / (bottom - top))
    cells = grid(resolution)
  }
  const columns = Math.min(width, cells.columns)
  const rows = Math.min(height, cells.rows)
  const children: ReadonlyArray<Scene.Node> =
    node.stack === undefined ? node.children : [Scene.Group({ stack: node.stack, children: node.children })]
  return {
    frame: Scene.Frame({
      width,
      height,
      root: Scene.Group({ translate: { x: -cells.x, y: -cells.y }, transform: { scale: resolution }, children }),
    }),
    columns,
    rows,
    /** The grid cell of the top-left pixel, from the layer's origin. */
    corner: { column: cells.x, row: cells.y },
    place: { x: cells.x / resolution, y: cells.y / resolution, width: columns / resolution, height: rows / resolution },
  }
}

// A source never draws more pixels a side than this, however big its box is shown.
const largestCanvas = 4096

/**
 * How many pixels a source draws its box with: as many as the frame shows the box with in its
 * most stretched direction, or a `resolution` share of them. Nothing for a box out of the frame.
 */
const planPixels = (
  { node, toFrame }: Extract<Placement, { readonly kind: "pixels" }>,
  { width, height }: Scene.Viewport,
) => {
  const { x, y, width: across, height: down, resolution = 1 } = node
  const { a, b, c, d, e, f } = toFrame
  const corners = [
    [x, y],
    [x + across, y],
    [x, y + down],
    [x + across, y + down],
  ].map(([px = 0, py = 0]) => [a * px + c * py + e, b * px + d * py + f] as const)
  const outside =
    corners.every(([cx]) => cx < 0) ||
    corners.every(([cx]) => cx > width) ||
    corners.every(([, cy]) => cy < 0) ||
    corners.every(([, cy]) => cy > height)
  const share = Math.min(resolution, stretchOf(toFrame))
  if (outside || across === 0 || down === 0 || !(share > 0)) return undefined
  const size = (length: number) => Math.min(largestCanvas, Math.max(1, Math.ceil(length * share - tolerance)))
  return { columns: size(across), rows: size(down) }
}

/** The top-left `columns` × `rows` of RGBA pixels `width` wide. */
const crop = (pixels: Uint8Array, width: number, columns: number, rows: number): Uint8Array => {
  if (columns === width) return pixels.subarray(0, columns * rows * 4)
  const cropped = new Uint8Array(columns * rows * 4)
  for (let row = 0; row < rows; row++) {
    cropped.set(pixels.subarray(row * width * 4, (row * width + columns) * 4), row * columns * 4)
  }
  return cropped
}

type LayerPlacement = Extract<Placement, { readonly kind: "layer" }>
type PixelsPlacement = Extract<Placement, { readonly kind: "pixels" }>

/** Where a frame drawn for a layer or an input lies in the frame around it. */
interface Within {
  /** Where the node at `path` in it is in the frame around it. */
  readonly path: (path: string) => string
  /** From its pixels to the pixels of the frame around it, or nothing for an input's own. */
  readonly toFrame: Affine | undefined
}

/** A layer's frame: its root and, for a stack, the group under it are the layer group itself. */
const layerWithin = ({ node, path, toFrame }: LayerPlacement, frame: Scene.Frame): Within => {
  const top = node.stack === undefined ? rootPath : childPath(rootPath, 0)
  const back = invert(affineOf(frame.root))
  return {
    path: (inner) => (inner.startsWith(top) ? path + inner.slice(top.length) : path),
    toFrame: back === undefined ? undefined : compose(toFrame, back),
  }
}

/** An input's frame: its root is the input, and its children are the input's. */
const inputWithin = ({ path }: PixelsPlacement, index: number): Within => ({
  path: (inner) => inputPath(path, index) + inner.slice(rootPath.length),
  toFrame: undefined,
})

/**
 * A node out of reach, or text without a font, in a frame drawn for a layer or an input, named where
 * it is in the frame around it.
 */
const rebased =
  ({ path, toFrame }: Within) =>
  <E>(error: E | OutOfReachError | TextWithoutFontError): E | OutOfReachError | TextWithoutFontError => {
    const frame = (error: OutOfReachError | TextWithoutFontError) =>
      error.frame === undefined ? {} : { frame: error.frame }
    if (error instanceof OutOfReachError) {
      return new OutOfReachError({
        node: path(error.node),
        kind: error.kind,
        box: toFrame === undefined ? error.box : through(error.box, toFrame),
        ...frame(error),
      })
    }
    return error instanceof TextWithoutFontError
      ? new TextWithoutFontError({ node: path(error.node), text: error.text, ...frame(error) })
      : error
  }

/**
 * How layers are resolved: `frame` draws or writes a frame whose own layers are resolved, and
 * `layer` and `pixels` make the href of a layer's picture and of a pixels node's from what it gave.
 */
interface Resolver<A, E> {
  readonly frame: (frame: Scene.Frame, layers: Layers) => Effect.Effect<A, E>
  readonly layer: (
    placement: LayerPlacement,
    plan: NonNullable<ReturnType<typeof planLayer>>,
    drawn: A,
  ) => Effect.Effect<string, E>
  readonly pixels: (
    placement: PixelsPlacement,
    plan: NonNullable<ReturnType<typeof planPixels>>,
    inputs: ReadonlyArray<{ readonly input: Scene.PixelsInput<Scene.Node>; readonly drawn: A }>,
  ) => Effect.Effect<string, E>
}

/** A frame's layers and pixels from sources, innermost first, as a resolver draws or writes them. */
const resolveWith = <A, E>(scene: Scene.Frame, fonts: Metrics.Fonts, resolver: Resolver<A, E>) => {
  const resolve: (frame: Scene.Frame) => Effect.Effect<Layers, E | OutOfReachError | TextWithoutFontError> =
    Effect.fnUntraced(function* (frame) {
      const placements = layersIn(frame.root, fonts)
      if (placements.length === 0) return noLayers
      // A frame drawn for a layer or an input names what's out of reach in it where it is in this one.
      const inPlace = (inner: Scene.Frame, within: Within) =>
        resolve(inner).pipe(
          Effect.flatMap((layers) => resolver.frame(inner, layers)),
          Effect.mapError(rebased(within)),
        )
      const drawn = new Map<string, Layer>()
      for (const placement of placements) {
        if (placement.kind === "pixels") {
          const { node } = placement
          const plan = planPixels(placement, frame)
          if (plan === undefined) continue
          const inputs: Array<{ readonly input: Scene.PixelsInput<Scene.Node>; readonly drawn: A }> = []
          for (const [index, input] of (placement.node.inputs ?? []).entries()) {
            const scene = Scene.Frame({
              width: input.width,
              height: input.height,
              root: Scene.Group({ children: input.children }),
            })
            inputs.push({ input, drawn: yield* inPlace(scene, inputWithin(placement, index)) })
          }
          drawn.set(placement.path, {
            href: yield* resolver.pixels(placement, plan, inputs),
            x: node.x,
            y: node.y,
            width: node.width,
            height: node.height,
            sampling: node.sampling ?? "smooth",
            ...(node.opacity === undefined ? {} : { opacity: node.opacity }),
          })
          continue
        }
        const plan = planLayer(placement, frame)
        if (plan === undefined) continue
        const pixels = yield* inPlace(plan.frame, layerWithin(placement, plan.frame))
        drawn.set(placement.path, {
          href: yield* resolver.layer(placement, plan, pixels),
          ...plan.place,
          sampling: placement.layer.sampling ?? "smooth",
        })
      }
      return drawn
    })
  return resolve(scene)
}

/**
 * Draws a frame's layers and its pixels from sources, innermost first, for `render` to show. A
 * rasterizer passes `draw`, which draws a frame whose own layers are already drawn as straight
 * RGBA over transparency, `register`, which makes straight RGBA an image it can draw, under the
 * href it returns, and the composition's declared `sources`. A frame without either costs one walk of its
 * tree. A node out of reach, or text without a font, in a layer or an input is named where it is in
 * `scene`.
 *
 * @category rendering
 */
export const resolveLayers = <E>({
  scene,
  fonts,
  sources,
  draw,
  register,
}: {
  readonly scene: Scene.Frame
  readonly fonts: Metrics.Fonts
  readonly sources: ReadonlyMap<string, Pixels.Drawer>
  readonly draw: (frame: Scene.Frame, layers: Layers) => Effect.Effect<Uint8Array, E>
  readonly register: (pixels: Pixels.Canvas) => Effect.Effect<string, E>
}): Effect.Effect<Layers, E | MissingAsset | Pixels.SourceError | OutOfReachError | TextWithoutFontError> =>
  resolveWith<Uint8Array, E | MissingAsset | Pixels.SourceError>(scene, fonts, {
    frame: draw,
    layer: Effect.fnUntraced(function* ({ layer }, plan, pixels) {
      const { width, height } = plan.frame
      if (pixels.length !== width * height * 4) {
        return yield* Effect.die(
          new Error(`A layer drew ${pixels.length} bytes; a ${width}×${height} RGBA frame has ${width * height * 4}`),
        )
      }
      const rgba = crop(pixels, width, plan.columns, plan.rows)
      const { filters } = layer
      if (filters !== undefined) {
        yield* Effect.sync(() =>
          Filters.apply({ rgba, width: plan.columns, height: plan.rows, ...plan.corner }, filters),
        ).pipe(Effect.withSpan(Measure.drawing.filters))
      }
      return yield* register({ width: plan.columns, height: plan.rows, rgba })
    }),
    pixels: Effect.fnUntraced(function* ({ node }, plan, inputs) {
      const source = sources.get(node.source)
      if (source === undefined) return yield* new MissingAsset({ kind: "source", key: node.source })
      const canvas = { width: plan.columns, height: plan.rows, rgba: new Uint8Array(plan.columns * plan.rows * 4) }
      const canvases = new Map(
        inputs.map(({ input: { name, width, height }, drawn }) => [name, { width, height, rgba: drawn }] as const),
      )
      yield* source
        .fill(canvas, node.params ?? {}, canvases)
        .pipe(Effect.withSpan(Measure.drawing.source, { attributes: { [Measure.name]: node.source } }))
      return yield* register(canvas)
    }),
  })

/**
 * Whether resvg can draw a frame, without drawing a pixel: it writes the frame as a render for resvg
 * writes it, each layer's children on the layer's own pixels and each input of a pixels node on its
 * own, then the frame with a blank picture in each one's place. It fails with `OutOfReachError` for
 * the first node resvg couldn't reach, named where it is in `scene`, or with what else stops writing
 * the frame. It doesn't read the pixels sources: one the composition doesn't declare isn't found.
 *
 * @category rendering
 */
export const reach = Effect.fnUntraced(function* ({
  scene,
  fonts,
  hrefs,
}: {
  readonly scene: Scene.Frame
  /** The declared fonts: the keys text may name, their faces, and the metrics boxes are sized with. */
  readonly fonts: Metrics.Fonts
  /** The frame's pictures and pixels; empty links will do, as nothing is drawn. */
  readonly hrefs: Hrefs
}) {
  const write = (frame: Scene.Frame, layers: Layers) => render({ scene: frame, fonts, hrefs, layers, backend: "resvg" })
  const layers = yield* resolveWith(scene, fonts, {
    frame: write,
    layer: () => Effect.succeed(""),
    pixels: () => Effect.succeed(""),
  })
  yield* write(scene, layers)
})

/**
 * A scene frame as SVG: its text laid out with the declared fonts' metrics, its pictures and pixels
 * referred to as `hrefs` says, and its layers as `resolveLayers` drew them. It writes only what can
 * change one of the frame's pixels: a node faded out, empty, out of view or clipped away is left out,
 * and so is a group left with nothing to show. Filters work on the frame's pixels, so a blur or a
 * shadow under a turn or a zoom covers all it reaches; under a skew, or a turn of an uneven scale, a
 * blur stays round on the frame, where SVG would stretch it with the group.
 *
 * @category rendering
 */
export const render = Effect.fnUntraced(function* ({
  scene,
  fonts,
  hrefs,
  layers = noLayers,
  backend,
}: {
  readonly scene: Scene.Frame
  /** The declared fonts: the keys text may name, their faces, and the metrics boxes are sized with. */
  readonly fonts: Metrics.Fonts
  readonly hrefs: Hrefs
  /** The frame's layers, drawn by `resolveLayers`. Without them, a layer draws as a plain group. */
  readonly layers?: Layers
  /**
   * The backend that draws the SVG. resvg aborts the process on a group it draws on pixels of its
   * own that lands too far from the pixels it joins: for resvg, such a group is drawn so it lands in
   * reach, or the frame fails with `OutOfReachError` when it can't be, and shadows move by whole
   * pixels, as resvg moves them. Skia needs neither.
   */
  readonly backend: Rasterizer.Backend
}) {
  const { width, height, root } = scene
  const fallback = fonts.defaultFamily === undefined ? undefined : yield* faceOf(fonts, fonts.defaultFamily)
  const defs: Definitions = { entries: [] }
  const frame = { left: 0, top: 0, right: width, bottom: height }
  const reach = backend === "resvg" ? { x: 2 * width - width / 8, y: 2 * height - height / 8 } : undefined
  const contents = yield* draw(root, {
    fonts,
    hrefs,
    defs,
    layers,
    path: rootPath,
    sight: { toFrame: identity, view: frame },
    reach,
    wholeOffsets: backend === "resvg",
    root,
  })
  const out =
    reach === undefined ? undefined : contents?.pixmaps.find(({ box }) => !fits(reach, box, { x: 0, y: 0 }, frame))
  if (out !== undefined) return yield* outOfReach(root, out)
  const definitions = defs.entries.length === 0 ? "" : `<defs>${defs.entries.join("")}</defs>`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}"${fallback === undefined ? "" : faceAttributes(fallback)}>${definitions}${contents?.svg ?? ""}</svg>\n`
  )
})
