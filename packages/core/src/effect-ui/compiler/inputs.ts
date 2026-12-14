import * as Effect from "effect/Effect"
import type * as Renderer from "effect/ui/Renderer"
import * as Sources from "../../pixels/sources.ts"
import { SceneTreeError, treeError } from "../errors.ts"
import { type Drawers, type ElementNode, fieldsOf, visible } from "./tree.ts"

// Nested drawings (patterns, textures and instance templates) start their own layout.
// They share the frame's source locations so an invalid input names the view that drew it.
export interface Drawing {
  readonly drawers: Drawers
  readonly children: (
    nodes: ReadonlyArray<Renderer.ServerNode>,
    view: string,
  ) => Effect.Effect<ReadonlyArray<unknown>, SceneTreeError>
}

export const resolveBindings = Effect.fnUntraced(function* (bindings: unknown, view: string) {
  if (Sources.isBindings(bindings)) {
    const use = yield* Sources.Using
    for (const made of bindings.values) {
      if (made === undefined) {
        return yield* treeError("Give the view a source or filter called with .with(params)", view)
      }
      if (Sources.ProgramError in made && made[Sources.ProgramError] !== undefined) {
        return yield* new SceneTreeError({ reason: made[Sources.ProgramError] })
      }
      if (use !== undefined) yield* use(made).pipe(Effect.mapError((reason) => new SceneTreeError({ reason })))
    }
  }
})

export const hasInputs = (node: ElementNode) =>
  node.props["corte/bindings"] !== undefined || node.props["corte/tiles"] === true

// Resolve the sources of an element or span, then move each mounted pattern
// from its ordinary children (which can be text) into the corresponding paint.
export const prepare = Effect.fnUntraced(function* (
  drawing: Drawing,
  node: ElementNode,
  view: string,
): Effect.fn.Return<ElementNode, SceneTreeError> {
  const bindings = node.props["corte/bindings"]
  if (bindings !== undefined) yield* resolveBindings(bindings, view)
  if (node.props["corte/tiles"] !== true) return node
  const paint = { ...fieldsOf(node.props["paint"]) }
  const children: Array<Renderer.ServerNode> = []
  for (const child of node.children) {
    if (child._tag !== "Element" || child.tag !== "pattern-input") {
      children.push(child)
      continue
    }
    const field = child.props["field"]
    if (typeof field !== "string") return yield* treeError("A pattern needs a paint")
    const [first] = visible(child.children, view)
    const input = first?.[0]
    if (input?._tag !== "Element" || input.tag !== "texture") return yield* treeError("A pattern needs a drawing")
    const content = yield* drawing.children(input.children, view)
    const { name: _, ...size }: { readonly name?: unknown } = fieldsOf(input.props["paint"])
    const tile = { _tag: "Pattern", ...size, ...fieldsOf(child.props["options"]), children: content }
    const target = field.startsWith("box.") ? { ...fieldsOf("box" in paint ? paint.box : undefined) } : paint
    if (field.endsWith("stroke")) {
      Object.assign(target, { stroke: { ...fieldsOf("stroke" in target ? target.stroke : undefined), paint: tile } })
    } else Object.assign(target, { fill: tile })
    if (target !== paint) Object.assign(paint, { box: target })
  }
  return { ...node, props: { ...node.props, paint }, children }
})
