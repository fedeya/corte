import * as Predicate from "effect/Predicate"
import type * as Scene from "../scene.ts"
import type * as Drawn from "../render/drawn.ts"

type Tile = Extract<Scene.Paint, { readonly _tag: "Pattern" }>
const empty: ReadonlyArray<never> = []
type Surface = {
  readonly fill?: Scene.Paint | Drawn.Fill | undefined
  readonly stroke?: { readonly paint: Scene.Paint | Drawn.Fill } | undefined
}

/** In paint order, without descending into another drawing's coordinate system. */
export function of(node: Scene.Node): ReadonlyArray<Tile>
export function of(node: Drawn.Node): ReadonlyArray<Drawn.Pattern>
export function of(node: Scene.Node | Drawn.Node): ReadonlyArray<Tile | Drawn.Pattern> {
  // This also runs in the culling and asset walks of frames without patterns.
  if (
    node._tag !== "Text" &&
    !("backdrop" in node) &&
    (!("fill" in node) || typeof node.fill !== "object" || node.fill._tag !== "Pattern") &&
    (!("stroke" in node) || typeof node.stroke?.paint !== "object" || node.stroke.paint._tag !== "Pattern")
  ) {
    return empty
  }
  const found: Array<Tile | Drawn.Pattern> = []
  const add = (paint: Scene.Paint | Drawn.Fill | undefined) => {
    if (typeof paint === "object" && paint._tag === "Pattern") found.push(paint)
  }
  const surface = (style: Surface) => {
    add(style.fill)
    add(style.stroke?.paint)
  }
  if ("backdrop" in node && node.backdrop !== undefined) surface(node.backdrop)
  if ("fill" in node || "stroke" in node) surface(node)
  if (node._tag === "Text") {
    for (const run of node.runs ?? []) {
      add(run.fill)
      if (run.box !== undefined) surface(run.box)
    }
  }
  return found
}

/** Visit the unvalidated partner of each decoded tile to match view instances and slots. */
export const originals = (raw: unknown) => {
  const lists: Array<ReadonlyArray<unknown>> = []
  const add = (value: unknown) => {
    if (
      Predicate.hasProperty(value, "_tag") &&
      value._tag === "Pattern" &&
      Predicate.hasProperty(value, "children") &&
      Array.isArray(value.children)
    ) {
      lists.push(value.children)
    }
  }
  const visit = (style: unknown) => {
    if (Predicate.hasProperty(style, "fill")) add(style.fill)
    if (Predicate.hasProperty(style, "stroke") && Predicate.hasProperty(style.stroke, "paint")) add(style.stroke.paint)
  }
  visit(raw)
  if (Predicate.hasProperty(raw, "runs") && Array.isArray(raw.runs)) {
    for (const run of raw.runs) {
      visit(run)
      if (Predicate.hasProperty(run, "box")) visit(run.box)
    }
  }
  return lists
}

/** Rebuild just the paint fields after resolving a nest or substituting a transition slot. */
export const replace = <N extends Scene.Node>(node: N, children: ReadonlyArray<ReadonlyArray<Scene.Node>>): N => {
  if (children.length === 0) return node
  let index = 0
  const paint = (value: Scene.Paint): Scene.Paint => {
    if (typeof value === "string" || value._tag !== "Pattern") return value
    const next = children[index++]
    return next === undefined ? value : { ...value, children: next }
  }
  const surface = (style: Scene.ShapeStyle) => ({
    ...(style.fill === undefined ? {} : { fill: paint(style.fill) }),
    ...(style.stroke === undefined ? {} : { stroke: { ...style.stroke, paint: paint(style.stroke.paint) } }),
  })
  const style = "fill" in node || "stroke" in node ? surface(node) : {}
  if (node._tag !== "Text" || node.runs === undefined) return { ...node, ...style }
  const runs = node.runs.map((run) => ({
    ...run,
    ...(run.fill === undefined ? {} : { fill: paint(run.fill) }),
    ...(run.box === undefined ? {} : { box: { ...run.box, ...surface(run.box) } }),
  }))
  return { ...node, ...style, runs }
}
