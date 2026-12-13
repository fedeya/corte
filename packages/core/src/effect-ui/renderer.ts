import * as Pass from "../space/pass.ts"
import { isCall, sameProgram, mapRole } from "../space/shader.ts"
import { Resource, type Sampling, drawingName, isResource } from "../space/resources.ts"
import * as Quick from "../internal/quick.ts"
import * as Option from "effect/Option"
import * as Copies from "../scene/instances.ts"
import * as Space from "../space.ts"
import * as Spatial from "../space/math.ts"
import { name as spaceName, WorldBindings, besideTag, isDrawing, lens } from "./space.ts"
import type * as Component from "effect/ui/Component"
import * as MessageLog from "effect/ui/MessageLog"
import * as Renderer from "effect/ui/Renderer"
import type * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Record from "effect/Record"
import * as Ref from "effect/Ref"
import * as Scheduler from "effect/Scheduler"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import type * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import * as Tiles from "../scene/tiles.ts"
import * as Cut from "../cut.ts"
import { CutProvider } from "./cut-provider.ts"
import type { ReadsOnly } from "./reads.ts"
import * as Sources from "../pixels/sources.ts"
import * as Files from "../assets/files.ts"
import * as Pixels from "../pixels.ts"
import * as Assets from "../assets/assets.ts"
import * as Scene from "../scene.ts"
import * as DrawnBy from "../scene/drawn-by.ts"
import * as Decoded from "../scene/decoded.ts"
import * as Metrics from "../text/metrics.ts"
import { keptRuns } from "../text/ellipsis.ts"
import {
  component as define,
  type Drawn,
  type Elements,
  heldProp,
  isPainter,
  texturesProp,
  texturesTag,
  name,
  transitionProp,
  viewProp,
} from "./elements.ts"
import * as Host from "./host.ts"
import * as Laying from "../layout/layout.ts"
import {
  Fonts,
  FontsProvider,
  RoomsProvider,
  roomPrefix,
  Size,
  SizeProvider,
  SizeSchema,
  Time,
  TimeAt,
} from "./shared.ts"

// Why a component tree didn't become a scene frame.

/**
 * A component's `init`, `update` or `view` threw or failed. `cause` is what it threw.
 *
 * @category errors
 */
export class ComponentFailedError extends Schema.TaggedError<ComponentFailedError>(
  "corte/VideoUI/ComponentFailedError",
)("ComponentFailedError", {
  component: Schema.String,
  path: Schema.String,
  /** Where it failed: `init`, `update`, `view`, … */
  phase: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    const cause = this.cause instanceof Error ? this.cause.message : String(this.cause)
    return `${this.component} (${this.path}) failed in ${this.phase}: ${cause}`
  }
}

/**
 * Instances that waited on something a frame can't wait for, such as a Layer or a Model that can't
 * be encoded.
 *
 * @category errors
 */
export class ComponentDeferredError extends Schema.TaggedError<ComponentDeferredError>(
  "corte/VideoUI/ComponentDeferredError",
)("ComponentDeferredError", { paths: Schema.Array(Schema.String) }) {
  override get message(): string {
    return `Components did not settle in the frame: ${this.paths.join(", ")}`
  }
}

/**
 * A component issued a Command. Frames are pure functions of their props: a Command would run
 * in a live preview and not in the export, so neither accepts one.
 *
 * @category errors
 */
export class CommandIssuedError extends Schema.TaggedError<CommandIssuedError>("corte/VideoUI/CommandIssuedError")(
  "CommandIssuedError",
  { path: Schema.String, command: Schema.String },
) {
  override get message(): string {
    return `${this.path} issued the Command ${this.command}; a video frame can't run Commands, so compute it from props`
  }
}

/**
 * The view drew something the scene IR has no element for, put it in the wrong place, or drew a
 * value the scene doesn't take, such as a path with a `NaN` in it. `view` names the view that drew
 * it, by its `Video.view` name, when it's known.
 *
 * @category errors
 */
export class InvalidTreeError extends Schema.TaggedError<InvalidTreeError>("corte/VideoUI/InvalidTreeError")(
  "InvalidTreeError",
  { problem: Schema.String, view: Schema.optionalKey(Schema.String) },
) {
  override get message(): string {
    return this.problem
  }
}

/**
 * The live preview closed, or a capture didn't commit a frame.
 *
 * @category errors
 */
export class PreviewUnavailableError extends Schema.TaggedError<PreviewUnavailableError>(
  "corte/VideoUI/PreviewUnavailableError",
)("PreviewUnavailableError", { component: Schema.String, closed: Schema.Boolean }) {
  override get message(): string {
    return this.closed ? "The video preview has closed" : `${this.component} did not commit a preview frame`
  }
}

/**
 * A value `VideoUI.prerender`'s `shared` gives isn't one its key takes, such as a moment at 0 fps or
 * a cut at 29.97: each is decoded with its key's own Schema before anything is drawn. `key` is the key
 * as a view reads it, `Video.Time` or `Cut.Cut`, and `cause` the Schema's error.
 *
 * @category errors
 */
export class InvalidSharedValueError extends Schema.TaggedError<InvalidSharedValueError>(
  "corte/VideoUI/InvalidSharedValueError",
)("InvalidSharedValueError", { key: Schema.String, cause: Schema.Defect() }) {
  override get message(): string {
    const cause = this.cause instanceof Error ? this.cause.message : String(this.cause)
    return `The value given for ${this.key} isn't one it takes: ${cause}`
  }
}

/**
 * A component couldn't be drawn to the scene IR: it failed, waited on something, issued a Command,
 * drew something the scene has no element for, or was given a value its key doesn't take. `reason`
 * says which.
 *
 * @category errors
 */
export class SceneTreeError extends Schema.TaggedError<SceneTreeError>("corte/VideoUI/SceneTreeError")(
  "SceneTreeError",
  {
    reason: Schema.Union([
      ComponentFailedError,
      ComponentDeferredError,
      CommandIssuedError,
      InvalidTreeError,
      PreviewUnavailableError,
      InvalidSharedValueError,
      Pixels.SourceError,
      Assets.AssetError,
      Assets.UndeclaredAssetError,
    ]),
  },
) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

const treeError = (problem: string, view?: string) =>
  new SceneTreeError({ reason: new InvalidTreeError(view === undefined ? { problem } : { problem, view }) })

type VisibleNode = Exclude<Renderer.ServerNode, { readonly _tag: "Range" }>

// The views each scene node was drawn by, the innermost instance's path, kept to name the view that
// drew a value the scene doesn't take.
type Drawers = WeakMap<object, { readonly node: VisibleNode; readonly path: string }>

// The view instances each scene node starts: a view's root element, and the views whose ranges
// open on it.
type Starts = WeakMap<object, ReadonlyArray<DrawnBy.Instance>>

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
function* visible(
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

/** What a layer's style sets about its pixels, which its node keeps as its `layer`. */
const layerKeys = ["resolution", "antialias", "sampling", "filters"] as const

/** A layer's fields: a group's, with how its pixels are drawn apart, as its `layer`. */
const layerFields = (fields: object, composite: unknown) => {
  const entries: ReadonlyArray<readonly [string, unknown]> = Object.entries(fields)
  const ofLayer = (key: string) => layerKeys.some((name) => name === key)
  return {
    ...Object.fromEntries(entries.filter(([key]) => !ofLayer(key))),
    layer: {
      ...Object.fromEntries(entries.filter(([key, value]) => ofLayer(key) && value !== undefined)),
      ...(composite === undefined ? {} : { composite }),
    },
  }
}

// Placeholder raw groups for pre-rendered picture slots, replaced after decoding.
type PlacedSlots = Map<object, string>

// A drawn node as a scene node, remembered as drawn by the view it's in.
const sceneNode = Effect.fnUntraced(function* (
  node: VisibleNode,
  view: string,
  drawers: Drawers,
  starts: Starts,
  opening: ReadonlyArray<string>,
  placedSlots: PlacedSlots,
  slots?: Readonly<Record<string, Scene.Group>>,
  inRow: boolean = false,
): Effect.fn.Return<unknown, SceneTreeError> {
  const at = drawnIn(node, view)
  const built = yield* sceneNodeOf(node, at, drawers, starts, placedSlots, slots, inRow).pipe(
    // What's wrong where it's drawn is the innermost view's: a view inside it named it already.
    Effect.mapError((error) => {
      const { reason } = error
      if ((reason._tag !== "InvalidTreeError" && reason._tag !== "UndeclaredAssetError") || reason.view !== undefined) {
        return error
      }
      const view = viewName(drawnIn(node, Host.ownerOf(node) ?? at))
      return reason._tag === "InvalidTreeError"
        ? treeError(reason.problem, view)
        : new SceneTreeError({ reason: Files.drawnBy(reason, view) })
    }),
  )
  if (typeof built === "object" && built !== null) {
    drawers.set(built, { node, path: at })
    // Where instances start: the views whose ranges open here, and a view's root element.
    const named = node._tag === "Element" ? node.props[viewProp] : undefined
    const opened = DrawnBy.ranges(opening)
    // A view in a range of its own whose root is an element names it twice: one instance.
    const own = Predicate.isString(named) && opened.at(-1)?.view !== named ? [{ view: named }] : []
    const instances = [...opened, ...own]
    if (instances.length > 0) starts.set(built, instances)
  }
  return built
})

// The view a node is drawn by: its own, when a view returns it, or the one it's in. A view's root
// element says its name; a view instance with state is a range around it.
const drawnIn = (node: VisibleNode, view: string) => {
  const named = node._tag === "Element" ? (node.props[viewProp] ?? node.props[transitionProp]) : undefined
  return Predicate.isString(named) ? named : view
}

// The tag of the node each element that draws one shape draws.
// What sets lines of text, which text along a curve, one line, doesn't take.
const lineOnly = Object.keys(Scene.Text.fields).filter((key) => key !== "runs" && !(key in Scene.TextPath.fields))

const leafTags = {
  rect: "Rect",
  ellipse: "Ellipse",
  path: "Path",
  "linked-path": "LinkedPath",
  image: "Image",
  video: "Video",
} as const

// What an element's methods set, such as its geometry and its style: the fields of its node.
const fieldsOf = (paint: unknown): object => (typeof paint === "object" && paint !== null ? paint : {})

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

// Keep ranges inside each template so the nearest component owns its errors.
// A single template can contain multiple children. Named templates are siblings.
const templatesOf = Effect.fnUntraced(function* (node: ElementNode, view: string) {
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
type ElementNode = Extract<VisibleNode, { readonly _tag: "Element" }>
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
  readonly drawn: Array<{
    readonly node: ElementNode
    readonly use: string
    readonly name: string
    readonly sample: number
  }> = []
  /** Which sample of an exposure is being read: what a drawing shows may differ at each. */
  sample = 0
  /** Where each drawing is held: the root of the tree its surfaces were written in comes before them. */
  readonly held = new Map<unknown, readonly [ElementNode, string]>()
  readonly draw: (node: ElementNode, at: string) => Effect.Effect<Array<unknown>, SceneTreeError>
  error: string | undefined
  constructor(draw: (node: ElementNode, at: string) => Effect.Effect<Array<unknown>, SceneTreeError>) {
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
    // One drawing held by two roots shows the same at one moment, without comparing what it drew.
    const one =
      known.node === node ||
      (known.sample === refs.sample &&
        known.node.props[heldProp] === held &&
        sameValue(known.node.props["paint"], node.props["paint"]))
    if (one || sameDrawn([known.node], [node])) return known.name
  }
  const made = drawingName(refs.drawn.length, sampling)
  const texture = drawnIn(node, at)
  const { name: _, ...size }: { readonly name?: unknown } = fieldsOf(node.props["paint"])
  const children = yield* refs.draw(node, texture)
  refs.inputs.push({ ...size, name: made, children })
  refs.drawn.push({ node, use, name: made, sample: refs.sample })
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
  const passes: Array<readonly [string, unknown]> = []
  for (const key of program.inputs) {
    const value = bindings?.[key]
    if (Pass.isOutput(value)) {
      const { camera, ...rest } = value.pass
      const pass = camera === undefined ? rest : { ...rest, camera: capturedCamera(lens(camera), refs) }
      passes.push([key, { pass, channel: value.channel, ...(value.layer === undefined ? {} : { layer: value.layer }) }])
      maps.push([key, Pass.label(value)])
    } else {
      maps.push([key, yield* mapName(refs, value, mapRole(program, key), here)])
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
const selectedModel = (model: Readonly<Record<string, unknown>>, refs: References) => ({
  mesh: refs.ref(model["mesh"], "mesh"),
  ...("animation" in model ? { animation: model["animation"] } : {}),
  ...("nodes" in model ? { nodes: model["nodes"] } : {}),
})
const capturedCamera = (value: unknown, refs: References) => {
  const selected = Predicate.isObject(value) ? value : {}
  const model = Predicate.isObject(selected["model"]) ? selected["model"] : {}
  return "model" in selected
    ? { ...selectedModel(model, refs), node: selected["node"], placements: selected["placements"] }
    : selected
}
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
    if (node.tag === besideTag) {
      things.push(...(yield* spatialParts(node.children, drawnIn(node, at), placements, lights, importedLights, refs)))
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

// A world that is another view's call comes with what the parts in its slots are painted with held
// beside it, before it.
const worldOf = (node: VisibleNode, view: string, refs: References): readonly [VisibleNode, string] => {
  if (node._tag !== "Element" || node.tag !== besideTag) return [node, view]
  let world: readonly [VisibleNode, string] = [node, view]
  for (const [child, at] of visible(node.children, drawnIn(node, view))) {
    if (child._tag === "Element" && child.tag === texturesTag) refs.hold(child, at)
    else world = worldOf(child, at, refs)
  }
  return world
}
const spatialWorld = Effect.fnUntraced(function* (root: VisibleNode, from: string, refs: References) {
  const [node, view] = worldOf(root, from, refs)
  if (node._tag !== "Element" || node.tag !== "space-world") {
    return yield* treeError("h.space takes a world with a camera", view)
  }
  const lights: Array<Light> = []
  const importedLights: Array<unknown> = []
  const at = drawnIn(node, view)
  const things = yield* spatialParts(node.children, at, [], lights, importedLights, refs)
  const camera = capturedCamera(node.props["camera"], refs)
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
    for (const [world, at] of visible(node.children, view)) {
      refs.sample = exposures.length
      exposures.push(yield* spatialWorld(world, at, refs))
    }
    return yield* decodeExposures({ exposures }).pipe(Effect.mapError(invalid))
  }
  // spatialParts already decoded every mesh and group placement at its
  // component, where errors can name the author. World checks the camera,
  // transformed lights and environment together, independently of the meshes.
  const input = yield* spatialWorld(node, view, refs)
  const settings = yield* decodeWorld({ ...input, things: [] }).pipe(Effect.mapError(invalid))
  return { ...settings, things: input.things }
})

// A pattern is a mounted, fixed-size input. Take it out of the ordinary
// children (which can be text) and put its drawing into the corresponding paint.
const withTiles = Effect.fnUntraced(function* (
  node: ElementNode,
  view: string,
  drawers: Drawers,
  starts: Starts,
  placedSlots: PlacedSlots,
  slots?: Readonly<Record<string, Scene.Group>>,
): Effect.fn.Return<ElementNode, SceneTreeError> {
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
    const content: Array<unknown> = []
    for (const [inner, at, opening] of visible(input.children, view)) {
      content.push(yield* sceneNode(inner, at, drawers, starts, opening, placedSlots, slots))
    }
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

const resolveBindings = Effect.fnUntraced(function* (bindings: unknown, view: string) {
  if (Sources.isBindings(bindings)) {
    const use = yield* Sources.Using
    if (use !== undefined) {
      for (const made of bindings.values) {
        if (made === undefined) {
          return yield* treeError("Give the view a source or filter called with .with(params)", view)
        }
        yield* use(made).pipe(Effect.mapError((reason) => new SceneTreeError({ reason })))
      }
    }
  }
})

const sceneNodeOf = Effect.fnUntraced(function* (
  node: VisibleNode,
  view: string,
  drawers: Drawers,
  starts: Starts,
  placedSlots: PlacedSlots,
  slots: Readonly<Record<string, Scene.Group>> | undefined,
  inRow: boolean,
): Effect.fn.Return<unknown, SceneTreeError> {
  if (node._tag === "Text") return yield* treeError("Text belongs inside a video label")
  // Video elements draw what their methods set, such as `geometry` and `style`; HTML attributes would be lost.
  if (Object.keys(node.attrs).length > 0) {
    return yield* treeError(
      `A video ${node.tag} takes no attributes (${Object.keys(node.attrs).join(", ")}); use its methods`,
    )
  }

  const bindings = node.props["corte/bindings"]
  if (bindings !== undefined) yield* resolveBindings(bindings, view)
  if (node.props["corte/tiles"] === true) node = yield* withTiles(node, view, drawers, starts, placedSlots, slots)
  switch (node.tag) {
    case "camera":
    case "group":
    case "layer": {
      if (typeof node.props["layoutError"] === "string") return yield* treeError(node.props["layoutError"], view)
      if (typeof node.props["deformationError"] === "string") {
        return yield* treeError(node.props["deformationError"], view)
      }
      const fields = fieldsOf(node.props["paint"])
      const layout = Predicate.hasProperty(fields, "layout") ? fields.layout : undefined
      const row = Predicate.hasProperty(layout, "direction") && layout.direction === "row"
      const masks: Array<unknown> = []
      const children: Array<unknown> = []
      for (const [child, at, opening] of visible(node.children, view)) {
        if (child._tag === "Element" && child.tag === "mask") {
          for (const [shape, inMask, inside] of visible(child.children, drawnIn(child, at))) {
            masks.push(yield* sceneNode(shape, inMask, drawers, starts, inside, placedSlots, slots))
          }
        } else children.push(yield* sceneNode(child, at, drawers, starts, opening, placedSlots, slots, row))
      }
      if (node.tag === "camera") {
        const framing = node.props["framing"]
        if (typeof framing === "string") return yield* treeError(framing, view)
        if (framing === undefined) return yield* treeError("Give the camera a target with .frame(target)", view)
        // A fixed viewport clips a moving stage. A mask drawn with the subject moves with it.
        const stage = {
          _tag: "Group",
          width: "fill",
          height: "fill",
          framing,
          children,
          ...(masks.length > 0 ? { mask: masks } : {}),
        }
        return { ...fields, _tag: "Group", clip: "box", children: [stage] }
      }
      return {
        ...(node.tag === "layer" ? layerFields(fields, node.props["composite"]) : fields),
        _tag: "Group",
        children,
        ...(masks.length > 0 ? { mask: masks } : {}),
      }
    }
    case "slot": {
      const slotName = node.props["slot"]
      if (!Predicate.isString(slotName) || slots === undefined || !(slotName in slots)) {
        return yield* treeError("A transition slot can only be drawn inside a Transition.make view")
      }
      if (node.children.length !== 0) return yield* treeError("A transition slot cannot contain children")
      const placeholder = { _tag: "Group", children: [] }
      placedSlots.set(placeholder, slotName)
      return placeholder
    }
    case "tspan":
      return yield* treeError("A video span belongs directly inside a label")
    case "mask":
      return yield* treeError("A video mask belongs directly inside a group, a layer or a camera")
    case "rect":
    case "ellipse":
    case "path":
    case "linked-path":
    case "image":
    case "video":
      if (node.children.length !== 0) return yield* treeError(`A video ${node.tag} cannot contain children`)
      return {
        ...fieldsOf(node.props["paint"]),
        ...(node.tag === "linked-path" ? { commands: node.props["pathCommands"] } : {}),
        _tag: leafTags[node.tag],
      }
    case "instances": {
      const templates = yield* templatesOf(node, view)
      const inputs = []
      for (const template of templates ?? [{ name: "", children: node.children, at: view }]) {
        const children = []
        for (const [inner, at, opening] of visible(template.children, template.at)) {
          children.push(yield* sceneNode(inner, at, drawers, starts, opening, placedSlots, slots))
        }
        inputs.push({ name: template.name, children })
      }
      return { ...fieldsOf(node.props["paint"]), _tag: "Instances", placements: node.props["placements"], inputs }
    }
    case "space":
    case "pixels": {
      // A drawing a surface is painted with is a texture of this space, as one given by name.
      const refs = new References(
        Effect.fnUntraced(function* (texture: ElementNode, at: string) {
          const children: Array<unknown> = []
          for (const [inner, inTexture, opening] of visible(texture.children, at)) {
            children.push(yield* sceneNode(inner, inTexture, drawers, starts, opening, placedSlots, slots))
          }
          return children
        }),
      )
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
        const children: Array<unknown> = []
        for (const [inner, inTexture, opening] of visible(child.children, texture)) {
          children.push(yield* sceneNode(inner, inTexture, drawers, starts, opening, placedSlots, slots))
        }
        const input = { ...fieldsOf(paint), children }
        drawers.set(input, { node: child, path: texture })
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
          if (drawn !== undefined) drawers.set(fieldsOf(input), { node: drawn.node, path: view })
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
    }
    case "texture":
      return yield* treeError("A video texture belongs directly inside h.pixels or h.space")
    case "text": {
      const runs: Array<Record<string, unknown> & { readonly text: string }> = []
      let styled = false
      for (const [child, at] of visible(node.children, view)) {
        if (child._tag === "Text") {
          runs.push({ text: child.text })
          continue
        }
        if (child.tag !== "tspan") return yield* treeError("A video label can only contain text and spans")
        // A span a view returns is that view's, as an element is.
        const span = drawnIn(child, at)
        if (child.props["corte/bindings"] !== undefined) yield* resolveBindings(child.props["corte/bindings"], span)
        const part =
          child.props["corte/tiles"] === true
            ? yield* withTiles(child, span, drawers, starts, placedSlots, slots)
            : child
        let text = ""
        for (const [inner] of visible(part.children, span)) {
          if (inner._tag !== "Text") return yield* treeError("A video span can only contain text", viewName(span))
          text += inner.text
        }
        const paint: unknown = part.props["paint"]
        const run = { ...fieldsOf(paint), text }
        drawers.set(run, { node: child, path: span })
        runs.push(run)
        styled = true
      }
      // A span's id names one span: a layout may cut it in runs where its faces change, but two spans
      // of one label can't share one.
      const named = runs.flatMap((run) => (typeof run["id"] === "string" ? [run["id"]] : []))
      const twice = named.find((id, index) => named.indexOf(id) !== index)
      if (twice !== undefined) {
        return yield* treeError(
          `Two spans of one label are both named ${shown(twice)}: give each its own id, so Video.ref(${shown(twice)}) knows which one it means`,
        )
      }
      const { laid, ...fields }: { readonly laid?: unknown } = fieldsOf(node.props["paint"])
      if (isLaid(laid)) {
        const set = runs.map((run) => run.text).join("")
        // A label drawn from a layout sets its layout's text: its children, if it has any, split
        // that text into spans that paint and move, as the layout decided where each letter goes.
        if (runs.length > 0 && set !== laid.text) {
          return yield* treeError(
            `A label drawn from Text.layout holds its layout's text, ${shown(laid.text)}, but its children say ${shown(set)}: split the layout's text into its spans, or leave the label's children out`,
          )
        }
        const moved = runs.flatMap((run) => Object.keys(run).filter((key) => key !== "text" && !spanPaint.has(key)))
        if (moved.length > 0) {
          return yield* treeError(
            `A label drawn from Text.layout takes its faces and sizes from its layout, so its spans can't set ${[...new Set(moved)].join(" or ")}: give them to Text.layout`,
          )
        }
        // A span ends where the layout's letters do: cutting a glyph the shaper drew from two letters,
        // as "ffi", would shape them apart, and draw other glyphs than the layout's.
        let edge = 0
        for (const run of runs.slice(0, -1)) {
          edge += run.text.length
          const cut = laid.joined?.find(([start, end]) => start < edge && edge < end)
          if (cut !== undefined) {
            return yield* treeError(
              `A span of a label drawn from Text.layout cuts ${shown(laid.text.slice(cut[0], cut[1]))}, which the layout draws as one glyph: end the span before or after it`,
            )
          }
        }
        const split = splitRuns(laid.runs ?? [{ text: laid.text }], runs.length > 0 ? runs : [{ text: laid.text }])
        if (laid.cut !== undefined) {
          // Cut where the layout cut it, its "…" in the style of the letter before.
          return laidLabel(inRow, fields, `${laid.text.slice(0, laid.cut)}…`, keptRuns(split, laid.cut))
        }
        return laidLabel(inRow, fields, laid.text, laid.runs !== undefined || styled ? split : undefined)
      }
      const text = runs.map((run) => run.text).join("")
      if (Predicate.hasProperty(fields, "path") && fields.path !== undefined) {
        if (styled) return yield* treeError("A video label along a path is drawn in one style; its spans can't be")
        const lined = Object.entries(fields).flatMap(([key, value]) =>
          value !== undefined && lineOnly.includes(key) ? [key] : [],
        )
        if (lined.length > 0) {
          return yield* treeError(
            `A video label along a path is one line along its curve, so ${lined.join(" and ")} has no say on it: remove ${lined.length === 1 ? "it" : "them"}`,
          )
        }
        return { ...fields, _tag: "TextPath", text }
      }
      // When every span chooses its own face there is no unstyled text to
      // require the film’s default. Use the first run for the line metrics.
      const base = runs.every((run) => typeof run["family"] === "string") ? runs[0]?.["family"] : undefined
      return {
        ...(base === undefined ? {} : { family: base }),
        ...fields,
        _tag: "Text",
        text,
        ...(styled ? { runs } : {}),
      }
    }
    default:
      // A spatial part reaches a video drawing through a slot the caller filled with the wrong kind.
      return yield* treeError(
        node.tag.startsWith("space-")
          ? `A video drawing can't contain the 3D part ${node.tag}. Draw 3D parts in a world with h.space. A slot sized with Video.texture takes a video drawing`
          : `Unsupported video element: <${node.tag}>`,
      )
  }
})

const viewName = DrawnBy.viewName

/** What a span in a label drawn from a layout may still set: how it's painted and how it moves. */
const spanPaint = new Set(["fill", "opacity", "translate", "transform", "blur", "id"])

type TextRun = Record<string, unknown> & { readonly text: string }

// Only a row overrides a growing label's width. Give its share to a group so the paragraph
// keeps its lines. A column shares height and needs the paragraph's own width to align it.
const laidLabel = (inRow: boolean, fields: object, text: string, runs: ReadonlyArray<TextRun> | undefined) => {
  const label = { _tag: "Text", text, ...(runs === undefined ? {} : { runs }) }
  if (!inRow || !Predicate.hasProperty(fields, "grow") || fields.grow === undefined) return { ...fields, ...label }
  const entries: ReadonlyArray<readonly [string, unknown]> = Object.entries(fields)
  const paragraph = (key: string) => key === "width" || Object.hasOwn(Scene.TextStyle.fields, key)
  return {
    ...Object.fromEntries(entries.filter(([key]) => !paragraph(key))),
    _tag: "Group",
    children: [{ ...Object.fromEntries(entries.filter(([key]) => paragraph(key))), ...label }],
  }
}

/**
 * What a label drawn from `Text.layout` keeps of its layout: its text, its faces and sizes, and the
 * stretches of its text the shaper drew as one glyph.
 */
const isLaid = (
  value: unknown,
): value is {
  readonly text: string
  readonly runs?: ReadonlyArray<TextRun>
  readonly joined?: ReadonlyArray<readonly [number, number]>
  readonly cut?: number
} => Predicate.hasProperty(value, "text") && typeof value.text === "string"

/**
 * One text split two ways at once, into runs with both one's fields and the other's: a layout's
 * faces and sizes, and a label's spans that paint and move.
 */
const splitRuns = (faces: ReadonlyArray<TextRun>, paints: ReadonlyArray<TextRun>): Array<TextRun> => {
  const ends = (runs: ReadonlyArray<TextRun>) => {
    let at = 0
    return runs.map((run) => (at += run.text.length))
  }
  const cuts = [...new Set([...ends(faces), ...ends(paints)])].sort((a, b) => a - b)
  const text = faces.map((run) => run.text).join("")
  const owner = (runs: ReadonlyArray<TextRun>, at: number) => {
    let end = 0
    for (const run of runs) {
      end += run.text.length
      if (at < end) return run
    }
    return runs.at(-1)
  }
  let start = 0
  return cuts.flatMap((end) => {
    const from = start
    start = end
    if (end <= from) return []
    const { text: _face, ...face } = owner(faces, from) ?? { text: "" }
    const { text: _paint, ...paint } = owner(paints, from) ?? { text: "" }
    return [{ ...face, ...paint, text: text.slice(from, end) }]
  })
}

// A value as an error shows it: text quoted and cut short, a number as it is.
const shown = (value: unknown) => {
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (typeof value !== "string") return undefined
  return JSON.stringify(value.length > 60 ? `${value.slice(0, 57)}…` : value)
}

// A scene the views drew that doesn't decode: what's wrong, the value, the view that drew it, and where.
const invalidScene = (scene: unknown, error: Schema.SchemaError, drawers: Drawers) => {
  const [issue] = SchemaIssue.makeFormatterStandardSchemaV1()(error.issue).issues
  if (issue === undefined) return treeError(`A view drew an invalid scene: ${error.message}`)
  const path = (issue.path ?? []).map((segment) => (typeof segment === "object" ? segment.key : segment))
  let at: unknown = scene
  let drawer: { readonly node: VisibleNode; readonly path: string } | undefined
  for (const key of path) {
    if (typeof at === "object" && at !== null) drawer = drawers.get(at) ?? drawer
    at = Predicate.hasProperty(at, key) ? at[key] : undefined
  }
  const value = shown(at)
  const got = value === undefined || issue.message.includes(", got ") ? "" : `, got ${value}`
  const where = path.map((key) => (typeof key === "number" ? `[${key}]` : `[${JSON.stringify(String(key))}]`))
  const name =
    drawer === undefined ? undefined : viewName(drawnIn(drawer.node, Host.ownerOf(drawer.node) ?? drawer.path))
  return treeError(
    `${name === undefined ? "A view" : `The view "${name}"`} drew an invalid scene: ${issue.message}${got}\n  at ${where.join("")}`,
    name,
  )
}

const substituteTiles = <N extends Scene.Node>(
  raw: unknown,
  decoded: N,
  placed: PlacedSlots,
  slots: Readonly<Record<string, Scene.Group>>,
): N => {
  const tiles = Tiles.of(decoded)
  if (tiles.length === 0) return decoded
  const originals = Tiles.originals(raw)
  const content = tiles.map((tile, i) =>
    tile.children.map((child, j) => substituteNode(originals[i]?.[j], child, placed, slots)),
  )
  return DrawnBy.carry(decoded, Tiles.replace(decoded, content))
}

const substituteGroup = (
  raw: unknown,
  decoded: Scene.Group,
  placed: PlacedSlots,
  slots: Readonly<Record<string, Scene.Group>>,
): Scene.Group => {
  const slot = Predicate.isObject(raw) ? placed.get(raw) : undefined
  if (slot !== undefined) {
    const replacement = slots[slot]
    if (replacement !== undefined) return DrawnBy.carry(decoded, replacement)
  }
  const rawChildren = Predicate.hasProperty(raw, "children") && Array.isArray(raw.children) ? raw.children : undefined
  const rawMask = Predicate.hasProperty(raw, "mask") && Array.isArray(raw.mask) ? raw.mask : undefined
  const children =
    rawChildren === undefined
      ? decoded.children
      : decoded.children.map((child, index) => substituteNode(rawChildren[index], child, placed, slots))
  const mask =
    decoded.mask === undefined || rawMask === undefined
      ? decoded.mask
      : decoded.mask.map((child, index) => substituteNode(rawMask[index], child, placed, slots))
  return DrawnBy.carry(decoded, {
    ...substituteTiles(raw, decoded, placed, slots),
    children,
    ...(mask === undefined ? {} : { mask }),
  })
}

const substituteNode = (
  raw: unknown,
  decoded: Scene.Node,
  placed: PlacedSlots,
  slots: Readonly<Record<string, Scene.Group>>,
): Scene.Node => {
  if (decoded._tag === "Group") return substituteGroup(raw, decoded, placed, slots)
  if (
    (decoded._tag === "Pixels" || decoded._tag === "Instances") &&
    decoded.inputs !== undefined &&
    Predicate.hasProperty(raw, "inputs") &&
    Array.isArray(raw.inputs)
  ) {
    const rawInputs: ReadonlyArray<unknown> = raw.inputs
    const replace = (input: DrawnBy.DrawingInput, index: number) => {
      const rawInput = rawInputs[index]
      const rawChildren =
        Predicate.hasProperty(rawInput, "children") && Array.isArray(rawInput.children) ? rawInput.children : undefined
      if (rawChildren === undefined) return input
      return {
        ...input,
        children: input.children.map((child, childIndex) =>
          substituteNode(rawChildren[childIndex], child, placed, slots),
        ),
      }
    }
    return DrawnBy.withInputs(decoded, decoded.inputs.map(replace))
  }
  return substituteTiles(raw, decoded, placed, slots)
}

const compile = Effect.fnUntraced(function* (
  { width, height }: Scene.Viewport,
  nodes: ReadonlyArray<Renderer.ServerNode>,
  slots?: Readonly<Record<string, Scene.Group>>,
) {
  const [first, ...rest] = visible(nodes, "")
  if (first === undefined || rest.length !== 0) {
    return yield* treeError("A video view must render exactly one root element")
  }
  const [root, view, opening] = first
  const drawers: Drawers = new WeakMap()
  const starts: Starts = new WeakMap()
  const placedSlots: PlacedSlots = new Map()
  const node = yield* sceneNode(root, view, drawers, starts, opening, placedSlots, slots)
  // A view may draw a lone label or shape, such as a caption; a frame's root is always a group.
  const group =
    root._tag === "Element" &&
    (root.tag === "group" || root.tag === "camera" || root.tag === "layer" || root.tag === "slot")
      ? node
      : { _tag: "Group", children: [node] }
  const scene = { version: 4, width, height, root: group }
  const decoded = yield* Scene.decode(scene).pipe(Effect.mapError((cause) => invalidScene(scene, cause, drawers)))
  // What drew each node, kept by the decoded node, for `corte frame` to say where each view landed.
  let usesAnchors = false
  DrawnBy.remember(group, decoded.root, (raw) => {
    if (!Predicate.isObject(raw)) return undefined
    usesAnchors ||=
      "id" in raw ||
      "framing" in raw ||
      ("_tag" in raw && raw._tag === "LinkedPath") ||
      ("at" in raw && Predicate.hasProperty(raw.at, "_tag") && raw.at._tag === "AnchorRef")
    return starts.get(raw)
  })
  const rootDrawer =
    (Predicate.isObject(group) ? drawers.get(group) : undefined) ??
    (Predicate.isObject(node) ? drawers.get(node) : undefined)
  if (rootDrawer !== undefined) {
    const owner = viewName(rootDrawer.path)
    if (owner.length > 0) DrawnBy.setOwner(decoded.root, owner)
  }
  const scoped = (root: Scene.Group) => (usesAnchors ? DrawnBy.carry(root, { ...root, anchorScope: "isolated" }) : root)
  if (slots === undefined || placedSlots.size === 0) {
    return usesAnchors ? Decoded.mark(Scene.Frame({ width, height, root: scoped(decoded.root) })) : decoded
  }
  return Scene.Frame({ width, height, root: scoped(substituteGroup(group, decoded.root, placedSlots, slots)) })
})

const options = { budget: 0, elements: [name, spaceName] } as const

// What the message log says went wrong in a render: an instance that failed, and the Commands
// instances issued from `init` or `update`, which a frame must not run.
interface Trouble {
  readonly failed: Array<MessageLog.Failed>
  readonly issued: Array<{ readonly path: string; readonly command: string }>
  /** Instances whose props changed: equal props change nothing, so they draw nothing new. */
  readonly changed: Array<string>
  /** Each instance's Model as it last mounted or updated, by path. */
  readonly models: Map<string, unknown>
  /** Each instance's number in the log, by path, to send it messages. */
  readonly instances: Map<string, number>
}

const commandName = (command: unknown) =>
  Predicate.hasProperty(command, "name") && typeof command.name === "string" ? command.name : "a Command"

const watch = (trouble: Trouble): MessageLog.MessageLog => ({
  enabled: true,
  record: (entry) => {
    if (entry._tag === "Failed") trouble.failed.push(entry)
    else if (entry._tag === "PropsChanged") trouble.changed.push(entry.path)
    else if (entry._tag === "Mounted" || entry._tag === "Update") {
      trouble.models.set(entry.path, entry.model)
      trouble.instances.set(entry.path, entry.instance)
      if (entry.commands.length > 0) {
        trouble.issued.push({ path: entry.path, command: commandName(entry.commands[0]) })
      }
    }
  },
})

// What the component threw or failed with, rather than the Cause around it.
const squash = (cause: Cause.Cause<unknown>): unknown => {
  for (const reason of cause.reasons) {
    if (reason._tag === "Fail") return reason.error
    if (reason._tag === "Die") return reason.defect
  }
  return cause
}

const failure = (failed: MessageLog.Failed) =>
  new SceneTreeError({
    reason: new ComponentFailedError({
      component: failed.component.definition.name,
      path: failed.path,
      phase: failed.in,
      cause: squash(failed.cause),
    }),
  })

// Every tree is drawn under the rooms its layout gave its `Video.room`s. The owner sits above the
// root, so a path is the root's own once the owner's part of it is taken off.
const roomsOwner = "/Rooms/RoomsProvider[]"
const underRooms = <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
) =>
  define({
    name: "Rooms",
    props: Schema.Struct({ rooms: Schema.Record(Schema.String, SizeSchema), props: component.props }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      RoomsProvider(h, { props: { rooms: h.props.rooms }, view: () => component(h, { props: h.props.props }) }),
  })

/** The fonts a frame's root carries, to lay its rooms out with: a shot's, a caption's, or given ones. */
const fontsIn = (props: unknown): Metrics.Fonts | undefined =>
  Predicate.hasProperty(props, "fonts") && Schema.is(Metrics.Fonts)(props.fonts) ? props.fonts : undefined

/**
 * The boxes `Video.room`s left in a frame, by id: each one's room is where layout put it. Every node
 * a frame holds is visited: a group's children and its mask, and what a source of pixels is given;
 * but not the pictures in `settled`, drawn already with their own rooms, as a transition's shots.
 */
const roomBoxesIn = (
  node: Scene.Node,
  found: Array<Scene.Group>,
  settled: ReadonlySet<Scene.Node> = new Set(),
): Array<Scene.Group> => {
  if (settled.has(node)) return found
  for (const tile of Tiles.of(node)) for (const child of tile.children) roomBoxesIn(child, found, settled)
  if (node._tag === "Group") {
    if (node.id?.startsWith(roomPrefix) === true) found.push(node)
    for (const child of node.children) roomBoxesIn(child, found, settled)
    for (const child of node.mask ?? []) roomBoxesIn(child, found, settled)
  }
  if (node._tag === "Pixels" || node._tag === "Instances") {
    for (const input of node.inputs ?? []) for (const child of input.children) roomBoxesIn(child, found, settled)
  }
  return found
}

/**
 * @internal The natural sizes of the pictures a frame may place, by asset id, which layout sizes them
 * by: a film gives its declared images', videos' and nests', so a `Video.room` beside a picture gets
 * the room the picture leaves it. Drawn alone, a component's pictures have none.
 */
export const PictureSizes = Context.Reference<Laying.Sizes>("corte/internal/PictureSizes", {
  defaultValue: () => new Map(),
})

/** How deep rooms may sit in rooms: each one deeper is one more layout of the frame. */
const roomDepth = 8

const tooDeep = () =>
  treeError(`Video.room is nested more than ${roomDepth} deep: draw a room's contents without a room inside`)

/**
 * Lays a frame out to learn the room each `Video.room` is offered, and gives the ones that differ
 * from what they were drawn with, `known`: none once every room is drawn with its own. A room's box
 * takes all it's offered whatever it holds, so one layout says each room as it is now.
 */
const roomsChanged = (
  scene: Scene.Frame,
  known: ReadonlyMap<string, Size>,
  fonts: Metrics.Fonts | undefined,
  sizes: Laying.Sizes,
  settled?: ReadonlySet<Scene.Node>,
): ReadonlyArray<readonly [string, Size]> => {
  const boxes = roomBoxesIn(scene.root, [], settled)
  if (boxes.length === 0) return []
  const laid = Laying.lay(scene, fonts ?? Metrics.empty(), sizes)
  return boxes.flatMap((box) => {
    if (box.id === undefined) return []
    const placed = laid.boxes.get(box)
    const room = { width: placed?.width ?? 0, height: placed?.height ?? 0 }
    const was = known.get(box.id)
    return was !== undefined && was.width === room.width && was.height === room.height ? [] : [[box.id, room] as const]
  })
}

const render = Effect.fnUntraced(function* <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  slots?: Readonly<Record<string, Scene.Group>>,
  // What its rooms are measured with: the fonts its root takes, or those given it under `Video.Fonts`.
  fonts: Metrics.Fonts | undefined = fontsIn(props),
) {
  const root = underRooms(component)
  const name = component.definition.name
  const own = `${roomsOwner}/${name}[]`
  // A path as it is with the component drawn at the root.
  const local = (path: string) =>
    path === own || path.startsWith(`${own}/`) ? `/${name}${path.slice(own.length)}` : path
  const rooms = new Map<string, Size>()
  // The pictures put in its slots were drawn with their rooms already.
  const settled = new Set<Scene.Node>(Object.values(slots ?? {}))
  for (let pass = 0; ; pass++) {
    const trouble: Trouble = { failed: [], issued: [], changed: [], models: new Map(), instances: new Map() }
    const result = yield* Renderer.prerender(
      root,
      Effect.succeed({ rooms: Object.fromEntries(rooms), props }),
      options,
    ).pipe(Effect.provideService(MessageLog.MessageLog, watch(trouble)))
    const [failed] = trouble.failed
    if (failed !== undefined) {
      const error = failure({ ...failed, path: local(failed.path) })
      const { reason } = error
      // Effect UI names paths in what it throws too: say them as the component drawn at the root.
      if (
        reason._tag === "ComponentFailedError" &&
        reason.cause instanceof Error &&
        reason.cause.message.includes(own)
      ) {
        reason.cause.message = reason.cause.message.replaceAll(own, `/${name}`)
      }
      return yield* error
    }
    const [command] = trouble.issued
    if (command !== undefined) {
      return yield* new SceneTreeError({ reason: new CommandIssuedError({ ...command, path: local(command.path) }) })
    }
    const deferred = result.state["~deferred"] ?? []
    const models = new Map([...trouble.models].map(([path, model]) => [local(path), model] as const))
    if (deferred.length > 0) {
      return yield* new SceneTreeError({ reason: new ComponentDeferredError({ paths: deferred.map(local) }) })
    }
    const model = yield* modelAt(component, models, `/${name}`)
    const scene = yield* compile(viewport, result.nodes, slots)
    // Lay the frame out to learn each room, and draw it again until every one is drawn with its own.
    const changed = roomsChanged(scene, rooms, fonts, yield* PictureSizes, settled)
    if (changed.length === 0) return { scene, model, models }
    if (pass + 1 >= roomDepth) return yield* tooDeep()
    for (const [id, room] of changed) rooms.set(id, room)
  }
})

/** @internal Renders a component tree that places pre-rendered picture slots, as `Transition.make` does. */
export const prerenderWithSlots = <Name extends string, Props, Model, Msg, Events>(
  component: Rooted<Name, Props, Model, Msg, Events, never>,
  props: Props,
  viewport: Scene.Viewport,
  slots: Readonly<Record<string, Scene.Group>>,
): Effect.Effect<Scene.Frame, SceneTreeError> =>
  render(component, props, viewport, slots).pipe(Effect.map(({ scene }) => scene))

type Rooted<Name extends string, Props, Model, Msg, Events, R> = Component.Component<
  Name,
  Props,
  Model,
  Msg,
  Events,
  R,
  Elements
>

// Shared values given by key, as Effect UI's `Steps.given` gives them: `[[Key, value], …]`.

type Keyed = Component.SharedKey<string, unknown>

// The values a component is drawn under, each under the key it's read by: `[[Video.Time, now],
// [Cut.Cut, cut]]`, as Effect UI's `Steps.given` takes them.
type Given<O extends ReadonlyArray<Component.SharedKey.Any>> = {
  readonly [K in keyof O]: readonly [key: O[K], value: Component.Shared.Value<O[K]>]
}

// Keys a value can't stand in for: an atom's, read from the atom's registry, not from an owner above;
// and one whose owner receives messages, which only that owner can take. The second is refused even
// for a component that only reads the key: its type can't say whether it sends to the owner, and one
// that does would send to nobody, so it's drawn under its owner instead.
type Givable<O extends ReadonlyArray<Component.SharedKey.Any>> = ([
  Exclude<Component.Shared.Of<O[number]>, Component.Shared.Any>,
] extends [never]
  ? unknown
  : { readonly "an atom's key reads its atom: provide the atom's registry instead of a value": never }) &
  ([Component.Shared.Receives<O[number]>] extends [never]
    ? unknown
    : {
        readonly "this key's owner receives messages, which a value can't take: draw the component under that owner": never
      })

// What a component drawn alone reads that it isn't given: shared state only, since what else it
// needs, a service, stays in the Effect's requirements, where an Effect asks for one. A list built
// before the call loses which key is which unless it's `as const`, so the hint says so.
type DrawnAlone<R, O extends ReadonlyArray<Component.SharedKey.Any>> = ReadsOnly<
  Exclude<R, Component.Shared.Of<O[number]>>,
  "it reads shared state it isn't given: give a value by its key, { shared: [[Key, value]] }, written in the call or as const"
>

// What a mounted component reads that's above it in a film or another component: nothing gives it a
// value here, so a component that reads the moment is mounted inside one that takes it as a prop.
type MountedAlone<R> = ReadsOnly<
  R,
  "mounted, it reads only what's above it: mount a view that takes what it reads as a prop and draws it under its owner, such as Video.at, or draw it once with VideoUI.prerender"
>

// A key as a view reads it, for messages: the export's name for corte's own.
const keyName = (key: Keyed) =>
  key.name === Time.name
    ? "Video.Time"
    : key.name === Fonts.name
      ? "Video.Fonts"
      : key.name === Size.name
        ? "Video.Size"
        : key.name === Cut.Cut.name
          ? "Cut.Cut"
          : key.name

// An owner of a key, for any key: what a film builds for a shot that shares a value.
const makeOwner = (key: Keyed) =>
  define({
    name: key.name,
    props: Schema.Struct({ value: Schema.Unknown }),
    model: Schema.Struct({}),
    message: Schema.Never,
    shares: { key, schema: key.sharesSchema ?? Schema.Unknown, value: ({ props }) => props.value },
  }).make({ init: () => ({}), update: {} })
const owners = new WeakMap<Keyed, ReturnType<typeof makeOwner>>()
const ownerOf = (key: Keyed) => {
  const known = owners.get(key)
  if (known !== undefined) return known
  const owner = makeOwner(key)
  owners.set(key, owner)
  return owner
}

// A component under an owner of each key, the first outermost, so a key given twice reads the
// later value, as nested owners do; and the path the component is drawn at, below them.
const under = <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  keys: ReadonlyArray<Keyed>,
) => {
  const chain = keys.map(ownerOf)
  const root = define({
    name: "Given",
    props: Schema.Struct({ values: Schema.Array(Schema.Unknown), props: component.props }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      chain.reduceRight<() => Drawn<never, unknown>>(
        (inner, Owner, index) => () => Owner(h, { props: { value: h.props.values[index] }, view: inner }),
        () => component(h, { props: h.props.props }),
      )(),
  })
  const path = `/Given${keys.map((key) => `/${key.name}[]`).join("")}/${component.definition.name}[]`
  return { root, path }
}

// A path below the owners as it is with the component drawn alone: `/Given/TimeProvider[]/Clock[]/Hand[]`
// is `/Clock/Hand[]`, in the errors a drawing fails with.
const alone =
  (path: string, name: string) =>
  (error: SceneTreeError): SceneTreeError => {
    const local = (at: string) => (at === path || at.startsWith(`${path}/`) ? `/${name}${at.slice(path.length)}` : at)
    const { reason } = error
    switch (reason._tag) {
      case "ComponentFailedError":
        return new SceneTreeError({
          reason: new ComponentFailedError({
            component: reason.component,
            path: local(reason.path),
            phase: reason.phase,
            cause: reason.cause,
          }),
        })
      case "ComponentDeferredError":
        return new SceneTreeError({ reason: new ComponentDeferredError({ paths: reason.paths.map(local) }) })
      case "CommandIssuedError":
        return new SceneTreeError({
          reason: new CommandIssuedError({ path: local(reason.path), command: reason.command }),
        })
      case "InvalidTreeError":
      case "PreviewUnavailableError":
      case "SourceError":
      case "AssetError":
      case "UndeclaredAssetError":
      case "InvalidSharedValueError":
        return error
    }
  }

// Each value decoded with its key's own Schema, before anything is drawn: a moment at 0 fps fails
// here, naming its key, not in the view that reads it.
const decodeGiven = (shared: ReadonlyArray<readonly [Keyed, unknown]>) =>
  Effect.forEach(shared, ([key, value]) =>
    key.sharesSchema === undefined
      ? Effect.succeed(value)
      : Schema.decodeUnknownEffect(Schema.toType(key.sharesSchema))(value).pipe(
          Effect.mapError(
            (cause) => new SceneTreeError({ reason: new InvalidSharedValueError({ key: keyName(key), cause }) }),
          ),
        ),
  )

// The component's Model, as the log last saw it at its path below the owners.
const modelAt = <Model>(
  component: { readonly model: Schema.Codec<Model, unknown> },
  models: ReadonlyMap<string, unknown>,
  path: string,
): Effect.Effect<Model, SceneTreeError> => {
  const model = models.get(path)
  return Schema.is(component.model)(model)
    ? Effect.succeed(model)
    : Effect.fail(new SceneTreeError({ reason: new ComponentDeferredError({ paths: [path] }) }))
}

/**
 * Renders a component tree once, server-side, into a scene frame, and returns its Model. A component
 * that reads shared state is drawn under the values `shared` gives, each under the key it's read by,
 * as Effect UI's `Steps.given` gives them: `{ shared: [[Video.Time, now], [Mood, { hue: 30 }]] }`,
 * written in the call or `as const`. The types check which keys the list declares. If the list is
 * built dynamically, it must contain the required keys at runtime. Each value is decoded with its
 * key's Schema first, and one it doesn't take fails with
 * `InvalidSharedValueError`. It's for a component on its own terms, at a moment and under values you
 * choose; a shot of a film, as the film draws it, is `Film.still`'s.
 *
 * ```ts
 * import { Video, VideoUI } from "corte-video"
 * import { Component } from "effect/ui"
 * import { Schema } from "effect"
 *
 * const Mood = Component.sharedKey({ name: "MoodProvider", schema: Schema.Struct({ hue: Schema.Finite }) })
 *
 * // Says how far in it is, and the mood above it.
 * const Sky = Video.view({
 *   name: "Sky",
 *   reads: { time: Video.Time, mood: Mood },
 *   view: (h) =>
 *     h.label.children(`${h.reads.mood.hue}° at ${h.reads.time.age} s`),
 * })
 *
 * // "30° at 0.4 s": the sky 0.4 seconds into its two, under a warm mood.
 * export const check = VideoUI.prerender(
 *   Sky,
 *   {},
 *   { width: 320, height: 80 },
 *   {
 *     shared: [
 *       [Video.Time, Video.makeNow({ age: 0.4, length: "2 seconds", fps: 30 })],
 *       [Mood, { hue: 30 }],
 *     ],
 *   },
 * )
 * ```
 *
 * @category rendering
 */
export function prerender<
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  R,
  const O extends ReadonlyArray<Component.SharedKey.Any> = [],
>(
  component: Rooted<Name, Props, Model, Msg, Events, R> & DrawnAlone<R, O>,
  props: Props,
  viewport: Scene.Viewport,
  options?: { readonly shared?: Given<O> | undefined } & Givable<O>,
): Effect.Effect<
  { readonly scene: Scene.Frame; readonly model: Model },
  SceneTreeError,
  Exclude<R, Component.Shared.Of<O[number]>>
>
// The overload checks what the component reads and what each key is given; past it, a key is any
// key, and its value is decoded with its Schema.
export function prerender<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  options: { readonly shared?: ReadonlyArray<readonly [Keyed, unknown]> | undefined } = {},
): Effect.Effect<{ readonly scene: Scene.Frame; readonly model: Model }, SceneTreeError, unknown> {
  const shared = options.shared ?? []
  if (shared.length === 0) {
    return render(component, props, viewport).pipe(Effect.map(({ scene, model }) => ({ scene, model })))
  }
  const { root, path } = under(
    component,
    shared.map(([key]) => key),
  )
  return Effect.gen(function* () {
    const values = yield* decodeGiven(shared)
    // The fonts views read under `Video.Fonts`: the last given, as the innermost owner is the last.
    const fonts = shared.filter(([key]) => key === Fonts).at(-1)?.[1]
    const { scene, models } = yield* render(
      root,
      { values, props },
      viewport,
      undefined,
      Schema.is(Metrics.Fonts)(fonts) ? fonts : undefined,
    )
    return { scene, model: yield* modelAt(component, models, path) }
  }).pipe(Effect.mapError(alone(path, component.definition.name)))
}

// Root.send and Root.setProps queue the flush as a microtask. Yield on the same queue to
// capture the completed commit, including when the update was a no-op.
const afterFlush = Effect.yieldNow.pipe(
  Effect.provideService(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
)

const mountTree = Effect.fnUntraced(function* <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
) {
  const host = Host.make()
  const mutex = yield* Semaphore.make(1)
  const trouble: Trouble = { failed: [], issued: [], changed: [], models: new Map(), instances: new Map() }
  // Mounted under the rooms its layout gives its `Video.room`s, as a frame is drawn: props reach it
  // through the owner, messages go to it straight, and paths read as its own.
  const name = component.definition.name
  const own = `${roomsOwner}/${name}[]`
  const local = (path: string) =>
    path === own || path.startsWith(`${own}/`) ? `/${name}${path.slice(own.length)}` : path
  const sizes = yield* PictureSizes
  let current = props
  const rooms = new Map<string, Size>()
  const root = yield* Renderer.mount(underRooms(component), Effect.succeed({ rooms: {}, props }), host.container, {
    head: false,
  }).pipe(Effect.provide(Renderer.layer(host.host)), Effect.provideService(MessageLog.MessageLog, watch(trouble)))
  host.trackOwners(root)
  const self = Effect.sync(() => {
    const number = trouble.instances.get(own)
    return number === undefined ? undefined : Renderer.instance(root, number)
  })

  const closed = yield* Ref.make(false)
  yield* Effect.addFinalizer(() => Ref.set(closed, true))

  // What the log saw since the last look, the mount included, as the error it fails the capture with.
  const troubled = () => {
    const [failed] = trouble.failed.splice(0)
    const [command] = trouble.issued.splice(0)
    if (failed !== undefined) return failure({ ...failed, path: local(failed.path) })
    if (command !== undefined) {
      return new SceneTreeError({ reason: new CommandIssuedError({ ...command, path: local(command.path) }) })
    }
    return undefined
  }

  const captureCommitted = Effect.fnUntraced(function* ({
    props: next,
    messages = [],
  }: {
    readonly props?: Props | undefined
    readonly messages?: ReadonlyArray<Msg> | undefined
  }) {
    if (yield* Ref.get(closed)) {
      return yield* new SceneTreeError({ reason: new PreviewUnavailableError({ component: name, closed: true }) })
    }
    const before = trouble.models.get(own)
    const revision = host.committed().revision

    if (next !== undefined) {
      current = next
      root.setProps({ rooms: Object.fromEntries(rooms), props: current })
    }
    if (messages.length > 0) {
      const target = yield* self
      if (target !== undefined) for (const message of messages) yield* target.dispatch(message)
    }
    yield* afterFlush

    const propsChanged = trouble.changed.splice(0).includes(own)
    const first = troubled()
    if (first !== undefined) return yield* first

    const committed = host.committed()
    const missedCommit = (trouble.models.get(own) !== before || propsChanged) && committed.revision === revision
    if ((yield* Ref.get(closed)) || committed.revision === 0 || missedCommit) {
      return yield* new SceneTreeError({ reason: new PreviewUnavailableError({ component: name, closed: false }) })
    }

    // Rooms are laid out again on every capture, as what's around one may have changed, and drawn
    // again only when one did: what they hold stays mounted, with its state.
    for (let pass = 0; ; pass++) {
      const scene = yield* compile(viewport, host.committed().nodes)
      const changed = roomsChanged(scene, rooms, fontsIn(current), sizes)
      if (changed.length === 0) {
        // The Model as this last commit left it: what a room's contents did as they mounted included.
        const model = trouble.models.get(own)
        if (!Schema.is(component.model)(model)) {
          return yield* new SceneTreeError({ reason: new PreviewUnavailableError({ component: name, closed: false }) })
        }
        return { scene, model }
      }
      if (pass + 1 >= roomDepth) return yield* tooDeep()
      for (const [id, room] of changed) rooms.set(id, room)
      root.setProps({ rooms: Object.fromEntries(rooms), props: current })
      yield* afterFlush
      const later = troubled()
      if (later !== undefined) return yield* later
    }
  })

  return {
    /** Commits new props, messages, or both, and returns the frame they draw. */
    capture: (
      change: { readonly props?: Props | undefined; readonly messages?: ReadonlyArray<Msg> | undefined } = {},
    ) => mutex.withPermit(captureCommitted(change)),
  }
})

/**
 * A component mounted for a live preview: each capture commits new props, messages, or both, and
 * returns the frame they draw, with the component's Model, as Effect UI's `Root` takes props and
 * messages.
 *
 * @category preview
 */
export interface Mounted<Model, Msg, Props> {
  /** Commits `change` and returns the frame it draws. Only the components that read what changed draw again. */
  readonly capture: (change?: {
    readonly props?: Props | undefined
    readonly messages?: ReadonlyArray<Msg> | undefined
  }) => Effect.Effect<{ readonly scene: Scene.Frame; readonly model: Model }, SceneTreeError>
}

/**
 * Mounts a component for a live preview, for the life of the scope: `capture` commits new props,
 * messages, or both, and returns the frame, as Effect UI's `Root` takes props and messages. Commands
 * fail the capture, as they fail the export. A mounted component reads only what's above it, so one
 * that reads shared state doesn't compile: mount a view that takes what it reads as a prop and draws
 * it under its owner, as `Video.at` owns the moment, and move it by capturing new props. To draw it
 * once under values you choose, use `VideoUI.prerender`.
 *
 * ```ts
 * import { Video, VideoUI } from "corte-video"
 * import { Effect, Schema } from "effect"
 *
 * // Reads the moment, so it isn't mounted itself.
 * const Clock = Video.view({
 *   name: "Clock",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     h.label.children(`frame ${Video.frame(h.reads.time)}`),
 * })
 *
 * // Takes the moment as a prop and draws the clock under it.
 * const LiveClock = Video.view({
 *   name: "LiveClock",
 *   props: Schema.Struct({ now: Video.Now }),
 *   view: (h) => {
 *     const { now } = h.props
 *     return Video.at(h, { key: "clock", now }, () => Clock(h, {}))
 *   },
 * })
 *
 * const at = (frame: number) => Video.makeNow({ age: frame / 30, length: "2 seconds", fps: 30 })
 *
 * // "frame 0", then "frame 12".
 * export const preview = Effect.scoped(
 *   Effect.gen(function* () {
 *     const live = yield* VideoUI.mount(LiveClock, { now: at(0) }, { width: 320, height: 80 })
 *     const first = yield* live.capture()
 *     const later = yield* live.capture({ props: { now: at(12) } })
 *     return [first.scene, later.scene]
 *   }),
 * )
 * ```
 *
 * @category preview
 */
export const mount = <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R> & MountedAlone<R>,
  props: Props,
  viewport: Scene.Viewport,
): Effect.Effect<Mounted<Model, Msg, Props>, never, Scope.Scope | R> =>
  mountTree(component, props, viewport).pipe(
    Effect.map((live): Mounted<Model, Msg, Props> => ({ capture: live.capture })),
    Effect.withSpan("VideoUI.mount"),
  )
