import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import type * as Renderer from "effect/ui/Renderer"
import * as Quick from "../../internal/quick.ts"
import * as Sources from "../../pixels/sources.ts"
import * as DrawnBy from "../../scene/drawn-by.ts"
import * as Copies from "../../scene/instances.ts"
import * as Space from "../../space.ts"
import * as Spatial from "../../space/math.ts"
import { Resource, type Sampling, drawingName, isResource } from "../../space/resources.ts"
import { isCall, sameProgram, mapRole } from "../../space/shader.ts"
import { heldProp, texturesProp, texturesTag } from "../elements.ts"
import { SceneTreeError, treeError } from "../errors.ts"
import * as Host from "../host.ts"
import { WorldBindings, isDrawing } from "../space.ts"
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
type Role = "texture" | "normalMap"

// Whether two captured values hold the same: plain data by what it holds, anything else (a
// source, a file, a function) by being the one value. Never true of two that could draw apart.
const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, index) => sameValue(item, b[index]))
  }
  // The sources and files an element uses are held in a list of its own.
  if (Sources.isBindings(a)) return Sources.isBindings(b) && sameValue(a.values, b.values)
  if (!isPlain(a) || !isPlain(b)) return false
  const keys = Reflect.ownKeys(a)
  return (
    keys.length === Reflect.ownKeys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  )
}
const isPlain = (value: object): value is Record<PropertyKey, unknown> => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
// Two drawings mounted apart that draw the same: the same elements with the same values. Where
// each sits in the tree, its range's path, doesn't change its picture.
const sameDrawn = (a: ReadonlyArray<Renderer.ServerNode>, b: ReadonlyArray<Renderer.ServerNode>): boolean =>
  a.length === b.length &&
  a.every((node, index) => {
    const other = b[index]
    if (other === undefined || node._tag !== other._tag) return false
    if (node._tag === "Text") return other._tag === "Text" && node.text === other.text
    if (node._tag === "Range") return other._tag === "Range" && sameDrawn(node.children, other.children)
    return (
      other._tag === "Element" &&
      node.tag === other.tag &&
      sameValue(node.attrs, other.attrs) &&
      sameProps(node.props, other.props) &&
      sameDrawn(node.children, other.children)
    )
  })
// A texture keeps the drawing it was given, which is the same picture when what it drew is.
const sameProps = (a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>) => {
  const keys = Object.keys(a).filter((key) => key !== heldProp)
  return (
    keys.length === Object.keys(b).filter((key) => key !== heldProp).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  )
}

// A material can be edited repeatedly. Resolve only the values left on
// the finished element, including overrides on individual model surfaces.
class References {
  readonly resources = new Map<string, Resource>()
  /** The drawings the world's surfaces are painted with, each once, as the space's inputs. */
  readonly inputs: Array<unknown> = []
  readonly drawn: Array<{ readonly node: ElementNode; readonly use: string; readonly name: string }> = []
  /** Where each drawing is held: the root of the tree its surfaces were written in comes before them. */
  readonly held = new Map<unknown, readonly [ElementNode, string]>()
  readonly draw: Drawing["children"]
  error: string | undefined
  constructor(draw: Drawing["children"]) {
    this.draw = draw
  }
  ref(value: unknown, role: Resource["data"]["kind"]) {
    if (!isResource(value)) return value
    if (!Predicate.isObject(value.data.value)) {
      this.error =
        role === "mesh"
          ? "Give h.mesh a model from Space.file or a mesh value."
          : "Give " + role + " a picture from Assets.image, pixels made in code, or a drawing sized with Video.texture."
      return "invalid"
    }
    const key = value.data.kind + ":" + value.name
    const before = this.resources.get(key)
    if (value.data.kind === "field" && before?.data.kind === "field" && before.data.value !== value.data.value) {
      this.error = "Two deformation fields are named " + value.name + ". Give each field its own name."
    }
    if (
      before?.data.kind === "shader" &&
      value.data.kind === "shader" &&
      !sameProgram(before.data.value, value.data.value)
    ) {
      this.error = "Two shaders are named " + value.name + ". Give each program its own name."
    }
    this.resources.set(key, value)
    return value.name
  }
  hold(node: ElementNode, at: string) {
    const drawings = node.props[texturesProp]
    if (!Array.isArray(drawings)) return
    let index = 0
    for (const [texture, within] of visible(node.children, at)) {
      if (texture._tag === "Element") this.held.set(drawings[index++], [texture, within])
    }
  }
}
// The name of the input a surface's drawing becomes. A drawing used by several surfaces, the
// same value or one that draws the same, such as a slot under each sample of an exposure, is
// one input, drawn once. Colors and normals read pixels differently, so each use has its own.
const drawingOf = Effect.fnUntraced(function* (
  refs: References,
  node: ElementNode,
  at: string,
  role: Role,
  sampling: Sampling | undefined,
) {
  const use = role + ":" + (sampling ?? "smooth")
  const held = node.props[heldProp]
  for (const known of refs.drawn) {
    if (known.use !== use) continue
    const one =
      known.node === node ||
      (known.node.props[heldProp] === held && sameValue(known.node.props["paint"], node.props["paint"]))
    if (one || sameDrawn([known.node], [node])) return known.name
  }
  const made = drawingName(refs.drawn.length, sampling)
  const texture = drawnIn(node, at)
  const { name: _, ...size }: { readonly name?: unknown } = fieldsOf(node.props["paint"])
  const children = yield* refs.draw(node.children, texture)
  refs.inputs.push({ ...size, name: made, children })
  refs.drawn.push({ node, use, name: made })
  return made
})
// Regular material maps and program inputs share drawing identity, sampling and file registration.
const mapName = Effect.fnUntraced(function* (refs: References, picture: unknown, role: Role, here: string) {
  if (!isDrawing(picture)) return refs.ref(picture, role)
  const texture = refs.held.get(picture.texture)
  if (texture === undefined) return yield* treeError("A surface lost the drawing it's painted with", here)
  return yield* drawingOf(refs, texture[0], texture[1], role, picture.sampling)
})

const painted = Effect.fnUntraced(function* (refs: References, value: unknown, here: string) {
  const fields = fieldsOf(value)
  const paint = "color" in fields && fields.color === undefined ? Record.remove(fields, "color") : fields
  if (!("texture" in paint || "normalMap" in paint || "shader" in paint)) return paint
  const material = {
    ...paint,
    ...("texture" in paint ? { texture: yield* mapName(refs, paint.texture, "texture", here) } : {}),
    ...("normalMap" in paint ? { normalMap: yield* mapName(refs, paint.normalMap, "normalMap", here) } : {}),
  }
  if (!("shader" in paint) || paint.shader === null) return material
  if (!isCall(paint.shader)) return yield* treeError("Apply a shader with its .with(params) method.", here)
  const { program, bindings, maxDisplacement, params, issue } = paint.shader
  if (issue !== undefined) return yield* treeError(program.name + ": " + issue, here)
  const name = refs.ref(new Resource({ kind: "shader", value: program }), "shader")
  const maps: Array<readonly [string, unknown]> = []
  for (const key of program.inputs) {
    const role = mapRole(program, key)
    maps.push([key, yield* mapName(refs, bindings?.[key], role, here)])
  }
  return {
    ...material,
    shader: { name, params, inputs: Object.fromEntries(maps), roles: program.roles, maxDisplacement },
  }
})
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
    if (node.tag === texturesTag) {
      refs.hold(node, at)
      continue
    }
    const here = drawnIn(node, at)
    const invalid = (e: Schema.SchemaError) => treeError(`${node.tag}: ${e.message}`, Host.ownerOf(node) ?? here)
    const surface = node.tag === "space-text" || node.tag === "space-mesh"
    if (node.tag !== "space-group" && node.tag !== "instances" && !surface && node.children.length > 0) {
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
        // A surface that is its tree's root holds the drawings it's painted with.
        let text = ""
        for (const [child, at] of visible(node.children, here)) {
          if (child._tag === "Element" && child.tag === texturesTag) refs.hold(child, at)
          else if (child._tag === "Text" && node.tag === "space-text") text += child.text
          else {
            return yield* treeError(
              node.tag === "space-text"
                ? "A solid text element takes a string"
                : "Only a Space group or instances element can have parts",
              here,
            )
          }
        }
        if (node.tag === "space-text") {
          if (text.trim().length === 0) continue
          if (typeof props["fontError"] === "string") return yield* treeError(props["fontError"], here)
          yield* resolveBindings(props["corte/bindings"], here)
          geometry = { ...fieldsOf(geometry), text }
        }
        const paint = yield* painted(refs, props["material"], here)
        refs.ref(props["field"], "field")
        const values = props["materials"]
        const named: Array<readonly [string, object]> = []
        if (Predicate.isObject(values)) {
          for (const [key, v] of Object.entries(values)) {
            named.push([key, yield* painted(refs, v, here)])
          }
        }
        const value = {
          ...props,
          ...(Predicate.isObject(values) ? { materials: Object.fromEntries(named) } : {}),
          ...(props["material"] === undefined ? {} : { material: paint }),
          mesh: refs.ref(geometry, "mesh"),
          ...("color" in paint ? { color: paint.color } : {}),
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
        return yield* treeError(
          `A Space group can't contain ${node.tag}. Use a spatial part, light or group. To show a video drawing on a surface, size it with Video.texture and give it to the material`,
          here,
        )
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
  // Surface drawings use the same child traversal as explicit textures.
  const refs = new References(drawing.children)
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
    for (const [index, input] of refs.inputs.entries()) {
      const drawn = refs.drawn[index]
      if (drawn !== undefined) drawing.drawers.set(fieldsOf(input), { node: drawn.node, path: view })
      inputs.push(input)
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
