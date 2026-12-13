// The renderer and the overlap check use the same shaped runs and transforms.
// When checking ink, omit badge backgrounds and blur, keeping their placement.
import * as Effect from "effect/Effect"
import { MissingAsset } from "../assets/errors.ts"
import type { Fonts } from "../text/metrics.ts"
import type * as Drawn from "./drawn.ts"
import { layoutText, paddingOf, runMatrix } from "./text-lines.ts"

type GlyphRun = {
  readonly text: string
  readonly font: number
  readonly size: number
  readonly fill: Drawn.Fill
  readonly opacity?: number | undefined
  readonly stroke?: Drawn.Stroke | undefined
  readonly matrix?: readonly [number, number, number, number, number, number] | undefined
  readonly blur?: number | undefined
  /** A badge's width: the run is a box on its line, its lettering drawn on its own. */
  readonly badge?: number | undefined
}
/** Text the native side lays out with the same engine and the same runs as layout did, and paints. */
export type Paragraph = {
  readonly _tag: "Paragraph"
  readonly x: number
  /** The first line's baseline; each next one `lineAdvance` below. */
  readonly y: number
  readonly lineAdvance: number
  readonly runs: ReadonlyArray<GlyphRun>
  readonly anchor?: Drawn.Text["anchor"]
  readonly spacing?: number | undefined
  readonly width?: number | undefined
}
export type Line = {
  readonly _tag: "Line"
  readonly x: number
  readonly y: number
  readonly runs: ReadonlyArray<GlyphRun>
  readonly anchor?: Drawn.Text["anchor"]
  readonly spacing?: number | undefined
  readonly path?: Drawn.TextPath["path"]
}

type TextGroup = {
  readonly _tag: "Group"
  readonly children: ReadonlyArray<TextCommand>
  readonly transform?: Drawn.Group["transform"]
  readonly opacity?: number | undefined
  readonly blur?: number | undefined
}

export type TextCommand = TextGroup | Drawn.Rect | Paragraph | Line

/** A label isolated with the groups and vector masks that determine where it paints. */
export type InkCommand = TextCommand | Drawn.Ellipse | Drawn.Path | InkGroup
interface InkGroup extends Omit<Drawn.Group, "children" | "mask"> {
  readonly children: ReadonlyArray<InkCommand>
  readonly mask?: ReadonlyArray<InkCommand> | undefined
}

const empty: TextGroup = { _tag: "Group", children: [] }

const textBox = (box: Drawn.TextBox, x: number, y: number, width: number, height: number): Drawn.Rect => {
  const pad = paddingOf(box)
  return { ...box, _tag: "Rect", x: x - pad.x, y: y - pad.y, width: width + 2 * pad.x, height: height + 2 * pad.y }
}

/** A run's matrix and blur, for the native renderer to apply to its glyphs. */
const runMotion = (run: Drawn.Run, box: Drawn.Box, mode: "draw" | "ink") => {
  const matrix = runMatrix(run, box)
  return {
    ...(matrix === undefined ? {} : { matrix }),
    ...(mode === "draw" && run.blur !== undefined && run.blur > 0 ? { blur: run.blur } : {}),
  }
}

export const textCommand = (
  node: Drawn.Text | Drawn.TextPath,
  metrics: Fonts,
  fonts: ReadonlyMap<string, number>,
  mode: "draw" | "ink" = "draw",
): Effect.Effect<TextCommand, MissingAsset> => {
  if (node.fontSize === 0) return Effect.succeed(empty)
  const key = node.family ?? metrics.defaultFamily
  if (key === undefined) return Effect.succeed(empty) // Visible fontless text is diagnosed before drawing.
  const font = fonts.get(key)
  if (font === undefined) return Effect.fail(new MissingAsset({ kind: "font", key }))
  // A pattern is a separate drawing sampled when compositing. Its tile does
  // not belong to the isolated mask. Check the glyphs it paints.
  const paint = (fill: Drawn.Fill) =>
    mode === "ink" && typeof fill === "object" && fill._tag === "Pattern" ? "#ffffff" : fill
  const stroke = node.stroke
  const base = {
    font,
    fill: paint(node.fill),
    size: node.fontSize,
    stroke: stroke === undefined || mode === "draw" ? stroke : { ...stroke, paint: paint(stroke.paint) },
  }
  if (node._tag === "TextPath") {
    return Effect.succeed({
      _tag: "Line",
      x: node.x,
      y: node.y,
      path: node.path,
      anchor: node.anchor,
      spacing: node.letterSpacing,
      runs: [{ ...base, text: node.text, opacity: node.opacity }],
    })
  }
  const layout = layoutText(node, metrics)
  const { bounds, lines } = layout
  const runs = node.runs ?? [{ text: node.text }]
  // Each run moves about its span, the box of all its pieces.
  const spans = new Map(lines.flatMap((line) => line.pieces.map((piece) => [piece.runIndex, piece.span] as const)))
  const commands: Array<TextCommand> = []
  const painted: Array<GlyphRun> = []
  for (const [index, given] of layout.input.entries()) {
    const run = runs[index]
    if (run === undefined) continue
    const font = fonts.get(given.key ?? key)
    if (font === undefined) return Effect.fail(new MissingAsset({ kind: "font", key: given.key ?? key }))
    const glyph = {
      ...base,
      font,
      text: given.text,
      size: given.size,
      fill: paint(run.fill ?? node.fill),
      opacity: run.opacity,
    }
    const span = spans.get(index)
    if (given.badge === undefined) {
      painted.push(span === undefined ? glyph : { ...glyph, ...runMotion(run, span, mode) })
      continue
    }
    // A badge holds its place in the paragraph; its box and its lettering are drawn where it landed,
    // and move, turn and blur whole.
    painted.push({ ...glyph, badge: given.badge })
    for (const piece of lines.flatMap((line) => line.pieces.filter(({ runIndex }) => runIndex === index))) {
      const badge: Array<TextCommand> = [
        ...(mode === "ink"
          ? []
          : [
              textBox(
                run.box ?? { fill: node.fill },
                piece.x,
                piece.baseline - piece.ascent,
                piece.width,
                piece.ascent + piece.descent,
              ),
            ]),
        {
          _tag: "Paragraph",
          x: piece.x,
          y: piece.baseline,
          lineAdvance: 0,
          spacing: node.letterSpacing,
          runs: [{ ...glyph, text: piece.text }],
        },
      ]
      const matrix = runMatrix(run, piece.span)
      const blur = mode === "draw" && run.blur !== undefined && run.blur > 0 ? run.blur : undefined
      commands.push({
        _tag: "Group",
        ...(matrix === undefined ? {} : { transform: { matrix } }),
        ...(blur === undefined ? {} : { blur }),
        children: badge,
      })
    }
  }
  const boxes: Array<TextCommand> =
    mode === "ink" || node.box === undefined
      ? []
      : [textBox(node.box, bounds.left, bounds.top, bounds.width, bounds.bottom - bounds.top)]
  const first = lines[0]
  const text: Array<TextCommand> =
    first === undefined
      ? []
      : [
          {
            _tag: "Paragraph",
            x: node.x,
            y: first.baseline,
            lineAdvance: node.fontSize * (node.lineHeight ?? 1.2),
            anchor: node.anchor,
            spacing: node.letterSpacing,
            width: node.maxWidth,
            runs: painted,
          },
        ]
  return Effect.succeed({ _tag: "Group", opacity: node.opacity, children: [...boxes, ...commands, ...text] })
}
