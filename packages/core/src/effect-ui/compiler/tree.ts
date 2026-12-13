import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import type * as Renderer from "effect/ui/Renderer"
import * as DrawnBy from "../../scene/drawn-by.ts"
import { CutProvider } from "../cut-provider.ts"
import { isPainter, transitionProp, viewProp } from "../elements.ts"
import { treeError } from "../errors.ts"
import { FontsProvider, SizeProvider, TimeAt } from "../shared.ts"

export type VisibleNode = Exclude<Renderer.ServerNode, { readonly _tag: "Range" }>
export type ElementNode = Extract<VisibleNode, { readonly _tag: "Element" }>

// The views each scene node was drawn by, the innermost instance's path, kept to name the view that
// drew a value the scene doesn't take.
export type Drawers = WeakMap<object, { readonly node: VisibleNode; readonly path: string }>

const providerNames = new Set<string>([
  TimeAt.definition.name,
  SizeProvider.definition.name,
  FontsProvider.definition.name,
  CutProvider.definition.name,
])

const isProvider = (name: string) => providerNames.has(name) || isPainter(name)

// Server ranges for outlets end in `Receiver[key]/[slot]`. The receiver's parent authored the
// content, through any of corte's providers that run part of that parent's view.
const rangeOwner = (path: string): string => {
  if (path[path.lastIndexOf("/") + 1] !== "[") return path
  const segments = path.split("/").slice(0, -2)
  while (isProvider(DrawnBy.viewName(segments.at(-1) ?? ""))) segments.pop()
  return segments.join("/")
}

// Nodes as drawn, each with the path of the innermost view instance it's in, and the ranges that
// open on it, outermost first: a range is one instance, the nodes it holds at its top its own.
export function* visible(
  nodes: ReadonlyArray<Renderer.ServerNode>,
  view: string,
  opening: ReadonlyArray<string> = [],
): IterableIterator<readonly [VisibleNode, string, ReadonlyArray<string>]> {
  for (const node of nodes) {
    if (node._tag === "Range") {
      yield* visible(node.children, rangeOwner(node.path), [...opening, node.path])
    }
    // Effect UI represents an unfilled outlet with an empty text node to keep its position.
    else if (node._tag !== "Text" || node.text !== "") yield [node, view, opening]
  }
}

// The view a node is drawn by: its own, when a view returns it, or the one it's in. A view's root
// element says its name; a view instance with state is a range around it.
export const drawnIn = (node: VisibleNode, view: string) => {
  const named = node._tag === "Element" ? (node.props[viewProp] ?? node.props[transitionProp]) : undefined
  return Predicate.isString(named) ? named : view
}

// What an element's methods set, such as its geometry and its style: the fields of its node.
export const fieldsOf = (paint: unknown): object => (typeof paint === "object" && paint !== null ? paint : {})

// Keep ranges inside each template so the nearest component owns its errors.
// A single template can contain multiple children. Named templates are siblings.
export const templatesOf = Effect.fnUntraced(function* (node: ElementNode, view: string) {
  if (node.props["templates"] === "children") return undefined
  if (node.props["templates"] !== "variants") {
    return yield* treeError("Give h.instances children or named variants", view)
  }
  const variants = []
  for (const [child, at] of visible(node.children, view)) {
    if (
      child._tag !== "Element" ||
      child.tag !== "instance-variant" ||
      typeof child.props["name"] !== "string" ||
      child.props["name"] === ""
    ) {
      return yield* treeError("Give each variant a name and use either .children or .variants", at)
    }
    variants.push({ name: child.props["name"], children: child.children, at })
  }
  if (variants.length === 0) return yield* treeError("Give .variants at least one named drawing", view)
  return variants
})
