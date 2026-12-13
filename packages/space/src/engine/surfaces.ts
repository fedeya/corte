import type { Mesh, Thing } from "@corte/core/Space"
import type { Run } from "@corte/core/internal/space-engine"

/** A named surface can replace the thing's shader, clear it with null, or just change its layer. */
export const bindingOf = (thing: Thing, name: string | undefined) => {
  const named = thing.materials
  const override = name !== undefined && named && Object.hasOwn(named, name) ? named[name] : undefined
  return {
    override,
    call: override?.shader === undefined ? thing.material?.shader : override.shader,
    layer: override?.layer ?? thing.material?.layer,
  }
}

/** The triangles of a run as a mesh of their own, with only the vertices they use. */
export const pieceOf = (mesh: Mesh, { from, to }: Run, used: Array<number> = []): Mesh => {
  if (from === 0 && to * 3 === mesh.triangles.length) return mesh
  const renumbered = new Map<number, number>()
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
    ...(mesh.scene?.skin === undefined
      ? {}
      : {
          scene: {
            ...mesh.scene,
            skin: {
              ...mesh.scene.skin,
              joints: take(mesh.scene.skin.joints, 4),
              weights: take(mesh.scene.skin.weights, 4),
            },
          },
        }),
  }
}
