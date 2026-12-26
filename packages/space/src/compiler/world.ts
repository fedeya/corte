import * as M from "../engine/math.ts"
import * as V from "@corte/runtime/Vector"
import * as Groups from "../engine/groups.ts"
import * as Arr from "effect/Array"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Renderer from "effect/ui/Renderer"
import * as Space from "../world.ts"
import { placed } from "@corte/core/internal/space-engine"
import {
  type Drawing,
  type SceneTreeError,
  treeError,
  ownerOf,
  resolveBindings,
  drawnIn,
  fieldsOf,
  templatesOf,
  visible,
  type VisibleNode,
  decoder,
  decodeUnknownEffect,
  check,
} from "@corte/core/internal/view"
import type { CaptureShot } from "../engine/points.ts"
import { LAMP_BYTES } from "../internal/generated/space-native.ts"
import { inspectWorld } from "../engine/inspect.ts"
import { texturesTag } from "../drawings.ts"
import { besideTag, isLightTag, levelTag, solidTag } from "../vocabulary.ts"
import * as Detail from "../engine/detail.ts"
import { solidPart } from "./solids.ts"
import { captureCopies, captureShader, freeVolume, meshWithMaterials } from "./materials.ts"
import * as Copies from "../engine/copies.ts"
import * as Result from "effect/Result"
import { WorldResources } from "./resources.ts"

// A group's or a batch's placement, what its shiny surfaces reflect, and where its matte ones'
// light from all round comes from.
const Placement = Schema.Struct({
  ...placed,
  reflections: Schema.optionalKey(Space.SharedReflections),
  ambient: Schema.optionalKey(Space.Ambient),
})
const Aim = Schema.Union([
  Schema.Struct({ local: Space.PointLight.fields.position, world: Schema.optionalKey(Schema.Never) }),
  Schema.Struct({ world: Space.PointLight.fields.position, local: Schema.optionalKey(Schema.Never) }),
])
type Light = NonNullable<Space.World["lights"]>[number]
type SpatialPart = Space.Thing | Space.Group
const decodePlacement = decodeUnknownEffect(Placement)
const decodeCopies = decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...Space.Instance.fields, variant: Schema.optionalKey(Schema.Never) })).check(
    Groups.distinctKeys,
  ),
  { onExcessProperty: "error" },
)
const decodeNamed = decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...Space.Instance.fields, variant: Schema.NonEmptyString })).check(Groups.distinctKeys),
  { onExcessProperty: "error" },
)

const decodeHeight = decodeUnknownEffect(Schema.UndefinedOr(Space.DetailLevel.fields.pictureHeight))
// A light lights what every view sees the same way, so it can't be one view's choice.
const inLevel =
  "A light lights every view alike, and each view chooses its own level of h.detail: place the light outside h.detail, beside it in a group"
const meshOf = decoder(Space.Thing)
const decodeMesh = Schema.decodeUnknownEffect(Space.Thing)
const decodePoint = Schema.decodeUnknownEffect(Space.PointLight)
const decodeSpot = Schema.decodeUnknownEffect(Space.SpotLight)
const decodeAim = Schema.decodeUnknownEffect(Aim)
// Its own fields, checked whole once it's placed: before, its target is still an `Aim`.
const decodeRect = Schema.decodeUnknownEffect(Schema.Struct(Space.RectAreaLight.fields))
const decodeUp = Schema.decodeUnknownEffect(Schema.UndefinedOr(Space.PointLight.fields.position))
const decodeWorld = Schema.decodeUnknownEffect(Space.World)
const decodeExposures = Schema.decodeUnknownEffect(Space.Exposures)

// The world carries its lamps in world coordinates. Only walk a placement path for
// a lamp: geometry stays as one subtree with its copies all the way to the GPU adapter.
type SpatialGroup = Omit<Space.Group, "things">

// Space places each lamp where it is before the GPU draws, and the GPU alone knows where copies
// placed from columns are.
const copiedLamp =
  "A lamp among copies placed on the GPU from columns can't be placed once a copy: Space places each lamp before the GPU places the copies. Give the lamps a batch of their own with rows"

// Each shutter sample has its own lights, even when it shares textures with other samples.
interface WorldState {
  readonly refs: WorldResources
  readonly lights: Array<Light>
  readonly importedLights: Array<unknown>
  /** Inside a level of detail, which each view chooses for itself: no light can be. */
  readonly level?: boolean
}

const spatialParts = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<Renderer.ServerNode>,
  parent: string,
  placements: ReadonlyArray<SpatialGroup>,
  state: WorldState,
): Effect.fn.Return<Array<SpatialPart>, SceneTreeError> {
  const { refs, lights, importedLights } = state
  const things: Array<SpatialPart> = []
  for (const [node, at] of visible(nodes, parent)) {
    if (node._tag !== "Element") return yield* treeError("A Space group takes meshes, lights and groups", at)
    if (node.tag === texturesTag) {
      refs.hold(node, at)
      continue
    }
    const here = drawnIn(node, at)
    if (node.tag === besideTag) {
      for (const part of yield* spatialParts(node.children, here, placements, state)) things.push(part)
      continue
    }
    const invalid = (e: Schema.SchemaError) => treeError(`${node.tag}: ${e.message}`, ownerOf(node) ?? here)
    if (node.tag === "space-joint") {
      return yield* treeError(
        "Put h.joint inside the h.rigidBody it holds, and the bodies in Physics.simulate({ scene, length }); then draw Physics.at(simulation, time)",
        here,
      )
    }
    if (node.tag === "space-rigid-body") {
      return yield* treeError(
        "Prepare h.rigidBody with Physics.simulate({ scene, length }) in the timeline, then draw Physics.at(simulation, time)",
        here,
      )
    }
    if (isLightTag(node.tag)) {
      if (state.level === true) return yield* treeError(inLevel, here)
      if (placements.some((group) => group.copies !== undefined)) return yield* treeError(copiedLamp, here)
    }
    const surface = node.tag === "space-text" || node.tag === "space-mesh"
    if (
      node.tag !== "space-group" &&
      node.tag !== "instances" &&
      node.tag !== solidTag &&
      node.tag !== "space-detail" &&
      !surface &&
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
        if (node.tag === "instances" && Copies.isColumns(props["placements"])) {
          if (templates !== undefined) {
            return yield* treeError(
              "h.instances: copies given as columns copy its .children, every copy the same: give .variants rows that select each copy's variant, or make a batch of columns for each variant",
              ownerOf(node) ?? here,
            )
          }
          const checked = Copies.check(props["placements"])
          if (Result.isFailure(checked)) {
            return yield* treeError("h.instances: " + checked.failure, ownerOf(node) ?? here)
          }
          const group = { ...placement, copies: yield* captureCopies(state.refs, checked.success, here) }
          const nested = yield* spatialParts(node.children, here, [...placements, group], state)
          things.push({ ...group, things: nested })
          break
        }
        if (templates !== undefined) {
          const rows = yield* decodeNamed(props["placements"]).pipe(Effect.mapError(invalid))
          const valid = check(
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
            variants.push({ name, things: yield* spatialParts(children, at, [...placements, group], state) })
          }
          things.push({ ...placement, placements: rows, variants })
        } else {
          const group =
            node.tag === "instances"
              ? { ...placement, placements: yield* decodeCopies(props["placements"]).pipe(Effect.mapError(invalid)) }
              : placement
          const nested = yield* spatialParts(node.children, here, [...placements, group], state)
          things.push({ ...group, things: nested })
        }
        break
      }
      case solidTag:
        things.push(yield* solidPart(node, here, refs))
        break
      case "space-detail": {
        const placement = yield* decodePlacement(props).pipe(Effect.mapError(invalid))
        const levels: Array<Space.DetailLevel> = []
        for (const [level, at] of visible(node.children, here)) {
          if (level._tag !== "Element" || level.tag !== levelTag) {
            return yield* treeError("Give h.detail its versions with .levels([{ pictureHeight, children }, …])", here)
          }
          const pictureHeight = yield* decodeHeight(level.props["pictureHeight"]).pipe(Effect.mapError(invalid))
          const nested = yield* spatialParts(level.children, drawnIn(level, at), [...placements, placement], {
            ...state,
            level: true,
          })
          levels.push(pictureHeight === undefined ? { things: nested } : { pictureHeight, things: nested })
        }
        const wrong = Detail.issue(levels)
        if (wrong !== undefined) return yield* treeError(`h.detail: ${wrong}`, ownerOf(node) ?? here)
        things.push({ ...placement, levels })
        break
      }
      case "space-volume": {
        const value = yield* freeVolume(refs, props, here)
        things.push(yield* decodeMesh(value).pipe(Effect.mapError(invalid)))
        break
      }
      case "space-text":
      case "space-mesh": {
        if (typeof props["deformationError"] === "string") return yield* treeError(props["deformationError"], here)
        if (typeof props["pointsError"] === "string") {
          return yield* treeError("h.points: " + props["pointsError"], ownerOf(node) ?? here)
        }
        let geometry = props["mesh"]
        let text = ""
        for (const [child] of visible(node.children, here)) {
          if (child._tag === "Text" && node.tag === "space-text") text += child.text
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
        const value = yield* meshWithMaterials(refs, props, geometry, here)
        // Decode the common case without suspending the tree walk for each
        // mesh. Schema still reports the full issue at the owning component.
        const mesh = meshOf(value)
        things.push(Option.isSome(mesh) ? mesh.value : yield* decodeMesh(value).pipe(Effect.mapError(invalid)))
        break
      }
      case "space-lights": {
        const model = Predicate.isObject(props["model"]) ? props["model"] : {}
        importedLights.push({
          ...(yield* refs.selectedModel(model, here)),
          groups: [...placements, model],
          ...(props["names"] === undefined ? {} : { names: props["names"] }),
        })
        break
      }
      case "space-point":
      case "space-spot": {
        if ("resolution" in props || "bias" in props || "normalBias" in props) {
          return yield* treeError("Put shadow settings inside .style({ shadow: settings })", here)
        }
        const lamp =
          node.tag === "space-point"
            ? yield* decodePoint({ ...props, kind: "point" }).pipe(Effect.mapError(invalid))
            : yield* decodeSpot({ ...props, kind: "spot" }).pipe(Effect.mapError(invalid))
        const aim = lamp.kind === "spot" ? yield* decodeAim(props["point"]).pipe(Effect.mapError(invalid)) : undefined
        // Check the product before expanding even the first lamp of a nested batch.
        const count = placements.reduce((n, group) => n * Groups.visibleCopies(group), 1)
        if (count === 0) break
        if (count + lights.length > (128 * 1024 * 1024) / LAMP_BYTES) {
          return yield* treeError("The lights exceed the GPU buffer. Reduce the number of lamp placements", here)
        }
        let coincident = false
        Groups.eachLamp(placements, (matrix, paint) => {
          const position = M.point(matrix, lamp.position)
          const adjusted = {
            ...lamp,
            position,
            color: Groups.lampColor(lamp.color, paint.tint),
            ...(paint.opacity === 1 ? {} : { intensity: (lamp.intensity ?? 1) * paint.opacity }),
          }
          if (adjusted.kind === "point" || aim === undefined) {
            lights.push(adjusted)
            return
          }
          const target = aim.world ?? M.point(matrix, aim.local)
          if (position.every((x, i) => x === target[i])) coincident = true
          lights.push({ ...adjusted, target })
        })
        if (coincident) {
          return yield* treeError("Aim the spot light at a point other than its position", here)
        }
        break
      }
      case "space-rect-area": {
        if (["resolution", "bias", "normalBias"].some((key) => key in props)) {
          return yield* treeError(
            "h.rectAreaLight takes shadow: true or false. Change its width and height to change how soft its shadows are",
            here,
          )
        }
        const lamp = yield* decodeRect({ ...props, kind: "rectArea" }).pipe(Effect.mapError(invalid))
        const aim = yield* decodeAim(props["point"]).pipe(Effect.mapError(invalid))
        const given = yield* decodeUp(props["up"]).pipe(Effect.mapError(invalid))
        const count = placements.reduce((n, group) => n * Groups.visibleCopies(group), 1)
        if (count === 0) break
        if (count + lights.length > (128 * 1024 * 1024) / LAMP_BYTES) {
          return yield* treeError("The lights exceed the GPU buffer. Reduce the number of lamp placements", here)
        }
        let coincident = false
        Groups.eachLamp(placements, (matrix, paint) => {
          const position = M.point(matrix, lamp.position)
          const target = aim.world ?? M.point(matrix, aim.local)
          if (position.every((x, i) => x === target[i])) {
            coincident = true
            return
          }
          // Resolve the top in the group's axes first. Even when up and aim coincide, the
          // fallback direction turns with the group. A stretch can skew it, so square it again.
          const forward = V.subtract(target, position)
          const undo = M.inverse(matrix)
          const local = aim.local === undefined ? M.direction(undo, forward) : V.subtract(aim.local, lamp.position)
          const [, localTop] = M.facing(local, given ?? [0, 1, 0])
          const [right, top] = M.facing(forward, M.direction(matrix, localTop))
          // A group sized the same every way sizes it by that much; one stretched sizes each side
          // by how much the group stretches along it.
          const [sx, sy, sz] = M.axisScales(matrix).map(Math.abs)
          const even =
            sx !== undefined &&
            sy !== undefined &&
            sz !== undefined &&
            Math.abs(sx - sy) <= 1e-12 * sx &&
            Math.abs(sx - sz) <= 1e-12 * sx
          const along = (side: V.Vec) => (even ? (sx ?? 1) : 1 / Math.hypot(...M.direction(undo, side)))
          const width = lamp.width * along(right)
          const height = lamp.height * along(top)
          // A group flattened to nothing has no panel left to shine.
          if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return
          lights.push({
            ...lamp,
            position,
            target,
            up: top,
            width,
            height,
            color: Groups.lampColor(lamp.color, paint.tint),
            ...(paint.opacity === 1 ? {} : { intensity: (lamp.intensity ?? 1) * paint.opacity }),
          })
        })
        if (coincident) {
          return yield* treeError("Aim the rectangle light at a point other than its middle", here)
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

// A world painted with drawings comes with them held beside it, before it.
const worldRoot = (node: VisibleNode, view: string, refs: WorldResources): readonly [VisibleNode, string] => {
  if (node._tag !== "Element" || node.tag !== besideTag) return [node, view]
  let world: readonly [VisibleNode, string] = [node, view]
  for (const [child, at] of visible(node.children, drawnIn(node, view))) {
    if (child._tag === "Element" && child.tag === texturesTag) refs.hold(child, at)
    else world = worldRoot(child, at, refs)
  }
  return world
}
const spatialWorld = Effect.fnUntraced(function* (root: VisibleNode, from: string, refs: WorldResources) {
  const [node, view] = worldRoot(root, from, refs)
  if (node._tag !== "Element" || node.tag !== "space-world") {
    return yield* treeError("h.space takes a world with a camera", view)
  }
  const lights: Array<Light> = []
  const importedLights: Array<unknown> = []
  const at = drawnIn(node, view)
  const things = yield* spatialParts(node.children, at, [], { lights, importedLights, refs })
  const camera = yield* refs.camera(node.props["camera"], at)
  const environment = fieldsOf(node.props["environment"])
  const effects = node.props["post"]
  const post = []
  if (Array.isArray(effects)) {
    for (const [i, effect] of effects.entries()) {
      post.push(yield* captureShader(refs, effect, "post", at + ".post[" + i + "]"))
    }
  }
  const sky = "sky" in environment ? fieldsOf(environment.sky) : {}
  return {
    ...environment,
    ...(post.length ? { post } : {}),
    ...("panorama" in sky ? { sky: { ...sky, panorama: yield* refs.ref(sky.panorama, "panorama", at) } } : {}),
    camera,
    ...(importedLights.length ? { importedLights } : {}),
    things,
    lights,
  }
})

const worldOf = Effect.fnUntraced(function* (node: VisibleNode, view: string, refs: WorldResources) {
  const invalid = (e: Schema.SchemaError) => treeError(e.message, drawnIn(node, view))
  if (node._tag === "Element" && node.tag === "space-samples") {
    const exposures: Array<Effect.Success<ReturnType<typeof spatialWorld>>> = []
    for (const [world, at] of visible(node.children, view)) {
      refs.beginSample()
      exposures.push(yield* spatialWorld(world, at, refs))
    }
    // As for a single sample below, spatialParts already decoded every thing where it was placed:
    // the samples are checked together without them, for what they must share, and each keeps
    // its decoded things with their inspection data.
    const settings = yield* decodeExposures({ exposures: exposures.map((world) => ({ ...world, things: [] })) }).pipe(
      Effect.mapError(invalid),
    )
    return {
      exposures: Arr.map(settings.exposures, (world, i) => ({
        ...world,
        things: exposures[i]?.things ?? world.things,
      })),
    }
  }
  // spatialParts already decoded every mesh and group placement at its
  // component, where errors can name the author. World checks the camera,
  // transformed lights and environment together, independently of the meshes.
  const input = yield* spatialWorld(node, view, refs)
  const settings = yield* decodeWorld({ ...input, things: [] }).pipe(Effect.mapError(invalid))
  return { ...settings, things: input.things }
})

// One resource collection spans all samples of this world and no other world.
export const compile = (capture: CaptureShot) =>
  Effect.fnUntraced(function* (drawing: Drawing, node: VisibleNode, at: string, view: string) {
    const resources = new WorldResources(drawing)
    const shot = yield* worldOf(node, at, resources)
    const inputs: Array<unknown> = []
    yield* resources.appendTo(inputs, view)
    return {
      params: capture(shot, resources.clouds),
      inspect: inspectWorld(
        "exposures" in shot ? shot.exposures[0] : shot,
        resources.pieces,
        resources.clouds,
        resources.blended,
        resources.fields,
      ),
      inputs,
    }
  })
