import * as Presentation from "../../assets/presentation.ts"
import { Clip, timeAt } from "../../film/footage-clip.ts"
import { Now } from "../../time/clock.ts"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import type * as Renderer from "effect/ui/Renderer"
import * as Files from "../../assets/files.ts"
import * as Scene from "../../scene.ts"
import * as Decoded from "../../scene/decoded.ts"
import * as DrawnBy from "../../scene/drawn-by.ts"
import { viewProp } from "../elements.ts"
import { SceneTreeError, shown, treeError } from "../errors.ts"
import * as Host from "../host.ts"
import { type Drawing, hasInputs, prepare } from "./inputs.ts"
import { label } from "./labels.ts"
import { pixelsOf } from "./pixels.ts"
import { type PlacedSlots, substituteGroup } from "./slots.ts"
import { type Drawers, drawnIn, fieldsOf, templatesOf, visible, type VisibleNode } from "./tree.ts"

// The view instances each scene node starts: a view's root element, and the views whose ranges
// open on it.
type Starts = WeakMap<object, ReadonlyArray<DrawnBy.Instance>>

interface Frame extends Drawing {
  readonly starts: Starts
  readonly placedSlots: PlacedSlots
  readonly slots: Readonly<Record<string, Scene.Group>> | undefined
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

const isClip = Schema.is(Schema.Struct({clip:Clip,now:Now}))

// The tag of the node each element that draws one shape draws.
const leafTags = {
  rect: "Rect",
  ellipse: "Ellipse",
  path: "Path",
  "linked-path": "LinkedPath",
  image: "Image",
  video: "Video",
} as const

const childrenOf = Effect.fnUntraced(function* (
  frame: Frame,
  nodes: ReadonlyArray<Renderer.ServerNode>,
  view: string,
): Effect.fn.Return<ReadonlyArray<unknown>, SceneTreeError> {
  const children = []
  for (const [child, at, opening] of visible(nodes, view)) {
    children.push(yield* sceneNode(frame, child, at, opening))
  }
  return children
})

// A drawn node as a scene node, remembered as drawn by the view it's in.
const sceneNode = Effect.fnUntraced(function* (
  frame: Frame,
  node: VisibleNode,
  view: string,
  opening: ReadonlyArray<string>,
  inRow: boolean = false,
): Effect.fn.Return<unknown, SceneTreeError> {
  const at = drawnIn(node, view)
  const built = yield* sceneNodeOf(frame, node, at, inRow).pipe(
    // What's wrong where it's drawn is the innermost view's: a view inside it named it already.
    Effect.mapError((error) => {
      const { reason } = error
      if ((reason._tag !== "InvalidTreeError" && reason._tag !== "UndeclaredAssetError") || reason.view !== undefined) {
        return error
      }
      const view = DrawnBy.viewName(drawnIn(node, Host.ownerOf(node) ?? at))
      return reason._tag === "InvalidTreeError"
        ? treeError(reason.problem, view)
        : new SceneTreeError({ reason: Files.drawnBy(reason, view) })
    }),
  )
  if (typeof built === "object" && built !== null) {
    frame.drawers.set(built, { node, path: at })
    // Where instances start: the views whose ranges open here, and a view's root element.
    const named = node._tag === "Element" ? node.props[viewProp] : undefined
    const opened = DrawnBy.ranges(opening)
    // A view in a range of its own whose root is an element names it twice: one instance.
    const own = Predicate.isString(named) && opened.at(-1)?.view !== named ? [{ view: named }] : []
    const instances = [...opened, ...own]
    if (instances.length > 0) frame.starts.set(built, instances)
  }
  return built
})

const sceneNodeOf = Effect.fnUntraced(function* (
  frame: Frame,
  node: VisibleNode,
  view: string,
  inRow: boolean,
): Effect.fn.Return<unknown, SceneTreeError> {
  if (node._tag === "Text") return yield* treeError("Text belongs inside a video label")
  // Video elements draw what their methods set, such as `geometry` and `style`; HTML attributes would be lost.
  if (Object.keys(node.attrs).length > 0) {
    return yield* treeError(
      `A video ${node.tag} takes no attributes (${Object.keys(node.attrs).join(", ")}); use its methods`,
    )
  }

  if (hasInputs(node)) node = yield* prepare(frame, node, view)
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
      const inputs: Array<unknown> = []
      const masks: Array<unknown> = []
      const children: Array<unknown> = []
      for (const [child, at, opening] of visible(node.children, view)) {
        if (child._tag === "Element" && child.tag === "mask") {
          for (const shape of yield* frame.children(child.children, drawnIn(child, at))) masks.push(shape)
        } else if (node.tag === "layer" && child._tag === "Element" && child.tag === "filter-input") {
          const [first] = visible(child.children, at)
          const texture = first?.[0]
          if (texture?._tag !== "Element" || texture.tag !== "texture") {
            return yield* treeError("A filter needs a drawing")
          }
          const path = drawnIn(texture, first?.[1] ?? at)
          const input = {
            ...fieldsOf(texture.props["paint"]),
            pass: child.props["pass"],
            children: yield* frame.children(texture.children, path),
          }
          frame.drawers.set(input, { node: texture, path })
          inputs.push(input)
        } else children.push(yield* sceneNode(frame, child, at, opening, row))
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
        ...(inputs.length ? { inputs } : {}),
        children,
        ...(masks.length > 0 ? { mask: masks } : {}),
      }
    }
    case "slot": {
      const slotName = node.props["slot"]
      if (!Predicate.isString(slotName) || frame.slots === undefined || !(slotName in frame.slots)) {
        return yield* treeError("A transition slot can only be drawn inside a Transition.make view")
      }
      if (node.children.length !== 0) return yield* treeError("A transition slot cannot contain children")
      const placeholder = { _tag: "Group", children: [] }
      frame.placedSlots.set(placeholder, slotName)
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
      if (node.tag === "video") {
        const placed = node.props["corte/clip"]
        if (isClip(placed)) {
          const {clip,now} = placed
          const video = (yield* Presentation.Videos).get(clip.video)
          if (video?.kind === "raster") {
            const out = "loop" in clip ? undefined : Presentation.of(video)?.out(clip)
            return {...fieldsOf(node.props["paint"]), _tag:"Video",time:timeAt(clip,now,true,out)}
          }
        }
      }
      return {
        ...fieldsOf(node.props["paint"]),
        ...(node.tag === "linked-path" ? { commands: node.props["pathCommands"] } : {}),
        _tag: leafTags[node.tag],
      }
    case "instances": {
      const templates = yield* templatesOf(node, view)
      const inputs = []
      for (const template of templates ?? [{ name: "", children: node.children, at: view }]) {
        const children = yield* frame.children(template.children, template.at)
        inputs.push({ name: template.name, children })
      }
      return { ...fieldsOf(node.props["paint"]), _tag: "Instances", placements: node.props["placements"], inputs }
    }
    case "space":
    case "pixels":
      return yield* pixelsOf(frame, node, view)
    case "texture":
      return yield* treeError("A video texture belongs directly inside h.pixels or h.space")
    case "text":
      return yield* label(frame, node, view, inRow)
    default:
      // A spatial part reaches a video drawing through a slot the caller filled with the wrong kind.
      return yield* treeError(
        node.tag.startsWith("space-")
          ? `A video drawing can't contain the 3D part ${node.tag}. Draw 3D parts in a world with h.space. A slot sized with Video.texture takes a video drawing`
          : `Unsupported video element: <${node.tag}>`,
      )
  }
})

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
    drawer === undefined ? undefined : DrawnBy.viewName(drawnIn(drawer.node, Host.ownerOf(drawer.node) ?? drawer.path))
  return treeError(
    `${name === undefined ? "A view" : `The view "${name}"`} drew an invalid scene: ${issue.message}${got}\n  at ${where.join("")}`,
    name,
  )
}

export const compile = Effect.fnUntraced(function* (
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
  const frame: Frame = { drawers, starts, placedSlots, slots, children: (nodes, at) => childrenOf(frame, nodes, at) }
  const node = yield* sceneNode(frame, root, view, opening)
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
      ("at" in raw &&
        Predicate.hasProperty(raw.at, "_tag") &&
        (raw.at._tag === "AnchorRef" || raw.at._tag === "PictureOffset"))
    return starts.get(raw)
  })
  const rootDrawer =
    (Predicate.isObject(group) ? drawers.get(group) : undefined) ??
    (Predicate.isObject(node) ? drawers.get(node) : undefined)
  if (rootDrawer !== undefined) {
    const owner = DrawnBy.viewName(rootDrawer.path)
    if (owner.length > 0) DrawnBy.setOwner(decoded.root, owner)
  }
  const scoped = (root: Scene.Group) => (usesAnchors ? DrawnBy.carry(root, { ...root, anchorScope: "isolated" }) : root)
  if (slots === undefined || placedSlots.size === 0) {
    return usesAnchors ? Decoded.mark(Scene.Frame({ width, height, root: scoped(decoded.root) })) : decoded
  }
  return Scene.Frame({ width, height, root: scoped(substituteGroup(group, decoded.root, placedSlots, slots)) })
})
