import * as Schema from "effect/Schema"
import * as DrawnBy from "../scene/drawn-by.ts"
import { FrameIndex } from "../time/frame-index.ts"
import type * as Scene from "../scene.ts"

/**
 * What can't be laid out: a node asks for what its group can't give it.
 *
 * - `GrowWithoutRoom`: a `grow`, or a fill along a row's or a column's own axis, where it has no size
 *   to share.
 * - `FillWithoutRoom`: a fill, or a shape without a size, where nothing gives one.
 * - `ShareWithoutRoom`: a percentage of a group that has no size.
 * - `GridWithoutWidth`: a grid with no width to share between its columns.
 * - `GridSpanTooWide`: a child that spans more columns than its grid has.
 * - `AspectWithoutSize`: an `aspect` with neither side given nor a room to fit.
 * - `MissingAnchor`, `DuplicateAnchor`, `AnchorCycle`, `AnchorTransform`: an attachment or path
 *   whose destination can't be resolved in this frame.
 * - `UnavailableRegion`, `InvalidFraming`: a source region is missing or cropped, or the
 *   camera can't fit its target in the viewport.
 *
 * @category errors
 */
export const LayoutProblem = Schema.Literals([
  "GrowWithoutRoom",
  "FillWithoutRoom",
  "ShareWithoutRoom",
  "GridWithoutWidth",
  "GridSpanTooWide",
  "AspectWithoutSize",
  "MissingAnchor",
  "DuplicateAnchor",
  "AnchorCycle",
  "AnchorTransform",
  "UnavailableRegion",
  "InvalidFraming",
])
export type LayoutProblem = typeof LayoutProblem.Type

/**
 * A node that can't be laid out, named the way a view reads: its view, then each node's kind,
 * index and key down to it, `Card › group[1] "row" › rect[0]`; and where it is in the frame's tree,
 * as `corte inspect` prints it. Its message says what to change. A render fails with the first
 * one, and `corte check` lists every one.
 *
 * @category errors
 */
export class FrameLayoutError extends Schema.TaggedError<FrameLayoutError>("corte/Rasterizer/FrameLayoutError")(
  "FrameLayoutError",
  {
    /** The node, from its view down: `Card › group[1] "row" › rect[0]`. */
    at: Schema.String,
    /** Where it is in the frame's tree, as `corte inspect --json` prints it: `r.0.2`. */
    node: Schema.String,
    problem: LayoutProblem,
    /** What's wrong, and what to change. */
    detail: Schema.String,
    /** The frame it happened in, once a render, a strip or `corte frame` knows it. */
    frame: Schema.optionalKey(FrameIndex),
  },
) {
  override get message(): string {
    const where = this.frame === undefined ? "" : ` in frame ${this.frame}`
    return `${this.at}${where} can't be laid out: ${this.detail}`
  }

  /** The same error, naming the frame it happened in. */
  inFrame(frame: FrameIndex): FrameLayoutError & { readonly frame: FrameIndex } {
    const { at, node, problem, detail } = this
    return Object.assign(new FrameLayoutError({ at, node, problem, detail }), { frame })
  }
}

/**
 * What lays out but likely isn't meant, which `corte check` warns about: a child the layout placed
 * past a group with a size of its own, or one its room holds it to (`overflow`), text `maxLines`
 * cut (`cut`), a value its group has no use for (`ignored`), and an `aspect` its room or its sizes
 * overrule (`aspectLost`).
 *
 * @category models
 */
export const Finding = Schema.Struct({
  kind: Schema.Literals(["overflow", "cut", "ignored", "aspectLost"]),
  /** The node, from its view down, as a `FrameLayoutError` names it. */
  at: Schema.String,
  /** Where it is in the frame's tree, as `corte inspect --json` prints it: `r.0.2`. */
  node: Schema.String,
  /** What's likely not meant, and what to change. */
  detail: Schema.String,
  /** For a node whose drawing runs past a laid box, that box's node: its parent group, or itself when its room held it smaller than its content. */
  group: Schema.optionalKey(Schema.String),
})
export type Finding = typeof Finding.Type

/** Where a node is: as a view reads it, and in the frame's tree. */
export interface Where {
  readonly at: string
  readonly node: string
}

export const kindOf: Record<Scene.Node["_tag"], string> = {
  Group: "group",
  Rect: "rect",
  Ellipse: "ellipse",
  Path: "path",
  LinkedPath: "path",
  Text: "label",
  TextPath: "label",
  Image: "image",
  Video: "video",
  Pixels: "pixels",
  Instances: "instances",
}

/** How a node is named under its parent: the view it starts, or its kind, index and key. */
export const named = (parent: Where, child: Scene.Node, index: number, node: string): Where => {
  const views = DrawnBy.of(child)
  const label = child.key ?? (child._tag === "LinkedPath" ? undefined : child.id)
  const own = `${kindOf[child._tag]}[${index}]${label === undefined ? "" : ` "${label}"`}`
  const view = views.at(-1)?.view
  return { at: view === undefined ? `${parent.at} › ${own}` : view, node }
}

export const round = (value: number) => Math.round(value * 10) / 10

export type Said = { readonly error: FrameLayoutError } | { readonly finding: Finding }

/** A measurement keeps its diagnostics for reuse, but only a final placement reports them. */
export const diagnostics = () => {
  const errors: Array<FrameLayoutError> = []
  const findings: Array<Finding> = []
  const reported = new Set<string>()
  let measuring = 0
  const measure = <A>(f: () => A): A => {
    measuring++
    try {
      return f()
    } finally {
      measuring--
    }
  }
  // A parent keeps only diagnostics from its own measurement depth. A tentative size
  // can be discarded or reused later, when replay contributes its diagnostics to that parent.
  const found: Array<{ readonly base: number; readonly said: Array<Said> }> = []
  const keep = (said: ReadonlyArray<Said>) => {
    const top = found.at(-1)
    if (top !== undefined && top.base === measuring) top.said.push(...said)
  }
  const report = (said: Said) => {
    if (measuring > 0) return
    const id = JSON.stringify("error" in said ? [said.error.node, said.error.detail] : said.finding)
    if (reported.has(id)) return
    reported.add(id)
    if ("error" in said) errors.push(said.error)
    else findings.push(said.finding)
  }
  const say = (said: Said) => {
    keep([said])
    report(said)
  }
  const fail = (where: Where, problem: LayoutProblem, detail: string) =>
    say({ error: new FrameLayoutError({ at: where.at, node: where.node, problem, detail }) })
  const warn = (where: Where, kind: Finding["kind"], detail: string, group?: Where) =>
    say({
      finding: { kind, at: where.at, node: where.node, detail, ...(group === undefined ? {} : { group: group.node }) },
    })
  const ignoreSpan = (where: Where) =>
    warn(where, "ignored", "span needs a grid as its immediate group: remove it, or place this node in a grid")

  const capture = <A>(run: () => A) => {
    const said: Array<Said> = []
    found.push({ base: measuring, said })
    let value: A
    try {
      value = run()
    } finally {
      found.pop()
    }
    keep(said)
    return { value, said }
  }

  const replay = (said: ReadonlyArray<Said>) => {
    keep(said)
    for (const item of said) report(item)
  }

  return { errors, findings, fail, warn, ignoreSpan, measure, capture, replay, placing: () => measuring === 0 }
}

export type Diagnostics = ReturnType<typeof diagnostics>
