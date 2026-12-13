import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Sources from "../../pixels/sources.ts"
import * as DrawnBy from "../../scene/drawn-by.ts"
import type * as Space from "../../space.ts"
import { SceneTreeError, treeError } from "../errors.ts"
import { WorldBindings } from "../space.ts"
import type { Drawing } from "./inputs.ts"
import { WorldResources } from "./resources.ts"
import { drawnIn, type ElementNode, fieldsOf, visible } from "./tree.ts"
import { worldOf } from "./world.ts"

const isWorldBindings = Schema.is(Schema.instanceOf(WorldBindings))

export const pixelsOf = Effect.fnUntraced(function* (drawing: Drawing, node: ElementNode, view: string) {
  const bindings = node.props["corte/bindings"]
  const resources = node.tag === "space" ? new WorldResources(drawing) : undefined
  let shot: Space.World<string, string> | Space.Exposures<string, string> | undefined
  const inputs: Array<unknown> = []
  const names: Array<string> = []
  for (const [child, at] of visible(node.children, view)) {
    if (resources !== undefined && shot === undefined) {
      shot = yield* worldOf(child, at, resources)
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
  if (resources !== undefined) {
    if (shot === undefined) return yield* treeError("h.space needs one world")
    yield* resources.appendTo(inputs, view)
  }
  const params =
    shot !== undefined && isWorldBindings(bindings) && !("exposures" in shot) ? bindings.source.capture(shot) : shot
  const pixels = {
    ...fieldsOf(node.props["paint"]),
    ...(params === undefined ? {} : { params }),
    _tag: "Pixels",
    ...(inputs.length === 0 ? {} : { inputs }),
  }
  if (shot !== undefined) DrawnBy.worlds.set(pixels, "exposures" in shot ? shot.exposures[0] : shot)
  return pixels
})
