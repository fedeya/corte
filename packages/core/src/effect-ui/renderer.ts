import type * as Component from "effect/ui/Component"
import * as MessageLog from "effect/ui/MessageLog"
import * as Renderer from "effect/ui/Renderer"
import type * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Ref from "effect/Ref"
import * as Scheduler from "effect/Scheduler"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import type * as Captions from "../captions.ts"
import { type Composition, type FrameIndex, make as makeComposition, type NoProps, type Spec } from "../composition.ts"
import * as Cut from "../cut.ts"
import type { View } from "../film.ts"
import { CutProvider } from "../internal/cut-provider.ts"
import type { ReadsOnly } from "../internal/reads.ts"
import * as Assets from "../render/assets.ts"
import * as Scene from "../scene.ts"
import * as Moment from "../moment.ts"
import * as Metrics from "../text/metrics.ts"
import { component as define, type Elements, name } from "./elements.ts"
import * as Host from "./host.ts"
import { type Fonts, FontsProvider, Now, type Provided, TimeAt, type Timed } from "./shared.ts"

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
 * The view drew something the scene IR has no element for, or put it in the wrong place.
 *
 * @category errors
 */
export class InvalidTreeError extends Schema.TaggedError<InvalidTreeError>("corte/VideoUI/InvalidTreeError")(
  "InvalidTreeError",
  { problem: Schema.String },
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
 * A component couldn't be drawn to the scene IR: it failed, waited on something, issued a Command,
 * or drew something the scene has no element for. `reason` says which.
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
    ]),
  },
) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

const treeError = (problem: string) => new SceneTreeError({ reason: new InvalidTreeError({ problem }) })

type VisibleNode = Exclude<Renderer.ServerNode, { readonly _tag: "Range" }>

function* visible(nodes: ReadonlyArray<Renderer.ServerNode>): IterableIterator<VisibleNode> {
  for (const node of nodes) {
    if (node._tag === "Range") yield* visible(node.children)
    else yield node
  }
}

const groupProps = ["translate", "transform", "opacity", "clip", "blur", "shadow", "blend"] as const
const colorProps = ["saturate", "brightness", "contrast", "hueRotate"] as const
const stackProps = ["direction", "gap", "align", "justify"] as const
const layerProps = ["resolution", "sampling", "filters"] as const

/** The props among `keys` that an element set, as fields of its scene node. */
const definedProps = (props: Record<string, unknown>, keys: ReadonlyArray<string>) => {
  const fields: Record<string, unknown> = {}
  for (const key of keys) if (props[key] !== undefined) fields[key] = props[key]
  return fields
}

const sceneNode = Effect.fnUntraced(function* (node: VisibleNode): Effect.fn.Return<unknown, SceneTreeError> {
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
      for (const child of visible(node.children)) {
        if (child._tag === "Element" && child.tag === "mask") {
          for (const shape of visible(child.children)) masks.push(yield* sceneNode(shape))
        } else children.push(yield* sceneNode(child))
      }
      const color = definedProps(node.props, colorProps)
      return {
        kind: "group",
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
      return { kind: node.tag, paint: node.props["paint"] }
    case "pixels": {
      const inputs: Array<unknown> = []
      for (const child of visible(node.children)) {
        if (child._tag !== "Element" || child.tag !== "texture") {
          return yield* treeError("A video pixels element can only contain textures")
        }
        const paint: unknown = child.props["paint"]
        const children: Array<unknown> = []
        for (const inner of visible(child.children)) children.push(yield* sceneNode(inner))
        inputs.push({ ...(typeof paint === "object" && paint !== null ? paint : {}), children })
      }
      return { kind: "pixels", paint: node.props["paint"], ...(inputs.length === 0 ? {} : { inputs }) }
    }
    case "texture":
      return yield* treeError("A video texture belongs directly inside a pixels element")
    case "text": {
      const runs: Array<Record<string, unknown> & { readonly text: string }> = []
      let styled = false
      for (const child of visible(node.children)) {
        if (child._tag === "Text") {
          runs.push({ text: child.text })
          continue
        }
        if (child.tag !== "tspan") return yield* treeError("A video label can only contain text and spans")
        let text = ""
        for (const inner of visible(child.children)) {
          if (inner._tag !== "Text") return yield* treeError("A video span can only contain text")
          text += inner.text
        }
        const paint: unknown = child.props["paint"]
        runs.push({ ...(typeof paint === "object" && paint !== null ? paint : {}), text })
        styled = true
      }
      const text = runs.map((run) => run.text).join("")
      const paint: unknown = node.props["paint"]
      if (styled && Predicate.hasProperty(paint, "path")) {
        return yield* treeError("A video label along a path is drawn in one style; its spans can't be")
      }
      return { kind: "text", paint, text, ...(styled ? { runs } : {}) }
    }
    default:
      return yield* treeError(`Unsupported video element: <${node.tag}>`)
  }
})

const compile = Effect.fnUntraced(function* (
  { width, height }: Scene.Viewport,
  nodes: ReadonlyArray<Renderer.ServerNode>,
) {
  const [root, ...rest] = visible(nodes)
  if (root === undefined || rest.length !== 0) {
    return yield* treeError("A video view must render exactly one root element")
  }
  const node = yield* sceneNode(root)
  // A view may draw a lone label or shape, such as a caption; a frame's root is always a group.
  const group =
    root._tag === "Element" && (root.tag === "group" || root.tag === "stack" || root.tag === "layer")
      ? node
      : { kind: "group", children: [node] }
  return yield* Scene.decode({ version: 1, width, height, root: group }).pipe(
    Effect.mapError((cause) => treeError(`The view drew an invalid scene: ${cause.message}`)),
  )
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
}

const commandName = (command: unknown) =>
  Predicate.hasProperty(command, "name") && typeof command.name === "string" ? command.name : "a Command"

const watch = (trouble: Trouble): MessageLog.MessageLog => ({
  enabled: true,
  record: (entry) => {
    if (entry._tag === "Failed") trouble.failed.push(entry)
    else if (entry._tag === "PropsChanged") trouble.changed.push(entry.path)
    else if ((entry._tag === "Mounted" || entry._tag === "Update") && entry.commands.length > 0) {
      trouble.issued.push({ path: entry.path, command: commandName(entry.commands[0]) })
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
  const trouble: Trouble = { failed: [], issued: [], changed: [] }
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
  return { scene, model: result.model }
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
  ReadsOnly<Exclude<Reads, Provided>, "a composition's component reads only Video.Time and Video.Fonts">

type Rooted<Name extends string, Props, Model, Msg, Events, R> = Component.Component<
  Name,
  Props,
  Model,
  Msg,
  Events,
  R,
  Elements
>

// The root of a frame: the component under a `Video.Time` at the frame's moment.
const timed = <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
) =>
  define({
    name: "Frame",
    props: Schema.Struct({ now: Now, props: component.props }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => TimeAt(h, { props: { now: h.props.now }, view: () => component(h, { props: h.props.props }) }),
  })

// The root of a frame VideoUI draws: the component under the frame's moment and the fonts.
const provided = <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
) =>
  define({
    name: "Frame",
    props: Schema.Struct({ now: Now, fonts: Metrics.Fonts, props: component.props }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      TimeAt(h, {
        props: { now: h.props.now },
        view: () =>
          FontsProvider(h, { props: { fonts: h.props.fonts }, view: () => component(h, { props: h.props.props }) }),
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

/**
 * What a component is drawn under when it's drawn alone, as a film draws it: the moment, and the
 * fonts and the film's cut for one that reads them. `Film.layout` lays a timeline out, and
 * `Cut.fromTiming(layout.timing, fps)` is its cut.
 *
 * @category models
 */
export interface At {
  readonly now: Now
  readonly fonts?: Fonts | undefined
  readonly cut?: Cut.Shape | undefined
}

/**
 * What an `At` gives the component drawn under it: `Video.Time`, and `Video.Fonts` and `Cut.Cut`
 * when it has them.
 *
 * @category type-level
 */
export type Supplied<A extends At> =
  | Timed
  | (A extends { readonly fonts: Fonts } ? Component.Shared<"FontsProvider"> : never)
  | (A extends { readonly cut: Cut.Shape } ? Component.Shared<"CutProvider"> : never)

/**
 * Renders a component tree once, server-side, into a scene frame. A component that reads the
 * moment, the fonts or the film's cut renders under the ones `at` gives, as a film draws it, so a
 * shot's view or a caption that reads `Cut.Cut` is checked alone. What `at` doesn't give stays in
 * the Effect's requirements, and it doesn't run.
 *
 * ```ts
 * import { Cut, Film, Video, VideoUI } from "corte"
 * import { Effect, Option } from "effect"
 *
 * const Day = Video.view({ name: "Day", view: (h) => h.group() })
 * const Night = Video.view({ name: "Night", view: (h) => h.group() })
 *
 * // Says which shot is on screen.
 * const Which = Video.view({
 *   name: "Which",
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h) => {
 *     const night = Option.exists(Cut.at(h.reads.cut, h.reads.time.at), Cut.is(Night))
 *     return h.label.geometry({ x: 0, y: 40 }).children(night ? "night" : "day")
 *   },
 * })
 *
 * // Which, a second and a half in: the cut of a film that holds Day one second and Night one more.
 * export const check = Effect.gen(function* () {
 *   const layout = yield* Film.layout(
 *     Effect.gen(function* () {
 *       yield* Film.shot(Day, Effect.sleep("1 second"))
 *       yield* Film.shot(Night, Effect.sleep("1 second"))
 *     }),
 *   )
 *   const now = Video.makeNow({ frame: 45, durationInFrames: 60, fps: 30 })
 *   const cut = Cut.fromTiming(layout.timing, 30)
 *   return yield* VideoUI.prerender(Which, {}, { width: 320, height: 80 }, { now, cut })
 * })
 * ```
 *
 * @category rendering
 */
export function prerender<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
): Effect.Effect<{ readonly scene: Scene.Frame; readonly model: Model }, SceneTreeError, R>
export function prerender<Name extends string, Props, Model, Msg, Events, R, const A extends At>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  at: A,
): Effect.Effect<{ readonly scene: Scene.Frame }, SceneTreeError, Exclude<R, Supplied<A>>>
export function prerender<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  at?: At,
): Effect.Effect<{ readonly scene: Scene.Frame; readonly model?: Model }, SceneTreeError, R> {
  if (at === undefined) return render(component, props, viewport)
  const { cut } = at
  return cut === undefined
    ? renderAt(component, props, viewport, at)
    : renderAt(cutUnder(component), { cut, props }, viewport, at)
}

// A component drawn once under a moment, and the fonts when there are some.
const renderAt = <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  { now, fonts }: At,
) =>
  fonts === undefined
    ? render(timed(component), { now, props }, viewport).pipe(Effect.map(({ scene }) => ({ scene })))
    : render(provided(component), { now, fonts, props }, viewport).pipe(Effect.map(({ scene }) => ({ scene })))

// The props of a component that takes none, as its own Schema has them.
const noProps = <Props>(component: { readonly props: Schema.Codec<Props, unknown> }): (() => Props) => {
  const props = Schema.decodeSync(component.props)({})
  return () => props
}

/**
 * Each frame of a component, with the composition's fonts, under a `Video.Time` whose moment is that
 * frame of the whole video: `propsAt` gives its props. For a composition's `prepare`, which has the
 * fonts.
 *
 * @category rendering
 */
export function frames<Name extends string, Props, Model, Msg, Events, Reads>(
  component: Framed<Name, Props, Model, Msg, Events, Reads>,
  propsAt: (frame: FrameIndex) => Props,
  video: Spec,
): Effect.Effect<(frame: FrameIndex) => Effect.Effect<Scene.Frame, SceneTreeError>, never, Assets.Assets>
// The overload checks what the component reads; past it, it reads the moment and the fonts.
export function frames<Props>(
  component: Rooted<string, Props, unknown, unknown, unknown, Provided>,
  propsAt: (frame: FrameIndex) => Props,
  video: Spec,
): Effect.Effect<(frame: FrameIndex) => Effect.Effect<Scene.Frame, SceneTreeError>, never, Assets.Assets> {
  return framesOf(component, propsAt, video)
}

const framesOf = Effect.fnUntraced(function* <Props>(
  component: Rooted<string, Props, unknown, unknown, unknown, Provided>,
  propsAt: (frame: FrameIndex) => Props,
  video: Spec,
) {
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
        props: propsAt(frame),
      },
      video,
    ).pipe(Effect.map(({ scene }) => scene))
})

type CompositionOptions<R, S> = {
  readonly video: Spec
  /** What it draws with; a source that needs a service, such as the GPU, puts it in `R`. */
  readonly assets: Assets.Options<R, S> & {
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
 *     assets: { fonts: { Inter: new URL("./Inter-SemiBold.otf", import.meta.url) } },
 *     component: Title,
 *   }),
 * )
 * ```
 *
 * @category rendering
 */
export function composition<const Name extends string, Model, Msg, Events, Reads, R = never, S = never>(
  options: CompositionOptions<R, S> & {
    readonly component: Framed<Name, Record<never, never>, Model, Msg, Events, Reads>
  },
): Composition<SceneTreeError | S, R, NoProps>
export function composition<const Name extends string, Props, Model, Msg, Events, Reads, R = never, S = never>(
  options: CompositionOptions<R, S> & {
    readonly component: Framed<Name, Props, Model, Msg, Events, Reads>
    readonly props: (frame: FrameIndex) => Props
  },
): Composition<SceneTreeError | S, R, NoProps>
// The overloads check what the component reads; past them, it reads the moment and the fonts.
export function composition<Props, R = never, S = never>({
  video,
  assets,
  component,
  props,
}: CompositionOptions<R, S> & {
  readonly component: Rooted<string, Props, unknown, unknown, unknown, Provided>
  readonly props?: (frame: FrameIndex) => Props
}): Composition<SceneTreeError | S, R, NoProps> {
  return makeComposition({ video, assets, prepare: () => framesOf(component, props ?? noProps(component), video) })
}

// What a caption reads: what a shot's view does, the film's moment, its fonts and its cut, and no key
// of its own.
type CaptionReads<S> = ReadsOnly<
  Exclude<S, Provided | Component.Shared<"CutProvider">>,
  "a caption reads only Video.Time, Video.Fonts and Cut.Cut"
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
  const trouble: Trouble = { failed: [], issued: [], changed: [] }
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
    readonly props?: Props
    readonly messages?: ReadonlyArray<Msg>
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
    return { scene, model }
  })

  return {
    /** Commits new props, messages, or both, and returns the frame they draw. */
    capture: (change: { readonly props?: Props; readonly messages?: ReadonlyArray<Msg> } = {}) =>
      mutex.withPermit(captureCommitted(change)),
  }
})

/**
 * A component mounted at a moment: each capture moves it to another moment, new props, or both.
 *
 * @category preview
 */
export interface Timeline<Props> {
  /**
   * Commits a new moment, new props, or both, and returns the frame they draw. Only the components
   * that read what changed draw again.
   */
  readonly capture: (change?: {
    readonly props?: Props
    readonly now?: Now
  }) => Effect.Effect<{ readonly scene: Scene.Frame }, SceneTreeError>
}

/**
 * Mounts a component for a live preview, for the life of the scope. `capture` sends it new props
 * or messages and returns the frame it commits. Commands fail the capture, as they fail the export.
 * A component that reads the moment, the fonts or the film's cut is mounted under the ones `at`
 * gives; each capture can move it to another moment, under the same cut. It's mounted below them,
 * so it takes no messages: a component with a Model takes the frame as a prop instead, and is
 * mounted as it is.
 *
 * @category preview
 */
export function mount<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
): Effect.Effect<
  {
    readonly capture: (change?: {
      readonly props?: Props
      readonly messages?: ReadonlyArray<Msg>
    }) => Effect.Effect<{ readonly scene: Scene.Frame; readonly model: Model }, SceneTreeError>
  },
  never,
  Scope.Scope | R
>
export function mount<Name extends string, Props, Model, Msg, Events, R, const A extends At>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  at: A,
): Effect.Effect<Timeline<Props>, never, Scope.Scope | Exclude<R, Supplied<A>>>
export function mount<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  at?: At,
): Effect.Effect<unknown, never, Scope.Scope | R> {
  if (at === undefined) return mountTree(component, props, viewport).pipe(Effect.withSpan("VideoUI.mount"))
  const { cut } = at
  if (cut === undefined) return mountAt(component, props, viewport, at).pipe(Effect.withSpan("VideoUI.mount"))
  return mountAt(cutUnder(component), { cut, props }, viewport, at).pipe(
    Effect.map((live): Timeline<Props> => ({
      capture: (change = {}) =>
        live.capture({
          ...(change.now === undefined ? {} : { now: change.now }),
          ...(change.props === undefined ? {} : { props: { cut, props: change.props } }),
        }),
    })),
    Effect.withSpan("VideoUI.mount"),
  )
}

// A component mounted under a moment, and the fonts when there are some.
const mountAt = Effect.fnUntraced(function* <Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  { now, fonts }: At,
) {
  const current = yield* Ref.make({ now, props })
  // The next moment and props, from what changed: only what a capture gives moves.
  const next = (change: { readonly props?: Props; readonly now?: Now }) =>
    Ref.updateAndGet(current, (root) => ({
      now: change.now ?? root.now,
      props: change.props === undefined ? root.props : change.props,
    }))
  if (fonts === undefined) {
    const live = yield* mountTree(timed(component), { now, props }, viewport)
    return {
      capture: (change = {}) =>
        next(change).pipe(
          Effect.flatMap((root) => live.capture({ props: root })),
          Effect.map(({ scene }) => ({ scene })),
        ),
    } satisfies Timeline<Props>
  }
  const live = yield* mountTree(provided(component), { now, fonts, props }, viewport)
  return {
    capture: (change = {}) =>
      next(change).pipe(
        Effect.flatMap((root) => live.capture({ props: { ...root, fonts } })),
        Effect.map(({ scene }) => ({ scene })),
      ),
  } satisfies Timeline<Props>
})
