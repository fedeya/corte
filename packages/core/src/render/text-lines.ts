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

/** Whether a run moves, turns or blurs once laid out: then it never wraps, as a badge doesn't. */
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
 * Where a run's glyphs go once its line is laid out, as SVG's `matrix(a b c d e f)`: moved by its
 * `translate`, then turned and scaled about a point of `box`, its place on the line, as a node is
 * about its own box. Nothing for a run that stays where layout put it.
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
export const pieceBox = (piece: Placed): Drawn.Box => ({
  x: piece.x,
  y: piece.baseline - piece.ascent,
  width: piece.width,
  height: piece.ascent + piece.descent,
})

const unbreakable = (run: Drawn.Run) => run.box !== undefined || moves(run)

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
          const words = pieces.flatMap((piece) =>
            unbreakable(piece.run) ? [piece] : (piece.text.match(/\s+|\S+/g) ?? []).map((text) => ({ ...piece, text })),
          )
          let current: Array<Piece> = []
          const result = [current]
          let hasWord = false
          const isBlank = (piece: Piece) => piece.run.box === undefined && piece.text.trim() === ""
          for (const word of words) {
            const blank = isBlank(word)
            // Shape the candidate as it would draw. A token on its own can have different advances.
            if (!blank && hasWord && lineWidth(merge([...current, word]).map(sizing)) > maxWidth) {
              // Spaces where a line breaks belong to neither line.
              for (let last = current.at(-1); last !== undefined && isBlank(last); last = current.at(-1)) current.pop()
              current = [word]
              result.push(current)
              continue
            }
            current.push(word)
            hasWord ||= !blank
          }
          return result
        })

  // Text that grows upward puts its last line on `y`.
  const y = node.y - (from === "last" ? (wrapped.length - 1) * fontSize * lineHeight : 0)
  const placed = wrapped.map((pieces, index): Line => {
    const sized = merge(pieces).map(sizing)
    const badges = sized.some(({ run }) => run.box !== undefined)
    const baseline = y + index * fontSize * lineHeight
    const line = extentOf(lineKey, fontSize)
    const middle = (line.descent - line.ascent) / 2
    // Shaped together, as the line is drawn, each piece starts where the kerning before it ends.
    const shares = badges || sized.length < 2 ? undefined : Metrics.runWidths(fonts, sized, letterSpacing)
    const measured = sized.map((piece, index) => ({
      ...piece,
      width: shares?.[index] ?? pieceWidth(piece),
      ...extentOf(piece.key, piece.size),
      pad: paddingOf(piece.run.box),
    }))
    const width = badges
      ? measured.reduce((total, { width, pad }) => total + width + pad.x * 2, 0)
      : measured.length === 1
        ? (measured[0]?.width ?? 0)
        : lineWidth(sized)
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
      badges,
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
    const matrix = runMatrix(piece.run, box)
    // A blur reaches three standard deviations past the glyphs; a turned run can reach past its box
    // by up to an em, as glyphs do past their advance.
    const reach = 3 * (piece.run.blur ?? 0) + piece.size
    const corners = [
      { x: box.x, y: box.y },
      { x: box.x + box.width, y: box.y },
      { x: box.x, y: box.y + box.height },
      { x: box.x + box.width, y: box.y + box.height },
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
