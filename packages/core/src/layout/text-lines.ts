// Text in lines: where each piece of each line goes, and the box the text covers, from the
// declared fonts. Layout measures text with it, and the renderers use its positions.
import type * as Scene from "../scene.ts"
import * as Metrics from "../text/metrics.ts"
import { compose, identity, moved, pointThrough, transformAffine } from "./affine.ts"
import { strokeReach } from "./stroke.ts"
import type * as Drawn from "./drawn.ts"

export { engineOf } from "../text/metrics.ts"

/** A box: its left, top, right and bottom edges. */
export interface Bounds {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export const paddingOf = (box: Drawn.TextBox | undefined) => {
  const padding = box?.padding ?? 0
  return typeof padding === "number" ? { x: padding, y: padding } : padding
}

/**
 * Whether a run moves, turns or blurs once laid out. That happens after its lines are laid, so it
 * never changes where they break.
 */
export const moves = (run: Drawn.Run) =>
  run.translate !== undefined || run.transform !== undefined || (run.blur ?? 0) > 0

const along = (value: Scene.Origin | Scene.Coordinate, size: number) => {
  if (value === "start") return 0
  if (value === "center") return size / 2
  if (value === "end") return size
  if (typeof value === "string" && value.endsWith("%")) return (Number(value.slice(0, -1)) / 100) * size
  return Number(value)
}

/**
 * Where a run's glyphs go once its lines are laid out, as SVG's `matrix(a b c d e f)`: moved by its
 * `translate`, then turned and scaled about a point of `box`, the box of all its pieces on every
 * line, as a node is about its own box. Nothing for a run that stays where layout put it.
 */
export const runMatrix = (
  { translate, transform }: Drawn.Run,
  box: Drawn.Box,
): readonly [number, number, number, number, number, number] | undefined => {
  if (translate === undefined && transform === undefined) return undefined
  const origin = (value: Scene.Origin | undefined) =>
    value === undefined
      ? { x: box.width / 2, y: box.height / 2 }
      : typeof value === "string"
        ? { x: along(value, box.width), y: along(value, box.height) }
        : { x: along(value.x, box.width), y: along(value.y, box.height) }
  const turned =
    transform === undefined
      ? identity
      : transformAffine("matrix" in transform ? transform : { ...transform, origin: origin(transform.origin) })
  const { a, b, c, d, e, f } = [
    moved(translate?.x ?? 0, translate?.y ?? 0),
    moved(box.x, box.y),
    turned,
    moved(-box.x, -box.y),
  ].reduce((outer, inner) => compose(outer, inner), identity)
  return [a, b, c, d, e, f]
}

/** A piece's box on its line: its advance across, its run's ascent and descent down. */
export const pieceBox = (piece: Pick<Placed, "x" | "baseline" | "ascent" | "descent" | "width">): Drawn.Box => ({
  x: piece.x,
  y: piece.baseline - piece.ascent,
  width: piece.width,
  height: piece.ascent + piece.descent,
})

export interface Placed {
  readonly run: Drawn.Run
  /** Which of the text's runs it's a piece of. */
  readonly runIndex: number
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
  /** The box of every piece of its run, on every line: what its run moves and turns about. */
  readonly span: Drawn.Box
}

export interface Line {
  readonly pieces: ReadonlyArray<Placed>
  readonly badges: boolean
  readonly left: number
  readonly width: number
  readonly baseline: number
  readonly top: number
  readonly bottom: number
}

const encoder = new TextEncoder()
// A character UTF-8 writes in more than one byte.
const beyondOneByte = /[\u0080-\u{10FFFF}]/u

/** Each UTF-8 byte offset of `text`, up to its length, as an index into the string. */
const offsetsOf = (text: string): ReadonlyArray<number> => {
  const offsets: Array<number> = []
  let index = 0
  for (const character of text) {
    const bytes = encoder.encode(character).length
    for (let byte = 0; byte < bytes; byte++) offsets.push(index)
    index += character.length
  }
  offsets.push(index)
  return offsets
}

/** The runs a text is laid out from, as the engine takes them: a badge's lettering is set alone. */
const runsOf = (node: Drawn.Text, fonts: Metrics.Fonts): ReadonlyArray<Metrics.TextRun> => {
  const lineKey = node.family ?? fonts.defaultFamily
  return (node.runs ?? [{ text: node.text }]).map((run) => {
    const size = run.fontSize ?? node.fontSize
    const key = run.family ?? lineKey
    if (run.box === undefined) return { text: run.text, key, size }
    // A badge is kept whole, as an inline block is, its padding around its lettering.
    const text = run.text.replaceAll("\n", " ")
    const lettering = Metrics.lineWidth(fonts, [{ text, key, size }], node.letterSpacing ?? 0)
    return { text, key, size, badge: lettering + paddingOf(run.box).x * 2 }
  })
}

/**
 * Where every piece of every line goes, and the box the text covers, as the engine that draws it
 * lays it out: lines break where Unicode allows within `maxWidth`, never at a no-break space nor
 * inside a word two runs share, and at every "\n". A run's motion comes after, so it never moves a
 * break.
 */
export const layoutText = (node: Drawn.Text, fonts: Metrics.Fonts) => {
  const { x, fontSize, anchor, letterSpacing = 0, lineHeight = 1.2, maxWidth, baseline: from = "first" } = node
  const lineKey = node.family ?? fonts.defaultFamily
  const extentOf = (key: string | undefined, size: number) => {
    const metrics = Metrics.metricsOf(fonts, key)
    return { ascent: (metrics?.ascent ?? 0.9) * size, descent: (metrics?.descent ?? 0.25) * size }
  }
  const runs: ReadonlyArray<Drawn.Run> = node.runs ?? [{ text: node.text }]
  const input = runsOf(node, fonts)
  const paragraph = Metrics.lay(fonts, input, letterSpacing, { width: maxWidth })
  // Text of one byte a character, as most is, is cut where the engine says, without a table.
  const offsets = beyondOneByte.test(paragraph.text) ? offsetsOf(paragraph.text) : undefined
  const indexAt = (byte: number) => offsets?.[byte] ?? byte
  const textAt = (start: number, end: number) => paragraph.text.slice(indexAt(start), indexAt(end))
  const laidLines = paragraph.lines.length === 0 ? [undefined] : paragraph.lines
  // Text that grows upward puts its last line on `y`.
  const y = node.y - (from === "last" ? (laidLines.length - 1) * fontSize * lineHeight : 0)
  const laid = laidLines.map((laidLine, index) => {
    const baseline = y + index * fontSize * lineHeight
    const line = extentOf(lineKey, fontSize)
    const middle = (line.descent - line.ascent) / 2
    const width = laidLine?.advance ?? 0
    const left = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x
    const pieces = (laidLine?.pieces ?? []).flatMap((piece) => {
      const run = runs[piece.run]
      const given = input[piece.run]
      if (run === undefined || given === undefined) return []
      const pad = paddingOf(run.box)
      const badge = run.box !== undefined
      const text = badge ? given.text : textAt(piece.start, piece.end)
      const extent = extentOf(given.key, given.size)
      return [
        {
          run,
          runIndex: piece.run,
          text,
          size: given.size,
          key: given.key,
          ...extent,
          pad,
          width: badge ? piece.width - pad.x * 2 : piece.width,
          x: left + piece.x + (badge ? pad.x : 0),
          baseline: badge ? baseline + middle - (extent.descent - extent.ascent) / 2 : baseline,
        },
      ]
    })
    const badges = pieces.some(({ run }) => run.box !== undefined)
    // A badge reaches past its glyphs by its padding.
    const extents =
      pieces.length === 0
        ? [{ top: baseline - line.ascent, bottom: baseline + line.descent }]
        : pieces.map(({ run, baseline, ascent, descent, pad }) => {
            const reach = run.box === undefined ? 0 : pad.y
            return { top: baseline - ascent - reach, bottom: baseline + descent + reach }
          })
    return {
      pieces,
      badges,
      left,
      width,
      baseline,
      top: Math.min(...extents.map(({ top }) => top)),
      bottom: Math.max(...extents.map(({ bottom }) => bottom)),
    }
  })
  // A run is one thing wherever its pieces land: it moves and turns about the box of all of them.
  // Runs that share an id are one span, cut in runs where its faces or sizes change.
  const keyOf = (piece: { readonly run: Drawn.Run; readonly runIndex: number }) => piece.run.id ?? piece.runIndex
  const spanOf = new Map<string | number, Bounds>()
  for (const piece of laid.flatMap((line) => line.pieces)) {
    const box = pieceBox(piece)
    const known = spanOf.get(keyOf(piece))
    spanOf.set(keyOf(piece), {
      left: Math.min(known?.left ?? box.x, box.x),
      top: Math.min(known?.top ?? box.y, box.y),
      right: Math.max(known?.right ?? box.x + box.width, box.x + box.width),
      bottom: Math.max(known?.bottom ?? box.y + box.height, box.y + box.height),
    })
  }
  const placed = laid.map((line): Line => ({
    ...line,
    pieces: line.pieces.map((piece): Placed => {
      const span = spanOf.get(keyOf(piece))
      return {
        ...piece,
        span:
          span === undefined
            ? pieceBox(piece)
            : { x: span.left, y: span.top, width: span.right - span.left, height: span.bottom - span.top },
      }
    }),
  }))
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
    /** What the engine was given and what it laid out, to inspect it or draw it the same. */
    input,
    paragraph,
    indexAt,
  }
}

/** Its lines and background before any span moves. */
export const lineBounds = (node: Drawn.Text, { bounds }: ReturnType<typeof layoutText>): Bounds => {
  const extra = node.box === undefined ? { x: 0, y: 0 } : paddingOf(node.box)
  return {
    left: bounds.left - extra.x,
    top: bounds.top - extra.y,
    right: bounds.left + bounds.width + extra.x,
    bottom: bounds.bottom + extra.y,
  }
}

/** Extend the lines' bounds (or their measured ink) by each span where it moves. */
export const textBounds = (
  node: Drawn.Text,
  layout: ReturnType<typeof layoutText>,
  still = lineBounds(node, layout),
): Bounds => {
  let covered = still
  for (const piece of layout.lines.flatMap((line) => line.pieces)) {
    if (!moves(piece.run)) continue
    const box = pieceBox(piece)
    const matrix = runMatrix(piece.run, piece.span)
    // The glyphs can overhang by an em. Their stroke and the badge's padded outline both travel
    // through the span's matrix. Blur reaches three standard deviations past the result.
    const glyphs = piece.size + strokeReach(node.stroke)
    const badge = strokeReach(piece.run.box?.stroke)
    const out = { x: Math.max(glyphs, piece.pad.x + badge), y: Math.max(glyphs, piece.pad.y + badge) }
    const stretch =
      matrix === undefined ? 1 : Math.max(Math.hypot(matrix[0], matrix[1]), Math.hypot(matrix[2], matrix[3]))
    const reach = 3 * (piece.run.blur ?? 0) * stretch
    const corners = [
      { x: box.x - out.x, y: box.y - out.y },
      { x: box.x + box.width + out.x, y: box.y - out.y },
      { x: box.x - out.x, y: box.y + box.height + out.y },
      { x: box.x + box.width + out.x, y: box.y + box.height + out.y },
    ].map((point) => {
      if (matrix === undefined) return point
      const [a, b, c, d, e, f] = matrix
      return pointThrough(point, { a, b, c, d, e, f })
    })
    covered = {
      left: Math.min(covered.left, ...corners.map(({ x }) => x - reach)),
      top: Math.min(covered.top, ...corners.map(({ y }) => y - reach)),
      right: Math.max(covered.right, ...corners.map(({ x }) => x + reach)),
      bottom: Math.max(covered.bottom, ...corners.map(({ y }) => y + reach)),
    }
  }
  return covered
}

/** Where each line puts ink, and which characters no declared face could draw, as the text is drawn. */
export const inspectLines = (node: Drawn.Text, fonts: Metrics.Fonts, layout: ReturnType<typeof layoutText>) => {
  const inspected = Metrics.lay(fonts, layout.input, node.letterSpacing ?? 0, { width: node.maxWidth, inspect: true })
  const { indexAt } = layout
  const lines = layout.lines.map((line, index) => {
    const laid = inspected.lines[index]
    const joined = (laid?.clusters ?? [])
      .filter((cluster) => cluster.missing)
      .map(({ start, end }) => inspected.text.slice(indexAt(start), indexAt(end)))
      .join("")
    const missing = Metrics.missingText(joined)
    return {
      ...(laid?.ink === undefined || laid.ink === null ? {} : { ink: laid.ink }),
      missing,
      // Each run uses the line's origin even in bidi text. A badge has its own origin below.
      pieces: line.pieces.flatMap((piece, at) => {
        const ink = laid?.pieces[at]?.ink
        return piece.run.box !== undefined || ink === undefined || ink === null ? [] : [{ piece, ink }]
      }),
      x: line.left,
      y: line.baseline,
    }
  })
  // A badge holds a place in its line; its lettering is set and drawn on its own, where it landed.
  const badges = layout.lines.flatMap((line) =>
    line.pieces
      .filter(({ run }) => run.box !== undefined)
      .map((piece) => {
        const badge = Metrics.inspect(
          fonts,
          [{ text: piece.text, key: piece.key, size: piece.size }],
          node.letterSpacing ?? 0,
        )
        return {
          ...badge,
          pieces: badge.ink === undefined ? [] : [{ piece, ink: badge.ink }],
          x: piece.x,
          y: piece.baseline,
        }
      }),
  )
  return [...lines, ...badges]
}
