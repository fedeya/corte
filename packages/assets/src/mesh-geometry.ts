import { cross, dot, subtract, unit, type Vec as Vec3 } from "@corte/runtime/Vector"

export interface PrimitiveGeometry {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly triangles: Uint32Array
  readonly tangents?: Float32Array
  readonly colors?: Float32Array
  /** One alpha a vertex, from 0 to 1, as `COLOR_0`'s fourth component holds it. */
  readonly alphas?: Float32Array
  readonly uvs?: Float32Array
}

/** A primitive's unmorphed geometry and the offsets in its node's target order. */
export interface MorphGeometry {
  readonly base: PrimitiveGeometry
  readonly targets: ReadonlyArray<{
    readonly positions?: Float32Array
    readonly normals?: Float32Array
    /** Three components per vertex. The tangent's handedness stays fixed. */
    readonly tangents?: Float32Array
    readonly uvs?: Float32Array
    /** Linear red, green, blue and alpha deltas per vertex. */
    readonly colors?: Float32Array
  }>
  readonly generateNormals: boolean
}

/**
 * Whether a tangent can lay a normal map: a finite direction with a part along the surface, square
 * to the normal (the part the shader keeps), and a side of 1 or -1.
 */
export const laysBy = (tangent: readonly [number, number, number, number], normal: Vec3): boolean => {
  const along = Math.hypot(tangent[0], tangent[1], tangent[2])
  const across = dot([tangent[0], tangent[1], tangent[2]], normal) / (Math.hypot(...normal) || 1)
  const flat = Math.sqrt(Math.max(0, along * along - across * across))
  return Number.isFinite(along) && flat > 1e-6 * along && Math.abs(tangent[3]) === 1
}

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
export const blend = (geometry: MorphGeometry, weights: ReadonlyArray<number>) => {
  const { base, targets } = geometry
  let positions: Float32Array | undefined
  let normals: Float32Array | undefined
  let tangents: Float32Array | undefined
  let colors: Float32Array | undefined
  let alphas: Float32Array | undefined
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
        alphas = base.alphas?.slice() ?? new Float32Array(base.positions.length / 3).fill(1)
      }
      for (let i = 0; i < colors.length; i++) {
        const channel = i % 3
        const first = 4 * Math.floor(i / 3)
        colors[i] = (colors[i] ?? 0) + weight * (target.colors[first + channel] ?? 0)
        if (channel === 0 && alphas) alphas[i / 3] = (alphas[i / 3] ?? 1) + weight * (target.colors[first + 3] ?? 0)
      }
    }
  }
  if (positions && geometry.generateNormals) normals = smoothNormals(positions, base.triangles)
  if (colors) {
    for (let i = 0; i < colors.length; i++) colors[i] = Math.max(0, Math.min(1, colors[i] ?? 0))
    if (alphas) for (let i = 0; i < alphas.length; i++) alphas[i] = Math.max(0, Math.min(1, alphas[i] ?? 1))
  }
  if (!positions && !normals && !tangents && !uvs && !colors) return undefined
  return {
    positions: positions ?? base.positions,
    normals: normals ?? base.normals,
    tangents,
    uvs: uvs ?? base.uvs,
    colors: colors ?? base.colors,
    alphas: alphas ?? base.alphas,
  }
}
