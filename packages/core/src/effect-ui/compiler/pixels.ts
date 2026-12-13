import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Renderer from "effect/ui/Renderer"
import * as Quick from "../../internal/quick.ts"
import * as Sources from "../../pixels/sources.ts"
import * as DrawnBy from "../../scene/drawn-by.ts"
import * as Copies from "../../scene/instances.ts"
import * as Space from "../../space.ts"
import * as Spatial from "../../space/math.ts"
import { type Resource, isResource, isLive } from "../../space/resources.ts"
import { SceneTreeError, treeError } from "../errors.ts"
import * as Host from "../host.ts"
import { WorldBindings } from "../space.ts"
import { type Drawing, resolveBindings } from "./inputs.ts"
import { drawnIn, type ElementNode, fieldsOf, templatesOf, visible, type VisibleNode } from "./tree.ts"

const Placement = Schema.Struct({
  position: Space.Instance.fields.position,
  rotation: Space.Instance.fields.rotation,
  scale: Space.Instance.fields.scale,
  target: Space.Instance.fields.target,
  up: Space.Instance.fields.up,
})
const Aim = Schema.Union([
  Schema.Struct({ local: Space.PointLight.fields.position, world: Schema.optionalKey(Schema.Never) }),
  Schema.Struct({ world: Space.PointLight.fields.position, local: Schema.optionalKey(Schema.Never) }),
])
type Light = NonNullable<Space.World["lights"]>[number]
type SpatialPart = Space.Thing | Space.Group
const decodePlacement = Quick.decodeUnknownEffect(Placement)
const decodeCopies = Quick.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...Space.Instance.fields, variant: Schema.optionalKey(Schema.Never) })),
  { onExcessProperty: "error" },
)
const decodeNamed = Quick.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...Space.Instance.fields, variant: Schema.NonEmptyString })),
  { onExcessProperty: "error" },
)

const meshOf = Quick.decoder(Space.Thing)
const decodeMesh = Schema.decodeUnknownEffect(Space.Thing)
const decodePoint = Schema.decodeUnknownEffect(Space.PointLight)
const decodeSpot = Schema.decodeUnknownEffect(Space.SpotLight)
const decodeAim = Schema.decodeUnknownEffect(Aim)
const isWorldBindings = Schema.is(Schema.instanceOf(WorldBindings))
const decodeWorld = Schema.decodeUnknownEffect(Space.World)
const decodeExposures = Schema.decodeUnknownEffect(Space.Exposures)
// The world carries its lamps in world coordinates. Only walk a placement path for
// a lamp: geometry stays as one subtree with its copies all the way to the GPU adapter.
type SpatialGroup = Omit<Space.Group, "things">
// A material can be edited repeatedly. Resolve only the values left on
// the finished element, including overrides on individual model surfaces.
class References {
  readonly resources = new Map<string, Resource>()
  readonly inputs = new Map<string, string>()
  error: string | undefined
  ref(value: unknown, role: Resource["data"]["kind"]) {
    if (isLive(value)) {
      const before = this.inputs.get(value.name)
      if (before !== undefined && before !== role) {
        this.error = `Drawing "${value.name}" supplies both colors and normals. Give each use its own input.`
      }
      this.inputs.set(value.name, role)
      return value.name
    }
    if (!isResource(value)) return value
    if (!Predicate.isObject(value.data.value)) {
      this.error =
        role === "mesh"
          ? "Give h.mesh a model from Space.file or a mesh value."
          : "Give " + role + " a picture from Space.image, pixels or a live Space.input."
      return "invalid"
    }
    const key = value.data.kind + ":" + value.name
    const before = this.resources.get(key)
    if (before?.data.kind === "field" && before.data.value !== value.data.value) {
      this.error = "Two deformation fields are named " + value.name + ". Give each field its own name."
    }
    this.resources.set(key, value)
    return value.name
  }
  paint(value: unknown) {
    const paint = fieldsOf(value)
    if (!("texture" in paint || "normalMap" in paint)) return paint
    return {
      ...paint,
      ...("texture" in paint ? { texture: this.ref(paint.texture, "texture") } : {}),
      ...("normalMap" in paint ? { normalMap: this.ref(paint.normalMap, "normalMap") } : {}),
    }
  }
}
const selectedModel = (model: Readonly<Record<string, unknown>>, refs: References) => ({
  mesh: refs.ref(model["mesh"], "mesh"),
  ...("animation" in model ? { animation: model["animation"] } : {}),
  ...("nodes" in model ? { nodes: model["nodes"] } : {}),
})
const spatialParts = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<Renderer.ServerNode>,
  parent: string,
  placements: ReadonlyArray<SpatialGroup>,
  lights: Array<Light>,
  importedLights: Array<unknown>,
  refs: References,
): Effect.fn.Return<Array<SpatialPart>, SceneTreeError> {
  const things: Array<SpatialPart> = []
  for (const [node, at] of visible(nodes, parent)) {
    if (node._tag !== "Element") return yield* treeError("A Space group takes meshes, lights and groups", at)
    const here = drawnIn(node, at)
    const invalid = (e: Schema.SchemaError) => treeError(`${node.tag}: ${e.message}`, Host.ownerOf(node) ?? here)
    if (
      node.tag !== "space-group" &&
      node.tag !== "instances" &&
      node.tag !== "space-text" &&
      node.children.length > 0
    ) {
      return yield* treeError("Only a Space group or instances element can have parts", here)
    }
    const props = node.props
    switch (node.tag) {
      case "instances":
      case "space-group": {
        const placement = yield* decodePlacement(props).pipe(Effect.mapError(invalid))
        const templates = node.tag === "instances" ? yield* templatesOf(node, here) : undefined
        if (templates !== undefined) {
          const rows = yield* decodeNamed(props["placements"]).pipe(Effect.mapError(invalid))
          const valid = Copies.check(
            rows,
            templates.map((t) => t.name),
          )
          if (valid !== true) return yield* treeError(valid, here)
          const byName = new Map<string, Array<Space.Instance<string>>>()
          for (const row of rows) {
            const bucket = byName.get(row.variant)
            if (bucket === undefined) byName.set(row.variant, [row])
            else bucket.push(row)
          }
          const variants = []
          for (const { name, children, at } of templates) {
            const group = { ...placement, placements: byName.get(name) ?? [] }
            variants.push({
              name,
              things: yield* spatialParts(children, at, [...placements, group], lights, importedLights, refs),
            })
          }
          things.push({ ...placement, placements: rows, variants })
        } else {
          const group =
            node.tag === "instances"
              ? { ...placement, placements: yield* decodeCopies(props["placements"]).pipe(Effect.mapError(invalid)) }
              : placement
          const nested = yield* spatialParts(node.children, here, [...placements, group], lights, importedLights, refs)
          things.push({ ...group, things: nested })
        }
        break
      }
      case "space-text":
      case "space-mesh": {
        if (typeof props["deformationError"] === "string") return yield* treeError(props["deformationError"], here)
        let geometry = props["mesh"]
        if (node.tag === "space-text") {
          let text = ""
          for (const [child] of visible(node.children, here)) {
            if (child._tag !== "Text") return yield* treeError("A solid text element takes a string", here)
            text += child.text
          }
          if (text.trim().length === 0) continue
          if (typeof props["fontError"] === "string") return yield* treeError(props["fontError"], here)
          yield* resolveBindings(props["corte/bindings"], here)
          geometry = { ...fieldsOf(geometry), text }
        }
        const paint = refs.paint(props["material"])
        refs.ref(props["field"], "field")
        const values = props["materials"]
        const value = {
          ...props,
          ...(Predicate.isObject(values)
            ? { materials: Object.fromEntries(Object.entries(values).map(([key, v]) => [key, refs.paint(v)])) }
            : {}),
          mesh: refs.ref(geometry, "mesh"),
          color: "color" in paint ? paint.color : "#FFFFFF",
          ...("texture" in paint ? { texture: paint.texture } : {}),
          ...("normalMap" in paint ? { normalMap: paint.normalMap } : {}),
        }
        if (refs.error !== undefined) return yield* treeError(refs.error, here)
        // Decode the common case without suspending the tree walk for each
        // mesh. Schema still reports the full issue at the owning component.
        const mesh = meshOf(value)
        things.push(Option.isSome(mesh) ? mesh.value : yield* decodeMesh(value).pipe(Effect.mapError(invalid)))
        break
      }
      case "space-lights": {
        const model = Predicate.isObject(props["model"]) ? props["model"] : {}
        importedLights.push({
          ...selectedModel(model, refs),
          groups: [...placements, model],
          ...(props["names"] === undefined ? {} : { names: props["names"] }),
        })
        break
      }
      case "space-point":
      case "space-spot": {
        const lamp =
          node.tag === "space-point"
            ? yield* decodePoint({ ...props, kind: "point" }).pipe(Effect.mapError(invalid))
            : yield* decodeSpot({ ...props, kind: "spot" }).pipe(Effect.mapError(invalid))
        const aim = lamp.kind === "spot" ? yield* decodeAim(props["point"]).pipe(Effect.mapError(invalid)) : undefined
        // The native lights storage binding takes 64 bytes per LampUniform.
        // Check the product before expanding even the first lamp of a nested batch.
        const count = placements.reduce((n, group) => n * Spatial.visibleCopies(group), 1)
        if (count === 0) break
        if (count + lights.length > (128 * 1024 * 1024) / 64) {
          return yield* treeError("The lights exceed the GPU buffer. Reduce the number of lamp placements", here)
        }
        let coincident = false
        Spatial.eachLamp(placements, (matrix, paint) => {
          const position = Spatial.point(matrix, lamp.position)
          const adjusted = {
            ...lamp,
            position,
            color: Spatial.lampColor(lamp.color, paint.tint),
            ...(paint.opacity === 1 ? {} : { intensity: (lamp.intensity ?? 1) * paint.opacity }),
          }
          if (adjusted.kind === "point" || aim === undefined) {
            lights.push(adjusted)
            return
          }
          const target = aim.world ?? Spatial.point(matrix, aim.local)
          if (position.every((x, i) => x === target[i])) coincident = true
          lights.push({ ...adjusted, target })
        })
        if (coincident) {
          return yield* treeError("Aim the spot light at a point other than its position", here)
        }
        break
      }
      default:
        return yield* treeError(`A Space group can't contain ${node.tag}. Use a spatial part, light or group`, here)
    }
  }
  return things
})

const spatialWorld = Effect.fnUntraced(function* (node: VisibleNode, view: string, refs: References) {
  if (node._tag !== "Element" || node.tag !== "space-world") {
    return yield* treeError("h.space takes a world with a camera", view)
  }
  const lights: Array<Light> = []
  const importedLights: Array<unknown> = []
  const at = drawnIn(node, view)
  const things = yield* spatialParts(node.children, at, [], lights, importedLights, refs)
  const selected = Predicate.isObject(node.props["camera"]) ? node.props["camera"] : {}
  const model = Predicate.isObject(selected["model"]) ? selected["model"] : {}
  const camera =
    "model" in selected
      ? { ...selectedModel(model, refs), node: selected["node"], placements: selected["placements"] }
      : selected
  const environment = fieldsOf(node.props["environment"])
  const sky = "sky" in environment ? fieldsOf(environment.sky) : {}
  return {
    ...environment,
    ...("panorama" in sky ? { sky: { ...sky, panorama: refs.ref(sky.panorama, "panorama") } } : {}),
    camera,
    ...(importedLights.length ? { importedLights } : {}),
    things,
    lights,
  }
})

const spatialParams = Effect.fnUntraced(function* (node: VisibleNode, view: string, refs: References) {
  const invalid = (e: Schema.SchemaError) => treeError(e.message, drawnIn(node, view))
  if (node._tag === "Element" && node.tag === "space-samples") {
    const exposures = []
    for (const [world, at] of visible(node.children, view)) exposures.push(yield* spatialWorld(world, at, refs))
    return yield* decodeExposures({ exposures }).pipe(Effect.mapError(invalid))
  }
  // spatialParts already decoded every mesh and group placement at its
  // component, where errors can name the author. World checks the camera,
  // transformed lights and environment together, independently of the meshes.
  const input = yield* spatialWorld(node, view, refs)
  const settings = yield* decodeWorld({ ...input, things: [] }).pipe(Effect.mapError(invalid))
  return { ...settings, things: input.things }
})

export const pixelsOf = Effect.fnUntraced(function* (drawing: Drawing, node: ElementNode, view: string) {
  const bindings = node.props["corte/bindings"]
  const refs = new References()
  let shot: Space.World<string, string> | Space.Exposures<string, string> | undefined
  const inputs: Array<unknown> = []
  const names: Array<string> = []
  for (const [child, at] of visible(node.children, view)) {
    if (node.tag === "space" && shot === undefined) {
      shot = yield* spatialParams(child, at, refs)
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
  if (shot !== undefined) {
    if (refs.error !== undefined) return yield* treeError(refs.error, view)
    for (const name of refs.inputs.keys()) {
      if (!names.includes(name)) return yield* treeError(`Supply drawing "${name}" to h.space`, view)
    }
    if (refs.resources.size > 0) yield* resolveBindings(new Sources.Bindings([...refs.resources.values()]), view)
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
