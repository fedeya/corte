// Text in lines: where each piece of each line goes, and the box the text covers, from the
// declared fonts. Layout measures text with it, and the renderers use its positions.
import type * as Scene from "../scene.ts"
import * as Metrics from "../text/metrics.ts"
import { compose, identity, moved, pointThrough, transformAffine } from "./affine.ts"
import type * as Drawn from "./drawn.ts"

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

// A badge is kept whole, as an inline block is. Nothing else a run sets keeps it from breaking.
const unbreakable = (run: Drawn.Run) => run.box !== undefined

// Where a line may break: at a stretch of spaces, but never at a no-break space (U+00A0, U+2007,
// U+202F), which keeps the words on either side together.
const tokens = (text: string) => text.match(/[^\S\u00A0\u2007\u202F]+|[\S\u00A0\u2007\u202F]+/gu) ?? []
const spaces = /^[^\S\u00A0\u2007\u202F]+$/u

interface Piece {
  readonly run: Drawn.Run
  readonly runIndex: number
  readonly text: string
}

// Wrap at spaces, then draw consecutive pieces of one run as one stretch.
const merge = (pieces: ReadonlyArray<Piece>) => {
  const merged: Array<Piece> = []
  for (const piece of pieces) {
    const last = merged.at(-1)
    if (last !== undefined && last.runIndex === piece.runIndex && piece.run.box === undefined) {
      merged[merged.length - 1] = { ...last, text: last.text + piece.text }
    } else merged.push(piece)
  }
  return merged
}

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

/** Where every piece of every line goes, and the box the text covers. */
export const layoutText = (node: Drawn.Text, fonts: Metrics.Fonts) => {
  const { x, fontSize, anchor, letterSpacing = 0, lineHeight = 1.2, maxWidth, baseline: from = "first" } = node
  const lineKey = node.family ?? fonts.defaultFamily
  const extentOf = (key: string | undefined, size: number) => {
    const metrics = Metrics.metricsOf(fonts, key)
    return { ascent: (metrics?.ascent ?? 0.9) * size, descent: (metrics?.descent ?? 0.25) * size }
  }
  const runs: ReadonlyArray<Drawn.Run> = node.runs ?? [{ text: node.text }]
  const sizing = (piece: Piece) => ({
    ...piece,
    size: piece.run.fontSize ?? fontSize,
    key: piece.run.family ?? lineKey,
  })
  const pieceWidth = ({ text, size, key }: ReturnType<typeof sizing>) =>
    Metrics.width(fonts, text, size, key, letterSpacing)
  const lineWidth = (pieces: ReadonlyArray<ReturnType<typeof sizing>>) => {
    // When there are badges, each piece is drawn separately at the position layout gives it.
    if (pieces.some(({ run }) => run.box !== undefined)) {
      return pieces.reduce((total, piece) => total + pieceWidth(piece) + paddingOf(piece.run.box).x * 2, 0)
    }
    return Metrics.lineWidth(fonts, pieces, letterSpacing)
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
          if (letterSpacing >= 0 && lineWidth(pieces.map(sizing)) <= maxWidth) return [pieces]
          const isBlank = (piece: Piece) => piece.run.box === undefined && spaces.test(piece.text)
          // The units a line breaks between: a stretch of spaces, a badge, or a word, which two runs
          // meeting with no space between them share.
          const units: Array<Array<Piece>> = []
          for (const piece of pieces) {
            const parts = unbreakable(piece.run)
              ? [piece]
              : tokens(piece.text).map((text): Piece => ({ ...piece, text }))
            for (const part of parts) {
              const last = units.at(-1)
              const joins =
                last !== undefined &&
                !unbreakable(part.run) &&
                !isBlank(part) &&
                last.every((held) => !unbreakable(held.run) && !isBlank(held))
              if (joins) last.push(part)
              else units.push([part])
            }
          }
          let current: Array<Piece> = []
          const result = [current]
          let hasWord = false
          for (const unit of units) {
            const blank = unit.every(isBlank)
            // Shape the candidate as it would draw. A token on its own can have different advances.
            if (!blank && hasWord && lineWidth(merge([...current, ...unit]).map(sizing)) > maxWidth) {
              // Spaces where a line breaks belong to neither line.
              for (let last = current.at(-1); last !== undefined && isBlank(last); last = current.at(-1)) current.pop()
              current = [...unit]
              result.push(current)
              continue
            }
            current.push(...unit)
            hasWord ||= !blank
          }
          return result
        })

  // Text that grows upward puts its last line on `y`.
  const y = node.y - (from === "last" ? (wrapped.length - 1) * fontSize * lineHeight : 0)
  const laid = wrapped.map((pieces, index) => {
    const sized = merge(pieces).map(sizing)
    const badges = sized.some(({ run }) => run.box !== undefined)
    const baseline = y + index * fontSize * lineHeight
    const line = extentOf(lineKey, fontSize)
    const middle = (line.descent - line.ascent) / 2
    // Shaped together, as the line is drawn, each piece is where its glyphs are: after the kerning
    // before it, and where bidi puts a right-to-left one.
    const spans = badges || sized.length === 0 ? undefined : Metrics.runExtents(fonts, sized, letterSpacing)
    const measured = sized.map((piece, index) => {
      const span = spans?.[index]
      return {
        ...piece,
        start: span?.[0],
        width: span === undefined ? pieceWidth(piece) : span[1] - span[0],
        ...extentOf(piece.key, piece.size),
        pad: paddingOf(piece.run.box),
      }
    })
    // The line's advance, signed as the line is drawn and anchored: a letter spacing below the
    // glyphs' advances runs it back. Where each piece's glyphs are is its box, not its advance.
    const width = badges
      ? measured.reduce((total, { width, pad }) => total + width + pad.x * 2, 0)
      : sized.length === 0
        ? 0
        : lineWidth(sized)
    const left = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x
    let cursor = left
    const placedPieces = measured.map(({ start: drawn, ...entry }) => {
      const badge = entry.run.box !== undefined
      if (badge) cursor += entry.pad.x
      const start = drawn === undefined ? cursor : left + drawn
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
  }
}

/**
 * The box a text covers, its own box's padding, its badges and wherever its runs moved included,
 * from its layout. Its layout's own bounds are where the runs were laid, which sizes the label.
 */
export const textBounds = (node: Drawn.Text, { bounds, lines }: ReturnType<typeof layoutText>): Bounds => {
  const extra = node.box === undefined ? { x: 0, y: 0 } : paddingOf(node.box)
  let covered: Bounds = {
    left: bounds.left - extra.x,
    top: bounds.top - extra.y,
    right: bounds.left + bounds.width + extra.x,
    bottom: bounds.bottom + extra.y,
  }
  for (const piece of lines.flatMap((line) => line.pieces)) {
    if (!moves(piece.run)) continue
    const box = pieceBox(piece)
    const matrix = runMatrix(piece.run, piece.span)
    // Glyphs reach past their advance by up to an em, and a badge by its padding, which the run's
    // matrix scales and turns with them; a blur then reaches three standard deviations past wherever
    // they went.
    const out = { x: piece.size + piece.pad.x, y: piece.size + piece.pad.y }
    const reach = 3 * (piece.run.blur ?? 0)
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

/** Where the shaper puts ink and which characters remain missing in the laid lines. */
export const inspectLines = (fonts: Metrics.Fonts, lines: ReadonlyArray<Line>, spacing: number) =>
  lines.flatMap((line) => {
    const inspect = (runs: ReadonlyArray<Placed>, x: number, y: number) => ({
      ...Metrics.inspectLine(fonts, runs, spacing),
      x,
      y,
    })
    return line.badges
      ? line.pieces.map((piece) => inspect([piece], piece.x, piece.baseline))
      : [inspect(line.pieces, line.left, line.baseline)]
  })
