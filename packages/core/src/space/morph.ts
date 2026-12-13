import type { ModelScene, Vec3 } from "../space.ts"
import { cross, subtract, unit } from "./math.ts"

export type Morph = NonNullable<ModelScene["parts"][number]["morph"]>["geometry"]

/** Normals for every point, each the sum of the faces around it, so the surface shades smooth. */
export const smoothNormals = (positions: ArrayLike<number>, triangles: ArrayLike<number>): Float32Array => {
  const normals = new Float32Array(positions.length)
  const point = (index: number): Vec3 => [
    positions[index * 3] ?? 0,
    positions[index * 3 + 1] ?? 0,
    positions[index * 3 + 2] ?? 0,
  ]
  for (let triangle = 0; triangle + 2 < triangles.length; triangle += 3) {
    const corners = [triangles[triangle] ?? 0, triangles[triangle + 1] ?? 0, triangles[triangle + 2] ?? 0]
    const [a = 0, b = 0, c = 0] = corners
    const facing = cross(subtract(point(b), point(a)), subtract(point(c), point(a)))
    for (const index of corners) {
      for (let axis = 0; axis < 3; axis++) {
        normals[index * 3 + axis] = (normals[index * 3 + axis] ?? 0) + (facing[axis] ?? 0)
      }
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const [x, y, z] = unit([normals[index] ?? 0, normals[index + 1] ?? 0, normals[index + 2] ?? 0])
    normals.set([x, y, z], index)
  }
  return normals
}

// Only allocate streams affected by an active target. Primitives may omit
// attributes independently. All weights are absolute, including negative ones.
export const blend = (geometry: Morph, weights: ReadonlyArray<number>) => {
  const { base, targets, tint } = geometry
  let positions: Float32Array | undefined
  let normals: Float32Array | undefined
  let tangents: Float32Array | undefined
  let colors: Float32Array | undefined
  let alpha = geometry.alpha
  let uvs: Float32Array | undefined
  const offset = (out: Float32Array, delta: Float32Array, weight: number) => {
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + weight * (delta[i] ?? 0)
  }
  for (const [index, target] of targets.entries()) {
    const weight = weights[index] ?? 0
    if (weight === 0) continue
    if (target.positions) offset((positions ??= base.positions.slice()), target.positions, weight)
    if (target.normals) offset((normals ??= base.normals.slice()), target.normals, weight)
    if (target.tangents) offset((tangents ??= new Float32Array(base.positions.length)), target.tangents, weight)
    if (target.uvs && base.uvs) offset((uvs ??= base.uvs.slice()), target.uvs, weight)
    if (target.colors && base.colors) {
      if (colors === undefined) {
        colors = base.colors.slice()
        alpha = geometry.alpha?.slice() ?? new Float32Array(base.positions.length / 3).fill(1)
      }
      for (let i = 0; i < colors.length; i++) {
        const channel = i % 3
        const first = 4 * Math.floor(i / 3)
        colors[i] = (colors[i] ?? 0) + weight * (target.colors[first + channel] ?? 0) * (tint[channel] ?? 1)
        if (channel === 0 && alpha) alpha[i / 3] = (alpha[i / 3] ?? 1) + weight * (target.colors[first + 3] ?? 0)
      }
    }
  }
  if (positions && geometry.generateNormals) normals = smoothNormals(positions, base.triangles)
  if (colors) {
    for (let i = 0; i < colors.length; i++) colors[i] = Math.max(0, Math.min(tint[i % 3] ?? 1, colors[i] ?? 0))
    if (alpha) for (let i = 0; i < alpha.length; i++) alpha[i] = Math.max(0, Math.min(1, alpha[i] ?? 1))
  }
  if (!positions && !normals && !tangents && !uvs && !colors && !alpha) return undefined
  return {
    positions: positions ?? base.positions,
    normals: normals ?? base.normals,
    tangents,
    uvs: uvs ?? base.uvs,
    colors: colors ?? base.colors,
    alpha,
  }
}

// One record per source vertex, shared by all material runs and tangent
// splits. The last component points to the next stage in skin.wgsl.
export const writeMorph = (
  shape: NonNullable<ReturnType<typeof blend>>,
  palette: Array<number>,
  next: number,
  fail: (reason: string) => never,
) => {
  const { positions, normals, tangents, uvs, colors, alpha } = shape
  const start = palette.length / 16
  if (start + positions.length / 3 > 2 ** 21) {
    return fail(
      "The exposure exceeds 128 MiB of joints and moved vertices. Reduce the mesh resolution or share placements.",
    )
  }
  for (let i = 0; i < positions.length / 3; i++) {
    const j = 3 * i
    palette.push(
      positions[j] ?? 0,
      positions[j + 1] ?? 0,
      positions[j + 2] ?? 0,
      1 + (alpha?.[i] ?? 1),
      normals[j] ?? 0,
      normals[j + 1] ?? 0,
      normals[j + 2] ?? 0,
      uvs?.[2 * i] ?? 0,
      tangents?.[j] ?? 0,
      tangents?.[j + 1] ?? 0,
      tangents?.[j + 2] ?? 0,
      uvs?.[2 * i + 1] ?? 0,
      colors?.[j] ?? 1,
      colors?.[j + 1] ?? 1,
      colors?.[j + 2] ?? 1,
      next,
    )
  }
  return -2 - start
}
