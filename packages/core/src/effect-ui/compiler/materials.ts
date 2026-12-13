import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Record from "effect/Record"
import * as Pass from "../../space/pass.ts"
import { Resource } from "../../space/resources.ts"
import { isCall, mapRole } from "../../space/shader.ts"
import { treeError } from "../errors.ts"
import { lens } from "../space.ts"
import type { WorldResources } from "./resources.ts"
import { type ElementNode, fieldsOf } from "./tree.ts"

const painted = Effect.fnUntraced(function* (refs: WorldResources, value: unknown, here: string) {
  const fields = fieldsOf(value)
  const paint = "color" in fields && fields.color === undefined ? Record.remove(fields, "color") : fields
  if (!("texture" in paint || "normalMap" in paint || "shader" in paint)) return paint
  const material = {
    ...paint,
    ...("texture" in paint ? { texture: yield* refs.mapName(paint.texture, "texture", here) } : {}),
    ...("normalMap" in paint ? { normalMap: yield* refs.mapName(paint.normalMap, "normalMap", here) } : {}),
  }
  if (!("shader" in paint) || paint.shader === null) return material
  if (!isCall(paint.shader)) return yield* treeError("Apply a shader with its .with(params) method.", here)
  const { program, bindings, maxDisplacement, params, issue } = paint.shader
  if (issue !== undefined) return yield* treeError(program.name + ": " + issue, here)
  const name = yield* refs.ref(new Resource({ kind: "shader", value: program }), "shader", here)
  const maps: Array<readonly [string, unknown]> = []
  const passes: Array<readonly [string, unknown]> = []
  for (const key of program.inputs) {
    const input = bindings?.[key]
    if (Pass.isOutput(input)) {
      const { camera, ...rest } = input.pass
      const pass = camera === undefined ? rest : { ...rest, camera: yield* refs.camera(lens(camera), here) }
      passes.push([key, { pass, channel: input.channel, ...(input.layer === undefined ? {} : { layer: input.layer }) }])
      maps.push([key, Pass.label(input)])
    } else {
      maps.push([key, yield* refs.mapName(input, mapRole(program, key), here)])
    }
  }
  return {
    ...material,
    shader: {
      name,
      params,
      inputs: Object.fromEntries(maps),
      roles: program.roles,
      maxDisplacement,
      ...(passes.length ? { passes: Object.fromEntries(passes) } : {}),
    },
  }
})

// Resolve the final material and any named surface overrides in the same resource scope.
// An omitted color leaves the mesh's own vertex paint intact.
export const meshWithMaterials = Effect.fnUntraced(function* (
  refs: WorldResources,
  props: ElementNode["props"],
  geometry: unknown,
  here: string,
) {
  const paint = yield* painted(refs, props["material"], here)
  if (props["field"] !== undefined) yield* refs.ref(props["field"], "field", here)
  const values = props["materials"]
  const named: Array<readonly [string, object]> = []
  if (Predicate.isObject(values)) {
    for (const [key, v] of Object.entries(values)) {
      named.push([key, yield* painted(refs, v, here)])
    }
  }
  return {
    ...props,
    ...(Predicate.isObject(values) ? { materials: Object.fromEntries(named) } : {}),
    ...(props["material"] === undefined ? {} : { material: paint }),
    mesh: yield* refs.ref(geometry, "mesh", here),
    ...("color" in paint ? { color: paint.color } : {}),
    ...("texture" in paint ? { texture: paint.texture } : {}),
    ...("normalMap" in paint ? { normalMap: paint.normalMap } : {}),
  }
})
