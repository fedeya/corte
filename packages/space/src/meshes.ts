import * as V from "@corte/runtime/Vector"
import type * as Assets from "@corte/core/Assets"
import { type ClipSet, type Material, type Mesh, SpaceError, type Surface, type Vec3 } from "@corte/core/Space"
import { readClip as loadClip, readMesh } from "@corte/assets/internal/meshes"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import * as Result from "effect/Result"
import * as M from "./engine/math.ts"
import { bakedThickness, materialOver, runsOf } from "./engine/surfaces.ts"

/**
 * A part of a combined mesh: a mesh placed, turned, sized and colored as a thing is.
 *
 * @category meshes
 */
export interface Part {
  readonly mesh: Mesh
  readonly position?: Vec3
  /** Turns in degrees round x, then y, then z, as a thing's `rotation` turns. */
  readonly rotation?: Vec3
  readonly scale?: number | Vec3
  /** Replaces the base color of each surface in this part, keeping its vertex colors. */
  readonly color?: string
  /**
   * What it's made of, over what its mesh's surfaces are made of, field by field. A roughness, a
   * metalness, or a coat's, a film's or a sheen's number it says is that one all over, as a
   * thing's is, which its surfaces' maps of it no longer scale; the maps of what it doesn't say
   * still do. Setting `anisotropy.strength` keeps the directions from its map.
   * A sheen's `color` replaces its surfaces' sheen colors and tints their
   * sheen color maps, as its `color` tints their pictures.
   */
  readonly material?: Material & { readonly shader?: never }
  /**
   * The name of every surface it brings, over the names they had, as a thing's `materials` reach
   * it: `"Tires"`. However its mesh changes, the name stays on its triangles.
   */
  readonly name?: string
}

/**
 * Meshes put together into one, each part placed, colored and made of its own material: a
 * character built from boxes, a tree from a trunk and a crown, a car's lacquered body on rubber
 * wheels. One mesh draws as one thing, so a crowd of a thousand built from one costs a thousand
 * things, not a thousand times its parts, though a part of its own material is drawn apart.
 * Texture coordinates, vertex colors and alphas and its meshes' surfaces come along, their
 * pictures and normal maps included, a surface of no triangles too, and tangents when every part
 * has its own.
 *
 * Throws `IllegalArgumentError` when a part's surfaces don't fit its mesh, counting more triangles
 * than it has or a part of one: the combination's count could otherwise hide it, one part's
 * surfaces short by what another's are over, and give one part's material to the other's
 * triangles.
 *
 * @category meshes
 */
export const combine = (parts: ReadonlyArray<Part>): Mesh => {
  const positions: Array<number> = []
  const normals: Array<number> = []
  const colors: Array<number> | undefined = parts.some(({ mesh }) => mesh.colors !== undefined) ? [] : undefined
  const alphas: Array<number> | undefined = parts.some(({ mesh }) => mesh.alphas !== undefined) ? [] : undefined
  const uvs: Array<number> = []
  const tangents: Array<number> = []
  const triangles: Array<number> = []
  const surfaces: Array<Surface> = []
  // Drawn on both sides when every part's mesh is; otherwise each surface of one that is says so
  // in its material, unless its material says its own.
  const doubleSided = parts.length > 0 && parts.every(({ mesh }) => mesh.doubleSided === true)
  // Tangents come along when every part has its own; otherwise they're made for the whole.
  const ownTangents = parts.length > 0 && parts.every(({ mesh }) => mesh.tangents !== undefined)
  for (const [at, part] of parts.entries()) {
    // Its mesh's surfaces, each under the part's own material and named by it, and its triangles
    // past the last of them in one of nothing of its own.
    const runs = runsOf(part.mesh)
    if (Result.isFailure(runs)) {
      const named = part.name === undefined ? "" : ` ("${part.name}")`
      throw new Cause.IllegalArgumentError(
        `Space.combine: part ${at}${named}'s surfaces don't fit its mesh. ${runs.failure}`,
      )
    }
    const listed = part.mesh.surfaces ?? []
    const rest = part.mesh.triangles.length / 3 - listed.reduce((sum, { triangles }) => sum + triangles, 0)
    const own = rest > 0 ? [...listed, { triangles: rest }] : listed
    const sides = part.mesh.doubleSided === true
    const baseColor = part.color === undefined ? undefined : M.linear(part.color)
    // What the part says is that all over, as a thing's is: not scaled by its surfaces' maps of it.
    const matrix = M.affine(part)
    const said = part.material
    for (const { material: inner, ...whole } of own) {
      const {
        roughnessMap,
        metalnessMap,
        coatMap,
        coatRoughnessMap,
        iridescenceMap,
        iridescenceThicknessMap,
        sheenColorMap,
        sheenRoughnessMap,
        transmissionMap,
        thicknessMap,
        thicknessTransform,
        ...surface
      } = whole
      const maps = {
        // Only the blue channel is replaced. Keep this choice through further combinations.
        ...(surface.anisotropyMap !== undefined && said?.anisotropy?.strength !== undefined
          ? { anisotropyDirectionOnly: true }
          : {}),
        ...(roughnessMap === undefined || said?.roughness !== undefined ? {} : { roughnessMap }),
        ...(metalnessMap === undefined || said?.metalness !== undefined ? {} : { metalnessMap }),
        ...(coatMap === undefined || said?.coat?.strength !== undefined ? {} : { coatMap }),
        ...(coatRoughnessMap === undefined || said?.coat?.roughness !== undefined ? {} : { coatRoughnessMap }),
        ...(iridescenceMap === undefined || said?.iridescence?.strength !== undefined ? {} : { iridescenceMap }),
        ...(iridescenceThicknessMap === undefined || said?.iridescence?.thickness !== undefined
          ? {}
          : { iridescenceThicknessMap }),
        ...(sheenColorMap === undefined ? {} : { sheenColorMap }),
        ...(sheenRoughnessMap === undefined || said?.sheen?.roughness !== undefined ? {} : { sheenRoughnessMap }),
        ...(transmissionMap === undefined || said?.transmission !== undefined ? {} : { transmissionMap }),
        ...(thicknessMap === undefined || said?.thickness !== undefined ? {} : { thicknessMap }),
      }
      const over = materialOver(said, inner)
      const material = over?.doubleSided !== undefined || sides === doubleSided ? over : { ...over, doubleSided: sides }
      const prior = part.material?.thickness === undefined ? thicknessTransform : undefined
      surfaces.push({
        ...surface,
        ...bakedThickness(matrix, material, prior),
        ...maps,
        ...(baseColor === undefined ? {} : { baseColor }),
        ...(part.name === undefined ? {} : { name: part.name }),
        ...(material === undefined ? {} : { material }),
      })
    }
    const { normal, mirrored } = M.normalsOf(matrix)
    const m = (index: number) => matrix[index] ?? 0
    const k = (index: number) => normal[index] ?? 0
    const { mesh } = part
    const base = positions.length / 3
    for (let index = 0; index < mesh.positions.length; index += 3) {
      const [x, y, z] = [mesh.positions[index] ?? 0, mesh.positions[index + 1] ?? 0, mesh.positions[index + 2] ?? 0]
      positions.push(
        m(0) * x + m(1) * y + m(2) * z + m(3),
        m(4) * x + m(5) * y + m(6) * z + m(7),
        m(8) * x + m(9) * y + m(10) * z + m(11),
      )
      const [nx, ny, nz] = [mesh.normals[index] ?? 0, mesh.normals[index + 1] ?? 0, mesh.normals[index + 2] ?? 0]
      normals.push(
        ...V.unit([
          k(0) * nx + k(1) * ny + k(2) * nz,
          k(3) * nx + k(4) * ny + k(5) * nz,
          k(6) * nx + k(7) * ny + k(8) * nz,
        ]),
      )
      colors?.push(mesh.colors?.[index] ?? 1, mesh.colors?.[index + 1] ?? 1, mesh.colors?.[index + 2] ?? 1)
      const vertex = index / 3
      alphas?.push(mesh.alphas?.[vertex] ?? 1)
      uvs.push(mesh.uvs?.[vertex * 2] ?? 0, mesh.uvs?.[vertex * 2 + 1] ?? 0)
      if (ownTangents) {
        // A tangent lies along the surface, so it turns as its points do; mirrored, `v` goes the other way.
        const t = (k: number) => mesh.tangents?.[vertex * 4 + k] ?? 0
        tangents.push(
          ...V.unit([
            m(0) * t(0) + m(1) * t(1) + m(2) * t(2),
            m(4) * t(0) + m(5) * t(1) + m(6) * t(2),
            m(8) * t(0) + m(9) * t(1) + m(10) * t(2),
          ]),
          mirrored ? -t(3) : t(3),
        )
      }
    }
    for (let index = 0; index + 2 < mesh.triangles.length; index += 3) {
      const [a, b, c] = [
        base + (mesh.triangles[index] ?? 0),
        base + (mesh.triangles[index + 1] ?? 0),
        base + (mesh.triangles[index + 2] ?? 0),
      ]
      // A mirrored part's triangles turn the other way: turn them back.
      if (mirrored) triangles.push(a, c, b)
      else triangles.push(a, b, c)
    }
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    ...(colors ? { colors: Float32Array.from(colors) } : {}),
    ...(alphas ? { alphas: Float32Array.from(alphas) } : {}),
    uvs: Float32Array.from(uvs),
    ...(ownTangents ? { tangents: Float32Array.from(tangents) } : {}),
    triangles: Uint32Array.from(triangles),
    ...(doubleSided ? { doubleSided } : {}),
    ...(surfaces.some((surface) => Object.keys(surface).length > 1) ? { surfaces } : {}),
  }
}

/**
 * Read a model declared with `Assets.model` to inspect its geometry or scene. The mesh has
 * the same size and placement as in `h.mesh`, so a film can draw its triangles or place
 * a label on it with `Space.placement`.
 *
 * ```ts
 * import { Assets, Space } from "corte-video"
 * import { Effect } from "effect"
 *
 * const cow = Assets.model(new URL("./spot.obj", import.meta.url), { size: 1.75 })
 *
 * // Her triangles, to draw over her where the source draws her.
 * export const triangles = Effect.map(Space.read(cow), (mesh) => mesh.triangles.length / 3)
 * ```
 *
 * @category mesh files
 */
export const read = (file: Assets.ModelFile): Effect.Effect<Mesh, SpaceError, FileSystem.FileSystem | Path.Path> =>
  readMesh(file).pipe(Effect.mapError((reason) => new SpaceError({ reason })))

/**
 * Read a clip file declared with `Assets.clip` to inspect its clips and node names, or to play a
 * clip from it with `Space.nodePlacement` and other code that poses a mesh directly. A view
 * plays the clip file directly with `.animation({ clip, from: file, time })`.
 *
 * ```ts
 * import { Assets, Space } from "corte-video"
 * import { Effect } from "effect"
 *
 * const wave = Assets.clip(new URL("./wave.glb", import.meta.url))
 *
 * // The clips it holds, for a pose in code.
 * export const clips = Effect.map(Space.readClip(wave), ({ clips }) => Object.keys(clips))
 * ```
 *
 * @category mesh files
 */
export const readClip = (
  file: Assets.ClipFile,
): Effect.Effect<ClipSet, SpaceError, FileSystem.FileSystem | Path.Path> =>
  loadClip(file).pipe(Effect.mapError((reason) => new SpaceError({ reason })))
