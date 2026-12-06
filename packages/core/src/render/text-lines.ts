// Text in lines: where each piece of each line goes, and the box the text covers, from the
// declared fonts' metrics (kerning aside). Layout measures text with it, and svg.ts draws it.
import * as Metrics from "../text/metrics.ts"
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

interface Piece {
  readonly run: Drawn.Run
  readonly runIndex: number
  readonly text: string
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
  const measure = (run: Drawn.Run, text: string) => {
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

/** The box a text covers, its own box's padding and its badges' included, from its layout. */
export const textBounds = (node: Drawn.Text, { bounds }: ReturnType<typeof layoutText>): Bounds => {
  const extra = node.box === undefined ? { x: 0, y: 0 } : paddingOf(node.box)
  return {
    left: bounds.left - extra.x,
    top: bounds.top - extra.y,
    right: bounds.left + bounds.width + extra.x,
    bottom: bounds.bottom + extra.y,
  }
}
