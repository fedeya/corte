// The solid booleans behind Space.union, Space.subtract and Space.intersect and their tags, on
// Manifold (https://github.com/elalish/manifold, Apache-2.0): its WebAssembly build gives the same
// triangles on every machine, a closed result for closed operands, and settles faces that lie in
// one plane the same way every time.
import type { Mesh, Surface, Vec3 } from "@corte/core/Space"
import type * as Manifold from "manifold-3d"
import * as Effect from "effect/Effect"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"

/** How operands meet: all of them, the first without the rest, or what they share. */
export type Operation = "union" | "subtract" | "intersect"
/** An operand by its index among the leaves, or an operation on operands of its own. */
export type Tree = number | { readonly operation: Operation; readonly operands: ReadonlyArray<Tree> }

export type Reason = "open" | "edge" | "facing" | "mesh" | "size"
/** Why a boolean can't be made, which leaf is to blame when one is, and where. */
export interface Problem {
  readonly reason: Reason
  readonly message: string
  readonly leaf?: number
  readonly at?: Vec3
}

/** Which boolean a mesh drawn in a world is a piece of, and which of its operands brought it. */
export interface Piece {
  readonly operation: Operation
  /** The operand, counted from 0 among the boolean's leaves, nested booleans' included. */
  readonly operand: number
  readonly of: number
  /** How the film wrote the operand: `h.box`, `h.loft with a wall`, `h.mesh`. */
  readonly label: string
  readonly triangles: number
}
// A piece goes into the world as a mesh by the name its contents give it. What inspects the world
// reads that name back here: the boolean and operand it came from, for the pieces drawn lately.
const named = new Map<string, Piece>()
export const remember = (mesh: string, piece: Piece) => {
  named.delete(mesh)
  named.set(mesh, piece)
  for (const old of named.keys()) {
    if (named.size <= 4096) break
    named.delete(old)
  }
}
export const pieceOf = (mesh: string): Piece | undefined => named.get(mesh)

/** Manifold's WebAssembly didn't load: a broken install, never a film's mistake. */
class KernelUnavailable extends Schema.TaggedError<KernelUnavailable>()("KernelUnavailable", {
  cause: Schema.Defect(),
}) {
  override get message() {
    return "corte could not load Manifold's WebAssembly, which solid booleans run on"
  }
}

// The WebAssembly loads the first time a boolean runs, once a process, as the native addon does.
const load = Effect.tryPromise({
  try: async () => {
    const { default: instantiate } = await import("manifold-3d")
    const kernel = await instantiate()
    kernel.setup()
    return kernel
  },
  catch: (cause) => new KernelUnavailable({ cause }),
})

/** Manifold, loaded once and shared. A failure to load it is a broken install, not a film's mistake. */
export const kernel: Effect.Effect<Manifold.ManifoldToplevel> = Effect.runSync(Effect.cached(Effect.orDie(load)))

const isManifoldError = (error: unknown): error is { readonly code: Manifold.ErrorStatus } =>
  error instanceof Error && error.name === "ManifoldError" && "code" in error && typeof error.code === "string"

/** What's wrong with a mesh's arrays, if anything, before Manifold reads them. */
const arraysIssue = (mesh: Mesh): string | undefined => {
  const { positions, normals, triangles, uvs, colors, alphas } = mesh
  const vertices = positions.length / 3
  if (!Number.isInteger(vertices)) return `its positions are ${positions.length} numbers, not three a vertex`
  if (normals.length !== positions.length) return `it has ${normals.length / 3} normals for ${vertices} vertices`
  if (triangles.length % 3 !== 0) return `its triangles are ${triangles.length} indices, not three a triangle`
  if (uvs !== undefined && uvs.length !== vertices * 2) return `its uvs don't give two numbers to each vertex`
  if (colors !== undefined && colors.length !== vertices * 3) {
    return `its colors don't give three numbers to each vertex`
  }
  if (alphas !== undefined && alphas.length !== vertices) return `its alphas don't give one number to each vertex`
  for (const [index, value] of positions.entries()) {
    if (!Number.isFinite(value)) return `vertex ${Math.floor(index / 3)} is at ${value}, not a finite point`
  }
  for (const [index, corner] of triangles.entries()) {
    if (corner >= vertices) {
      return `triangle ${Math.floor(index / 3)} names vertex ${corner}, and it has ${vertices}`
    }
  }
  return undefined
}

const pointOf = (mesh: Mesh, vertex: number): Vec3 => [
  mesh.positions[vertex * 3] ?? 0,
  mesh.positions[vertex * 3 + 1] ?? 0,
  mesh.positions[vertex * 3 + 2] ?? 0,
]
const short = (value: number) => Number(value.toPrecision(6))
const round = (point: Vec3): Vec3 => [short(point[0]), short(point[1]), short(point[2])]

/**
 * Where a mesh Manifold refused isn't a closed surface, as Manifold sees one: corners within a
 * millionth of its size are one point, every edge has two triangles, and they run it opposite ways.
 */
const diagnose = (mesh: Mesh): Omit<Problem, "leaf"> => {
  const vertices = mesh.positions.length / 3
  let low = Infinity
  let high = -Infinity
  for (const value of mesh.positions) {
    low = Math.min(low, value)
    high = Math.max(high, value)
  }
  const step = Math.max(high - low, Number.MIN_VALUE) * 1e-6
  const welded = new Map<string, number>()
  const ids = new Uint32Array(vertices)
  for (let vertex = 0; vertex < vertices; vertex++) {
    const key = pointOf(mesh, vertex)
      .map((v) => Math.round(v / step))
      .join()
    const known = welded.get(key)
    if (known === undefined) welded.set(key, vertex)
    ids[vertex] = known ?? vertex
  }
  const edges = new Map<string, { count: number; forward: number; from: number; to: number }>()
  const { triangles } = mesh
  for (let index = 0; index < triangles.length; index += 3) {
    const corners = [0, 1, 2].map((k) => ids[triangles[index + k] ?? 0] ?? 0)
    if (new Set(corners).size < 3) continue
    for (let k = 0; k < 3; k++) {
      const from = corners[k] ?? 0
      const to = corners[(k + 1) % 3] ?? 0
      const key = from < to ? `${from},${to}` : `${to},${from}`
      const edge = edges.get(key) ?? { count: 0, forward: 0, from, to }
      edge.count++
      if (from < to) edge.forward++
      edges.set(key, edge)
    }
  }
  const middle = (from: number, to: number) => {
    const [a, b] = [pointOf(mesh, from), pointOf(mesh, to)]
    return round([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2])
  }
  for (const { count, forward, from, to } of edges.values()) {
    const at = middle(from, to)
    if (count === 1) {
      return {
        reason: "open",
        at,
        message: `it is open along an edge at [${at.join(", ")}]: a surface with no thickness has no inside to cut or join. Give it a wall with .wall({ thickness }), or close it with caps`,
      }
    }
    if (count > 2) {
      return {
        reason: "edge",
        at,
        message: `${count} of its triangles share an edge at [${at.join(", ")}], where a solid has two. Split it into solids that meet at faces, or make it one`,
      }
    }
    if (forward !== 1) {
      return {
        reason: "facing",
        at,
        message: `two of its triangles across an edge at [${at.join(", ")}] face opposite ways, so it has no inside. Turn the triangles that face in`,
      }
    }
  }
  return {
    reason: "edge",
    message: "it isn't a closed solid: some of its corners meet within a millionth of its size without being one point",
  }
}

const problem = (code: Manifold.ErrorStatus): Omit<Problem, "leaf"> =>
  code === "ResultTooLarge"
    ? { reason: "size", message: "the result has more triangles than Manifold can index" }
    : { reason: "mesh", message: `Manifold refused it: ${code}` }

/**
 * Each leaf's part of the boolean, in leaf order: the triangles of the result that came from its
 * surface, with its own vertex attributes interpolated along the cuts, its normals turned where a
 * subtraction turned it inside out, and each of its surfaces, with as many triangles as are left of
 * it, 0 included, so a name stays for `materials` even when the cut took all of it. Together the
 * pieces close the result: an edge where two pieces meet has the same corners in both.
 *
 * Leaves come in the result's coordinates, already placed.
 */
export const evaluate = (
  top: Manifold.ManifoldToplevel,
  tree: Tree,
  leaves: ReadonlyArray<Mesh>,
): Result.Result<ReadonlyArray<Mesh>, Problem> => {
  const colored = leaves.some((mesh) => mesh.colors !== undefined)
  const faded = leaves.some((mesh) => mesh.alphas !== undefined)
  // Position, normal, texture coordinates, then colors and alpha when any leaf has them, and last
  // the surface a vertex is on, the same all over a surface, so a triangle of the result says it.
  const colorAt = 8
  const alphaAt = colored ? 11 : 8
  const surfaceAt = alphaAt + (faded ? 1 : 0)
  const numProp = surfaceAt + 1
  const owned: Array<Manifold.Manifold> = []
  try {
    const first = top.Manifold.reserveIDs(Math.max(leaves.length, 1))
    const solids: Array<Manifold.Manifold> = []
    for (const [leaf, mesh] of leaves.entries()) {
      const wrong = arraysIssue(mesh)
      if (wrong !== undefined) return Result.fail({ reason: "mesh", leaf, message: wrong })
      // A corner two surfaces share is a corner of each, so each keeps its surface; Manifold welds
      // them again where it reads the solid.
      const ends: Array<number> = []
      let total = 0
      for (const { triangles } of mesh.surfaces ?? []) ends.push((total += triangles))
      const corners = mesh.triangles.length
      const properties = new Float32Array(corners * numProp)
      const triVerts = new Uint32Array(corners)
      const copies = new Map<number, number>()
      let surface = 0
      for (let corner = 0; corner < corners; corner++) {
        const triangle = Math.floor(corner / 3)
        while (surface < ends.length && triangle >= (ends[surface] ?? 0)) surface++
        const vertex = mesh.triangles[corner] ?? 0
        const key = vertex * (ends.length + 1) + surface
        let index = copies.get(key)
        if (index === undefined) {
          copies.set(key, (index = copies.size))
          const at = index * numProp
          for (let k = 0; k < 3; k++) {
            properties[at + k] = mesh.positions[vertex * 3 + k] ?? 0
            properties[at + 3 + k] = mesh.normals[vertex * 3 + k] ?? 0
            if (colored) properties[at + colorAt + k] = mesh.colors?.[vertex * 3 + k] ?? 1
          }
          properties[at + 6] = mesh.uvs?.[vertex * 2] ?? 0
          properties[at + 7] = mesh.uvs?.[vertex * 2 + 1] ?? 0
          if (faded) properties[at + alphaAt] = mesh.alphas?.[vertex] ?? 1
          properties[at + surfaceAt] = surface
        }
        triVerts[corner] = index
      }
      const input = new top.Mesh({
        numProp,
        vertProperties: properties.subarray(0, copies.size * numProp),
        triVerts,
        runIndex: Uint32Array.of(0, corners),
        runOriginalID: Uint32Array.of(first + leaf),
        // Its normals are normals: turned with it, and flipped where a subtraction turns it inside out.
        runFlags: Uint8Array.of(2),
      }).merge()
      try {
        const solid = new top.Manifold(input)
        owned.push(solid)
        solids.push(solid)
      } catch (error) {
        if (!isManifoldError(error)) throw error
        return Result.fail({ leaf, ...(error.code === "NotManifold" ? diagnose(mesh) : problem(error.code)) })
      }
    }
    const run = (node: Tree): Manifold.Manifold => {
      if (typeof node === "number") return solids[node] ?? top.Manifold.cube(0)
      const operands = node.operands.map(run)
      if (operands.length === 1 && operands[0] !== undefined) return operands[0]
      const made =
        node.operation === "union"
          ? top.Manifold.union(operands)
          : node.operation === "subtract"
            ? top.Manifold.difference(operands)
            : top.Manifold.intersection(operands)
      owned.push(made)
      return made
    }
    const result = run(tree)
    const status = result.status()
    if (status !== "NoError") return Result.fail(problem(status))
    return Result.succeed(pieces(result.getMesh(), leaves, first, { numProp, colorAt, alphaAt, surfaceAt }))
  } catch (error) {
    if (isManifoldError(error)) return Result.fail(problem(error.code))
    throw error
  } finally {
    for (const solid of owned) solid.delete()
  }
}

const pieces = (
  out: Manifold.Mesh,
  leaves: ReadonlyArray<Mesh>,
  first: number,
  layout: { readonly numProp: number; readonly colorAt: number; readonly alphaAt: number; readonly surfaceAt: number },
): ReadonlyArray<Mesh> => {
  const { numProp, colorAt, alphaAt, surfaceAt } = layout
  const runs = leaves.map((): Array<number> => [])
  for (let run = 0; run < out.runOriginalID.length; run++) {
    const leaf = (out.runOriginalID[run] ?? 0) - first
    const triangles = runs[leaf]
    if (triangles === undefined) continue
    const to = (out.runIndex[run + 1] ?? 0) / 3
    for (let triangle = (out.runIndex[run] ?? 0) / 3; triangle < to; triangle++) triangles.push(triangle)
  }
  return leaves.map((leaf, index) => {
    // The leaf's surfaces in order, and the triangles past the last of them in one of nothing.
    const listed = leaf.surfaces ?? []
    const surfaceOf = (triangle: number) =>
      Math.round(out.vertProperties[(out.triVerts[triangle * 3] ?? 0) * numProp + surfaceAt] ?? listed.length)
    const triangles = (runs[index] ?? [])
      .map((triangle) => ({ triangle, surface: surfaceOf(triangle) }))
      .sort((a, b) => a.surface - b.surface || a.triangle - b.triangle)
    const counts = new Array<number>(listed.length + 1).fill(0)
    for (const { surface } of triangles) counts[surface] = (counts[surface] ?? 0) + 1
    const remap = new Map<number, number>()
    const corners: Array<number> = []
    for (const { triangle } of triangles) {
      for (let k = 0; k < 3; k++) {
        const vertex = out.triVerts[triangle * 3 + k] ?? 0
        let mapped = remap.get(vertex)
        if (mapped === undefined) remap.set(vertex, (mapped = remap.size))
        corners.push(mapped)
      }
    }
    const vertices = remap.size
    const positions = new Float32Array(vertices * 3)
    const normals = new Float32Array(vertices * 3)
    const uvs = leaf.uvs === undefined ? undefined : new Float32Array(vertices * 2)
    const colors = leaf.colors === undefined ? undefined : new Float32Array(vertices * 3)
    const alphas = leaf.alphas === undefined ? undefined : new Float32Array(vertices)
    for (const [vertex, mapped] of remap) {
      const at = vertex * numProp
      for (let k = 0; k < 3; k++) {
        positions[mapped * 3 + k] = out.vertProperties[at + k] ?? 0
        normals[mapped * 3 + k] = out.vertProperties[at + 3 + k] ?? 0
        if (colors) colors[mapped * 3 + k] = out.vertProperties[at + colorAt + k] ?? 1
      }
      if (uvs) {
        uvs[mapped * 2] = out.vertProperties[at + 6] ?? 0
        uvs[mapped * 2 + 1] = out.vertProperties[at + 7] ?? 0
      }
      if (alphas) alphas[mapped] = out.vertProperties[at + alphaAt] ?? 1
    }
    const surfaces: Array<Surface> | undefined =
      listed.length === 0 ? undefined : listed.map((surface, k) => ({ ...surface, triangles: counts[k] ?? 0 }))
    const rest = counts[listed.length] ?? 0
    if (surfaces !== undefined && rest > 0) surfaces.push({ triangles: rest })
    return {
      positions,
      normals,
      triangles: Uint32Array.from(corners),
      ...(uvs === undefined ? {} : { uvs }),
      ...(colors === undefined ? {} : { colors }),
      ...(alphas === undefined ? {} : { alphas }),
      ...(leaf.doubleSided === undefined ? {} : { doubleSided: leaf.doubleSided }),
      ...(surfaces === undefined ? {} : { surfaces }),
    }
  })
}
