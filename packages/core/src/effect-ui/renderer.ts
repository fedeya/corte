import { type Component, MessageLog, Renderer } from "@effect/ui"
import { type Cause, Effect, Predicate, Ref, Scheduler, Schema, Semaphore } from "effect"
import type * as Captions from "../captions.ts"
import { Composition, type FrameIndex, type SceneAt, type Spec } from "../composition.ts"
import type * as Audio from "../audio.ts"
import type * as Assets from "../render/assets.ts"
import * as Scene from "../scene.ts"
import type { ShotAt, ShotFrame } from "../sequence.ts"
import * as Host from "./host.ts"
import { name, type Elements } from "./vocabulary.ts"

// Why a component tree didn't become a scene frame.

/** A component's `init`, `update` or `view` threw or failed. `cause` is what it threw. */
export class ComponentFailed extends Schema.TaggedError<ComponentFailed>()("ComponentFailed", {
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

/** Instances that waited on something a frame can't wait for, such as a Layer or a Model that can't be encoded. */
export class ComponentDeferred extends Schema.TaggedError<ComponentDeferred>()("ComponentDeferred", {
  paths: Schema.Array(Schema.String),
}) {
  override get message(): string {
    return `Components did not settle in the frame: ${this.paths.join(", ")}`
  }
}

/**
 * A component issued a Command. Frames are pure functions of their props: a Command would run
 * in a live preview and not in the export, so neither accepts one.
 */
export class CommandIssued extends Schema.TaggedError<CommandIssued>()("CommandIssued", {
  path: Schema.String,
  command: Schema.String,
}) {
  override get message(): string {
    return `${this.path} issued the Command ${this.command}; a video frame can't run Commands, so compute it from props`
  }
}

/** The view drew something the scene IR has no element for, or put it in the wrong place. */
export class InvalidTree extends Schema.TaggedError<InvalidTree>()("InvalidTree", {
  problem: Schema.String,
}) {
  override get message(): string {
    return this.problem
  }
}

/** The live preview closed, or a capture didn't commit a frame. */
export class PreviewUnavailable extends Schema.TaggedError<PreviewUnavailable>()("PreviewUnavailable", {
  component: Schema.String,
  closed: Schema.Boolean,
}) {
  override get message(): string {
    return this.closed ? "The video preview has closed" : `${this.component} did not commit a preview frame`
  }
}

export class SceneTreeError extends Schema.TaggedError<SceneTreeError>()("SceneTreeError", {
  reason: Schema.Union([ComponentFailed, ComponentDeferred, CommandIssued, InvalidTree, PreviewUnavailable]),
}) {
  override get message(): string {
    return this.reason.message
  }
}

const treeError = (problem: string) => new SceneTreeError({ reason: new InvalidTree({ problem }) })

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

const sceneNode = Effect.fnUntraced(function* (node: VisibleNode): Effect.fn.Return<unknown, SceneTreeError> {
  if (node._tag === "Text") return yield* treeError("Text belongs inside a video label")
  // Video elements draw what their methods set, such as `geometry` and `style`; HTML attributes would be lost.
  if (Object.keys(node.attrs).length > 0) {
    return yield* treeError(`A video ${node.tag} takes no attributes (${Object.keys(node.attrs).join(", ")}); use its methods`)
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
      const group: Record<string, unknown> = { kind: "group", children }
      for (const key of groupProps) if (node.props[key] !== undefined) group[key] = node.props[key]
      const color: Record<string, unknown> = {}
      for (const key of colorProps) if (node.props[key] !== undefined) color[key] = node.props[key]
      if (Object.keys(color).length > 0) group["color"] = color
      if (masks.length > 0) group["mask"] = masks
      if (node.tag === "stack") {
        const stack: Record<string, unknown> = {}
        for (const key of stackProps) if (node.props[key] !== undefined) stack[key] = node.props[key]
        group["stack"] = stack
      }
      if (node.tag === "layer") {
        const layer: Record<string, unknown> = {}
        for (const key of layerProps) if (node.props[key] !== undefined) layer[key] = node.props[key]
        group["layer"] = layer
      }
      return group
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
        if (child._tag !== "Element" || child.tag !== "texture") return yield* treeError("A video pixels element can only contain textures")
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

const compile = Effect.fnUntraced(function* ({ width, height }: Scene.Viewport, nodes: ReadonlyArray<Renderer.ServerNode>) {
  const [root, ...rest] = visible(nodes)
  if (root === undefined || rest.length !== 0) return yield* treeError("A video view must render exactly one root element")
  const node = yield* sceneNode(root)
  // A view may draw a lone label or shape, such as a caption; a frame's root is always a group.
  const group = root._tag === "Element" && (root.tag === "group" || root.tag === "stack" || root.tag === "layer")
    ? node
    : { kind: "group", children: [node] }
  return yield* Scene.decode({ version: 1, width, height, root: group }).pipe(
    Effect.mapError((cause) => treeError(`The view drew an invalid scene: ${cause.message}`)),
  )
})

type Members<Name extends string, Props, Model, Msg, Events, R> = Component.Members<Name, Props, Model, Msg, Events, R, Elements>

const options = { budget: 0, elements: [name] } as const

// What the message log says went wrong in a render: an instance that failed, and the Commands
// instances issued from `init` or `update`, which a frame must not run.
interface Trouble {
  readonly failed: Array<MessageLog.Failed>
  readonly issued: Array<{ readonly path: string; readonly command: string }>
}

const commandName = (command: unknown) =>
  Predicate.hasProperty(command, "name") && typeof command.name === "string" ? command.name : "a Command"

const watch = (trouble: Trouble): MessageLog.MessageLog => ({
  enabled: true,
  record: (entry) => {
    if (entry._tag === "Failed") trouble.failed.push(entry)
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

const failure = (failed: MessageLog.Failed) => new SceneTreeError({
  reason: new ComponentFailed({
    component: failed.component.definition.name, path: failed.path, phase: failed.in, cause: squash(failed.cause),
  }),
})

/** Renders a component tree once, server-side, into a scene frame. */
export const prerender = Effect.fnUntraced(function* <Name extends string, Props, Model, Msg, Events, R>(
  component: Members<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
) {
  const trouble: Trouble = { failed: [], issued: [] }
  const result = yield* Renderer.prerender(component, props, options).pipe(
    Effect.provideService(MessageLog.MessageLog, watch(trouble)),
  )
  const [failed] = trouble.failed
  if (failed !== undefined) return yield* failure(failed)
  const [command] = trouble.issued
  if (command !== undefined) return yield* new SceneTreeError({ reason: new CommandIssued(command) })
  const deferred = result.state["~deferred"] ?? []
  if (result.model === undefined || deferred.length > 0) {
    return yield* new SceneTreeError({
      reason: new ComponentDeferred({ paths: deferred.length === 0 ? [`/${component.definition.name}`] : deferred }),
    })
  }
  const scene = yield* compile(viewport, result.nodes)
  return { scene, model: result.model }
})

/** Each frame of a component: `propsAt` gives its props, so `frame` is one of them. */
export const frames = <Name extends string, Props, Model, Msg, Events, R>(
  component: Members<Name, Props, Model, Msg, Events, R>,
  propsAt: (frame: FrameIndex) => Props,
  viewport: Scene.Viewport,
): (frame: FrameIndex) => Effect.Effect<Scene.Frame, SceneTreeError, R> =>
  (frame) => prerender(component, propsAt(frame), viewport).pipe(Effect.map(({ scene }) => scene))

/**
 * A composition that draws one component: its props at each frame are `props(frame)`.
 *
 * ```ts
 * export default VideoUI.composition({
 *   video: { width: 1920, height: 1080, fps: 30, durationInFrames: 150 },
 *   assets: { fonts: { Inter } },
 *   component: Title,
 *   props: (frame) => ({ frame }),
 * })
 * ```
 */
export const composition = <Name extends string, Props, Model, Msg, Events, R = never>({
  video, assets, audio, captions, component, props,
}: {
  readonly video: Spec
  readonly assets: Assets.Options<R>
  readonly audio?: Audio.Declaration
  readonly captions?: Captions.Options<SceneTreeError>
  readonly component: Members<Name, Props, Model, Msg, Events, never>
  readonly props: (frame: FrameIndex) => Props
}): Composition<SceneTreeError, R> => new Composition<SceneTreeError, R>({
  video,
  assets,
  ...(audio === undefined ? {} : { audio }),
  ...(captions === undefined ? {} : { captions }),
  prepare: () => Effect.succeed<SceneAt<SceneTreeError>>(frames(component, props, video)),
})

/**
 * A sequence shot that draws one component, sized to the sequence:
 * `render: VideoUI.shot(Title, (frame, at) => ({ frame }))`.
 */
export const shot = <Name extends string, Props, Model, Msg, Events>(
  component: Members<Name, Props, Model, Msg, Events, never>,
  props: (frame: FrameIndex, at: ShotFrame) => Props,
): ShotAt<SceneTreeError> =>
  (frame, at) => prerender(component, props(frame, at), at.video).pipe(Effect.map(({ scene }) => scene))

/**
 * Burned-in captions drawn by a component: `captions: { draw: VideoUI.overlay(Caption, (caption) => caption) }`.
 * Draw only the caption; the rest of the frame stays transparent over the picture.
 */
export const overlay = <Name extends string, Props, Model, Msg, Events>(
  component: Members<Name, Props, Model, Msg, Events, never>,
  props: (caption: Captions.Active, at: Captions.CaptionFrame) => Props,
) => (caption: Captions.Active, at: Captions.CaptionFrame): Effect.Effect<Scene.Frame, SceneTreeError> =>
  prerender(component, props(caption, at), at.video).pipe(Effect.map(({ scene }) => scene))

// Root.send and Root.setProps queue the flush as a microtask. Yield on the same queue to
// capture the completed commit, including when the update was a no-op.
const afterFlush = Effect.yieldNow.pipe(
  Effect.provideService(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
)

/**
 * Mounts a component for a live preview, for the life of the scope. `capture` sends it new props
 * or messages and returns the frame it commits. Commands fail the capture, as they fail the export.
 */
export const mount = Effect.fn("VideoUI.mount")(function* <Name extends string, Props, Model, Msg, Events, R>(
  component: Members<Name, Props, Model, Msg, Events, R>,
  props: Props,
  viewport: Scene.Viewport,
) {
  const host = Host.make()
  const mutex = yield* Semaphore.make(1)
  const trouble: Trouble = { failed: [], issued: [] }
  const root = yield* Renderer.mount(component, props, host.container, { head: false }).pipe(
    Effect.provide(Renderer.layer(host.host)),
    Effect.provideService(MessageLog.MessageLog, watch(trouble)),
  )

  const closed = yield* Ref.make(false)
  yield* Effect.addFinalizer(() => Ref.set(closed, true))

  const captureCommitted = Effect.fnUntraced(function* ({ props: next, messages = [] }: {
    readonly props?: Props
    readonly messages?: ReadonlyArray<Msg>
  }) {
    if (yield* Ref.get(closed)) {
      return yield* new SceneTreeError({ reason: new PreviewUnavailable({ component: component.definition.name, closed: true }) })
    }
    const before = root.model()
    const revision = host.committed().revision

    if (next !== undefined) root.setProps(next)
    for (const message of messages) root.send(message)
    yield* afterFlush

    // Anything the log saw since the last capture, mount included, fails this one.
    const [failed] = trouble.failed.splice(0)
    const [command] = trouble.issued.splice(0)
    if (failed !== undefined) return yield* failure(failed)
    if (command !== undefined) return yield* new SceneTreeError({ reason: new CommandIssued(command) })

    const model = root.model()
    const committed = host.committed()
    const missedCommit = (model !== before || next !== undefined) && committed.revision === revision
    if ((yield* Ref.get(closed)) || model === undefined || committed.revision === 0 || missedCommit) {
      return yield* new SceneTreeError({ reason: new PreviewUnavailable({ component: component.definition.name, closed: false }) })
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
