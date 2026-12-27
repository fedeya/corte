// h.union, h.subtract and h.intersect: the parts a boolean takes are made into one solid where the
// world is captured, then drawn as ordinary meshes, one for the faces each operand brings, so each
// is painted as its operand says. The world never holds the operation, only its pieces, and the
// same operands give the same pieces on any frame, thread or process.
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Record from "effect/Record"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as Renderer from "effect/ui/Renderer"
import { Shape, type Mesh, type Surface } from "@corte/core/Space"
import { isResource, placed } from "@corte/core/internal/space-engine"
import {
  drawnIn,
  type ElementNode,
  fieldsOf,
  ownerOf,
  type SceneTreeError,
  treeError,
  visible,
} from "@corte/core/internal/view"
import { build } from "@corte/geometry/internal/build"
import * as V from "@corte/runtime/Vector"
import * as M from "../engine/math.ts"
import { pose } from "../engine/pose.ts"
import {
  bakedDensity,
  bakedThickness,
  runsOf,
  surfaceOf,
  surfacePlacement,
  type DensityPlacement,
} from "../engine/surfaces.ts"
import { fingerprint, model } from "../engine/resources.ts"
import { texturesTag } from "../drawings.ts"
import { isCall } from "../shader.ts"
import { kernel, evaluate, type Cut, type Operation, type Problem, type Tree } from "../internal/solids.ts"
import { movesIssue } from "../solids.ts"
import { besideTag, painted, solidTag } from "../vocabulary.ts"
import * as Space from "../world.ts"
import { meshWithMaterials } from "./materials.ts"
import type { WorldResources } from "./resources.ts"

// What paints an operand's faces, as the builders hold it: the nearer an operand, the more it says.
interface Paint {
  readonly operand?: M.Affine
  readonly material?: unknown
  readonly materials?: Readonly<Record<string, unknown>>
  readonly shadow?: unknown
  readonly reflections?: unknown
  readonly ambient?: unknown
}
interface Leaf {
  readonly mesh: Mesh
  /** Key for geometry and surface boundaries, independent of this frame's paint. */
  readonly source: string
  readonly matrix: M.Affine
  readonly paint: Paint
  readonly label: string
  readonly at: string
}

const fields = (previous: unknown, next: unknown) => ({ ...fieldsOf(previous), ...fieldsOf(next) })
const participation = (value: unknown) => (typeof value === "boolean" ? { cast: value } : value)
const suppliesDensity = (paint: unknown) =>
  Predicate.hasProperty(paint, "volume") &&
  Predicate.hasProperty(paint.volume, "density") &&
  paint.volume.density !== undefined

const over = (outer: Paint, props: ElementNode["props"], matrix?: M.Affine): Paint => {
  const material = props["material"]
  const named = props["materials"]
  const shadow = props["shadow"]
  return {
    ...outer,
    ...(material === undefined ? {} : { material: painted(outer.material, material) }),
    ...(matrix && suppliesDensity(material) ? { operand: matrix } : {}),
    ...(!Predicate.isObject(named)
      ? {}
      : { materials: outer.materials === undefined ? named : Record.union(outer.materials, named, painted) }),
    // A boolean edits casting alone, as .shadow does on a part, and an object edits each choice.
    ...(shadow === undefined
      ? {}
      : { shadow: outer.shadow === undefined ? shadow : fields(participation(outer.shadow), participation(shadow)) }),
    ...(props["reflections"] === undefined ? {} : { reflections: props["reflections"] }),
    ...(props["ambient"] === undefined ? {} : { ambient: props["ambient"] }),
  }
}

const decodeShape = Schema.decodeUnknownResult(Shape)
const decodePlaced = Schema.decodeUnknownResult(Schema.Struct(placed))
const Placement = Schema.Struct({
  ...placed,
  reflections: Schema.optionalKey(Space.SharedReflections),
  ambient: Schema.optionalKey(Space.Ambient),
})
const decodePlacement = Schema.decodeUnknownEffect(Placement)
const decodeThing = Schema.decodeUnknownEffect(Space.Thing)

/** A mesh in its operand's place in the boolean: its points, normals and winding, the rest as it was. */
const place = (mesh: Mesh, matrix: M.Affine): Mesh => {
  const { normal, mirrored } = M.normalsOf(matrix)
  const m = (index: number) => matrix[index] ?? 0
  const k = (index: number) => normal[index] ?? 0
  const positions = new Float32Array(mesh.positions.length)
  const normals = new Float32Array(mesh.normals.length)
  for (let index = 0; index < positions.length; index += 3) {
    const [x, y, z] = [mesh.positions[index] ?? 0, mesh.positions[index + 1] ?? 0, mesh.positions[index + 2] ?? 0]
    positions[index] = m(0) * x + m(1) * y + m(2) * z + m(3)
    positions[index + 1] = m(4) * x + m(5) * y + m(6) * z + m(7)
    positions[index + 2] = m(8) * x + m(9) * y + m(10) * z + m(11)
    const [nx, ny, nz] = [mesh.normals[index] ?? 0, mesh.normals[index + 1] ?? 0, mesh.normals[index + 2] ?? 0]
    normals.set(
      V.unit([k(0) * nx + k(1) * ny + k(2) * nz, k(3) * nx + k(4) * ny + k(5) * nz, k(6) * nx + k(7) * ny + k(8) * nz]),
      index,
    )
  }
  const triangles = Uint32Array.from(mesh.triangles)
  // A mirrored operand's triangles turn the other way: turn them back.
  if (mirrored) {
    for (let index = 0; index + 2 < triangles.length; index += 3) {
      const second = triangles[index + 1] ?? 0
      triangles[index + 1] = triangles[index + 2] ?? 0
      triangles[index + 2] = second
    }
  }
  return { ...mesh, positions, normals, triangles }
}

// Manifold needs the surface boundaries, never the pictures, grid programs or samples.
// Reusing a mesh also reuses the fingerprint of just these geometry inputs.
const geometries = new WeakMap<Mesh, Mesh>()
const geometryOf = (mesh: Mesh): Mesh => {
  const known = geometries.get(mesh)
  if (known) return known
  const { tangents: _, scene: __, surfaces, ...kept } = mesh
  const geometry = { ...kept, ...(surfaces && { surfaces: surfaces.map(({ triangles }) => ({ triangles })) }) }
  geometries.set(mesh, geometry)
  return geometry
}

// Flattened glTF positions already include the node and fit. Keep those frames
// for the surfaces painted in node coordinates, even across a shared material.
const nodeSurfaces = (
  mesh: Mesh,
  matrix: M.Affine,
  paint: Paint,
  own: boolean,
  at: string,
): Result.Result<Mesh, string> => {
  const named = (name?: string) => name !== undefined && suppliesDensity(paint.materials?.[name])
  if (!mesh.scene || !(own || mesh.surfaces?.some((s) => named(s.name)))) return Result.succeed(mesh)
  const runs = runsOf(mesh)
  if (Result.isFailure(runs)) return Result.fail(runs.failure)
  const posed = pose(mesh, {}, at)
  if (Result.isFailure(posed)) return Result.fail(posed.failure.issue)
  const scene = mesh.scene
  const surfaces = runs.success.map((run) => {
    const surface = surfaceOf(run)
    if (!own && !named(run.name)) return surface
    const part = run.part === undefined ? undefined : scene.parts[run.part]
    const placed = part === undefined ? undefined : posed.success.nodes[part.node]
    const { node, transform } = surfacePlacement(mesh, run, placed)
    return node === undefined || !transform
      ? surface
      : { ...surface, bakedNode: { node, toObject: M.compose(matrix, transform) } }
  })
  return Result.succeed({ ...mesh, surfaces })
}

// The cut keeps triangle counts in operand order, including surfaces cut down to zero.
// Bind the current frame's surfaces after every cache lookup, including a miss.
const paintedPiece = (piece: Mesh, leaf: Leaf): Mesh => {
  const { operand } = leaf.paint
  if (!piece.surfaces && !operand) return piece
  const counts = piece.surfaces ?? [{ triangles: piece.triangles.length / 3 }]
  const surfaces = counts.map(({ triangles }, index) => {
    const original: (Surface & DensityPlacement) | undefined = leaf.mesh.surfaces?.[index]
    const { thicknessTransform, ...surface } = original ?? { triangles }
    return {
      ...surface,
      triangles,
      ...bakedThickness(leaf.matrix, surface.material, thicknessTransform),
      ...bakedDensity(leaf.matrix, surface),
      ...(operand && !surface.bakedNode ? { operandTransform: operand } : {}),
    }
  })
  return { ...piece, surfaces }
}

const usesVertices = (paint: unknown) =>
  Predicate.hasProperty(paint, "shader") &&
  isCall(paint.shader) &&
  paint.shader.program.attributes?.some((field) => field.step === "vertex") === true

// The last booleans made, by their operands, so a frame drawn again, or another frame of a still
// part, reuses what was made. A boolean's pieces are a function of its operands alone.
const made = new Map<string, Result.Result<ReadonlyArray<Cut>, Problem>>()
const remembered = 64
const piecesOf = (tree: Tree, leaves: ReadonlyArray<Leaf>) =>
  Effect.gen(function* () {
    const trace = leaves.map(
      ({ paint }) => usesVertices(paint.material) || Object.values(paint.materials ?? {}).some(usesVertices),
    )
    const key = JSON.stringify([tree, leaves.map(({ source, matrix }) => [source, matrix]), trace])
    const known = made.get(key)
    if (known !== undefined) {
      made.delete(key)
      made.set(key, known)
      return known
    }
    const top = yield* kernel
    const result = evaluate(
      top,
      tree,
      leaves.map(({ mesh, matrix }) => place(geometryOf(mesh), matrix)),
      trace,
    )
    made.set(key, result)
    for (const old of made.keys()) {
      if (made.size <= remembered) break
      made.delete(old)
    }
    return result
  })

const namesOf = (mesh: Mesh) => new Set((mesh.surfaces ?? []).flatMap(({ name }) => name ?? []))
const namesSaid = (names: ReadonlySet<string>) =>
  names.size === 0
    ? "Name a wall's back or rim, or give h.mesh a mesh with named surfaces, to paint them apart"
    : `Its surfaces are ${[...names].map((n) => `"${n}"`).join(", ")}`
// A name a boolean's materials say that none of its operands has, as a problem to report.
const unnamed = (props: ElementNode["props"], leaves: ReadonlyArray<Leaf>) => {
  const all = new Set(leaves.flatMap(({ mesh }) => [...namesOf(mesh)]))
  const missing = Object.keys(fieldsOf(props["materials"])).find((surface) => !all.has(surface))
  return missing === undefined ? undefined : `no operand has a surface named "${missing}". ${namesSaid(all)}`
}

const operandError = (node: ElementNode, at: string, problem: string) => treeError(problem, ownerOf(node) ?? at)

// The operands below a boolean, in order: leaves gathered into `leaves`, nested booleans as trees.
const gather = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<Renderer.ServerNode>,
  parent: string,
  matrix: M.Affine,
  paint: Paint,
  leaves: Array<Leaf>,
  refs: WorldResources,
  operation: Operation,
  // The booleans between the outermost one and these operands, to say where a leaf is.
  path: string,
): Effect.fn.Return<Array<Tree>, SceneTreeError> {
  const operands: Array<Tree> = []
  const name = `h.${operation}`
  for (const [node, at] of visible(nodes, parent)) {
    if (node._tag !== "Element") {
      return yield* treeError(`${name} takes solids: shapes, meshes and other booleans, not text`, parent)
    }
    if (node.tag === texturesTag) {
      refs.hold(node, at)
      continue
    }
    const here = drawnIn(node, at)
    if (node.tag === besideTag) {
      operands.push(...(yield* gather(node.children, here, matrix, paint, leaves, refs, operation, path)))
      continue
    }
    const local = decodePlaced(node.props)
    if (Result.isFailure(local)) return yield* operandError(node, here, `${name}: ${local.failure.message}`)
    if (local.success.target !== undefined || local.success.up !== undefined) {
      return yield* operandError(
        node,
        here,
        `${name}: an operand is turned in the boolean's own coordinates. Give it a rotation, not a target`,
      )
    }
    const placedMatrix = M.placeIn(matrix, local.success)
    if (node.tag === solidTag) {
      const inner = node.props["operation"]
      if (inner !== "union" && inner !== "subtract" && inner !== "intersect") {
        return yield* operandError(node, here, `${name}: a boolean needs an operation`)
      }
      const from = leaves.length
      const within = `${path}h.${inner} › `
      const nested = yield* gather(
        node.children,
        here,
        placedMatrix,
        over(paint, node.props, placedMatrix),
        leaves,
        refs,
        inner,
        within,
      )
      // A list is a union, including the empty solid. Keep it in place even as a subtraction base.
      if (nested.length === 0 && inner !== "union") {
        return yield* operandError(node, here, `h.${inner} needs at least one operand`)
      }
      const unknown = unnamed(node.props, leaves.slice(from))
      if (unknown !== undefined) return yield* operandError(node, here, `h.${inner}: ${unknown}`)
      operands.push({ operation: inner, operands: nested })
      continue
    }
    if (node.tag !== "space-mesh") {
      const what = node.tag === "space-text" ? "solid text" : node.tag.replace(/^space-/, "a ")
      return yield* operandError(
        node,
        here,
        `${name} takes solids: shapes, meshes and other booleans, and ${what} can't be one of them`,
      )
    }
    for (const kept of ["deformation", "field", "deformationError", "animation", "nodes"]) {
      if (node.props[kept] !== undefined) {
        return yield* operandError(
          node,
          here,
          `${name}: an operand is made into the solid once, so it can't ${kept === "animation" || kept === "nodes" ? "move its nodes" : "deform"}. Deform or animate the boolean's result instead, or leave it out`,
        )
      }
    }
    const reflections = node.props["reflections"]
    if (
      reflections === "planar" ||
      reflections === "mirror" ||
      (Predicate.isObject(reflections) && reflections["kind"] === "mirror")
    ) {
      return yield* operandError(node, here, `${name}: a solid isn't a flat mirror. Use "sky" or "surroundings"`)
    }
    const applied = over(paint, node.props, placedMatrix)
    const source = node.props["mesh"]
    let mesh: Mesh
    let key: string
    let label: string
    if (isResource(source)) {
      const value = source.data.value
      if (source.data.kind !== "mesh" || !("positions" in value)) {
        return yield* operandError(
          node,
          here,
          `${name}: read a model file with Space.read and give h.mesh its mesh: a boolean is made from triangles in hand`,
        )
      }
      const moving = movesIssue(value)
      if (moving !== undefined) return yield* operandError(node, here, `${name}: h.mesh: ${moving}`)
      const bound = nodeSurfaces(value, placedMatrix, applied, suppliesDensity(node.props["material"]), here)
      if (Result.isFailure(bound)) return yield* operandError(node, here, `${name}: h.mesh: ${bound.failure}`)
      mesh = bound.success
      key = "mesh/" + fingerprint(geometryOf(mesh))
      label = "h.mesh"
    } else {
      const decoded = decodeShape(source)
      if (Result.isFailure(decoded)) return yield* operandError(node, here, `${name}: ${decoded.failure.message}`)
      const shape = decoded.success
      if (
        shape.kind === "isosurface" ||
        shape.kind === "text" ||
        shape.kind === "points" ||
        shape.kind === "sprite" ||
        shape.kind === "ribbon"
      ) {
        return yield* operandError(
          node,
          here,
          `${name} takes solids, and h.${shape.kind} draws ${shape.kind === "text" ? "solid text the renderer shapes" : "cards that face the camera"}`,
        )
      }
      const made = Result.try(() => build(shape))
      if (Result.isFailure(made)) return yield* operandError(node, here, `${name}: ${String(made.failure)}`)
      mesh = made.success
      key = JSON.stringify(shape)
      label = `h.${shape.kind}` + ("wall" in shape && shape.wall !== undefined ? ` with a wall` : "")
    }
    const own = Object.keys(fieldsOf(node.props["materials"]))
    const names = new Set((mesh.surfaces ?? []).flatMap(({ name }) => name ?? []))
    const missing = own.find((surface) => !names.has(surface))
    if (missing !== undefined) {
      return yield* operandError(node, here, `${name}: ${label} has no surface named "${missing}". ${namesSaid(names)}`)
    }
    operands.push(leaves.length)
    leaves.push({
      mesh,
      source: key,
      matrix: placedMatrix,
      paint: applied,
      label: path + label,
      at: ownerOf(node) ?? here,
    })
  }
  return operands
})

/**
 * A boolean as a group in the world: placed as the boolean is, holding a thing for the faces each
 * operand brings, painted as the operand says over what the booleans round it say.
 */
export const solidPart = Effect.fnUntraced(function* (node: ElementNode, at: string, refs: WorldResources) {
  const operation = node.props["operation"]
  if (operation !== "union" && operation !== "subtract" && operation !== "intersect") {
    return yield* treeError("A boolean needs an operation", at)
  }
  const name = `h.${operation}`
  const leaves: Array<Leaf> = []
  // The outermost boolean's reflections and light from all round are its group's, which leaves its
  // own pieces out of what they see; what's inside it says them for its operands.
  const { reflections: _, ambient: __, ...props } = node.props
  const operands = yield* gather(node.children, at, M.identity, over({}, props), leaves, refs, operation, "")
  if (operands.length === 0) return yield* treeError(`${name} needs at least one operand`, at)
  const tree: Tree = { operation, operands }
  const found = yield* piecesOf(tree, leaves)
  if (Result.isFailure(found)) {
    const { leaf: index, message } = found.failure
    const leaf = index === undefined ? undefined : leaves[index]
    return yield* treeError(
      index === undefined || leaf === undefined
        ? `${name}: ${message}`
        : `${name}: operand ${index + 1} of ${leaves.length}, ${leaf.label}: ${message}`,
      leaf?.at ?? at,
    )
  }
  const pieces = found.success
  const unknown = unnamed(props, leaves)
  if (unknown !== undefined) return yield* treeError(`${name}: ${unknown}`, at)
  const things: Array<Space.Thing> = []
  for (const [index, { mesh: cut, vertices }] of pieces.entries()) {
    const leaf = leaves[index]
    // A piece of no triangles draws nothing and is still listed, so a cutter that misses shows.
    if (leaf === undefined) continue
    // A name the boolean paints reaches the pieces that have it; an operand's own names are its own.
    const piece = paintedPiece(cut, leaf)
    const names = namesOf(piece)
    const { materials, operand: _, ...paint } = leaf.paint
    const reaching = materials === undefined ? undefined : Record.filter(materials, (_, surface) => names.has(surface))
    const value = yield* meshWithMaterials(
      refs,
      { ...paint, ...(reaching === undefined || Record.isEmptyRecord(reaching) ? {} : { materials: reaching }) },
      model(piece),
      leaf.at,
      vertices,
    )
    const thing = yield* decodeThing(value).pipe(
      Effect.mapError((error) => treeError(`${name}: ${error.message}`, leaf.at)),
    )
    refs.pieces.set(thing, {
      operation,
      operand: index,
      of: leaves.length,
      label: leaf.label,
      triangles: piece.triangles.length / 3,
    })
    things.push(thing)
  }
  const placement = yield* decodePlacement(node.props).pipe(
    Effect.mapError((error) => treeError(`${name}: ${error.message}`, at)),
  )
  return { ...placement, things }
})
