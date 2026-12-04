import type * as Component from "effect/ui/Component"
import * as MessageLog from "effect/ui/MessageLog"
import * as Renderer from "effect/ui/Renderer"
import type * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Ref from "effect/Ref"
import * as Scheduler from "effect/Scheduler"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import type * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import type * as Captions from "../captions.ts"
import { type Composition, type FrameIndex, make as makeComposition, type NoProps, Spec } from "../composition.ts"
import * as Cut from "../cut.ts"
import type { View } from "../film.ts"
import { CutProvider } from "../internal/cut-provider.ts"
import type { ReadsOnly } from "../internal/reads.ts"
import type * as Pixels from "../pixels.ts"
import * as Assets from "../render/assets.ts"
import * as Scene from "../scene.ts"
import * as Moment from "../moment.ts"
import * as Metrics from "../text/metrics.ts"
import { component as define, type Drawn, type Elements, name, viewProp } from "./elements.ts"
import * as Host from "./host.ts"
import { Fonts, FontsProvider, Now, type Provided, Size, SizeProvider, Time, TimeAt } from "./shared.ts"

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
type Drawers = WeakMap<object, string>

// Nodes as drawn, each with the path of the innermost view instance it's in: a range is one.
function* visible(
  nodes: ReadonlyArray<Renderer.ServerNode>,
  view: string,
): IterableIterator<readonly [VisibleNode, string]> {
  for (const node of nodes) {
    if (node._tag === "Range") yield* visible(node.children, node.path)
    else yield [node, view]
  }
}

const groupProps = ["translate", "transform", "opacity", "clip", "blur", "shadow", "blend"] as const
const colorProps = ["saturate", "brightness", "contrast", "hueRotate"] as const
const stackProps = ["direction", "gap", "align", "justify", "width", "height", "padding", "grow", "box"] as const
const layerProps = ["resolution", "sampling", "filters"] as const

/** The props among `keys` that an element set, as fields of its scene node. */
const definedProps = (props: Record<string, unknown>, keys: ReadonlyArray<string>) => {
  const fields: Record<string, unknown> = {}
  for (const key of keys) if (props[key] !== undefined) fields[key] = props[key]
  return fields
}

// A drawn node as a scene node, remembered as drawn by the view it's in.
const sceneNode = Effect.fnUntraced(function* (
  node: VisibleNode,
  view: string,
  drawers: Drawers,
): Effect.fn.Return<unknown, SceneTreeError> {
  const at = drawnIn(node, view)
  const built = yield* sceneNodeOf(node, at, drawers).pipe(
    // What's wrong where it's drawn is the innermost view's: a view inside it named it already.
    Effect.mapError((error) =>
      error.reason._tag === "InvalidTreeError" && error.reason.view === undefined
        ? treeError(error.reason.problem, viewName(at))
        : error,
    ),
  )
  if (typeof built === "object" && built !== null) drawers.set(built, at)
  return built
})

// The view a node is drawn by: its own, when a view returns it, or the one it's in. A view's root
// element says its name; a view instance with state is a range around it.
const drawnIn = (node: VisibleNode, view: string) => {
  const named = node._tag === "Element" ? node.props[viewProp] : undefined
  return Predicate.isString(named) ? named : view
}

// The tag of the node each element that draws one shape draws.
const leafTags = { rect: "Rect", ellipse: "Ellipse", path: "Path", image: "Image", video: "Video" } as const

// What an element's methods set, such as its geometry and its style: the fields of its node.
const fieldsOf = (paint: unknown): object => (typeof paint === "object" && paint !== null ? paint : {})

const sceneNodeOf = Effect.fnUntraced(function* (
  node: VisibleNode,
  view: string,
  drawers: Drawers,
): Effect.fn.Return<unknown, SceneTreeError> {
  if (node._tag === "Text") return yield* treeError("Text belongs inside a video label")
  // Video elements draw what their methods set, such as `geometry` and `style`; HTML attributes would be lost.
  if (Object.keys(node.attrs).length > 0) {
    return yield* treeError(
      `A video ${node.tag} takes no attributes (${Object.keys(node.attrs).join(", ")}); use its methods`,
    )
  }

  switch (node.tag) {
    case "group":
    case "stack":
    case "layer": {
      const masks: Array<unknown> = []
      const children: Array<unknown> = []
      for (const [child, at] of visible(node.children, view)) {
        if (child._tag === "Element" && child.tag === "mask") {
          for (const [shape, inMask] of visible(child.children, drawnIn(child, at))) {
            masks.push(yield* sceneNode(shape, inMask, drawers))
          }
        } else children.push(yield* sceneNode(child, at, drawers))
      }
      const color = definedProps(node.props, colorProps)
      return {
        _tag: "Group",
        children,
        ...definedProps(node.props, groupProps),
        ...(Object.keys(color).length > 0 ? { color } : {}),
        ...(masks.length > 0 ? { mask: masks } : {}),
        ...(node.tag === "stack" ? { stack: definedProps(node.props, stackProps) } : {}),
        ...(node.tag === "layer" ? { layer: definedProps(node.props, layerProps) } : {}),
      }
    }
    case "mask":
      return yield* treeError("A video mask belongs directly inside a group, a stack or a layer")
    case "rect":
    case "ellipse":
    case "path":
    case "image":
    case "video":
      if (node.children.length !== 0) return yield* treeError(`A video ${node.tag} cannot contain children`)
      return { ...fieldsOf(node.props["paint"]), _tag: leafTags[node.tag] }
    case "pixels": {
      const inputs: Array<unknown> = []
      for (const [child, at] of visible(node.children, view)) {
        if (child._tag !== "Element" || child.tag !== "texture") {
          return yield* treeError("A video pixels element can only contain textures")
        }
        const paint: unknown = child.props["paint"]
        // A texture a view returns is that view's, its own fields as well as what it holds.
        const texture = drawnIn(child, at)
        const children: Array<unknown> = []
        for (const [inner, inTexture] of visible(child.children, texture)) {
          children.push(yield* sceneNode(inner, inTexture, drawers))
        }
        const input = { ...fieldsOf(paint), children }
        drawers.set(input, texture)
        inputs.push(input)
      }
      return { ...fieldsOf(node.props["paint"]), _tag: "Pixels", ...(inputs.length === 0 ? {} : { inputs }) }
    }
    case "texture":
      return yield* treeError("A video texture belongs directly inside a pixels element")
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
        let text = ""
        for (const [inner] of visible(child.children, span)) {
          if (inner._tag !== "Text") return yield* treeError("A video span can only contain text", viewName(span))
          text += inner.text
        }
        const paint: unknown = child.props["paint"]
        const run = { ...fieldsOf(paint), text }
        drawers.set(run, span)
        runs.push(run)
        styled = true
      }
      const text = runs.map((run) => run.text).join("")
      const fields = fieldsOf(node.props["paint"])
      if (Predicate.hasProperty(fields, "path") && fields.path !== undefined) {
        if (styled) return yield* treeError("A video label along a path is drawn in one style; its spans can't be")
        return { ...fields, _tag: "TextPath", text }
      }
      return { ...fields, _tag: "Text", text, ...(styled ? { runs } : {}) }
    }
    default:
      return yield* treeError(`Unsupported video element: <${node.tag}>`)
  }
})

// A view instance's name, from its path: `/Frame/TimeProvider[]/Title[]` is "Title".
const viewName = (path: string) => {
  const last = path.split("/").at(-1) ?? ""
  const bracket = last.indexOf("[")
  return bracket === -1 ? last : last.slice(0, bracket)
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
  let view: string | undefined
  for (const key of path) {
    if (typeof at === "object" && at !== null) view = drawers.get(at) ?? view
    at = Predicate.hasProperty(at, key) ? at[key] : undefined
  }
  const value = shown(at)
  const got = value === undefined || issue.message.includes(", got ") ? "" : `, got ${value}`
  const where = path.map((key) => (typeof key === "number" ? `[${key}]` : `[${JSON.stringify(String(key))}]`))
  const name = view === undefined ? undefined : viewName(view)
  return treeError(
    `${name === undefined ? "A view" : `The view "${name}"`} drew an invalid scene: ${issue.message}${got}\n  at ${where.join("")}`,
    name,
  )
}

const compile = Effect.fnUntraced(function* (
  { width, height }: Scene.Viewport,
  nodes: ReadonlyArray<Renderer.ServerNode>,
) {
  const [first, ...rest] = visible(nodes, "")
  if (first === undefined || rest.length !== 0) {
    return yield* treeError("A video view must render exactly one root element")
  }
  const [root, view] = first
  const drawers: Drawers = new WeakMap()
  const node = yield* sceneNode(root, view, drawers)
  // A view may draw a lone label or shape, such as a caption; a frame's root is always a group.
  const group =
    root._tag === "Element" && (root.tag === "group" || root.tag === "stack" || root.tag === "layer")
      ? node
      : { _tag: "Group", children: [node] }
  const scene = { version: 2, width, height, root: group }
  return yield* Scene.decode(scene).pipe(Effect.mapError((cause) => invalidScene(scene, cause, drawers)))
})

type Members<Name extends string, Props, Model, Msg, Events, R> = Component.Members<
  Name,
  Props,
  Model,
  Msg,
  Events,
  R,
  Elements
>

const options = { budget: 0, elements: [name] } as const

// What the message log says went wrong in a render: an instance that failed, and the Commands
// instances issued from `init` or `update`, which a frame must not run.
interface Trouble {
  readonly failed: Array<MessageLog.Failed>
  readonly issued: Array<{ readonly path: string; readonly command: string }>
  /** Instances whose props changed: equal props change nothing, so they draw nothing new. */
  readonly changed: Array<string>
  /** Each instance's Model as it last mounted or updated, by path. */
  readonly models: Map<string, unknown>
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

const render = Effect.fnUntraced(function* <Name extends string, Props, Model, Msg, Events, R>(
  component: Members<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
) {
  const trouble: Trouble = { failed: [], issued: [], changed: [], models: new Map() }
  const result = yield* Renderer.prerender(component, Effect.succeed(props), options).pipe(
    Effect.provideService(MessageLog.MessageLog, watch(trouble)),
  )
  const [failed] = trouble.failed
  if (failed !== undefined) return yield* failure(failed)
  const [command] = trouble.issued
  if (command !== undefined) return yield* new SceneTreeError({ reason: new CommandIssuedError(command) })
  const deferred = result.state["~deferred"] ?? []
  if (result.model === undefined || deferred.length > 0) {
    return yield* new SceneTreeError({
      reason: new ComponentDeferredError({
        paths: deferred.length === 0 ? [`/${component.definition.name}`] : deferred,
      }),
    })
  }
  const scene = yield* compile(viewport, result.nodes)
  return { scene, model: result.model, models: trouble.models }
})

// A component `VideoUI.composition` and `VideoUI.frames` draw, which reads the moment, the fonts, one
// of them, or neither: what it reads is `Reads`, and it reads nothing else.
type Framed<Name extends string, Props, Model, Msg, Events, Reads> = Component.Component<
  Name,
  Props,
  Model,
  Msg,
  Events,
  Reads,
  Elements
> &
  ReadsOnly<
    Exclude<Reads, Provided>,
    "a composition's component reads only Video.Time, Video.Fonts and Video.Size",
    "a composition's component needs no service and no atom: draw what it needs from its props"
  >

type Rooted<Name extends string, Props, Model, Msg, Events, R> = Component.Component<
  Name,
  Props,
  Model,
  Msg,
  Events,
  R,
  Elements
>

// The root of a frame VideoUI draws: the component under the frame's moment, the fonts and its size.
const provided = <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
) =>
  define({
    name: "Frame",
    props: Schema.Struct({ now: Now, fonts: Metrics.Fonts, size: Scene.Viewport, props: component.props }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      TimeAt(h, {
        props: { now: h.props.now },
        view: () =>
          FontsProvider(h, {
            props: { fonts: h.props.fonts },
            view: () =>
              SizeProvider(h, { props: { size: h.props.size }, view: () => component(h, { props: h.props.props }) }),
          }),
      }),
  })

// A component under the film's cut, which it reads with `Cut.Cut`, as a film draws its shots and
// its captions.
const cutUnder = <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
) =>
  define({
    name: "Cut",
    props: Schema.Struct({ cut: Cut.Shape, props: component.props }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => CutProvider(h, { props: { cut: h.props.cut }, view: () => component(h, { props: h.props.props }) }),
  })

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
  Extract<Exclude<R, Component.Shared.Of<O[number]>>, Component.Shared.Any>,
  "it reads shared state it isn't given: give a value by its key, { shared: [[Key, value]] }, written in the call or as const"
>

// What a mounted component reads that's above it in a film or another component: nothing gives it a
// value here, so a component that reads the moment is mounted inside one that takes it as a prop.
type MountedAlone<R> = ReadsOnly<
  Extract<R, Component.Shared.Any>,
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
 * written in the call or `as const`. One that reads a key it isn't given doesn't compile. Each value
 * is decoded with its key's Schema first, and one it doesn't take fails with
 * `InvalidSharedValueError`. It's for a component on its own terms, at a moment and under values you
 * choose; a shot of a film, as the film draws it, is `Film.still`'s.
 *
 * ```ts
 * import { Video, VideoUI } from "corte"
 * import { Component } from "effect/ui"
 * import { Schema } from "effect"
 *
 * const Mood = Component.sharedKey({ name: "MoodProvider", schema: Schema.Struct({ hue: Schema.Finite }) })
 *
 * // Says its frame, and the mood above it.
 * const Sky = Video.view({
 *   name: "Sky",
 *   reads: { time: Video.Time, mood: Mood },
 *   view: (h) => h.label.geometry({ x: 0, y: 40 }).children(`${h.reads.mood.hue}° at ${h.reads.time.frame}`),
 * })
 *
 * // "30° at 12": the sky at its twelfth frame of sixty, under a warm mood.
 * export const check = VideoUI.prerender(Sky, {}, { width: 320, height: 80 }, {
 *   shared: [
 *     [Video.Time, Video.makeNow({ frame: 12, durationInFrames: 60, fps: 30 })],
 *     [Mood, { hue: 30 }],
 *   ],
 * })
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
    const { scene, models } = yield* render(root, { values, props }, viewport)
    return { scene, model: yield* modelAt(component, models, path) }
  }).pipe(Effect.mapError(alone(path, component.definition.name)))
}

// The props of a component that takes none, as its own Schema has them.
const noProps = <Props>(component: { readonly props: Schema.Codec<Props, unknown> }): (() => Props) => {
  const props = Schema.decodeSync(component.props)({})
  return () => props
}

/**
 * Each frame of a component, with the composition's fonts, under a `Video.Time` whose moment is that
 * frame of the whole video: `propsAt` gives its props. For a composition's `prepare`, which has the
 * fonts. `video` is the composition's, as it was written or as it was prepared: a rate that isn't
 * one, which preparing the composition fails on first, is a defect here.
 *
 * @category rendering
 */
export function frames<Name extends string, Props, Model, Msg, Events, Reads>(
  component: Framed<Name, Props, Model, Msg, Events, Reads>,
  propsAt: (frame: FrameIndex) => Props,
  video: typeof Spec.Encoded,
): Effect.Effect<(frame: FrameIndex) => Effect.Effect<Scene.Frame, SceneTreeError>, never, Assets.Assets>
// The overload checks what the component reads; past it, it reads the moment, the fonts and the size.
export function frames<Props>(
  component: Rooted<string, Props, unknown, unknown, unknown, Provided>,
  propsAt: (frame: FrameIndex) => Props,
  video: typeof Spec.Encoded,
): Effect.Effect<(frame: FrameIndex) => Effect.Effect<Scene.Frame, SceneTreeError>, never, Assets.Assets> {
  return framesOf(component, propsAt, video)
}

const framesOf = Effect.fnUntraced(function* <Props>(
  component: Rooted<string, Props, unknown, unknown, unknown, Provided>,
  propsAt: (frame: FrameIndex) => Props,
  written: typeof Spec.Encoded,
) {
  const video = yield* decodeSpec(written).pipe(Effect.orDie)
  const { fonts } = yield* Assets.Assets
  const root = provided(component)
  return (frame: FrameIndex): Effect.Effect<Scene.Frame, SceneTreeError> =>
    render(
      root,
      {
        now: {
          frame,
          durationInFrames: video.durationInFrames,
          fps: video.fps,
          at: Moment.fromFrameUnsafe(frame, video.fps),
        },
        fonts,
        size: { width: video.width, height: video.height },
        props: propsAt(frame),
      },
      video,
    ).pipe(Effect.map(({ scene }) => scene))
})

const decodeSpec = Schema.decodeUnknownEffect(Spec)

type CompositionOptions<Sources extends Pixels.Any> = {
  /** Its format and length, as numbers: `{ width: 1920, height: 1080, fps: 30, durationInFrames: 150 }`. */
  readonly video: typeof Spec.Encoded
  /** What it draws with; what a source needs to get ready, such as the GPU, the composition needs. */
  readonly assets: Assets.Options<Sources> & {
    /** A composition drawn frame by frame is silent: a film plays sound files, `Sound.play` in `Film.composition`. */
    readonly sounds?: never
  }
}

/**
 * A composition that draws one component at every frame, under its moment and the composition's
 * fonts. A component that takes props gets them from `props(frame)`; one that only reads needs none.
 * It's silent: a film with shots, voices, sounds and captions is made from its timeline instead, with
 * `Film.composition`.
 *
 * ```ts
 * import { Animation, Composition, Video, VideoUI } from "corte"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     h.label
 *       .geometry({ x: 960, y: 540 })
 *       .style({ fontSize: 96, fill: "#FFFFFF", anchor: "middle", opacity: Animation.progress(h.reads.time.frame, 0, 30) })
 *       .children("corte"),
 * })
 *
 * export default Composition.entry(
 *   VideoUI.composition({
 *     video: { width: 1920, height: 1080, fps: 30, durationInFrames: 150 },
 *     assets: {},
 *     component: Title,
 *   }),
 * )
 * ```
 *
 * @category rendering
 */
export function composition<const Name extends string, Model, Msg, Events, Reads, Sources extends Pixels.Any = never>(
  options: CompositionOptions<Sources> & {
    readonly component: Framed<Name, Record<never, never>, Model, Msg, Events, Reads>
  },
): Composition<SceneTreeError | Pixels.Error<Sources>, Pixels.Services<Sources>, NoProps>
export function composition<
  const Name extends string,
  Props,
  Model,
  Msg,
  Events,
  Reads,
  Sources extends Pixels.Any = never,
>(
  options: CompositionOptions<Sources> & {
    readonly component: Framed<Name, Props, Model, Msg, Events, Reads>
    readonly props: (frame: FrameIndex) => Props
  },
): Composition<SceneTreeError | Pixels.Error<Sources>, Pixels.Services<Sources>, NoProps>
// The overloads check what the component reads; past them, it reads the moment, the fonts and the size.
export function composition<Props, Sources extends Pixels.Any>({
  video,
  assets,
  component,
  props,
}: CompositionOptions<Sources> & {
  readonly component: Rooted<string, Props, unknown, unknown, unknown, Provided>
  readonly props?: (frame: FrameIndex) => Props
}): Composition<SceneTreeError | Pixels.Error<Sources>, Pixels.Services<Sources>, NoProps> {
  return makeComposition({ video, assets, prepare: () => framesOf(component, props ?? noProps(component), video) })
}

// What a caption reads: what a shot's view does, the film's moment, its fonts and its cut, and no key
// of its own.
type CaptionReads<S> = ReadsOnly<
  Exclude<S, Provided | Component.Shared<"CutProvider">>,
  "a caption reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut",
  "a caption needs no service and no atom: draw it from the caption and the cut"
>

/**
 * Burned-in captions drawn by a component, for `Film.composition`'s
 * `captions: { draw: VideoUI.overlay(Caption) }`. A component whose props are `{ caption }` takes the
 * caption on screen; one with props of its own maps it to them,
 * `VideoUI.overlay(Caption, (caption) => ({ caption, size: 44 }))`. Draw only the caption; the rest
 * of the frame stays transparent over the picture.
 *
 * A caption reads what a shot's view reads: the film's moment, its fonts and its cut, so one styled
 * by the shot it's over finds that shot with `Cut.at` and tells it with `Cut.is`. Its moment is the
 * film's, with `frame` counted from the film's start: `Video.since(now, shot.start)` counts the
 * frames since the cut. Over a transition, `Cut.at` gives the shot that enters from the frame its
 * cut falls on, halfway through: a caption styled by it changes there, at once.
 *
 * ```ts
 * import { Captions, Cut, Video, VideoUI } from "corte"
 * import { Option, Schema } from "effect"
 *
 * const Night = Video.view({ name: "Night", view: (h) => h.rect.geometry({ x: 0, y: 0, width: 1920, height: 1080 }) })
 *
 * // White, and gold over the night shot.
 * const Caption = Video.view({
 *   name: "Caption",
 *   props: Schema.Struct({ caption: Captions.Active }),
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h, { caption }) => {
 *     const night = Option.exists(Cut.at(h.reads.cut, h.reads.time.at), Cut.is(Night))
 *     return h.label
 *       .geometry({ x: 960, y: 1000 })
 *       .style({ fontSize: 44, fill: night ? "#FFD048" : "#FFFFFF", anchor: "middle" })
 *       .children(caption.text)
 *   },
 * })
 *
 * export const draw = VideoUI.overlay(Caption)
 * ```
 *
 * @category rendering
 */
export function overlay<const Name extends string, Model, Msg, Events, S = never>(
  component: View<Name, { readonly caption: Captions.Active }, Model, Msg, Events, S> & CaptionReads<S>,
): (caption: Captions.Active, at: Captions.CaptionFrame) => Effect.Effect<Scene.Frame, SceneTreeError>
export function overlay<const Name extends string, Props, Model, Msg, Events, S = never>(
  component: View<Name, Props, Model, Msg, Events, S> & CaptionReads<S>,
  props: (caption: Captions.Active) => Props,
): (caption: Captions.Active, at: Captions.CaptionFrame) => Effect.Effect<Scene.Frame, SceneTreeError>
// The overloads check what a caption reads; past them, it reads what a shot's view does, and a
// component that takes the caption alone gets it through its own Schema.
export function overlay<Props>(
  component: View<string, Props, unknown, unknown, unknown>,
  props?: (caption: Captions.Active) => Props,
): (caption: Captions.Active, at: Captions.CaptionFrame) => Effect.Effect<Scene.Frame, SceneTreeError> {
  const decode = Schema.decodeSync(component.props)
  const propsOf = props ?? ((caption: Captions.Active) => decode({ caption }))
  const root = provided(cutUnder(component))
  return (caption, at) =>
    render(
      root,
      {
        now: {
          frame: at.frame,
          durationInFrames: at.video.durationInFrames,
          fps: at.video.fps,
          at: Moment.fromFrameUnsafe(at.frame, at.video.fps),
        },
        fonts: at.fonts,
        size: { width: at.video.width, height: at.video.height },
        props: { cut: at.cut, props: propsOf(caption) },
      },
      at.video,
    ).pipe(Effect.map(({ scene }) => scene))
}

// Root.send and Root.setProps queue the flush as a microtask. Yield on the same queue to
// capture the completed commit, including when the update was a no-op.
const afterFlush = Effect.yieldNow.pipe(
  Effect.provideService(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
)

const mountTree = Effect.fnUntraced(function* <Name extends string, Props, Model, Msg, Events, R>(
  component: Members<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
) {
  const host = Host.make()
  const mutex = yield* Semaphore.make(1)
  const trouble: Trouble = { failed: [], issued: [], changed: [], models: new Map() }
  const root = yield* Renderer.mount(component, Effect.succeed(props), host.container, { head: false }).pipe(
    Effect.provide(Renderer.layer(host.host)),
    Effect.provideService(MessageLog.MessageLog, watch(trouble)),
  )

  const closed = yield* Ref.make(false)
  yield* Effect.addFinalizer(() => Ref.set(closed, true))

  const captureCommitted = Effect.fnUntraced(function* ({
    props: next,
    messages = [],
  }: {
    readonly props?: Props | undefined
    readonly messages?: ReadonlyArray<Msg> | undefined
  }) {
    if (yield* Ref.get(closed)) {
      return yield* new SceneTreeError({
        reason: new PreviewUnavailableError({ component: component.definition.name, closed: true }),
      })
    }
    const before = root.model()
    const revision = host.committed().revision

    if (next !== undefined) root.setProps(next)
    for (const message of messages) root.send(message)
    yield* afterFlush

    // Anything the log saw since the last capture, mount included, fails this one.
    const [failed] = trouble.failed.splice(0)
    const [command] = trouble.issued.splice(0)
    const propsChanged = trouble.changed.splice(0).includes(root.path)
    if (failed !== undefined) return yield* failure(failed)
    if (command !== undefined) return yield* new SceneTreeError({ reason: new CommandIssuedError(command) })

    const model = root.model()
    const committed = host.committed()
    const missedCommit = (model !== before || propsChanged) && committed.revision === revision
    if ((yield* Ref.get(closed)) || model === undefined || committed.revision === 0 || missedCommit) {
      return yield* new SceneTreeError({
        reason: new PreviewUnavailableError({ component: component.definition.name, closed: false }),
      })
    }

    const scene = yield* compile(viewport, committed.nodes)
    return { scene, model, models: trouble.models }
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
 * import { Video, VideoUI } from "corte"
 * import { Effect, Schema } from "effect"
 *
 * // Reads the moment, so it isn't mounted itself.
 * const Clock = Video.view({
 *   name: "Clock",
 *   reads: { time: Video.Time },
 *   view: (h) => h.label.geometry({ x: 0, y: 40 }).children(`frame ${h.reads.time.frame}`),
 * })
 *
 * // Takes the moment as a prop and draws the clock under it.
 * const LiveClock = Video.view({
 *   name: "LiveClock",
 *   props: Schema.Struct({ now: Video.Now }),
 *   view: (h, { now }) => Video.at(h, { key: "clock", now }, () => Clock(h, {})),
 * })
 *
 * const at = (frame: number) => Video.makeNow({ frame, durationInFrames: 60, fps: 30 })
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
    Effect.map((live): Mounted<Model, Msg, Props> => ({
      capture: (change) => Effect.map(live.capture(change), ({ scene, model }) => ({ scene, model })),
    })),
    Effect.withSpan("VideoUI.mount"),
  )
