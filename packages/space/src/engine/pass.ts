import { isPlane } from "@corte/core/internal/space-engine"
import * as M from "./math.ts"
import * as Detail from "./detail.ts"
import * as Groups from "./groups.ts"
import * as V from "@corte/runtime/Vector"
import * as Result from "effect/Result"
import { type Camera, type Mesh, type Vec3, InvalidPartError } from "@corte/core/Space"
import type { Group, Placement, Thing } from "../world.ts"

export const roles = { color: "passColor", depth: "passDepth", normal: "passNormal", mask: "passMask" } as const

export type Plane = { readonly point: Vec3; readonly normal: Vec3 }
const xyPlane = (m: M.Affine): Plane => {
  const x: Vec3 = [m[0] ?? 0, m[4] ?? 0, m[8] ?? 0]
  const y: Vec3 = [m[1] ?? 0, m[5] ?? 0, m[9] ?? 0]
  return { point: M.point(m, [0, 0, 0]), normal: V.unit(V.cross(x, y)) }
}
export const placedPlane = (placements: ReadonlyArray<Placement>): Plane =>
  xyPlane(placements.reduce<M.Affine>(M.placeIn, M.identity))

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
  displacement?: Envelope
  readonly automatic: boolean
  readonly pass: Description
  readonly outputs: Map<string, Channel>
  readonly readers: Array<Reader>
}
const problem = (name: string, issue: string) =>
  new InvalidPartError({ field: "shader", named: name, at: "passes." + name, issue })

// Only a surface-relative pass needs to visit copies before drawing. Use the same
// group, copy and target transforms as the draw, in the same order for each variant.
type Visit = (matrix: M.Affine, paint: Groups.Modulation) => void
// When counting detail for a view, traverse only the levels it chose on the way here.
export type Path = (visit: Visit, view?: M.View) => void
export const root: Path = (visit) => visit(M.identity, Groups.unchanged)
export const under =
  (parent: Path, group: Group, variant?: string, level?: number): Path =>
  (visit, view) =>
    parent(
      (matrix, paint) =>
        Groups.visitGroup(group, matrix, paint, (next, tint, name) => {
          if (variant !== name) return
          if (
            view &&
            level !== undefined &&
            "levels" in group &&
            Detail.levelAt(group.levels, Detail.pictureHeight(next, view)) !== level
          ) {
            return
          }
          visit(next, tint)
        }),
      view,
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

// Shader parameter names supplied by a film must start with a letter.
export const planar = (call: Call | null | undefined) => call?.params["_reflectionPlane"] !== undefined

// Compute the sheet's local bounds once, even among many placements.
const sheetBounds = (thing: Thing, vertices: Float32Array | undefined, margin: number) => {
  let left = Infinity,
    right = -Infinity,
    top = -Infinity,
    bottom = Infinity,
    height = 0
  if (vertices) {
    for (let i = 0; i < vertices.length; i += 3) {
      const x = vertices[i] ?? 0,
        y = vertices[i + 1] ?? 0
      left = Math.min(left, x)
      right = Math.max(right, x)
      bottom = Math.min(bottom, y)
      top = Math.max(top, y)
      height = Math.max(height, Math.abs(vertices[i + 2] ?? 0))
    }
  } else if (typeof thing.mesh !== "string" && thing.mesh.kind === "plane") {
    right = (thing.mesh.width ?? 1) / 2
    left = -right
    top = (thing.mesh.height ?? 1) / 2
    bottom = -top
  }
  return {
    height: height + margin,
    // Each row of the inverse transform is a face normal. Distance to
    // any separating face bounds distance to the sheet from below.
    gap(eye: Vec3, matrix: M.Affine) {
      const inverse = M.inverse(matrix)
      const [x, y] = M.point(inverse, eye)
      const dx = Math.max(left - x, x - right) - margin
      const dy = Math.max(bottom - y, y - top) - margin
      return Math.max(0, dx / Math.hypot(...inverse.slice(0, 3)), dy / Math.hypot(...inverse.slice(4, 7)))
    },
  }
}

interface Envelope {
  readonly height: number
  readonly slope: number
}
const combine = (a: Envelope | undefined, b: Envelope) =>
  a ? { height: Math.max(a.height, b.height), slope: Math.max(a.slope, b.slope) } : b

type Receiver = Plane & { displacement?: Envelope }

export const forReader = (
  call: Call,
  thing: Thing,
  mesh: Mesh | undefined,
  path: Path,
  at: string,
  bind: (plane?: Receiver) => number,
  moved?: Float32Array,
  eye?: Vec3,
): number | (() => number) => {
  if (!call.passes || !Object.values(call.passes).some((output) => output.pass.mirror === "surface")) return bind()
  if (planar(call) && typeof thing.mesh === "string" && (!mesh || !isPlane(mesh))) {
    throw new InvalidPartError({
      at,
      field: "mesh",
      named: thing.mesh,
      issue: 'Use "planar" with h.plane or h.mesh(Space.plane(...)), or choose "surroundings" for other meshes',
    })
  }
  const flat =
    typeof thing.mesh === "string"
      ? mesh && !mesh.scene && mesh.positions.every((v, i) => i % 3 !== 2 || v === 0)
      : thing.mesh.kind === "plane" && !thing.mesh.wall
  const needsFlat = Object.entries(call.passes).some(
    ([key, output]) => output.pass.mirror === "surface" && key !== "_reflectionColor" && key !== "_reflectionDepth",
  )
  if (!flat || (needsFlat && (thing.deformation || call.maxDisplacement > 0))) {
    throw new InvalidPartError({
      at,
      field: "shader",
      named: call.name,
      issue:
        "A surface mirror needs a flat XY plane. Use h.plane without deformation or supply an explicit mirror plane to Space.pass.",
    })
  }
  const sheet = planar(call) ? sheetBounds(thing, moved ?? mesh?.positions, call.maxDisplacement) : undefined
  const planes = new Map<string, Receiver>()
  const order: Array<Receiver> = []
  path((parent) => {
    const matrix = M.placeIn(parent, thing)
    const surface = xyPlane(matrix)
    if (Math.hypot(...surface.normal) === 0) throw problem(call.name, "Give the mirror nonzero width and height")
    const key = JSON.stringify(equation(surface))
    const plane: Receiver = planes.get(key) ?? surface
    if (sheet) {
      // Tangent motion stays in the plane, even under shear. Only the
      // component of local z along the transformed normal changes its height.
      const z: Vec3 = [matrix[2] ?? 0, matrix[6] ?? 0, matrix[10] ?? 0]
      const reach = sheet.height * Math.abs(V.dot(surface.normal, z))
      const gap = reach > 0 && eye ? sheet.gap(eye, matrix) : 0
      // Use the tighter separation. Near a distant pool's horizon the
      // infinite slab can touch the eye even when every vertex is far away.
      const distance = eye ? Math.abs(V.dot(surface.normal, V.subtract(eye, surface.point))) : 0
      const envelope =
        gap > Math.max(0, distance - reach) ? { height: 0, slope: reach / gap } : { height: reach, slope: 0 }
      plane.displacement = combine(plane.displacement, envelope)
    }
    planes.set(key, plane)
    order.push(plane)
  })
  if (planes.size <= 1) return order[0] ? bind(order[0]) : 0
  const shaders = new Map(Array.from(planes.values(), (plane) => [plane, bind(plane)] as const))
  const copies = order.map((plane) => shaders.get(plane))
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
  bind(call: Call, shader: number, layer: string | undefined, at: string, target?: Receiver | "post") {
    const slots = new Map<string, number>()
    if (!call.passes) return slots
    const surface = target === "post" ? undefined : target
    const reader: Reader = { shader, layer, at, automatic: surface !== undefined, names: new Set() }
    // A main-camera effect consumes a pass, but never runs inside any pass.
    if (target !== "post") this.readers.push(reader)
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
      if (
        automatic &&
        surface?.displacement !== undefined &&
        (key === "_reflectionColor" || key === "_reflectionDepth")
      ) {
        node.displacement = combine(node.displacement, surface.displacement)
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
          // Only the main view reads planar radiance. Secondary views still
          // need every camera input the surface shader itself requested.
          if (dependency && dependency.displacement === undefined) {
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
// Project both slab faces back through the rest mirror. Each face is a
// homography. With positive depth its extrema are at the corners or where
// the ray becomes parallel (zero shift). Coordinates in picture heights.
const padding = (
  name: string,
  view: M.View,
  aspect: number,
  n: Vec3,
  distance: number,
  { height: bound, slope }: Envelope,
) => {
  if (!view.perspective) throw problem(name, "Planar material reflections need a perspective camera")
  if (bound > 0 && !(distance > bound)) {
    throw problem(name, "Place the camera outside the plane's displacement envelope or reduce maxDisplacement")
  }
  let horizontal = 0,
    vertical = 0
  if (bound > 0 || slope > 0) {
    const nx = V.dot(n, view.right),
      ny = V.dot(n, view.up),
      nz = V.dot(n, view.forward)
    const f = view.scale
    // For an exterior sheet convert height / distance to height / depth
    // using the longest visible ray. Project both extremes about each axis.
    if (slope > 0) {
      const ratio = 2 * slope * Math.hypot(1, aspect / (2 * f), 0.5 / f)
      const z = 1 - ratio * Math.abs(nz)
      if (z > 0) {
        horizontal = (ratio * (f * Math.abs(nx) + (aspect / 2) * Math.abs(nz))) / z
        vertical = (ratio * (f * Math.abs(ny) + 0.5 * Math.abs(nz))) / z
      }
      // An exterior sheet can straddle the reflected eye. In that case
      // use the ordinary field of view and leave uncovered directions sky.
    }
    if (bound === 0) return { horizontal, vertical }
    for (const x of [-aspect / 2, aspect / 2]) {
      for (const y of [-0.5, 0.5]) {
        const toward = -nz - (nx * x + ny * y) / f
        if (toward <= 0) continue
        for (const h of [-bound, bound]) {
          const t = (distance - h) / toward
          const z = t - 2 * h * nz
          if (!(z > 0)) {
            throw problem(
              name,
              "The displacement envelope projects behind the reflected camera. Move the camera farther away or reduce maxDisplacement.",
            )
          }
          horizontal = Math.max(horizontal, Math.abs((x * t - 2 * h * f * nx) / z) - aspect / 2)
          vertical = Math.max(vertical, Math.abs((y * t - 2 * h * f * ny) / z) - 0.5)
        }
      }
    }
  }
  return { horizontal, vertical }
}

export const viewpoint = (pass: Description, camera: Camera, aspect: number, displacement?: Envelope) => {
  const view = M.viewOf(camera, aspect)
  const surface = pass.mirror ?? pass.clip
  const normal = surface ? V.unit(surface.normal) : ([0, 0, 0] satisfies Vec3)
  const distance = surface ? V.dot(normal, surface.point) : 0
  const delta = V.dot(normal, view.eye) - distance
  const reflect = (v: Vec3) => V.subtract(v, scaled(normal, 2 * V.dot(normal, v)))
  const side = pass.mirror && delta < 0 ? -1 : 1
  const clip: readonly [number, number, number, number] = [...scaled(normal, side), -distance * side]
  if (!pass.mirror) return { ...view, clip, mirrored: false, margin: undefined }
  const margin =
    displacement === undefined
      ? undefined
      : padding(pass.name, view, aspect, scaled(normal, side), Math.abs(delta), displacement)
  return {
    ...view,
    clip,
    mirrored: true,
    margin,
    eye: V.subtract(view.eye, scaled(normal, 2 * delta)),
    right: reflect(view.right),
    up: reflect(view.up),
    forward: reflect(view.forward),
  }
}
