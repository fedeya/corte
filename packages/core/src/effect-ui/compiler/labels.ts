import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Scene from "../../scene.ts"
import * as DrawnBy from "../../scene/drawn-by.ts"
import { keptRuns } from "../../text/ellipsis.ts"
import { shown, treeError } from "../errors.ts"
import { type Drawing, hasInputs, prepare } from "./inputs.ts"
import { drawnIn, type ElementNode, fieldsOf, visible } from "./tree.ts"

// What sets lines of text, which text along a curve, one line, doesn't take.
const lineOnly = Object.keys(Scene.Text.fields).filter((key) => key !== "runs" && !(key in Scene.TextPath.fields))

/** What a span in a label drawn from a layout may still set: how it's painted and how it moves. */
const spanPaint = new Set(["fill", "opacity", "translate", "transform", "blur", "id"])

type TextRun = Record<string, unknown> & { readonly text: string }

// Only a row overrides a growing label's width. Give its share to a group so the paragraph
// keeps its lines. A column shares height and needs the paragraph's own width to align it.
const laidLabel = (inRow: boolean, fields: object, text: string, runs: ReadonlyArray<TextRun> | undefined) => {
  const label = { _tag: "Text", text, ...(runs === undefined ? {} : { runs }) }
  if (!inRow || !Predicate.hasProperty(fields, "grow") || fields.grow === undefined) return { ...fields, ...label }
  const entries: ReadonlyArray<readonly [string, unknown]> = Object.entries(fields)
  const paragraph = (key: string) => key === "width" || Object.hasOwn(Scene.TextStyle.fields, key)
  return {
    ...Object.fromEntries(entries.filter(([key]) => !paragraph(key))),
    _tag: "Group",
    children: [{ ...Object.fromEntries(entries.filter(([key]) => paragraph(key))), ...label }],
  }
}

/**
 * What a label drawn from `Text.layout` keeps of its layout: its text, its faces and sizes, and the
 * stretches of its text the shaper drew as one glyph.
 */
const isLaid = (
  value: unknown,
): value is {
  readonly text: string
  readonly runs?: ReadonlyArray<TextRun>
  readonly joined?: ReadonlyArray<readonly [number, number]>
  readonly cut?: number
} => Predicate.hasProperty(value, "text") && typeof value.text === "string"

/**
 * One text split two ways at once, into runs with both one's fields and the other's: a layout's
 * faces and sizes, and a label's spans that paint and move.
 */
const splitRuns = (faces: ReadonlyArray<TextRun>, paints: ReadonlyArray<TextRun>): Array<TextRun> => {
  const ends = (runs: ReadonlyArray<TextRun>) => {
    let at = 0
    return runs.map((run) => (at += run.text.length))
  }
  const cuts = [...new Set([...ends(faces), ...ends(paints)])].sort((a, b) => a - b)
  const text = faces.map((run) => run.text).join("")
  const owner = (runs: ReadonlyArray<TextRun>, at: number) => {
    let end = 0
    for (const run of runs) {
      end += run.text.length
      if (at < end) return run
    }
    return runs.at(-1)
  }
  let start = 0
  return cuts.flatMap((end) => {
    const from = start
    start = end
    if (end <= from) return []
    const { text: _face, ...face } = owner(faces, from) ?? { text: "" }
    const { text: _paint, ...paint } = owner(paints, from) ?? { text: "" }
    return [{ ...face, ...paint, text: text.slice(from, end) }]
  })
}

export const label = Effect.fnUntraced(function* (drawing: Drawing, node: ElementNode, view: string, inRow: boolean) {
  const runs: Array<TextRun> = []
  let styled = false
  for (const [child, at] of visible(node.children, view)) {
    if (child._tag === "Text") {
      runs.push({ text: child.text })
      continue
    }
    if (child.tag !== "tspan") return yield* treeError("A video label can only contain text and spans")
    // A span a view returns is that view's, as an element is.
    const span = drawnIn(child, at)
    const part = hasInputs(child) ? yield* prepare(drawing, child, span) : child
    let text = ""
    for (const [inner] of visible(part.children, span)) {
      if (inner._tag !== "Text") return yield* treeError("A video span can only contain text", DrawnBy.viewName(span))
      text += inner.text
    }
    const paint: unknown = part.props["paint"]
    const run = { ...fieldsOf(paint), text }
    drawing.drawers.set(run, { node: child, path: span })
    runs.push(run)
    styled = true
  }
  // A span's id names one span: a layout may cut it in runs where its faces change, but two spans
  // of one label can't share one.
  const named = runs.flatMap((run) => (typeof run["id"] === "string" ? [run["id"]] : []))
  const twice = named.find((id, index) => named.indexOf(id) !== index)
  if (twice !== undefined) {
    return yield* treeError(
      `Two spans of one label are both named ${shown(twice)}: give each its own id, so Video.ref(${shown(twice)}) knows which one it means`,
    )
  }
  const { laid, ...fields }: { readonly laid?: unknown } = fieldsOf(node.props["paint"])
  if (isLaid(laid)) {
    const set = runs.map((run) => run.text).join("")
    // A label drawn from a layout sets its layout's text: its children, if it has any, split
    // that text into spans that paint and move, as the layout decided where each letter goes.
    if (runs.length > 0 && set !== laid.text) {
      return yield* treeError(
        `A label drawn from Text.layout holds its layout's text, ${shown(laid.text)}, but its children say ${shown(set)}: split the layout's text into its spans, or leave the label's children out`,
      )
    }
    const moved = runs.flatMap((run) => Object.keys(run).filter((key) => key !== "text" && !spanPaint.has(key)))
    if (moved.length > 0) {
      return yield* treeError(
        `A label drawn from Text.layout takes its faces and sizes from its layout, so its spans can't set ${[...new Set(moved)].join(" or ")}: give them to Text.layout`,
      )
    }
    // A span ends where the layout's letters do: cutting a glyph the shaper drew from two letters,
    // as "ffi", would shape them apart, and draw other glyphs than the layout's.
    let edge = 0
    for (const run of runs.slice(0, -1)) {
      edge += run.text.length
      const cut = laid.joined?.find(([start, end]) => start < edge && edge < end)
      if (cut !== undefined) {
        return yield* treeError(
          `A span of a label drawn from Text.layout cuts ${shown(laid.text.slice(cut[0], cut[1]))}, which the layout draws as one glyph: end the span before or after it`,
        )
      }
    }
    const split = splitRuns(laid.runs ?? [{ text: laid.text }], runs.length > 0 ? runs : [{ text: laid.text }])
    if (laid.cut !== undefined) {
      // Cut where the layout cut it, its "…" in the style of the letter before.
      return laidLabel(inRow, fields, `${laid.text.slice(0, laid.cut)}…`, keptRuns(split, laid.cut))
    }
    return laidLabel(inRow, fields, laid.text, laid.runs !== undefined || styled ? split : undefined)
  }
  const text = runs.map((run) => run.text).join("")
  if (Predicate.hasProperty(fields, "path") && fields.path !== undefined) {
    if (styled) return yield* treeError("A video label along a path is drawn in one style; its spans can't be")
    const lined = Object.entries(fields).flatMap(([key, value]) =>
      value !== undefined && lineOnly.includes(key) ? [key] : [],
    )
    if (lined.length > 0) {
      return yield* treeError(
        `A video label along a path is one line along its curve, so ${lined.join(" and ")} has no say on it: remove ${lined.length === 1 ? "it" : "them"}`,
      )
    }
    return { ...fields, _tag: "TextPath", text }
  }
  // When every span chooses its own face there is no unstyled text to
  // require the film’s default. Use the first run for the line metrics.
  const base = runs.every((run) => typeof run["family"] === "string") ? runs[0]?.["family"] : undefined
  return { ...(base === undefined ? {} : { family: base }), ...fields, _tag: "Text", text, ...(styled ? { runs } : {}) }
})
