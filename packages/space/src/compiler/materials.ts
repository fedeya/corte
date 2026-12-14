import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Predicate from "effect/Predicate"
import * as Record from "effect/Record"
import * as Pass from "../pass.ts"
import { lens } from "../vocabulary.ts"
import { PointCloud, Resource } from "../engine/resources.ts"
import { treeError, type ElementNode, fieldsOf } from "@corte/core/internal/view"
import { isCall, mapRole } from "../shader.ts"
import type { WorldResources } from "./resources.ts"

const painted = Effect.fnUntraced(function* (refs: WorldResources, value: unknown, here: string) {
  const paint = Record.filter(fieldsOf(value), Predicate.isNotUndefined)
  if (!("texture" in paint || "normalMap" in paint || "shader" in paint)) return paint
  const material = {
    ...paint,
    ...("texture" in paint ? { texture: yield* refs.mapName(paint.texture, "texture", here) } : {}),
    ...("normalMap" in paint ? { normalMap: yield* refs.mapName(paint.normalMap, "normalMap", here) } : {}),
  }
  if (!("shader" in paint) || paint.shader === null) return material
  return { ...material, shader: yield* captureShader(refs, paint.shader, "material", here) }
})

export const captureShader = Effect.fnUntraced(function* (
  refs: WorldResources,
  call: unknown,
  target: "material" | "post",
  here: string,
) {
  if (!isCall(call) || call.target !== target) {
    return yield* treeError("Apply a " + target + " shader with its .with(params) method.", here)
  }
  const { program, bindings, maxDisplacement, params, issue } = call
  if (issue !== undefined) return yield* treeError(program.name + ": " + issue, here)
  const name = yield* refs.ref(new Resource({ kind: "shader", value: program }), "shader", here)
  const maps: Array<readonly [string, unknown]> = []
  const passes: Array<readonly [string, unknown]> = []
  for (const key of program.inputs) {
    const input = bindings?.[key]
    if (Pass.isLayer(input)) {
      maps.push([key, input.name])
    } else if (Pass.isOutput(input)) {
      if (target === "post" && input.pass.mirror === "surface") {
        return yield* treeError(
          program.name + ": Give the mirror an explicit plane. A post effect has no surface.",
          here,
        )
      }
      const { camera, ...rest } = input.pass
      const pass = camera === undefined ? rest : { ...rest, camera: yield* refs.camera(lens(camera), here) }
      passes.push([key, { pass, channel: input.channel, ...(input.layer === undefined ? {} : { layer: input.layer }) }])
      maps.push([key, Pass.label(input)])
    } else {
      maps.push([key, yield* refs.mapName(input, mapRole(program, key), here)])
    }
  }
  return {
    name,
    params,
    ...(program.attributes
      ? { attributes: program.attributes.map((field) => ({ ...field, values: call.attributes[field.name] })) }
      : {}),
    inputs: Object.fromEntries(maps),
    roles: program.roles,
    maxDisplacement,
    ...(passes.length ? { passes: Object.fromEntries(passes) } : {}),
    ...(program.declarations?.length ? { declarations: program.declarations.map((d) => d.name) } : {}),
  }
})

// A cloud's buffer is a resource inside its shape. The world keeps its key.
const isPointCloud = Schema.is(Schema.instanceOf(PointCloud))
const captureGeometry = (refs: WorldResources, geometry: unknown, here: string) => {
  if (
    Predicate.hasProperty(geometry, "kind") &&
    geometry.kind === "points" &&
    Predicate.hasProperty(geometry, "data") &&
    isPointCloud(geometry.data)
  ) {
    const { data } = geometry
    refs.clouds.set(data.name, data.buffer)
    return Effect.succeed({ ...geometry, data: data.name })
  }
  return refs.ref(geometry, "mesh", here)
}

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
    mesh: yield* captureGeometry(refs, geometry, here),
    ...("color" in paint ? { color: paint.color } : {}),
    ...("texture" in paint ? { texture: paint.texture } : {}),
    ...("normalMap" in paint ? { normalMap: paint.normalMap } : {}),
  }
})
