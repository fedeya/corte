import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Sources from "../../pixels/sources.ts"
import * as DrawnBy from "../../scene/drawn-by.ts"
import { SceneTreeError, treeError } from "../errors.ts"
import { WorldBindings, type CompiledWorld } from "../world.ts"
import type { Drawing } from "./inputs.ts"
import { drawnIn, type ElementNode, fieldsOf, visible } from "./tree.ts"

const isWorldBindings = Schema.is(Schema.instanceOf(WorldBindings))

export const pixelsOf = Effect.fnUntraced(function* (drawing: Drawing, node: ElementNode, view: string) {
  const bindings = node.props["corte/bindings"]
  const spatial = node.tag === "space" && isWorldBindings(bindings) ? bindings : undefined
  let shot: CompiledWorld | undefined
  const inputs: Array<unknown> = []
  const names: Array<string> = []
  for (const [child, at] of visible(node.children, view)) {
    if (spatial !== undefined && shot === undefined) {
      shot = yield* spatial.compile(drawing, child, at, view)
      continue
    }
    if (child._tag !== "Element" || child.tag !== "texture") {
      return yield* treeError(`A video ${node.tag} element can only contain textures`)
    }
    const paint: unknown = child.props["paint"]
    if (Predicate.hasProperty(paint, "name") && typeof paint.name === "string") names.push(paint.name)
    // Attribute the input dimensions to the view that supplied the drawing.
    const texture = drawnIn(child, at)
    const children = yield* drawing.children(child.children, texture)
    const input = { ...fieldsOf(paint), children }
    drawing.drawers.set(input, { node: child, path: texture })
    inputs.push(input)
  }
  const source = Sources.isBindings(bindings) ? bindings.values[0] : undefined
  const check = source !== undefined && Sources.CheckInputs in source ? source[Sources.CheckInputs] : undefined
  if (check !== undefined) yield* check(names).pipe(Effect.mapError((reason) => new SceneTreeError({ reason })))
  if (node.tag === "space" && shot === undefined) return yield* treeError("h.space needs one world")
  if (shot !== undefined) inputs.push(...shot.inputs)
  const pixels = {
    ...fieldsOf(node.props["paint"]),
    ...(shot === undefined ? {} : { params: shot.params }),
    _tag: "Pixels",
    ...(inputs.length === 0 ? {} : { inputs }),
  }
  if (shot !== undefined) DrawnBy.worlds.set(pixels, shot.inspect)
  return pixels
})
