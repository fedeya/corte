import type * as Scene from "../scene.ts"
import type * as Metrics from "../text/metrics.ts"
import { profile } from "../scene/stroke.ts"
import { layoutText, runMatrix } from "./text-lines.ts"
import type * as Drawn from "./drawn.ts"
import type * as Anchors from "./anchors.ts"
import { identity } from "./affine.ts"
import { share } from "./alignment.ts"
import { round, type Diagnostics, type Where } from "./diagnostics.ts"
import { withEffects, type Paints } from "./paint.ts"
import { bound, least, type Room, type Sized, type Sizing } from "./sizing.ts"

/** What's left of `words`' first `count`, ending in "…". */
const cut = (words: ReadonlyArray<{ readonly run: Scene.Run; readonly text: string }>, count: number) => {
  const kept = words.slice(0, count)
  const runs: Array<Scene.Run> = []
  for (const { run, text } of kept) {
    const last = runs.at(-1)
    if (last !== undefined && sameStyle(last, run)) runs[runs.length - 1] = { ...last, text: last.text + text }
    else runs.push({ ...run, text })
  }
  const last = runs.at(-1)
  if (last === undefined) return [{ text: "…" }]
  runs[runs.length - 1] = { ...last, text: `${last.text.trimEnd()}…` }
  return runs
}

const sameStyle = (one: Scene.Run, other: Scene.Run) => {
  const { text: _a, ...a } = one
  const { text: _b, ...b } = other
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * The words of runs, each with the run it's in and the spaces before it; the spaces that end a run
 * are a word of their own, so the next run's first word keeps them.
 */
const wordsOf = (runs: ReadonlyArray<Scene.Run>) =>
  runs.flatMap((run) => (run.text.match(/\s*\S+|\s+$/g) ?? []).map((text) => ({ run, text })))

export const textLayout = ({
  fonts,
  sizing: { own },
  diagnostics: { warn },
  paints: { paintIn, glyphsOf },
  alignmentOf,
}: {
  readonly fonts: Metrics.Fonts
  readonly sizing: Sizing
  readonly diagnostics: Diagnostics
  readonly paints: Paints
  readonly alignmentOf: (node: Scene.Text) => Scene.Point | undefined
}) => {
  const layText = (node: Scene.Text, room: Room, where: Where): Sized => {
    const givenW = own(node, "width", room, where)
    const wrap = least(givenW ?? room.width, node.maxWidth)
    const givenH = own(node, "height", room, where)
    const height = givenH ?? least(room.height, node.maxHeight)
    const lineHeight = node.lineHeight ?? 1.2
    /** Where its gradients are put: nowhere while it's measured, its box once it's placed. */
    type Into = (fill: Scene.Paint, along?: boolean) => Drawn.Fill
    const badge = ({ fill, stroke, ...rest }: Scene.TextBox, into: Into): Drawn.TextBox => ({
      ...rest,
      fill: into(fill),
      ...(stroke === undefined
        ? {}
        : { stroke: { ...stroke, ...profile(stroke), paint: into(stroke.paint, stroke.paintSpace === "stroke") } }),
    })
    const runsOf = (
      runs: ReadonlyArray<Scene.Run>,
      scale: number,
      into: Into,
    ): readonly [Drawn.Run, ...Array<Drawn.Run>] => {
      const [first, ...rest] = runs.map((run) => runOf(run, scale, into))
      return [first ?? { text: "" }, ...rest]
    }
    const runOf = (run: Scene.Run, scale: number, into: Into): Drawn.Run => ({
      text: run.text,
      ...(run.fill === undefined ? {} : { fill: into(run.fill) }),
      ...(run.family === undefined ? {} : { family: run.family }),
      ...(run.opacity === undefined ? {} : { opacity: run.opacity }),
      ...(run.fontSize === undefined ? {} : { fontSize: run.fontSize * scale }),
      ...(run.box === undefined ? {} : { box: badge(run.box, into) }),
      ...(run.translate === undefined ? {} : { translate: run.translate }),
      ...(run.transform === undefined ? {} : { transform: run.transform }),
      ...(run.blur === undefined ? {} : { blur: run.blur }),
      ...(run.id === undefined ? {} : { id: run.id }),
    })
    const measuring: Into = () => "#000000"
    const given: ReadonlyArray<Scene.Run> = node.runs ?? [{ text: node.text }]
    /** The text set from `runs` at a share of its size, at (0, 0), wrapped at `wrap`. */
    const set = (runs: ReadonlyArray<Scene.Run>, scale: number, into: Into = measuring): Drawn.Text => ({
      _tag: "Text",
      x: 0,
      y: 0,
      text: runs.map(({ text }) => text).join(""),
      ...(node.runs === undefined ? {} : { runs: runsOf(runs, scale, into) }),
      fontSize: node.fontSize * scale,
      fill: "#000000",
      ...(node.family === undefined ? {} : { family: node.family }),
      ...(node.letterSpacing === undefined ? {} : { letterSpacing: node.letterSpacing * scale }),
      lineHeight,
      ...(wrap === undefined ? {} : { maxWidth: Math.max(wrap, 1e-6) }),
    })
    const fits = (runs: ReadonlyArray<Scene.Run>, scale: number) => {
      const laid = layoutText(set(runs, scale), fonts)
      return (
        (wrap === undefined || laid.lines.every(({ width }) => width <= wrap + 1e-6)) &&
        (height === undefined || laid.bounds.bottom - laid.bounds.top <= height + 1e-6) &&
        (node.maxLines === undefined || laid.lines.length <= node.maxLines)
      )
    }
    // With a smallest size, it shrinks until it fits its width, its height and its lines.
    let scale = 1
    if (node.minFontSize !== undefined && node.fontSize > 0 && !fits(given, 1)) {
      const smallest = Math.min(1, node.minFontSize / node.fontSize)
      if (fits(given, smallest)) {
        let [low, high] = [smallest, 1]
        for (let step = 0; step < 14; step++) {
          const middle = (low + high) / 2
          if (fits(given, middle)) low = middle
          else high = middle
        }
        scale = low
      } else scale = smallest
    }
    // Only lines it was told to keep to cut it, at a word, ending in "…".
    let runs = given
    if (node.maxLines !== undefined && !lineCount(set(runs, scale), node.maxLines)) {
      const words = wordsOf(given)
      let [low, high] = [0, words.length]
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2)
        if (lineCount(set(cut(words, middle), scale), node.maxLines)) low = middle
        else high = middle
      }
      runs = cut(words, low)
      const kept = runs.map(({ text }) => text).join("")
      const whole = given.map(({ text }) => text).join("")
      warn(
        where,
        "cut",
        `maxLines ${node.maxLines} cut its text after ${JSON.stringify(kept)}, losing ${JSON.stringify(whole.slice(Math.max(0, kept.length - 1)).trim())}`,
      )
    }
    const laid = layoutText(set(runs, scale), fonts)
    const { bounds, lines } = laid
    const top = bounds.top
    const width = givenW ?? bound(node, "width", bounds.width)
    const measured = bounds.bottom - top
    // Taller than it may be even at its smallest size, its lines run past its box.
    if (height !== undefined && measured > height + 0.5) {
      warn(
        where,
        "overflow",
        `its ${lines.length} lines at ${round(node.fontSize * scale)} px are ${round(measured)} high, past the ${round(height)} it has: shorten it, give it more room, or ${node.minFontSize === undefined ? "a minFontSize" : "a smaller minFontSize"}`,
      )
    }
    // Held to a height, by its own or a tight room, its box is that height; else its lines'.
    const boxHeight = givenH ?? bound(node, "height", measured)
    const firstBaseline = (lines[0]?.baseline ?? 0) - top
    const lastBaseline = (lines.at(-1)?.baseline ?? 0) - top
    // A line alone in a box as wide as it has nowhere to move, and keeps its ink on its box; in a
    // wider one, its own width, a tight room's or its least, it follows where it's placed.
    const follows = lines.length > 1 || node.width !== undefined || width > bounds.width + 1e-6
    const align = node.textAlign ?? (follows ? alignmentOf(node) : undefined) ?? "start"
    return {
      width,
      height: boxHeight,
      baseline: firstBaseline,
      lastBaseline,
      emit: withEffects(node, { width, height: boxHeight }, (x, y) => {
        // Its spans' gradients, as its own, are in its box.
        const text = set(runs, scale, (fill, along) => paintIn(fill, x, y, width, boxHeight, along))
        return {
          ...text,
          x: align === "start" ? x - bounds.left : x + share(align) * width,
          y: y - top,
          ...glyphsOf(node, x, y, width, boxHeight, align),
          fontSize: node.fontSize * scale,
          ...(node.letterSpacing === undefined ? {} : { letterSpacing: node.letterSpacing * scale }),
        }
      }),
    }
  }

  /** Whether laid text keeps to `most` lines. */
  const lineCount = (text: Drawn.Text, most: number) => layoutText(text, fonts).lines.length <= most

  // A span with an id is one box wherever its lines and faces put its pieces, moved as it's drawn.
  const spansOf = (text: Drawn.Text): ReadonlyArray<Anchors.Span> => {
    if (text.runs?.some((run) => run.id !== undefined) !== true) return []
    const found = new Map<string, Anchors.Span>()
    for (const piece of layoutText(text, fonts).lines.flatMap((line) => line.pieces)) {
      const { id } = piece.run
      if (id === undefined || found.has(id)) continue
      found.set(id, {
        id,
        box: piece.span,
        matrix: (box: Drawn.Box) => {
          const matrix = runMatrix(piece.run, box)
          if (matrix === undefined) return identity
          const [a, b, c, d, e, f] = matrix
          return { a, b, c, d, e, f }
        },
      })
    }
    return [...found.values()]
  }
  return { layText, spansOf }
}
