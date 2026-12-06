// The view that drew each node of a decoded frame, by the node itself: a film composes its frames
// from the nodes its views drew, untouched, so what drew a node holds through shots, transitions
// and overlays. A WeakMap keeps it off the scene IR, which knows nothing of views.
import * as Predicate from "effect/Predicate"
import type * as Scene from "../scene.ts"

/** The view that drew a node, by its name, and whether the node is the root of one instance of it. */
export interface Drawn {
  readonly view: string
  readonly root: boolean
}

const drawn = new WeakMap<object, Drawn>()

/**
 * Remembers, for each node of `decoded`, what `drawnBy` says drew the node at its place in `raw`:
 * the tree it was decoded from, of the same shape.
 */
export const remember = (raw: unknown, decoded: Scene.Node, drawnBy: (raw: unknown) => Drawn | undefined): void => {
  const by = drawnBy(raw)
  if (by !== undefined) drawn.set(decoded, by)
  const each = (rawList: unknown, list: ReadonlyArray<Scene.Node> | undefined) => {
    if (!Array.isArray(rawList) || list === undefined) return
    list.forEach((node, index) => remember(rawList[index], node, drawnBy))
  }
  if (decoded._tag === "Group") {
    if (Predicate.hasProperty(raw, "children")) each(raw.children, decoded.children)
    if (Predicate.hasProperty(raw, "mask")) each(raw.mask, decoded.mask)
  }
  if (decoded._tag === "Pixels" && Predicate.hasProperty(raw, "inputs") && Array.isArray(raw.inputs)) {
    const inputs: ReadonlyArray<unknown> = raw.inputs
    decoded.inputs?.forEach((input, index) => {
      const rawInput = inputs[index]
      if (Predicate.hasProperty(rawInput, "children")) each(rawInput.children, input.children)
    })
  }
}

/** The view that drew `node`, when a view did. */
export const of = (node: Scene.Node): Drawn | undefined => drawn.get(node)

/** A view instance's name, from its path: `/Frame/TimeProvider[]/Title[]` is "Title". */
export const viewName = (path: string) => {
  const last = path.split("/").at(-1) ?? ""
  const bracket = last.indexOf("[")
  return bracket === -1 ? last : last.slice(0, bracket)
}
