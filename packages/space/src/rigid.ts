// Prepare a Space tree once. Only rigid groups change at playback. The renderer
// receives ordinary groups, with all their keys, materials and resources intact.
import { content, owner } from "@corte/core/internal/world"
import { placed } from "@corte/core/internal/space-engine"
import { Shape, type Mesh, type Vec3 } from "@corte/core/Space"
import { build } from "@corte/geometry/internal/build"
import * as V from "@corte/runtime/Vector"
import * as Schema from "effect/Schema"
import * as View from "effect/ui/View"
import { Entry, isLightTag } from "./vocabulary.ts"
import * as M from "./engine/math.ts"
import { Resource } from "./engine/resources.ts"
import { isLevelSet } from "./isosurface.ts"
import * as Rigid from "./rigid-model.ts"
import type { Content } from "./space.ts"

export type { Solid, Colliders, Shape, Start, Push, Joint, Hold, Stops } from "./rigid-model.ts"
type Node = View.Node<unknown, unknown>
type Poses = Readonly<Record<string, Rigid.Start>>
const placement = Schema.decodeUnknownSync(Schema.Struct(placed))
const isResource = Schema.is(Schema.instanceOf(Resource))
const geometry = Schema.decodeUnknownSync(Shape)
const origin: Vec3 = [0, 0, 0]

export class Invalid extends Schema.TaggedError<Invalid>()("Invalid", { body: Schema.String, reason: Schema.String }) {}
export class Unjoined extends Schema.TaggedError<Unjoined>()("Unjoined", {
  joint: Schema.String,
  reason: Schema.String,
}) {}
const fail = (body: string, reason: string): never => {
  throw new Invalid({ body, reason })
}
const unjoined = (joint: string, reason: string): never => {
  throw new Unjoined({ joint, reason })
}
const jointName = (node: Node) => {
  const linked = node._tag === "Element" ? node.props["joint"] : undefined
  return (Rigid.isLinked(linked) ? linked.joint.name : undefined) ?? "h.joint"
}

const axes = (m: M.Affine): V.Basis => [
  V.unit(M.direction(m, [1, 0, 0])),
  V.unit(M.direction(m, [0, 1, 0])),
  V.unit(M.direction(m, [0, 0, 1])),
]
const orthogonal = ([x, y, z]: V.Basis) => Math.abs(V.dot(x, y)) + Math.abs(V.dot(y, z)) + Math.abs(V.dot(x, z)) < 1e-9
const pose = (matrix: M.Affine) => ({ position: M.point(matrix, origin), rotation: V.turnsOf(axes(matrix)) })

// Convert between a group's coordinates and the simulation's world. A squash
// above a rotating body would shear it as it moves. Scale its children instead.
const parentFrame = (parent: M.Affine, name: string) => {
  const [scale, sy, sz] = M.axisScales(parent)
  const basis = axes(parent)
  if (scale <= 0 || !orthogonal(basis) || Math.max(Math.abs(sy - scale), Math.abs(sz - scale)) > scale * 1e-9) {
    return fail(
      name,
      "Put uneven or mirrored scales on the meshes inside h.rigidBody. Its parent must have a positive uniform scale",
    )
  }
  const center = M.point(parent, origin)
  const inverse = basis.flatMap((axis) => [...axis, -V.dot(axis, center)].map((n) => n / scale))
  return {
    scale,
    world: (local: Rigid.Start) => (parent === M.identity ? local : pose(M.placeIn(parent, local))),
    local: (world: Rigid.Start) => (parent === M.identity ? world : pose(M.placeIn(inverse, world))),
  }
}

const transformed = (mesh: Mesh, matrix: M.Affine): Mesh => {
  const positions = new Float32Array(mesh.positions.length)
  for (let i = 0; i < positions.length; i += 3) {
    positions.set(M.point(matrix, [mesh.positions[i] ?? 0, mesh.positions[i + 1] ?? 0, mesh.positions[i + 2] ?? 0]), i)
  }
  return { ...mesh, positions }
}

type Part = Rigid.Shape & Rigid.Start
const fitted = (shape: Rigid.Shape, matrix: M.Affine): Part => {
  if (shape.kind === "surface" || shape.kind === "hull") {
    return { kind: shape.kind, mesh: transformed(shape.mesh, matrix) }
  }
  const [x, y, z] = M.axisScales(matrix)
  const sx = Math.abs(x)
  const [a, b, c] = axes(matrix)
  const rotation = V.turnsOf([x < 0 ? V.cross(b, c) : a, b, c])
  const position = M.point(matrix, origin)
  if (orthogonal([a, b, c])) {
    if (shape.kind === "box") {
      return {
        kind: "box",
        width: (shape.width ?? 1) * sx,
        height: (shape.height ?? 1) * y,
        depth: (shape.depth ?? 1) * z,
        position,
        rotation,
      }
    }
    if (Math.abs(sx - z) <= sx * 1e-9) {
      const radius = (shape.radius ?? 0.5) * sx
      if (shape.kind === "cylinder") {
        return { kind: "cylinder", height: (shape.height ?? 1) * y, radius, position, rotation }
      }
      if (Math.abs(sx - y) <= sx * 1e-9) return { kind: "sphere", radius, position }
    }
  }
  return { kind: "hull", mesh: transformed(build(shape), matrix) }
}

const containsBody = (node: Node): boolean =>
  node._tag === "Element" && (node.tag === "space-rigid-body" || node.children.some(containsBody))

const isJoint = (node: Node) => node._tag === "Element" && node.tag === "space-joint"
const loose = "Put h.joint directly in the h.rigidBody it holds, not in a group or another part"

const infer = (name: string, node: Node, parent: M.Affine, moving: boolean, parts: Array<Part>) => {
  if (node._tag !== "Element") return fail(name, "A mounted view needs an explicit .collider(...) on h.rigidBody")
  if (isLightTag(node.tag)) return
  if (node.tag === "space-joint") return unjoined(jointName(node), loose)
  if (node.tag === "space-rigid-body") {
    return fail(name, "A rigid body cannot contain another body. Put them side by side in h.group")
  }
  const local = placement(node.props)
  if (local.target !== undefined) {
    return fail(
      name,
      "A world target can turn inside a moving body. Set a local rotation or give the body an explicit .collider(...)",
    )
  }
  const matrix = M.placeIn(parent, local)
  if (node.tag === "space-group") {
    for (const child of node.children) infer(name, child, matrix, moving, parts)
    return
  }
  const source = node.props["mesh"]
  const unsupported = () =>
    fail(name, "Give h.rigidBody a .collider(...) for this part, or use a solid mesh with fixed geometry")
  if (
    node.tag !== "space-mesh" ||
    isLevelSet(source) ||
    node.props["deformation"] !== undefined ||
    node.props["field"] !== undefined ||
    node.props["animation"] !== undefined ||
    node.props["nodes"] !== undefined
  ) {
    return unsupported()
  }
  if (isResource(source)) {
    if (source.data.kind !== "mesh" || !("positions" in source.data.value)) return unsupported()
    parts.push({ kind: moving ? "hull" : "surface", mesh: transformed(source.data.value, matrix) })
    return
  }
  const shape = geometry(source)
  switch (shape.kind) {
    case "text":
    case "isosurface":
    case "points":
    case "ribbon":
    case "sprite":
      return unsupported()
    case "box":
    case "sphere":
    case "cylinder":
      // A wall changes the collision surface. Use the same solid as the renderer.
      if ("wall" in shape) break
      parts.push(fitted(shape, matrix))
      return
    case "plane":
      if ("wall" in shape) break
      if (moving) return fail(name, "A moving plane has no thickness. Give it a box collider with depth")
      break
    case "extrude":
    case "lathe":
    case "loft":
    case "sweep":
    case "tube":
      break
  }
  parts.push({ kind: moving ? "hull" : "surface", mesh: transformed(build(shape), matrix) })
}

/**
 * A joint a body holds, in the simulation's units: its anchor in the body's own axes, scaled as its
 * colliders are, and a slide's stops and travel scaled with it. `scale` is how many simulation units one of
 * the body's group's is, to read a slide's travel back in the units it was given in.
 */
export interface Held {
  readonly name: string
  readonly body: string
  readonly joint: Rigid.Joint
  readonly scale: number
}
const scaled = (joint: Rigid.Joint, scale: number): Rigid.Joint => {
  const anchor = joint.anchor && ([joint.anchor[0] * scale, joint.anchor[1] * scale, joint.anchor[2] * scale] as const)
  const placed = anchor === undefined ? joint : { ...joint, anchor }
  if (placed.kind !== "slide") return placed
  const travel = placed.travel === undefined ? {} : { travel: placed.travel * scale }
  return placed.min === undefined
    ? { ...placed, ...travel }
    : { ...placed, ...travel, min: placed.min * scale, max: placed.max * scale }
}

export interface Assembly {
  readonly options: Rigid.Options
  readonly parts: ReadonlyArray<Part>
}
export const compile = <R, C extends boolean>(scene: Content<R, C>) => {
  const assemblies = new Map<string, Assembly>()
  const joints = new Map<string, Held>()
  const visit = (node: Node, parent: M.Affine): ((poses: Poses) => Node) => {
    if (node._tag !== "Element") return () => node
    if (node.tag === "space-joint") return unjoined(jointName(node), loose)
    if (node.tag === "space-group") {
      const matrix = M.placeIn(parent, placement(node.props))
      const children = node.children.map((child) => visit(child, matrix))
      return (poses) => ({ ...node, children: children.map((draw) => draw(poses)) })
    }
    if (node.tag !== "space-rigid-body") {
      if (node.children.some(containsBody)) {
        return fail("scene", "Place h.rigidBody directly in h.group. Make one body per copy when repeating parts")
      }
      return () => node
    }
    const { body, ...props } = node.props
    const options: Rigid.Options = Rigid.isBody(body) ? body.options : {}
    const name = options.name ?? node.elementKey ?? "body-" + (assemblies.size + 1)
    if (!name.trim() || assemblies.has(name)) return fail(name, "Give each h.rigidBody a unique non-empty .name(...)")
    const frame = parentFrame(parent, name)
    const parentScale = M.affine({ scale: frame.scale })
    const parts: Array<Part> = []
    const { collider, placement: driver, ...settings } = options
    const drawn = node.children.filter((child) => !isJoint(child))
    for (const child of node.children) {
      if (child._tag !== "Element" || !isJoint(child)) continue
      const linked = child.props["joint"]
      if (!Rigid.isLinked(linked)) return unjoined(name, "Make each joint with h.joint.hinge, .slide, .ball or .weld")
      const { name: given, ...joint } = linked.joint
      const called = given ?? name
      if (!called.trim() || joints.has(called)) {
        return unjoined(
          called,
          `Two joints are called "${called}". A joint is called by its body's name: give each joint of a body that holds several, or that shares a name with another joint, a unique name, as h.joint.hinge({ name, ... })`,
        )
      }
      joints.set(called, { name: called, body: name, joint: scaled(joint, frame.scale), scale: frame.scale })
    }
    if (collider !== undefined) {
      if (drawn.some(containsBody)) {
        return fail(name, "A rigid body cannot contain another body. Put them side by side in h.group")
      }
      for (const part of "kind" in collider ? [collider] : collider) {
        parts.push(fitted(part, M.placeIn(parentScale, part)))
      }
    } else {
      for (const child of drawn) infer(name, child, parentScale, options.kind !== "fixed", parts)
    }
    if (!parts.length) return fail(name, "Give h.rigidBody a mesh child or an explicit .collider(...)")
    const placedOptions =
      driver === undefined
        ? { ...settings, ...frame.world(settings) }
        : { ...settings, placement: (time: Parameters<typeof driver>[0]) => frame.world(driver(time)) }
    assemblies.set(name, { options: placedOptions, parts })
    return (poses) => {
      const actual = poses[name] ?? fail(name, "The recording has no pose for this body")
      return { ...node, tag: "space-group", props: { ...props, ...frame.local(actual) }, children: drawn }
    }
  }
  const root = View.toNode(scene[content])
  const draw = visit(root, M.identity)
  if (assemblies.size === 0) {
    return fail("scene", "Give Physics.simulate a tree of h.rigidBody elements, optionally inside h.group")
  }
  return {
    assemblies,
    joints,
    draw: (poses: Poses) => {
      const node = draw(poses)
      if (node._tag !== "Element") return fail("scene", "Give Physics.simulate an h.group or an h.rigidBody")
      return new Entry<never, "node", R, C>(scene[owner], node)
    },
  }
}
