import * as Schema from "effect/Schema"
import * as Result from "effect/Result"
import type { Camera, H, Placement, Thing, Vec3 } from "../space.ts"
import { InvalidPartError } from "./errors.ts"
import * as M from "./math.ts"

type Lens = Parameters<H["world"]["camera"]>[0]

const Layer = Schema.TaggedStruct("SpaceLayer", { name: Schema.NonEmptyString })
type Layer = typeof Layer.Type
export const layer = (name: string): Layer => ({ _tag: "SpaceLayer", name })

type Plane = { readonly point: Vec3; readonly normal: Vec3 }
type PlaneInput = Plane | { readonly placements: ReadonlyArray<Placement> }
type Options = { readonly exclude?: ReadonlyArray<Layer> } & (
  | { readonly camera?: Lens; readonly clip?: PlaneInput; readonly mirror?: never }
  | { readonly camera?: never; readonly clip?: never; readonly mirror: PlaneInput }
)
const plane = (value: PlaneInput): Plane => {
  if ("point" in value) return value
  const matrix = value.placements.reduce<M.Affine>(M.placeIn, M.identity)
  const point = M.point(matrix, [0, 0, 0])
  const axis = (v: Vec3) => M.subtract(M.point(matrix, v), point)
  return { point, normal: M.unit(M.cross(axis([1, 0, 0]), axis([0, 1, 0]))) }
}
const roles = { color: "passColor", depth: "passDepth", normal: "passNormal", mask: "passMask" } as const
export type Role = (typeof roles)[keyof typeof roles]
interface View {
  readonly name: string
  readonly camera?: Lens
  readonly exclude: ReadonlyArray<string>
  readonly mirror?: Plane
  readonly clip?: Plane
}

export class Output<R extends Role = Role> {
  readonly pass: View
  readonly channel: keyof typeof roles
  readonly role: R
  readonly layer: string | undefined
  constructor(pass: View, channel: keyof typeof roles, role: R, layer?: string) {
    this.pass = pass
    this.channel = channel
    this.role = role
    this.layer = layer
  }
}
export const isOutput = Schema.is(Schema.instanceOf(Output))
export const label = (output: Output) =>
  output.pass.name + "." + output.channel + (output.layer === undefined ? "" : "(" + output.layer + ")")
export const make = (name: string, options: Options = {}) => {
  const pass: View = {
    name,
    exclude: (options.exclude ?? []).map((l) => l.name),
    ...(options.camera ? { camera: options.camera } : {}),
    ...(options.clip ? { clip: plane(options.clip) } : {}),
    ...(options.mirror ? { mirror: plane(options.mirror) } : {}),
  }
  return {
    color: new Output(pass, "color", roles.color),
    normal: new Output(pass, "normal", roles.normal),
    depth: new Output(pass, "depth", roles.depth),
    mask: (selection: Layer) => new Output(pass, "mask", roles.mask, selection.name),
  }
}

export type Call = NonNullable<NonNullable<Thing["material"]>["shader"]>
type Input = NonNullable<Call["passes"]>[string]
type Description = Input["pass"]
interface Reader {
  readonly shader: number
  readonly layer: string | undefined
  readonly at: string
  readonly names: Set<string>
}
interface Channel {
  readonly slot: number
  readonly channel: Input["channel"]
  readonly layer: number
}
interface Node {
  readonly pass: Description
  readonly outputs: Map<string, Channel>
  readonly readers: Array<Reader>
}
const problem = (name: string, issue: string) =>
  new InvalidPartError({ field: "shader", named: name, at: "passes." + name, issue })

// Both inspection and drawing plan the effective surface bindings after named overrides.
export class Graph {
  readonly nodes = new Map<string, Node>()
  readonly layers = new Map<string, number>()
  private readonly readers: Array<Reader> = []
  private slots = 0
  layer(name: string | undefined) {
    if (name === undefined) return 0
    const known = this.layers.get(name)
    if (known !== undefined) return known
    const id = this.layers.size + 1
    // Normal.w carries two exact half-float integers per layer, plus zero for empty.
    if (id > 1023) throw problem(name, "A world can select up to 1023 layers in one sample")
    this.layers.set(name, id)
    return id
  }
  bind(call: Call, shader: number, layer: string | undefined, at: string) {
    const slots = new Map<string, number>()
    if (!call.passes) return slots
    const reader: Reader = { shader, layer, at, names: new Set() }
    this.readers.push(reader)
    for (const [key, output] of Object.entries(call.passes)) {
      const { pass, channel } = output
      if (roles[channel] !== call.roles[key] || (channel === "mask") !== (output.layer !== undefined)) {
        throw problem(pass.name, "Bind " + key + " to a matching camera output")
      }
      const node: Node = this.nodes.get(pass.name) ?? { pass, outputs: new Map(), readers: [] }
      if (node.pass !== pass && JSON.stringify(node.pass) !== JSON.stringify(pass)) {
        throw problem(pass.name, "Two different views are named " + pass.name + ". Give each pass its own name.")
      }
      this.nodes.set(pass.name, node)
      if (!reader.names.has(pass.name)) node.readers.push(reader)
      reader.names.add(pass.name)
      const id = channel + (output.layer === undefined ? "" : "(" + output.layer + ")")
      const saved = node.outputs.get(id) ?? { slot: this.slots++, channel, layer: this.layer(output.layer) }
      node.outputs.set(id, saved)
      slots.set(key, -1 - saved.slot)
    }
    return slots
  }
  order() {
    const ordered: Array<Node> = []
    const done = new Set<string>()
    const path: Array<string> = []
    const visit = (node: Node): InvalidPartError | undefined => {
      const { name, exclude } = node.pass
      if (done.has(name)) return
      if (path.includes(name)) {
        return problem(
          name,
          "Camera pass cycle: " + [...path, name].join(" → ") + ". Exclude a reader's layer to break it.",
        )
      }
      path.push(name)
      for (const reader of this.readers) {
        if (reader.names.has(name) || (reader.layer !== undefined && exclude.includes(reader.layer))) continue
        for (const next of reader.names) {
          const dependency = this.nodes.get(next)
          if (dependency) {
            const issue = visit(dependency)
            if (issue) return issue
          }
        }
      }
      path.pop()
      done.add(name)
      ordered.push(node)
      return undefined
    }
    for (const node of this.nodes.values()) {
      const issue = visit(node)
      if (issue) return Result.fail(issue)
    }
    return Result.succeed(ordered)
  }
}

const scaled = (normal: Vec3, k: number): Vec3 => [normal[0] * k, normal[1] * k, normal[2] * k]
export const viewpoint = (pass: Description, camera: Camera, aspect: number) => {
  const view = M.viewOf(camera, aspect)
  const surface = pass.mirror ?? pass.clip
  const normal = surface ? M.unit(surface.normal) : ([0, 0, 0] satisfies Vec3)
  const distance = surface ? M.dot(normal, surface.point) : 0
  const delta = M.dot(normal, view.eye) - distance
  const reflect = (v: Vec3) => M.subtract(v, scaled(normal, 2 * M.dot(normal, v)))
  const side = pass.mirror && delta < 0 ? -1 : 1
  const clip: readonly [number, number, number, number] = [...scaled(normal, side), -distance * side]
  if (!pass.mirror) return { ...view, clip, mirrored: false }
  return {
    ...view,
    clip,
    mirrored: true,
    eye: M.subtract(view.eye, scaled(normal, 2 * delta)),
    right: reflect(view.right),
    up: reflect(view.up),
    forward: reflect(view.forward),
  }
}
