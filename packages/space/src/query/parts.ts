// What a ray can meet in a tree of spatial parts: each mesh copy the renderer would draw, placed
// as it places it. The tree is read as the world's compiler reads it, by the same placement rule,
// shapes built by the same builder, poses and deformations solved by the same functions, so a
// query never keeps a second description of the scene.
import { isLevelSet } from "../isosurface.ts"
import type { ModelFile } from "@corte/core/Assets"
import * as Deform from "@corte/core/Deform"
import { type Mesh, Pose, Shape, type Vec3 } from "@corte/core/Space"
import { definition, isResource, placed, type Registered } from "@corte/core/internal/space-engine"
import { build } from "@corte/geometry/internal/build"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as View from "effect/ui/View"
import { texturesTag } from "../drawings.ts"
import { deform, restOf } from "../engine/deform.ts"
import { shapeKey } from "../engine/facing.ts"
import * as Copies from "../engine/copies.ts"
import * as Groups from "../engine/groups.ts"
import * as M from "../engine/math.ts"
import { localPlacement, pose } from "../engine/pose.ts"
import { runsOf } from "../engine/surfaces.ts"
import { isComputed } from "../computed.ts"
import { isCall } from "../shader.ts"
import { besideTag, levelTag } from "../vocabulary.ts"
import { Instance } from "../world.ts"
import { UnhittablePartError } from "./errors.ts"
import { evenScale, type Geometry, type Index, indexOf, indexOnce } from "./geometry.ts"

/**
 * One step from the roots to a copy: a keyed element round it, or its row in an `h.instances`. A
 * row with a `key` is the same copy at any `index`; one without is known by its `index`.
 */
export type Step =
  | { readonly kind: "element"; readonly key: string }
  | { readonly kind: "row"; readonly index: number; readonly key?: string }

/** The keys of the elements on the way to a copy, outermost first. */
export const keysOf = (path: ReadonlyArray<Step>) => path.flatMap((step) => (step.kind === "element" ? [step.key] : []))
/** The `h.instances` rows on the way to a copy, outermost first. */
export const rowsOf = (path: ReadonlyArray<Step>) =>
  path.flatMap((step) => {
    if (step.kind !== "row") return []
    const { index, key } = step
    return [key === undefined ? { index } : { index, key }]
  })

/** One placed copy of a mesh, or of a part of a model, as the renderer draws it. */
export interface Copy {
  readonly index: Index
  /** From the indexed geometry's coordinates into the world's, and back. */
  readonly matrix: M.Affine
  readonly inverse: M.Affine | undefined
  /** How much `matrix` scales, when it scales every direction alike. */
  readonly even: number | undefined
  /** How `matrix` turns normals. */
  readonly turn: M.Affine
  /** From the indexed geometry's coordinates into its thing's own: a model's node, posed. */
  readonly own: M.Affine
  readonly ownTurn: M.Affine
  /** Smooth normals of a deformed mesh, turned by the deformation. */
  readonly normals: Float32Array | undefined
  /** The keyed elements and the rows round it, outermost first. */
  readonly path: ReadonlyArray<Step>
  /** The first of the thing's triangles this geometry holds. */
  readonly offset: number
  /** The thing's whole mesh, whose surfaces and nodes name its triangles. */
  readonly whole: Mesh
}

type Node = View.Node<unknown, unknown>
type Element = View.Element<unknown, unknown>
const decodePlacement = Schema.decodeUnknownResult(Schema.Struct(placed))
const decodeRows = Schema.decodeUnknownResult(Schema.Array(Instance).check(Groups.distinctKeys))
const decodeShape = Schema.decodeUnknownResult(Shape)
const decodePose = Schema.decodeUnknownResult(Pose)
// What `.deform` keeps: a grid, or a field's name and its encoded numbers, as the world decodes it.
const decodeBending = Schema.decodeUnknownResult(
  Schema.Union([Schema.toType(Deform.Grid), Schema.Struct({ name: Schema.NonEmptyString, params: Schema.Json })]),
)

const refuse = (at: string, issue: string): never => {
  throw new UnhittablePartError({ at, issue })
}
const isRefusal = Schema.is(UnhittablePartError)

const describe = (at: string, node: Node) =>
  node._tag === "Element" && node.elementKey !== undefined ? `${at} "${node.elementKey}"` : at

// A material that moves vertices or cuts holes on the GPU draws a surface no triangle here holds.
const shaderIssue = (material: unknown): string | undefined => {
  if (!Predicate.hasProperty(material, "shader") || !isCall(material.shader)) return undefined
  const { program } = material.shader
  if (program.vertex !== undefined) {
    return `Its material's shader "${program.name}" moves its vertices on the GPU, where a query can't follow them. Query a part without the vertex stage, or move the vertices with .deform, which a query follows`
  }
  if (program.cutout !== undefined) {
    return `Its material's shader "${program.name}" cuts holes in it on the GPU, where a query can't see them. Query a part without the cutout stage`
  }
  return undefined
}

const placementOf = (element: Element, at: string) => {
  const decoded = decodePlacement(element.props)
  return Result.isFailure(decoded) ? refuse(at, decoded.failure.message) : decoded.success
}

const isMesh = (value: Mesh | ModelFile): value is Mesh => "positions" in value

// A shape built anew each frame from the same numbers is the same shape: it's built, and its
// triangles indexed, once while it's among the shapes used last.
const shapes = new Map<string, Mesh>()
const shapesKept = 256
const shapeMesh = (key: string, make: () => Mesh): Mesh => {
  const known = shapes.get(key)
  if (known !== undefined) {
    // The most recently used last, so the one used longest ago goes first.
    shapes.delete(key)
    shapes.set(key, known)
    return known
  }
  const made = make()
  shapes.set(key, made)
  if (shapes.size > shapesKept) {
    const oldest = shapes.keys().next()
    if (oldest.done !== true) shapes.delete(oldest.value)
  }
  return made
}

const meshOf = (element: Element, at: string) => {
  const source = element.props["mesh"]
  if (isLevelSet(source)) {
    return refuse(
      at,
      "Space.isosurface builds triangles on the GPU. Query the original solid or leave the surface out of the query",
    )
  }
  if (isResource(source)) {
    const { data } = source
    if (data.kind !== "mesh" || !isMesh(data.value)) {
      return refuse(
        at,
        "Its model is a file the renderer reads. Read it once with Space.read, in a layer or the timeline, and draw that mesh, so the query has its triangles",
      )
    }
    return { geometry: data.value }
  }
  const decoded = decodeShape(source)
  if (Result.isFailure(decoded)) return refuse(at, decoded.failure.message)
  const shape = decoded.success
  switch (shape.kind) {
    case "sprite":
    case "ribbon":
      return refuse(
        at,
        `h.${shape.kind} faces each camera, so it has no surface of its own to meet. Leave it out of the parts you query`,
      )
    case "isosurface":
      return refuse(at, "Space.isosurface builds triangles on the GPU")
    case "points":
      return refuse(
        at,
        "h.points draws dots that face each camera, with no surface to meet. Leave it out of the parts you query",
      )
    case "text":
      return refuse(at, "Solid text is shaped by the renderer. Leave it out of the parts you query")
    default: {
      return { geometry: shapeMesh(shapeKey(shape), () => build(shape)) }
    }
  }
}

// What a part adds where it's placed: read once, however many copies of it a batch places.
type Place = (out: Array<Copy>, parent: M.Affine, path: ReadonlyArray<Step>) => void

const addCopy = (
  out: Array<Copy>,
  index: Index,
  matrix: M.Affine,
  own: M.Affine,
  path: ReadonlyArray<Step>,
  offset: number,
  whole: Mesh,
  normals?: Float32Array,
): void => {
  const turn = M.normalsOf(matrix).normal
  const inverse = M.inverse(matrix)
  let forward = 0
  let back = 0
  for (let i = 0; i < 12; i++) {
    if (i % 4 === 3) continue
    forward = Math.max(forward, Math.abs(matrix[i] ?? 0))
    back = Math.max(back, Math.abs(inverse[i] ?? 0))
  }
  // A line or point has no surface. Its cofactors vanish even when rounding a
  // rotated group leaves a tiny nonzero determinant. Ignore translation here.
  if (turn.every((value) => Math.abs(value) <= 8 * Number.EPSILON * forward * forward)) return
  // A flattened group can still have faces. Test those in world coordinates
  // when the inverse is absent or its condition number leaves no useful digits.
  const invertible = inverse.every(Number.isFinite) && forward * back * Number.EPSILON < 0.1
  out.push({
    index,
    matrix,
    inverse: invertible ? inverse : undefined,
    even: evenScale(matrix),
    turn,
    own,
    ownTurn: own === M.identity ? identityTurn : M.normalsOf(own).normal,
    normals,
    path,
    offset,
    whole,
  })
}
const identityTurn = M.normalsOf(M.identity).normal
const nothing: Place = () => {}

const each =
  (places: ReadonlyArray<Place>): Place =>
  (out, parent, path) => {
    for (const place of places) place(out, parent, path)
  }

// Copies given as columns, a row each, as a query reads them: the GPU places them for a picture,
// and a query on the CPU meets each where its row puts it. Columns the GPU computes aren't here.
const rowsOfColumns = (columns: unknown): Result.Result<unknown, string> => {
  const checked = Copies.check(columns)
  if (Result.isFailure(checked)) return checked
  const { count, scaleSize } = checked.success
  const { positions, rotations, scales } = checked.success.columns
  if (isComputed(positions) || isComputed(rotations) || isComputed(scales)) {
    return Result.fail(
      "The GPU computes these copies' places, which a query on the CPU can't read: give h.instances its columns as Float32Arrays, or rows, to query each copy",
    )
  }
  const triple = (column: Float32Array, i: number): Vec3 => [
    column[i * 3] ?? 0,
    column[i * 3 + 1] ?? 0,
    column[i * 3 + 2] ?? 0,
  ]
  return Result.succeed(
    Array.from({ length: count }, (_, i) => ({
      position: triple(positions, i),
      ...(rotations === undefined ? {} : { rotation: triple(rotations, i) }),
      ...(scales === undefined ? {} : { scale: scaleSize === 1 ? (scales[i] ?? 1) : triple(scales, i) }),
    })),
  )
}

const compile = (node: Node, at: string): Place => {
  if (!Predicate.hasProperty(node, "_tag")) {
    return refuse(at, "It isn't a spatial part: give the parts Space.tags or a Space.view's h builds")
  }
  if (node._tag === "Text") return nothing
  if (node._tag !== "Element") {
    return refuse(
      at,
      "A Space.view call is drawn where the renderer mounts it. Query the parts it draws: write them in a function that the view and the query both call",
    )
  }
  const place = element(node, describe(at, node))
  const key = node.elementKey
  if (key === undefined) return place
  const step: Step = { kind: "element", key }
  return (out, parent, path) => place(out, parent, [...path, step])
}

const element = (node: Element, here: string): Place => {
  const children = (of: ReadonlyArray<Node> = node.children, from = here) =>
    each(of.map((child, i) => compile(child, `${from}.children[${i}]`)))
  switch (node.tag) {
    case texturesTag:
    case "space-point":
    case "space-spot":
    case "space-rect-area":
    case "space-lights":
      return nothing
    case besideTag:
    case "space-world":
      return children()
    case "space-group": {
      const placement = placementOf(node, here)
      const inner = children()
      return (out, parent, path) => inner(out, M.placeIn(parent, placement), path)
    }
    case "space-detail": {
      // The finest level is the part; the coarser ones stand in for it where a view's picture is
      // too small to tell them apart. A ray isn't a view, so it hits the part itself.
      const placement = placementOf(node, here)
      const finest = node.children.find((level): level is Element => level._tag === "Element" && level.tag === levelTag)
      if (finest === undefined) {
        return refuse(here, "Give h.detail its versions with .levels([{ pictureHeight, children }, …])")
      }
      const inner = children(finest.children, `${here}.children[${node.children.indexOf(finest)}]`)
      return (out, parent, path) => inner(out, M.placeIn(parent, placement), path)
    }
    case "space-solid":
      return refuse(
        here,
        "A solid operation builds its triangles during preparation. Use Space.union, Space.subtract or Space.intersect in the timeline and query h.mesh with the resulting mesh",
      )
    case "space-rigid-body":
      return refuse(
        here,
        "A rigid body is placed by its simulation. Query the parts Physics.at(recording, time) draws at that moment",
      )
    case "space-text":
      return refuse(here, "Solid text is shaped by the renderer. Leave it out of the parts you query")
    case "instances": {
      const placement = placementOf(node, here)
      const given = node.props["placements"] ?? []
      const placements = Copies.isColumns(given) ? rowsOfColumns(given) : Result.succeed(given)
      if (Result.isFailure(placements)) return refuse(here, placements.failure)
      const decoded = decodeRows(placements.success)
      if (Result.isFailure(decoded)) return refuse(here, decoded.failure.message)
      const rows = decoded.success
      // Each template is read once, and placed at every row that shows it.
      const templates = new Map<string | undefined, Place>()
      if (node.props["templates"] === "variants") {
        node.children.forEach((child, i) => {
          if (child._tag === "Element" && child.tag === "instance-variant" && typeof child.props["name"] === "string") {
            templates.set(child.props["name"], children(child.children, `${here}.children[${i}]`))
          }
        })
      } else templates.set(undefined, children())
      return (out, parent, path) => {
        const base = M.placeIn(parent, placement)
        rows.forEach((row, i) => {
          // A copy with nothing left to show isn't drawn, so it isn't met.
          if (Groups.coverage(row) <= 0) return
          const step: Step = { kind: "row", index: i, ...(row.key === undefined ? {} : { key: row.key }) }
          templates.get(row.variant)?.(out, M.placeIn(base, row), [...path, step])
        })
      }
    }
    case "space-mesh":
      return meshPart(node, here)
    default:
      return refuse(here, `A ${node.tag} isn't a spatial part`)
  }
}

const meshPart = (node: Element, here: string): Place => {
  for (const reason of ["deformationError", "pointsError"]) {
    const issue = node.props[reason]
    if (typeof issue === "string") return refuse(here, issue)
  }
  const material = node.props["material"]
  const paints = Predicate.isObject(node.props["materials"]) ? Object.values(node.props["materials"]) : []
  for (const paint of [material, ...paints]) {
    const issue = shaderIssue(paint)
    if (issue !== undefined) return refuse(here, issue)
  }
  const placement = placementOf(node, here)
  const { geometry: mesh } = meshOf(node, here)
  const deformation = node.props["deformation"]
  const posed = node.props["animation"] !== undefined || node.props["nodes"] !== undefined
  const scene = mesh.scene
  if (scene?.skin !== undefined) {
    return refuse(
      here,
      "A skinned model bends on the GPU, where a query can't follow it. Query a rigid model, or one without a skeleton",
    )
  }
  if (scene !== undefined && deformation !== undefined) {
    return refuse(
      here,
      "A deformed model bends part by part on the GPU. Query an undeformed model, or deform a mesh made in code",
    )
  }
  if (posed && scene !== undefined) {
    if (scene.parts.some((part) => part.morph !== undefined)) {
      return refuse(here, "A posed model with morph targets is blended on the GPU, where a query can't follow it")
    }
    const controls = decodePose({
      ...(node.props["animation"] === undefined ? {} : { animation: node.props["animation"] }),
      ...(node.props["nodes"] === undefined ? {} : { nodes: node.props["nodes"] }),
    })
    if (Result.isFailure(controls)) return refuse(here, controls.failure.message)
    const solved = pose(mesh, controls.success, here)
    if (Result.isFailure(solved)) return refuse(here, solved.failure.issue)
    const pieces = scene.parts.flatMap((part) => {
      const transform = solved.success.nodes[part.node]
      if (transform === undefined || transform.visible === false || part.local === undefined) return []
      return [{ index: indexOf(part.local), own: localPlacement(mesh, transform.matrix), from: part.from }]
    })
    return (out, parent, path) => {
      const matrix = M.placeIn(parent, placement)
      for (const { index, own, from } of pieces) {
        addCopy(out, index, M.compose(matrix, own), own, path, from, mesh)
      }
    }
  }
  if (deformation === undefined) {
    const index = indexOf(mesh)
    return (out, parent, path) => addCopy(out, index, M.placeIn(parent, placement), M.identity, path, 0, mesh)
  }
  // Deformed as the renderer deforms it: by the same field or grid, from the same rest. The same
  // mesh bent by the same field with the same numbers is the same surface, indexed once.
  const decodedBending = decodeBending(deformation)
  if (Result.isFailure(decodedBending)) return refuse(here, decodedBending.failure.message)
  const bending = decodedBending.success
  const field = node.props["field"]
  const owner = isResource(field) && field.data.kind === "field" ? field.data.value : undefined
  const fields: Array<Registered> = owner === undefined ? [] : [{ name: owner.name, [definition]: owner }]
  const bent = deformed(mesh, owner, JSON.stringify(deformation), () => {
    const palette: Array<number> = []
    const moved = deform(mesh, restOf(mesh), fields, bending, palette, -1, (issue) => refuse(here, issue))
    const normals = new Float32Array(mesh.normals.length)
    for (let vertex = 0; vertex < normals.length / 3; vertex++) {
      // The frame each point is carried by turns its normal by its cofactors.
      const f = (k: number) => palette[vertex * 16 + k] ?? 0
      const x: Vec3 = [f(0), f(1), f(2)]
      const y: Vec3 = [f(4), f(5), f(6)]
      const z: Vec3 = [f(8), f(9), f(10)]
      const n = (k: number) => mesh.normals[vertex * 3 + k] ?? 0
      const yz = cross(y, z)
      const zx = cross(z, x)
      const xy = cross(x, y)
      for (let axis = 0; axis < 3; axis++) {
        normals[vertex * 3 + axis] = n(0) * (yz[axis] ?? 0) + n(1) * (zx[axis] ?? 0) + n(2) * (xy[axis] ?? 0)
      }
    }
    const shaped: Geometry = {
      positions: moved.positions,
      normals,
      triangles: mesh.triangles,
      ...(mesh.uvs ? { uvs: mesh.uvs } : {}),
    }
    return { index: indexOnce(shaped), normals }
  })
  const { index, normals } = bent
  return (out, parent, path) => addCopy(out, index, M.placeIn(parent, placement), M.identity, path, 0, mesh, normals)
}

// The bendings of each mesh kept: by the field's definition and its encoded numbers, a few at a
// time, as a shutter's samples or a frame's several questions ask for the same ones.
interface Bent {
  readonly owner: unknown
  readonly index: Index
  readonly normals: Float32Array
}
const bendings = new WeakMap<Mesh, Map<string, Bent>>()
const bendingsKept = 8
const deformed = (mesh: Mesh, owner: unknown, key: string, make: () => Omit<Bent, "owner">): Bent => {
  let kept = bendings.get(mesh)
  if (kept === undefined) {
    kept = new Map()
    bendings.set(mesh, kept)
  }
  const known = kept.get(key)
  if (known !== undefined && known.owner === owner) return known
  const made = { owner, ...make() }
  kept.delete(key)
  kept.set(key, made)
  if (kept.size > bendingsKept) {
    const oldest = kept.keys().next()
    if (oldest.done !== true) kept.delete(oldest.value)
  }
  return made
}

/** Every copy of every mesh in `roots`, placed in the world, as the renderer would draw them. */
export const copiesOf = (roots: ReadonlyArray<Node>): Result.Result<ReadonlyArray<Copy>, UnhittablePartError> => {
  try {
    const out: Array<Copy> = []
    roots.forEach((root, i) => compile(root, `parts[${i}]`)(out, M.identity, []))
    return Result.succeed(out)
  } catch (error) {
    if (isRefusal(error)) return Result.fail(error)
    throw error
  }
}

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

// The name of the surface and of the model node each triangle of a mesh is in.
const namesOf = new WeakMap<Mesh, (triangle: number) => { surface?: string; node?: string }>()
export const namesAt = (mesh: Mesh): ((triangle: number) => { surface?: string; node?: string }) => {
  let names = namesOf.get(mesh)
  if (names !== undefined) return names
  const runs = runsOf(mesh)
  const list = Result.isSuccess(runs) ? runs.success : []
  names = (triangle) => {
    // Runs are in order and touch: halve to the one holding it.
    let lo = 0
    let hi = list.length - 1
    while (lo <= hi) {
      const middle = (lo + hi) >> 1
      const run = list[middle]
      if (run === undefined) break
      if (triangle < run.from) hi = middle - 1
      else if (triangle >= run.to) lo = middle + 1
      else {
        const part = run.part === undefined ? undefined : mesh.scene?.parts[run.part]
        const node = part === undefined ? undefined : mesh.scene?.nodes[part.node]?.name
        return { ...(run.name === undefined ? {} : { surface: run.name }), ...(node === undefined ? {} : { node }) }
      }
    }
    return {}
  }
  namesOf.set(mesh, names)
  return names
}
