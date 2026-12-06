import * as Result from "effect/Result"
import type { Material, Mesh, Surface } from "../space.ts"

// A mesh's surfaces, each a run of its triangles made of a material of its own: what a thing's or
// a part's material goes over, and how the GPU draws each run as a mesh of its own.

/** What a mesh's surfaces are mixed with: `outer` over `inner`, field by field, the coat's too. */
export const materialOver = (outer: Material | undefined, inner: Material | undefined): Material | undefined => {
  if (outer === undefined) return inner
  if (inner === undefined) return outer
  const coat =
    outer.coat === undefined || inner.coat === undefined ? (outer.coat ?? inner.coat) : { ...inner.coat, ...outer.coat }
  return { ...inner, ...outer, ...(coat === undefined ? {} : { coat }) }
}

/** A run of a mesh's triangles, from the `from`th to before the `to`th, and what it's made of. */
export interface Run extends Omit<Surface, "triangles"> {
  readonly from: number
  readonly to: number
}

/** A run as a surface again, `triangles` long. */
export const surfaceOf = ({ from, to, ...rest }: Run): Surface => ({ triangles: to - from, ...rest })

/**
 * A mesh's surfaces as runs of triangles that cover all of them: those past the last surface in
 * one more run, of nothing of their own. Each surface stays a run of its own, even beside one
 * alike: a thing may make it let light through, and what does is sorted run by run, by where
 * each is. Things that share a mesh are drawn together, so a run costs a draw, not a draw a thing.
 * Fails, saying so, when the surfaces count more triangles than the mesh has, or a surface counts
 * a part of one.
 */
export const runsOf = (mesh: Mesh): Result.Result<ReadonlyArray<Run>, string> => {
  const total = mesh.triangles.length / 3
  const runs: Array<Run> = []
  const add = (run: Run) => runs.push(run)
  let from = 0
  for (const { triangles, ...rest } of mesh.surfaces ?? []) {
    if (!Number.isInteger(triangles) || triangles < 0) {
      return Result.fail(`A surface counts ${triangles} triangles; it needs a whole number, 0 or more`)
    }
    const to = from + triangles
    if (to > total) {
      return Result.fail(`Its surfaces count ${to} triangles or more, and it has ${total}`)
    }
    if (to > from) add({ from, to, ...rest })
    from = to
  }
  if (from < total) add({ from, to: total })
  return Result.succeed(runs)
}

/** The triangles of a run as a mesh of their own, with only the vertices they use. */
export const pieceOf = (mesh: Mesh, { from, to }: Run): Mesh => {
  if (from === 0 && to * 3 === mesh.triangles.length) return mesh
  const renumbered = new Map<number, number>()
  const used: Array<number> = []
  const triangles = new Uint32Array((to - from) * 3)
  for (let corner = from * 3; corner < to * 3; corner++) {
    const vertex = mesh.triangles[corner] ?? 0
    let index = renumbered.get(vertex)
    if (index === undefined) {
      index = used.length
      renumbered.set(vertex, index)
      used.push(vertex)
    }
    triangles[corner - from * 3] = index
  }
  const take = (values: Float32Array, width: number) => {
    const out = new Float32Array(used.length * width)
    used.forEach((vertex, index) => out.set(values.subarray(vertex * width, vertex * width + width), index * width))
    return out
  }
  const { surfaces: _, ...rest } = mesh
  return {
    ...rest,
    positions: take(mesh.positions, 3),
    normals: take(mesh.normals, 3),
    triangles,
    ...(mesh.colors === undefined ? {} : { colors: take(mesh.colors, 3) }),
    ...(mesh.uvs === undefined ? {} : { uvs: take(mesh.uvs, 2) }),
    ...(mesh.tangents === undefined ? {} : { tangents: take(mesh.tangents, 4) }),
    ...(mesh.skin === undefined
      ? {}
      : { skin: { ...mesh.skin, joints: take(mesh.skin.joints, 4), weights: take(mesh.skin.weights, 4) } }),
  }
}
