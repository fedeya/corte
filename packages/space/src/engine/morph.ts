import type { blend } from "@corte/assets/internal/mesh-geometry"

// One record per source vertex, shared by all material runs and tangent
// splits. The last component points to the next stage in skin.wgsl.
export const writeMorph = (
  shape: NonNullable<ReturnType<typeof blend>>,
  palette: Array<number>,
  next: number,
  fail: (reason: string) => never,
) => {
  const { positions, normals, tangents, uvs, colors, alphas } = shape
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
      1 + (alphas?.[i] ?? 1),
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
