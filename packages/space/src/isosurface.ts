import * as Schema from "effect/Schema"
import type { Grid } from "./data.ts"
import type { DistanceField } from "./query/distance.ts"

interface Options {
  readonly level: number
  readonly inside: "below" | "above"
}

/**
 * A surface the renderer extracts from a scalar grid. Give it to `h.mesh`. Its triangles
 * live on the GPU, so CPU mesh operations and ray queries cannot read them.
 *
 * @category models
 */
export class Isosurface {
  declare private readonly brand: void
  readonly field: Grid<3, 1>
  readonly level: number
  readonly inside: Options["inside"]

  constructor(field: Grid<3, 1>, { level, inside }: Options) {
    this.field = field
    this.level = level
    this.inside = inside
    Object.freeze(this)
  }
}

export const isLevelSet = Schema.is(Schema.instanceOf(Isosurface))

/**
 * Draw where a scalar field crosses a level. A signed `Space.distanceField` defaults to zero
 * with negative values inside. For other grids, say which side is inside. Equality is outside.
 * Normals point out. A field without crossings draws nothing. Pass just the options
 * in a pipe to apply them to the incoming grid.
 *
 * Samples sit at the grid's centers or corners. Each axis needs at least two samples. The
 * surface ends at the outermost samples, leaving cuts open. Extraction interpolates linearly
 * on a fixed subdivision of each cell into six tetrahedra. Supply a material or a shader
 * using position and normal. The changing surface has no UVs or stable vertex attributes.
 *
 * `corte frame --json` lists the field and level under `shapes`.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * const field = Space.grid([0, 1, 0, 1, 0, 1, 0, 1], {
 *   cells: [2, 2, 2], low: [-1, -1, -1], high: [1, 1, 1], at: "corners",
 * })
 * const front = Space.isosurface(field, { level: 0.5, inside: "above" })
 * export const sheet = Space.tags.mesh(front).material({ color: "#55CCFF", doubleSided: true })
 * ```
 *
 * @also metaballs, liquid mesh, volume to mesh, marching tetrahedra
 * @category constructors
 */
export function isosurface(options: Options): (field: Grid<3, 1>) => Isosurface
export function isosurface(field: Grid<3, 1>, options: Options): Isosurface
export function isosurface(field: DistanceField): Isosurface
export function isosurface(field: Grid<3, 1> | Options, options: Options = { level: 0, inside: "below" }) {
  if ("level" in field) return (grid: Grid<3, 1>) => new Isosurface(grid, field)
  return new Isosurface(field, options)
}
