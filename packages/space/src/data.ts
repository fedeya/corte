import * as Data from "@corte/core/internal/shader"
import type { At, Axes } from "@corte/core/internal/shader"
export type { At, Edge } from "@corte/core/internal/shader"
import * as Schema from "effect/Schema"
import type { Paint } from "./vocabulary.ts"
import { type Computed, isComputed, type Size } from "./computed.ts"

/** A picture a program reads: what a material's `texture` takes. */
export type Picture = NonNullable<Paint<unknown>["texture"]>

type Numbers = Float32Array | ReadonlyArray<number>

/**
 * A grid made by Space.grid, backed by numbers or a compute output. @category models
 *
 * @also voxel grid
 */
export type Grid<D extends 1 | 2 | 3 = 1 | 2 | 3, N extends Size = Size> = Data.Grid<D, N, Computed>
/**
 * A list made by Space.list. With `Bounded` set to `true`, only numbers and
 * computed columns with declared bounds can supply its entries.
 *
 * @category models
 */
export type List<N extends Size = Size, Bounded extends boolean = boolean> = Data.List<N, Computed<N, Bounded>>

/**
 * Grids of one dimensionality and size, each over a box of its own, which a program reads by
 * index: obstacles, the frames of a field that changes. Make one with `Space.grids` and give it to
 * a `Space.input.grids`.
 *
 * @category models
 */
export class Grids<D extends 1 | 2 | 3 = 1 | 2 | 3, N extends Size = Size> {
  declare private readonly brand: readonly [D, N]
  readonly grids: ReadonlyArray<Grid<D, N>>
  readonly issue: string | undefined

  constructor(grids: ReadonlyArray<Grid<D, N>>, issue: string | undefined) {
    this.grids = grids
    this.issue = issue
  }
}

/** A picture as the surface that reads it mounts it: a drawing, or a stored picture's resource. */
export class Mounted {
  readonly picture: unknown
  readonly read: "color" | "data"

  constructor(picture: unknown, read: "color" | "data") {
    this.picture = picture
    this.read = read
  }
}
export const isMounted = Schema.is(Schema.instanceOf(Mounted))

export const isGrid = Schema.is(Schema.instanceOf(Data.Grid<1 | 2 | 3, Size, Computed>))
export const isGrids = Schema.is(Schema.instanceOf(Grids))
export const isList = Schema.is(Schema.instanceOf(Data.List<Size, Computed>))

/**
 * A grid of numbers over a box of the world, for a program to read by position.
 *
 * `cells` counts the cells on each axis (one, two or three axes), `low` and `high` are the box's
 * corners, and `size` (1 by default) the floats each cell holds. The numbers run x fastest, then
 * y, then z: give `size` times the cells multiplied together, as an array, a `Float32Array` or a
 * `Space.compute` output of that many elements. Each number holds at the middle of its cell
 * (`at: "centers"`, the default), so a read at a cell's middle gives its number and a read between
 * cells blends them. With `at: "corners"` the numbers sit on a lattice from `low` to `high`, the
 * first at `low` and the last at `high`, as a color table or heights measured at points are: each
 * axis then needs two cells or more. How a read past the box goes is the input's `edge`.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A height over the ground, 64 cells a side, from -4 to 4 on x and z.
 * const heights = Float32Array.from({ length: 64 * 64 }, (_, i) => Math.sin((i % 64) / 6) * Math.cos(Math.floor(i / 64) / 6))
 * export const ground = Space.grid(heights, { cells: [64, 64], low: [-4, -4], high: [4, 4] })
 * ```
 *
 * @also voxel field, volume data
 * @category constructors
 */
export function grid<
  const C extends readonly [number] | readonly [number, number] | readonly [number, number, number],
  V extends Numbers | Computed<1>,
>(
  values: V,
  options: {
    readonly cells: C
    readonly size?: never
    readonly low: Axes<C["length"]>
    readonly high: Axes<C["length"]>
    readonly at?: At
  },
): Data.Grid<C["length"], 1, Extract<V, Computed>>
export function grid<
  const C extends readonly [number] | readonly [number, number] | readonly [number, number, number],
  N extends Size,
  V extends Numbers | Computed<N>,
>(
  values: V,
  options: {
    readonly cells: C
    readonly low: Axes<C["length"]>
    readonly high: Axes<C["length"]>
    readonly size: N
    readonly at?: At
  },
): Data.Grid<C["length"], N, Extract<V, Computed>>
export function grid(
  values: Float32Array | ReadonlyArray<number> | Computed,
  options: {
    readonly cells: ReadonlyArray<number>
    readonly low: ReadonlyArray<number>
    readonly high: ReadonlyArray<number>
    readonly size?: Size
    readonly at?: At
  },
): Grid {
  return Data.makeGrid("Space", isComputed, values, options)
}

/**
 * Grids of one dimensionality and size, each over its own box, for a program to read by index:
 * `${obstacles.sample}(i, p)`. An empty array is no grids: `${obstacles.count}()` is 0.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * const ring = (x: number) => Space.grid(new Float32Array(8).fill(1), { cells: [2, 2, 2], low: [x - 1, 0, -1], high: [x + 1, 2, 1] })
 * export const posts = Space.grids([ring(-3), ring(0), ring(3)])
 * ```
 *
 * @category constructors
 */
export const grids = <const D extends 1 | 2 | 3, N extends Size>(all: ReadonlyArray<Grid<D, N>>): Grids<D, N> => {
  const [first] = all
  const wrong = all.find((one) => one.issue !== undefined)?.issue
  const mixed = all.find(
    (one) => first !== undefined && (one.dimensions !== first.dimensions || one.size !== first.size),
  )
  const issue =
    wrong ??
    (mixed !== undefined
      ? `Space.grids: give grids of one shape: ${first?.dimensions} dimensions and ${first?.size} floats a cell, and one has ${mixed.dimensions} and ${mixed.size}`
      : undefined)
  return new Grids(all, issue)
}

/**
 * Entries in order for a program to read by index, `size` floats each (1 unless given): an array of numbers, a
 * `Float32Array` or a `Space.compute` output, whose elements are its entries. In WGSL,
 * `${path.load}(i)` reads entry `i` and `${path.count}()` counts them. A read past the last entry
 * fails the frame, naming the program and the list.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // Three points of a path, three floats each.
 * export const path = Space.list([0, 0, 0, 1, 2, 0, 3, 2, 1], { size: 3 })
 * ```
 *
 * @category constructors
 */
export function list<V extends Numbers | Computed<1>>(
  values: V,
  options?: { readonly size?: 1 },
): Data.List<1, Extract<V, Computed>>
export function list<N extends Size, V extends Numbers | Computed<N>>(
  values: V,
  options: { readonly size: N },
): Data.List<N, Extract<V, Computed>>
export function list(
  values: Float32Array | ReadonlyArray<number> | Computed,
  options?: { readonly size?: Size },
): List {
  return Data.makeList("Space", isComputed, values, options)
}

/** Whether a value's numbers are a run's output, which only a frame computes. */
export const isComputedIn = (value: Grid | Grids | List): boolean =>
  isGrids(value) ? value.grids.some(isComputedIn) : isComputed(value.values)
