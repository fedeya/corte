import * as V from "@corte/runtime/Vector"
import * as Schema from "effect/Schema"
import * as Result from "effect/Result"
import type { Camera, Group, H, Mesh, Placement, Thing, Vec3 } from "../space.ts"
import { InvalidPartError } from "./errors.ts"
import * as M from "./math.ts"

type Lens = Parameters<H["world"]["camera"]>[0]

const Layer = Schema.TaggedStruct("SpaceLayer", { name: Schema.NonEmptyString })
type Layer = typeof Layer.Type
export const layer = (name: string): Layer => ({ _tag: "SpaceLayer", name })

export type Plane = { readonly point: Vec3; readonly normal: Vec3 }
type PlaneInput =
  | (Plane & { readonly placements?: never })
  | { readonly placements: ReadonlyArray<Placement>; readonly point?: never; readonly normal?: never }
type Options = { readonly exclude?: ReadonlyArray<Layer> } & (
  | { readonly camera?: Lens; readonly clip?: PlaneInput; readonly mirror?: never }
  | { readonly camera?: never; readonly clip?: never; readonly mirror: PlaneInput | "surface" }
)
const xyPlane = (m: M.Affine): Plane => {
  const x: Vec3 = [m[0] ?? 0, m[4] ?? 0, m[8] ?? 0]
  const y: Vec3 = [m[1] ?? 0, m[5] ?? 0, m[9] ?? 0]
  return { point: M.point(m, [0, 0, 0]), normal: V.unit(V.cross(x, y)) }
}
const plane = (value: PlaneInput): Plane =>
  value.placements ? xyPlane(value.placements.reduce<M.Affine>(M.placeIn, M.identity)) : value
const roles = { color: "passColor", depth: "passDepth", normal: "passNormal", mask: "passMask" } as const
export type Role = (typeof roles)[keyof typeof roles]
interface View {
  readonly name: string
  readonly camera?: Lens
  readonly exclude: ReadonlyArray<string>
  readonly mirror?: Plane | "surface"
  readonly clip?: Plane
}

export class Output<R extends Role = Role> {
  declare private readonly brand: R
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
    ...(options.mirror ? { mirror: options.mirror === "surface" ? "surface" : plane(options.mirror) } : {}),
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
type Description = Omit<Input["pass"], "mirror"> & { readonly mirror?: Plane }
interface Reader {
  readonly shader: number
  readonly layer: string | undefined
  readonly at: string
  readonly automatic: boolean
  readonly names: Set<string>
}
interface Channel {
  readonly slot: number
  readonly channel: Input["channel"]
  readonly layer: number
}
interface Node {
  readonly automatic: boolean
  readonly pass: Description
  readonly outputs: Map<string, Channel>
  readonly readers: Array<Reader>
}
const problem = (name: string, issue: string) =>
  new InvalidPartError({ field: "shader", named: name, at: "passes." + name, issue })

// Only a surface-relative pass needs to visit copies before drawing. Use the same
// group, copy and target transforms as the draw, in the same order for each variant.
type Visit = (matrix: M.Affine, paint: M.Modulation) => void
export type Path = (visit: Visit) => void
export const root: Path = (visit) => visit(M.identity, M.unchanged)
export const under =
  (parent: Path, group: Group, variant?: string): Path =>
  (visit) =>
    parent((matrix, paint) =>
      M.visitGroup(group, matrix, paint, (next, tint, name) => {
        if (variant === name) visit(next, tint)
      }),
    )

// Compare n·x = d, independent of the origin chosen along the plane or which
// side faces forward. Project before rounding n. Tangential travel on a rotated
// plane can leave cancellation noise in d even when it goes through the origin.
const equation = ({ point, normal }: Plane) => {
  const sign = (normal.find((v) => Math.abs(v) > 1e-12) ?? 1) < 0 ? -1 : 1
  const clean = (v: number, scale: number) =>
    Math.abs(v) <= 32 * Number.EPSILON * scale ? 0 : Number((sign * v).toPrecision(13))
  return [...normal.map((v) => clean(v, 1)), clean(V.dot(normal, point), Math.hypot(...point))]
}

export const forReader = (
  call: Call,
  thing: Thing,
  mesh: Mesh | undefined,
  path: Path,
  at: string,
  bind: (plane?: Plane) => number,
): number | (() => number) => {
  if (!call.passes || !Object.values(call.passes).some((output) => output.pass.mirror === "surface")) return bind()
  const flat =
    typeof thing.mesh === "string"
      ? mesh && !mesh.scene && mesh.positions.every((v, i) => i % 3 !== 2 || v === 0)
      : thing.mesh.kind === "plane"
  if (!flat || thing.deformation || call.maxDisplacement > 0) {
    throw new InvalidPartError({
      at,
      field: "shader",
      named: call.name,
      issue:
        "A surface mirror needs a flat XY plane. Use h.plane without deformation or supply an explicit mirror plane to Space.pass.",
    })
  }
  const shaders = new Map<string, number>()
  const copies: Array<number> = []
  path((parent) => {
    const surface = xyPlane(M.placeIn(parent, thing))
    if (Math.hypot(...surface.normal) === 0) throw problem(call.name, "Give the mirror nonzero width and height")
    const key = JSON.stringify(equation(surface))
    const shader = shaders.get(key) ?? bind(surface)
    shaders.set(key, shader)
    copies.push(shader)
  })
  if (shaders.size <= 1) return copies[0] ?? 0
  let index = 0
  return () => {
    const id = copies[index++]
    if (id === undefined) throw problem(call.name, "Missing a mirror placement")
    return id
  }
}

// Both inspection and drawing plan the effective surface bindings after named overrides.
export class Graph {
  readonly nodes = new Map<string, Node>()
  readonly layers = new Map<string, number>()
  private readonly readers: Array<Reader> = []
  private slots = 0
  private readonly mirrors = new Map<string, Map<string, Description>>()
  private resolve(input: Input["pass"], surface?: Plane): Description {
    const { mirror, ...rest } = input
    if (mirror !== "surface") return mirror ? { ...rest, mirror } : rest
    if (!surface) throw problem(input.name, "Missing a mirror surface")
    const family = this.mirrors.get(input.name) ?? new Map<string, Description>()
    this.mirrors.set(input.name, family)
    const key = JSON.stringify([equation(surface), input.exclude])
    const known = family.get(key)
    if (known) return known
    const name = family.size === 0 ? input.name : input.name + " [" + (family.size + 1) + "]"
    const pass = { ...rest, name, mirror: surface }
    family.set(key, pass)
    return pass
  }
  // A reflection has one bounce. Skip all other surface mirrors in that view,
  // both when ordering dependencies and when issuing GPU draw calls.
  omitted(node: Node) {
    return (node.automatic ? this.readers.filter((r) => r.automatic) : node.readers).map((r) => r.shader)
  }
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
  bind(call: Call, shader: number, layer: string | undefined, at: string, surface?: Plane) {
    const slots = new Map<string, number>()
    if (!call.passes) return slots
    const reader: Reader = { shader, layer, at, automatic: surface !== undefined, names: new Set() }
    this.readers.push(reader)
    for (const [key, output] of Object.entries(call.passes)) {
      const { channel } = output
      const pass = this.resolve(output.pass, surface)
      const automatic = output.pass.mirror === "surface"
      if (roles[channel] !== call.roles[key] || (channel === "mask") !== (output.layer !== undefined)) {
        throw problem(pass.name, "Bind " + key + " to a matching camera output")
      }
      const node: Node = this.nodes.get(pass.name) ?? { pass, automatic, outputs: new Map(), readers: [] }
      if (node.automatic !== automatic || (node.pass !== pass && JSON.stringify(node.pass) !== JSON.stringify(pass))) {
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
        if (node.automatic && reader.automatic) continue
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
  const normal = surface ? V.unit(surface.normal) : ([0, 0, 0] satisfies Vec3)
  const distance = surface ? V.dot(normal, surface.point) : 0
  const delta = V.dot(normal, view.eye) - distance
  const reflect = (v: Vec3) => V.subtract(v, scaled(normal, 2 * V.dot(normal, v)))
  const side = pass.mirror && delta < 0 ? -1 : 1
  const clip: readonly [number, number, number, number] = [...scaled(normal, side), -distance * side]
  if (!pass.mirror) return { ...view, clip, mirrored: false }
  return {
    ...view,
    clip,
    mirrored: true,
    eye: V.subtract(view.eye, scaled(normal, 2 * delta)),
    right: reflect(view.right),
    up: reflect(view.up),
    forward: reflect(view.forward),
  }
}
