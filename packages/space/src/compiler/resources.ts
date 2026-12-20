import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Renderer from "effect/ui/Renderer"
import { type ComputeRun, isResource, type Resource } from "@corte/core/internal/space-engine"
import { ClipFile } from "@corte/core/Assets"
import { isClipSet } from "@corte/assets/internal/meshes"
import type { PointBuffer } from "../engine/points.ts"
import { clip, column, drawingName } from "../engine/resources.ts"
import type { Piece } from "../internal/solids.ts"
import type { Thing } from "../world.ts"
import type { Run } from "../computed.ts"
import { sameProgram } from "../shader.ts"
import {
  Bindings,
  isBindings,
  heldProp,
  type SceneTreeError,
  treeError,
  type Drawing,
  resolveBindings,
  drawnIn,
  type ElementNode,
  fieldsOf,
  visible,
} from "@corte/core/internal/view"
import { texturesProp } from "../drawings.ts"
import { isDrawing } from "../vocabulary.ts"

type Role = "texture" | "normalMap"

// Whether two captured values hold the same: plain data by what it holds, anything else (a
// source, a file, a function) by being the one value. Never true of two that could draw apart.
const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (!Predicate.isObjectOrArray(a) || !Predicate.isObjectOrArray(b)) return false
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, index) => sameValue(item, b[index]))
  }
  // The sources and files an element uses are held in a list of its own.
  if (isBindings(a)) return isBindings(b) && sameValue(a.values, b.values)
  if (Array.isArray(b) || !isPlain(a) || !isPlain(b)) return false
  const keys = Reflect.ownKeys(a)
  return (
    keys.length === Reflect.ownKeys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  )
}
const isPlain = (value: unknown) => {
  if (!Predicate.isObject(value)) return false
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
const sameProps = (a: ElementNode["props"], b: ElementNode["props"]) => {
  const keys = Object.keys(a).filter((key) => key !== heldProp)
  return (
    keys.length === Object.keys(b).filter((key) => key !== heldProp).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  )
}

interface SurfaceDrawing {
  readonly node: ElementNode
  readonly use: string
  readonly sample: number
  readonly input: { readonly name: string; readonly children: ReadonlyArray<unknown> }
}

// One collection per h.space, shared across its shutter samples. Each drawing stays
// with the node that supplied it so a bad input can name its author after decoding.
export class WorldResources {
  /** A boolean operand belongs to one occurrence, even when several share the same mesh. */
  readonly pieces = new WeakMap<Thing, Piece>()
  readonly clouds = new Map<string, PointBuffer>()
  /** Each compute run as the world names it, once however many columns read it. */
  readonly runs = new WeakMap<Run, ComputeRun>()
  private readonly resources = new Map<string, Resource>()
  private readonly drawn: Array<SurfaceDrawing> = []
  private readonly held = new Map<unknown, readonly [ElementNode, string]>()
  private readonly drawing: Drawing
  private sample = 0

  constructor(drawing: Drawing) {
    this.drawing = drawing
  }

  ref(value: unknown, role: Resource["data"]["kind"], view: string): Effect.Effect<unknown, SceneTreeError> {
    if (!isResource(value)) return Effect.succeed(value)
    if (!Predicate.isObject(value.data.value)) {
      const problem =
        role === "mesh"
          ? "Give h.mesh a model from Assets.model or a mesh value."
          : role === "clip"
            ? "Give a clip's from a clip file from Assets.clip or a clip set from Space.readClip."
            : "Give " +
              role +
              " a picture from Assets.image, pixels made in code, or a drawing sized with Video.texture."
      return Effect.fail(treeError(problem, view))
    }
    const key = value.data.kind + ":" + value.name
    const before = this.resources.get(key)
    if (value.data.kind === "field" && before?.data.kind === "field" && before.data.value !== value.data.value) {
      return Effect.fail(
        treeError("Two deformation fields are named " + value.name + ". Give each field its own name.", view),
      )
    }
    if (
      before?.data.kind === "shader" &&
      value.data.kind === "shader" &&
      !sameProgram(before.data.value, value.data.value)
    ) {
      return Effect.fail(treeError("Two shaders are named " + value.name + ". Give each program its own name.", view))
    }
    this.resources.set(key, value)
    return Effect.succeed(value.name)
  }

  /** An array a cloud or a run reads, held by the shot under its content's key. */
  column(data: Float32Array) {
    const { name, buffer } = column(data)
    this.clouds.set(name, buffer)
    return name
  }

  // A clip's `from` is a clip file or clip set before capture and its resource key after; keep
  // every other pose field as written.
  private captureSample(value: unknown, at: string): Effect.Effect<unknown, SceneTreeError> {
    if (!Predicate.isObject(value) || value.from === undefined) return Effect.succeed(value)
    const from = value.from
    if (!Schema.is(ClipFile)(from) && !isClipSet(from)) {
      return Effect.fail(
        treeError("Give a clip's from a clip file from Assets.clip or a clip set from Space.readClip.", at + ".from"),
      )
    }
    return Effect.map(this.ref(clip(from), "clip", at + ".from"), (key) => ({ ...value, from: key }))
  }

  private capturePlayback(value: unknown, at: string): Effect.Effect<unknown, SceneTreeError> {
    if (value === undefined) return Effect.undefined
    if (Array.isArray(value)) {
      return Effect.forEach(value, (sample, i) => this.captureSample(sample, `${at}[${i}]`))
    }
    return this.captureSample(value, at)
  }

  /** Capture every clip source in a pose's clips and node layers. */
  pose<const P extends { readonly animation?: unknown; readonly nodes?: unknown }>(
    props: P,
    at: string,
  ): Effect.Effect<P, SceneTreeError> {
    const self = this
    return Effect.gen(function* () {
      const animation = yield* self.capturePlayback(props.animation, at + ".animation")
      let nodes = props.nodes
      if (Predicate.isObject(nodes)) {
        const captured = new Map<string, object>()
        for (const [name, edit] of Object.entries(nodes)) {
          if (!Predicate.isObject(edit)) continue
          const next = yield* self.capturePlayback(edit.animation, at + ".nodes." + name + ".animation")
          captured.set(name, edit.animation === undefined ? edit : { ...edit, animation: next })
        }
        nodes = Object.fromEntries(captured)
      }
      return { ...props, ...(animation === undefined ? {} : { animation }), ...(nodes === undefined ? {} : { nodes }) }
    })
  }

  // Cameras and lamps may be the only uses of an animated model in the world.
  selectedModel(model: ElementNode["props"], at: string) {
    const self = this
    return Effect.gen(function* () {
      const mesh = yield* self.ref(model["mesh"], "mesh", at)
      const pose = yield* self.pose(
        {
          ...("animation" in model ? { animation: model["animation"] } : {}),
          ...("nodes" in model ? { nodes: model["nodes"] } : {}),
        },
        at,
      )
      return { mesh, ...pose }
    })
  }

  // The main camera and shader passes resolve imported lenses in the same resource scope.
  camera(value: unknown, at: string) {
    const selected = Predicate.isObject(value) ? value : {}
    if (!("model" in selected)) return Effect.succeed(selected)
    const model = Predicate.isObject(selected["model"]) ? selected["model"] : {}
    return Effect.map(this.selectedModel(model, at), (source) => ({
      ...source,
      node: selected["node"],
      placements: selected["placements"],
    }))
  }

  // A single drawing can change between shutter samples. Only reuse across
  // samples when the two captures draw the same thing.
  beginSample() {
    this.sample++
  }

  hold(node: ElementNode, at: string) {
    const drawings = node.props[texturesProp]
    if (!Array.isArray(drawings)) return
    let index = 0
    for (const [texture, within] of visible(node.children, at)) {
      if (texture._tag === "Element") this.held.set(drawings[index++], [texture, within])
    }
  }

  // Regular materials and shaders share color maps. The same drawing sampled
  // as data or with different filtering needs its own input.
  mapName(picture: unknown, role: Role, here: string): Effect.Effect<unknown, SceneTreeError> {
    if (!isDrawing(picture)) return this.ref(picture, role, here)
    const texture = this.held.get(picture.texture)
    if (texture === undefined) return Effect.fail(treeError("A surface lost the drawing it's painted with", here))
    const [node, at] = texture
    const { sampling } = picture
    const use = role + ":" + (sampling ?? "smooth")
    const held = node.props[heldProp]
    for (const known of this.drawn) {
      if (known.use !== use) continue
      const one =
        known.node === node ||
        (known.sample === this.sample &&
          known.node.props[heldProp] === held &&
          sameValue(known.node.props["paint"], node.props["paint"]))
      if (one || sameDrawn([known.node], [node])) return Effect.succeed(known.input.name)
    }
    const name = drawingName(this.drawn.length, sampling)
    const { name: _, ...size }: { readonly name?: unknown } = fieldsOf(node.props["paint"])
    return Effect.map(this.drawing.children(node.children, drawnIn(node, at)), (children) => {
      this.drawn.push({ node, use, sample: this.sample, input: { ...size, name, children } })
      return name
    })
  }

  // Explicit textures come first. Register only the resources still used by the finished world.
  appendTo(inputs: Array<unknown>, view: string): Effect.Effect<void, SceneTreeError> {
    for (const { node, input } of this.drawn) {
      this.drawing.drawers.set(input, { node, path: view })
      inputs.push(input)
    }
    return this.resources.size === 0 ? Effect.void : resolveBindings(new Bindings([...this.resources.values()]), view)
  }
}
