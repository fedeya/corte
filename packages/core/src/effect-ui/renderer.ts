import type * as Component from "effect/ui/Component"
import * as MessageLog from "effect/ui/MessageLog"
import * as Renderer from "effect/ui/Renderer"
import type * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Ref from "effect/Ref"
import * as Scheduler from "effect/Scheduler"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import type * as Audio from "../audio.ts"
import type * as Captions from "../captions.ts"
import {
  type Composition,
  CueSheet,
  type FrameIndex,
  make as makeComposition,
  type NoProps,
  type Spec,
} from "../composition.ts"
import * as Assets from "../render/assets.ts"
import * as Scene from "../scene.ts"
import { MissingCue, type ShotAt, type ShotFrame } from "../sequence.ts"
import type * as Speech from "../speech/speech.ts"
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
      MissingCue,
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

const failure = (failed: MessageLog.Failed) => {
  const cause = squash(failed.cause)
  // A cue the film doesn't have is the frame's own failure, typed, wherever the view asked for it.
  return new SceneTreeError({
    reason: Schema.is(MissingCue)(cause)
      ? cause
      : new ComponentFailedError({
          component: failed.component.definition.name,
          path: failed.path,
          phase: failed.in,
          cause,
        }),
  })
}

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

/**
 * A component VideoUI draws: one that reads the moment and the fonts, one of them, or neither.
 *
 * @category rendering
 */
export type Drawable<Name extends string, Props, Model, Msg, Events> = Component.Component<
  Name,
  Props,
  Model,
  Msg,
  Events,
  Provided,
  Elements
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

/**
 * Renders a component tree once, server-side, into a scene frame. A component that reads the moment,
 * or the fonts, renders at the moment, and with the fonts, it's given.
 *
 * @category rendering
 */
export function prerender<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
): Effect.Effect<{ readonly scene: Scene.Frame; readonly model: Model }, SceneTreeError, R>
export function prerender<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  at: { readonly now: Now; readonly fonts: Fonts },
): Effect.Effect<{ readonly scene: Scene.Frame }, SceneTreeError, Exclude<R, Provided>>
export function prerender<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  at: { readonly now: Now },
): Effect.Effect<{ readonly scene: Scene.Frame }, SceneTreeError, Exclude<R, Timed>>
export function prerender<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  at?: { readonly now: Now; readonly fonts?: Fonts },
): Effect.Effect<{ readonly scene: Scene.Frame; readonly model?: Model }, SceneTreeError, R> {
  if (at === undefined) return render(component, props, viewport)
  const { now, fonts } = at
  return fonts === undefined
    ? render(timed(component), { now, props }, viewport).pipe(Effect.map(({ scene }) => ({ scene })))
    : render(provided(component), { now, fonts, props }, viewport).pipe(Effect.map(({ scene }) => ({ scene })))
}

// The props of a component that takes none, as its own Schema has them.
const noProps = <Props>(component: { readonly props: Schema.Codec<Props, unknown> }): (() => Props) => {
  const props = Schema.decodeSync(component.props)({})
  return () => props
}

const noCues = Effect.succeed<Audio.Cues>({})

// The cues of a frame's moment: the composition's cue sheet, once its audio is placed, or none
// outside a composition.
const cueSheet = Effect.serviceOption(CueSheet).pipe(
  Effect.flatMap((sheet) => (Option.isSome(sheet) ? sheet.value.cues : noCues)),
)

/**
 * Each frame of a component, with the composition's fonts, under a `Video.Time` whose moment is that
 * frame of the whole video: `propsAt` gives its props. For a composition's `prepare`, which has the
 * fonts. With `cues: true` the moment has the composition's cues, and every frame waits for the audio
 * they come from; without, it has none, and no frame waits.
 *
 * @category rendering
 */
export const frames = Effect.fnUntraced(function* <Name extends string, Props, Model, Msg, Events>(
  component: Drawable<Name, Props, Model, Msg, Events>,
  propsAt: (frame: FrameIndex) => Props,
  video: Spec,
  options: { readonly cues?: boolean } = {},
) {
  const { fonts } = yield* Assets.Assets
  const root = provided(component)
  const cuesOf = options.cues === true ? cueSheet : noCues
  return (frame: FrameIndex): Effect.Effect<Scene.Frame, SceneTreeError | Audio.AudioError | Speech.SpeechError> =>
    cuesOf.pipe(
      Effect.flatMap((cues) =>
        render(
          root,
          {
            now: {
              frame,
              durationInFrames: video.durationInFrames,
              fps: video.fps,
              at: Moment.fromFrameUnsafe(frame, video.fps),
              cues,
            },
            fonts,
            props: propsAt(frame),
          },
          video,
        ),
      ),
      Effect.map(({ scene }) => scene),
    )
})

// Whether an audio declared as data names a clip, so frames keep time with it. An Effect's clips
// aren't known until it runs, and no frame should wait for that.
const namesClips = (audio: Audio.Declaration | undefined) =>
  audio !== undefined && !Effect.isEffect(audio) && audio.clips.some((clip) => clip.id !== undefined)

type CompositionOptions<R, S> = {
  readonly video: Spec
  /** What it draws with; a source that needs a service, such as the GPU, puts it in `R`. */
  readonly assets: Assets.Options<R, S>
  readonly audio?: Audio.Declaration
  readonly captions?: Captions.Options<SceneTreeError>
}

/**
 * A composition that draws one component at every frame, under its moment and the composition's
 * fonts. A component that takes props gets them from `props(frame)`; one that only reads needs none.
 * The moment has the cues of the clips its audio names with an `id`, when the audio is declared as
 * data: then, as a sequence that uses cues, it waits for its voices before it draws.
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
export function composition<const Name extends string, Model, Msg, Events, R = never, S = never>(
  options: CompositionOptions<R, S> & { readonly component: Drawable<Name, Record<never, never>, Model, Msg, Events> },
): Composition<SceneTreeError | Audio.AudioError | Speech.SpeechError | S, R, NoProps>
export function composition<const Name extends string, Props, Model, Msg, Events, R = never, S = never>(
  options: CompositionOptions<R, S> & {
    readonly component: Drawable<Name, Props, Model, Msg, Events>
    readonly props: (frame: FrameIndex) => Props
  },
): Composition<SceneTreeError | Audio.AudioError | Speech.SpeechError | S, R, NoProps>
export function composition<const Name extends string, Props, Model, Msg, Events, R = never, S = never>({
  video,
  assets,
  audio,
  captions,
  component,
  props,
}: CompositionOptions<R, S> & {
  readonly component: Drawable<Name, Props, Model, Msg, Events>
  readonly props?: (frame: FrameIndex) => Props
}): Composition<SceneTreeError | Audio.AudioError | Speech.SpeechError | S, R, NoProps> {
  return makeComposition({
    video,
    assets,
    ...(audio === undefined ? {} : { audio }),
    ...(captions === undefined ? {} : { captions }),
    prepare: () => frames(component, props ?? noProps(component), video, { cues: namesClips(audio) }),
  })
}

/**
 * A sequence shot that draws one component, sized to the sequence, under the shot's moment (its
 * frames, its length and its cues) and the composition's fonts. A component that only reads needs
 * no props, `render: VideoUI.shot(Title)`; one that takes them gets them from `props`, which also
 * has the frame and where it is in the sequence: `render: VideoUI.shot(Title, () => ({ text: "corte" }))`.
 *
 * @category rendering
 */
export function shot<const Name extends string, Model, Msg, Events>(
  component: Drawable<Name, Record<never, never>, Model, Msg, Events>,
): ShotAt<SceneTreeError>
export function shot<const Name extends string, Props, Model, Msg, Events>(
  component: Drawable<Name, Props, Model, Msg, Events>,
  props: (frame: FrameIndex, at: ShotFrame) => Props,
): ShotAt<SceneTreeError>
export function shot<const Name extends string, Props, Model, Msg, Events>(
  component: Drawable<Name, Props, Model, Msg, Events>,
  props?: (frame: FrameIndex, at: ShotFrame) => Props,
): ShotAt<SceneTreeError> {
  const root = provided(component)
  const propsAt = props ?? noProps(component)
  return (frame, at) =>
    render(
      root,
      {
        now: {
          frame,
          durationInFrames: at.scene.durationInFrames,
          fps: at.video.fps,
          at: Moment.fromFrameUnsafe(at.global, at.video.fps),
          cues: at.cues,
        },
        fonts: at.fonts,
        props: propsAt(frame, at),
      },
      at.video,
    ).pipe(Effect.map(({ scene }) => scene))
}

/**
 * Burned-in captions drawn by a component, under the film's moment and fonts:
 * `captions: { draw: VideoUI.overlay(Caption, (caption) => ({ caption })) }`.
 * Draw only the caption; the rest of the frame stays transparent over the picture.
 *
 * @category rendering
 */
export const overlay = <Name extends string, Props, Model, Msg, Events>(
  component: Drawable<Name, Props, Model, Msg, Events>,
  props: (caption: Captions.Active, at: Captions.CaptionFrame) => Props,
) => {
  const root = provided(component)
  return (caption: Captions.Active, at: Captions.CaptionFrame): Effect.Effect<Scene.Frame, SceneTreeError> =>
    render(
      root,
      {
        now: {
          frame: at.frame,
          durationInFrames: at.video.durationInFrames,
          fps: at.video.fps,
          at: Moment.fromFrameUnsafe(at.frame, at.video.fps),
          cues: at.cues,
        },
        fonts: at.fonts,
        props: props(caption, at),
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
 * A component that reads the moment, or the fonts, is mounted at the moment, and with the fonts,
 * it's given; each capture can move it to another moment. It's mounted below them, so it takes no
 * messages: a component with a Model takes the frame as a prop instead, and is mounted as it is.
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
export function mount<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  at: { readonly now: Now; readonly fonts: Fonts },
): Effect.Effect<Timeline<Props>, never, Scope.Scope | Exclude<R, Provided>>
export function mount<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  at: { readonly now: Now },
): Effect.Effect<Timeline<Props>, never, Scope.Scope | Exclude<R, Timed>>
export function mount<Name extends string, Props, Model, Msg, Events, R>(
  component: Rooted<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
  at?: { readonly now: Now; readonly fonts?: Fonts },
): Effect.Effect<unknown, never, Scope.Scope | R> {
  if (at === undefined) return mountTree(component, props, viewport).pipe(Effect.withSpan("VideoUI.mount"))
  const { fonts } = at
  return Effect.gen(function* () {
    const current = yield* Ref.make({ now: at.now, props })
    // The next moment and props, from what changed: only what a capture gives moves.
    const next = (change: { readonly props?: Props; readonly now?: Now }) =>
      Ref.updateAndGet(current, (now) => ({
        now: change.now ?? now.now,
        props: change.props === undefined ? now.props : change.props,
      }))
    if (fonts === undefined) {
      const live = yield* mountTree(timed(component), { now: at.now, props }, viewport)
      return {
        capture: (change = {}) =>
          next(change).pipe(
            Effect.flatMap((root) => live.capture({ props: root })),
            Effect.map(({ scene }) => ({ scene })),
          ),
      } satisfies Timeline<Props>
    }
    const live = yield* mountTree(provided(component), { now: at.now, fonts, props }, viewport)
    return {
      capture: (change = {}) =>
        next(change).pipe(
          Effect.flatMap((root) => live.capture({ props: { ...root, fonts } })),
          Effect.map(({ scene }) => ({ scene })),
        ),
    } satisfies Timeline<Props>
  }).pipe(Effect.withSpan("VideoUI.mount"))
}
