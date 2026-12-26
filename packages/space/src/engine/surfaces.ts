import * as Result from "effect/Result"
import type { Material, Mesh, Surface } from "@corte/core/Space"
import type { SampledGrid } from "../sampled-grid.ts"
import type { Thing, Reflections, VolumeGrid } from "../world.ts"
import * as M from "./math.ts"
import { localPlacement, type Posed } from "./pose.ts"
import { mirrorCall } from "./mirror.ts"

// A mesh's surfaces, each a run of its triangles made of a material of its own: what a thing's or
// a part's material goes over, and how the GPU draws each run as a mesh of its own.

/** Keep optical distance in the original surface's units when baking a placement into its mesh. */
export const bakedThickness = (matrix: M.Affine, material: Material | undefined, prior: M.Affine | undefined) =>
  (material?.thickness ?? 0) > 0 ? { thicknessTransform: prior ? M.compose(matrix, prior) : matrix } : {}

// A surface can inherit its name and its grid from different levels of a combination.
// Each placement maps from the level that supplied it to the resulting mesh.
export interface DensityPlacement {
  readonly bakedNode?: { readonly node: string; readonly toObject: M.Affine }
  readonly operandTransform?: M.Affine
  readonly namedTransform?: M.Affine
  readonly densityTransform?: M.Affine
  readonly density?: SampledGrid
  readonly volumeGrid?: VolumeGrid
}

export type PaintedMaterial = Omit<Material, "volume"> & {
  readonly volume?: Omit<NonNullable<Material["volume"]>, "density"> & {
    /**
     * A scalar grid from `Space.density` or `Space.field.toGrid`. Its finite non-negative
     * samples multiply absorption and scattering inside the mesh. Density is zero outside
     * the grid and one without a grid. For smoke in air use `h.volume(grid).medium(medium)`.
     * A named edit follows the part, a whole paint spans a combination, and a rigid glTF
     * node uses its own coordinates. Check the frame and placement in `corte frame`.
     *
     * @also smoke, clouds, fog volume, heterogeneous volume, volume density
     */
    readonly density?: SampledGrid
  }
}

export const bakedDensity = (
  matrix: M.Affine,
  surface: Surface & DensityPlacement,
  name?: string,
  density?: DensityPlacement["density"],
): DensityPlacement => {
  const place = (prior?: M.Affine) => (prior ? M.compose(matrix, prior) : matrix)
  const named = name === undefined ? surface.namedTransform : undefined
  const prior = density === undefined ? surface.densityTransform : undefined
  const field = density ?? surface.density
  // A named edit on a surface already in object coordinates needs no stored matrix.
  const keepName =
    surface.namedTransform !== undefined ||
    ((name ?? surface.name) !== undefined && matrix.some((n, i) => n !== M.identity[i]))
  return {
    ...(keepName ? { namedTransform: place(named) } : {}),
    ...(field === undefined ? {} : { density: field, densityTransform: place(prior) }),
  }
}

interface Grid {
  readonly width: number
  readonly height: number
}

// Keep the finer grid on each axis when possible. With opposing aspect ratios
// the full grid can be quadratic in the input size. Bound its area by the two
// original maps together, reducing the resolution of both axes proportionally.
export const packedGrid = (a: Grid, b: Grid) => {
  const width = Math.max(a.width, b.width)
  const height = Math.max(a.height, b.height)
  const budget = a.width * a.height + b.width * b.height
  if (width * height <= budget) return { width, height }
  const ratio = Math.sqrt(budget / (width * height))
  return { width: Math.max(1, Math.floor(width * ratio)), height: Math.max(1, Math.floor(height * ratio)) }
}

type Volume = NonNullable<Material["volume"]>

/**
 * What a scattering says without a word: white, and every way alike. One said over a `false` says
 * all of it, so that neither what was turned off nor what's further under shows through it again.
 */
export const plainScattering = { tint: "#FFFFFF", forward: 0 } as const
const volumeOver = (outer: Volume, inner: Volume): Volume => {
  const before = inner.scattering === false ? plainScattering : inner.scattering
  return { ...inner, ...outer, ...(outer.scattering ? { scattering: { ...before, ...outer.scattering } } : {}) }
}

/**
 * What a mesh's surfaces are mixed with: `outer` over `inner`, field by field, a coat's,
 * anisotropy's, iridescence's, sheen's, volume's and its scattering's too. An absorption goes over
 * whole: its color is what's left at its own distance. `false` turns either off.
 */
export const materialOver = (outer: Material | undefined, inner: Material | undefined): Material | undefined => {
  if (outer === undefined) return inner
  if (inner === undefined) return outer
  const { coat, anisotropy, iridescence, sheen, volume } = outer
  return {
    ...inner,
    ...outer,
    ...(coat && inner.coat ? { coat: { ...inner.coat, ...coat } } : {}),
    ...(anisotropy && inner.anisotropy ? { anisotropy: { ...inner.anisotropy, ...anisotropy } } : {}),
    ...(iridescence && inner.iridescence ? { iridescence: { ...inner.iridescence, ...iridescence } } : {}),
    ...(sheen && inner.sheen ? { sheen: { ...inner.sheen, ...sheen } } : {}),
    ...(volume && inner.volume ? { volume: volumeOver(volume, inner.volume) } : {}),
  }
}

/** How much of a layer a material has: its `strength`, 1 when it says none, 0 without the layer. */
export const strengthOf = (layer: { readonly strength?: number } | undefined) =>
  layer === undefined ? 0 : (layer.strength ?? 1)

/**
 * Resolve imported finish factors and film overrides once for drawing and inspection: `mapped`
 * says which of a surface's roughness and metalness maps it has.
 * A uniform metal blocks transmission. A map or surface shader can change that per pixel. A volume
 * lets light through unless the material says how much.
 */
export const finishOf = (
  outer: Material | undefined,
  material: Material | undefined,
  mapped: { readonly roughness: boolean; readonly metalness: boolean },
  shader: boolean,
) => {
  const matte = material?.matte === true
  const metallicMap = mapped.metalness && !matte && outer?.metalness === undefined
  const roughnessMap = mapped.roughness && !matte && outer?.roughness === undefined
  const variable = metallicMap || shader
  const metalness = matte ? 0 : (material?.metalness ?? (metallicMap ? 1 : 0))
  const transmission =
    matte || material?.unlit || (!variable && metalness === 1)
      ? 0
      : (material?.transmission ?? (material?.volume === undefined ? 0 : 1))
  // The base finish. A film can add shine where its mapped thickness and strength are positive.
  const shiny =
    !matte &&
    (metallicMap ||
      roughnessMap ||
      transmission > 0 ||
      material?.ior !== undefined ||
      material?.roughness !== undefined ||
      material?.metalness !== undefined ||
      strengthOf(material?.anisotropy) > 0)
  return {
    shiny,
    metalness,
    transmission,
    variable,
    metallicMap,
    roughnessMap,
    ior: material?.ior ?? 1.5,
    thickness: material?.thickness ?? 0,
    roughness: shiny ? (material?.roughness ?? (roughnessMap ? 1 : 0.5)) : 1,
  }
}

// A plain color has no specular lobe. A shader can change a finish per pixel,
// and a clear coat can reflect even when the base is matte.
export const usesPlanar = (thing: Thing) => {
  const m = thing.material
  if (thing.reflections !== "planar" || !m || m.unlit) return false
  if (strengthOf(m.coat) > 0) return true
  if (m.matte) return false
  return (
    !!m.shader || strengthOf(m.iridescence) > 0 || finishOf(m, m, { roughness: false, metalness: false }, false).shiny
  )
}

/** A run of a mesh's triangles, from the `from`th to before the `to`th, and what it's made of. */
export interface Run extends Omit<Surface, "triangles">, DensityPlacement {
  readonly from: number
  readonly to: number
  /** Index in scene.parts, shared by inspection and staging even when a material spans nodes. */
  readonly part?: number
}

/** A run as a surface again, `triangles` long. */
export const surfaceOf = ({ from, to, part: _, ...rest }: Run): Surface => ({ triangles: to - from, ...rest })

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
  // A film may replace the material runs after reading a model. A single run
  // can then span independently moving nodes, or cover only part of one.
  if (mesh.scene === undefined) return Result.succeed(runs)
  const split: Array<Run> = []
  let index = 0
  let next = 0
  for (const [partIndex, part] of mesh.scene.parts.entries()) {
    if (
      part.from !== next ||
      !Number.isInteger(part.to) ||
      part.to <= next ||
      part.to > total ||
      mesh.scene.nodes[part.node] === undefined ||
      (part.local === undefined
        ? mesh.scene.skin === undefined
        : part.local.triangles.length !== (part.to - part.from) * 3)
    ) {
      return Result.fail(`Invalid model part at triangle ${next}. Check the node, triangle range and local geometry`)
    }
    while (next < part.to) {
      const run = runs[index]
      if (run === undefined) return Result.fail("Missing model surface")
      const to = Math.min(part.to, run.to)
      split.push({ ...run, from: next, to, part: partIndex })
      if (to === run.to) index++
      next = to
    }
  }
  return next === total ? Result.succeed(split) : Result.fail(`No model part owns triangle ${next}`)
}

// A rigid glTF primitive is staged in node coordinates. Skinned vertices already
// follow their joints, so only the model fit remains. Neither includes a copy's pose.
export const surfacePlacement = (mesh: Mesh | undefined, run: Run | undefined, node: Posed | undefined) => {
  const part = run?.part === undefined ? undefined : mesh?.scene?.parts[run.part]
  if (mesh && node && part?.local) {
    return { transform: localPlacement(mesh, node.matrix), node: mesh.scene?.nodes[part.node]?.name }
  }
  return { transform: mesh?.scene?.fit }
}

export const densityOf = (
  override: Thing["material"],
  material: Thing["material"],
  run: Run | undefined,
  placement: ReturnType<typeof surfacePlacement>,
) => {
  const grid = override?.volumeGrid ?? material?.volumeGrid ?? run?.volumeGrid
  if (!grid) return undefined
  if (grid.free) return { grid, coordinates: { boundary: "grid", frame: "object" } as const, toObject: M.identity }
  if (run?.bakedNode) {
    const { node, toObject } = run.bakedNode
    return { grid, coordinates: { boundary: "mesh", frame: "node", node } as const, toObject }
  }
  // A named override and a part's own grid may come from different levels of nesting.
  const part = override?.volumeGrid
    ? (run?.namedTransform ?? (run?.part === undefined ? M.identity : undefined))
    : material?.volumeGrid
      ? run?.operandTransform
      : run?.densityTransform
  const { transform, node } = placement
  const toObject = part && transform ? M.compose(transform, part) : (part ?? transform ?? M.identity)
  const coordinates = part
    ? { frame: "part" as const }
    : node === undefined
      ? { frame: "object" as const }
      : { frame: "node" as const, node }
  return { grid, coordinates: { boundary: "mesh" as const, ...coordinates }, toObject }
}

/** A named surface can replace the thing's shader, clear it with null, or just change its layer. */
export const bindingOf = (thing: Thing, name: string | undefined, inherited: Reflections | undefined, at: string) => {
  const named = thing.materials
  const override = name !== undefined && named && Object.hasOwn(named, name) ? named[name] : undefined
  const reflection = override?.reflections ?? thing.reflections ?? inherited
  const shader = override?.shader === undefined ? thing.material?.shader : override.shader
  return {
    override,
    reflection,
    call: mirrorCall(reflection, shader, at),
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
    ...(mesh.alphas === undefined ? {} : { alphas: take(mesh.alphas, 1) }),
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
