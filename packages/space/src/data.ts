import * as Schema from "effect/Schema"
import type { Paint } from "./vocabulary.ts"
import { type Computed, isComputed, type Size, snapshot } from "./computed.ts"

/** A picture a program reads: what a material's `texture` takes. */
export type Picture = NonNullable<Paint<unknown>["texture"]>

/**
 * How an input reads past its edges: `"clamp"` holds the edge cell, `"repeat"` starts again from
 * the other side, and `"zero"` reads zeros. A `Space.input` says it, as it reads.
 *
 * @category models
 */
export type Edge = "clamp" | "repeat" | "zero"

/**
 * Where a grid's numbers sit: `"centers"`, each in the middle of its cell, as pixels of a picture,
 * or `"corners"`, on the points of a lattice from `low` to `high`, as a color table or heights
 * measured at points.
 *
 * @category models
 */
export type At = "centers" | "corners"

/** The axes of a grid of `D` dimensions: x, then y, then z. */
type Axes<D extends 1 | 2 | 3> = D extends 1
  ? readonly [number]
  : D extends 2
    ? readonly [number, number]
    : readonly [number, number, number]

/**
 * Numbers laid out in cells along one, two or three axes, over a box of the world: a field a
 * program reads at any point between its cells, or a cell at a time. Make one with `Space.grid` and
 * give it to a `Space.input.grid` of the same dimensions and size.
 *
 * @category models
 */
export class Grid<D extends 1 | 2 | 3 = 1 | 2 | 3, N extends Size = Size> {
  // A value made by Space.grid: a lookalike object skips its checks.
  declare private readonly brand: readonly [D, N]
  readonly dimensions: D
  readonly size: N
  readonly at: At
  readonly values: Float32Array | Computed
  readonly cells: ReadonlyArray<number>
  readonly low: ReadonlyArray<number>
  readonly high: ReadonlyArray<number>
  readonly issue: string | undefined

  constructor(
    dimensions: D,
    size: N,
    at: At,
    box: {
      readonly values: Float32Array | Computed
      readonly cells: ReadonlyArray<number>
      readonly low: ReadonlyArray<number>
      readonly high: ReadonlyArray<number>
    },
    issue: string | undefined,
  ) {
    this.dimensions = dimensions
    this.size = size
    this.at = at
    this.values = box.values
    this.cells = box.cells
    this.low = box.low
    this.high = box.high
    this.issue = issue
  }
}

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

/**
 * Entries in order, `size` floats each: a path, a table of colors, the spheres of an obstacle. A
 * program reads an entry by its index. Make one with `Space.list`.
 *
 * @category models
 */
export class List<N extends Size = Size> {
  declare private readonly brand: N
  readonly size: N
  readonly count: number
  readonly values: Float32Array | Computed
  readonly issue: string | undefined

  constructor(size: N, count: number, values: Float32Array | Computed, issue: string | undefined) {
    this.size = size
    this.count = count
    this.values = values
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

export const isGrid = Schema.is(Schema.instanceOf(Grid))
export const isGrids = Schema.is(Schema.instanceOf(Grids))
export const isList = Schema.is(Schema.instanceOf(List))

const sizes: ReadonlyArray<number> = [1, 2, 3, 4]
const packed = Schema.is(Schema.Union([Schema.instanceOf(Float32Array), Schema.Array(Schema.Finite)]))

/** The numbers given, checked: a run's output of `size`, or `count` cells of `size` finite numbers. */
const numbers = (
  values: unknown,
  size: number,
  count: number,
  what: string,
): { readonly values: Float32Array | Computed } | { readonly issue: string } => {
  if (isComputed(values)) {
    if (values.issue !== undefined) return { issue: values.issue }
    if (values.size !== size) {
      return { issue: `${what} holds ${size} floats a cell, and ${values.label} gives ${values.size}` }
    }
    if (values.count !== count) {
      return {
        issue: `${what} has ${count} cells, and ${values.label} has ${values.count} elements: give both the same count`,
      }
    }
    return { values }
  }
  if (!packed(values)) return { issue: `Give ${what} an array of numbers or a Space.compute output` }
  if (values.length !== count * size) {
    return { issue: `${what} holds ${values.length} numbers for ${count} cells of ${size}: give ${count * size}` }
  }
  const copy = snapshot(values)
  const at = copy.findIndex((value) => !Number.isFinite(value))
  return at >= 0 ? { issue: `${what}[${at}] is ${values[at]}: give finite GPU numbers` } : { values: copy }
}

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
 * @category constructors
 */
export function grid<const C extends readonly [number] | readonly [number, number] | readonly [number, number, number]>(
  values: Float32Array | ReadonlyArray<number> | Computed<1>,
  options: { readonly cells: C; readonly low: Axes<C["length"]>; readonly high: Axes<C["length"]>; readonly at?: At },
): Grid<C["length"], 1>
export function grid<
  const C extends readonly [number] | readonly [number, number] | readonly [number, number, number],
  N extends Size,
>(
  values: Float32Array | ReadonlyArray<number> | Computed<N>,
  options: {
    readonly cells: C
    readonly low: Axes<C["length"]>
    readonly high: Axes<C["length"]>
    readonly size: N
    readonly at?: At
  },
): Grid<C["length"], N>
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
  const at = options.at ?? "centers"
  const { cells, low, high } = options
  const size = options.size ?? 1
  const count = cells.reduce((all, n) => all * n, 1)
  const shape = !["centers", "corners"].includes(at)
    ? `Space.grid: at is "${at}": give "centers" or "corners"`
    : cells.length < 1 || cells.length > 3
      ? `Space.grid: give cells one to three counts, one an axis, not ${cells.length}`
      : !cells.every((n) => Number.isInteger(n) && n >= 1)
        ? `Space.grid: cells are [${cells.join(", ")}]: give each axis a whole number of cells, 1 or more`
        : at === "corners" && cells.some((n) => n < 2)
          ? `Space.grid: cells are [${cells.join(", ")}]: numbers on corners need two or more on each axis, one at low and one at high`
          : !sizes.includes(size)
            ? `Space.grid: size is ${size}: give each cell 1 to 4 floats`
            : low.length !== cells.length || high.length !== cells.length
              ? `Space.grid: give low and high ${cells.length} numbers each, one an axis, as cells has`
              : low.some(
                    (a, i) =>
                      !Number.isFinite(Math.fround(a)) ||
                      !Number.isFinite(Math.fround(high[i] ?? Number.NaN)) ||
                      !(a < (high[i] ?? Number.NaN)),
                  )
                ? `Space.grid: the box goes from [${low.join(", ")}] to [${high.join(", ")}]: give finite corners, low below high on each axis`
                : undefined
  const given = shape === undefined ? numbers(values, size, count, "the grid") : { issue: shape }
  const dimensions = cells.length === 1 ? 1 : cells.length === 2 ? 2 : 3
  const box = {
    values: "values" in given ? given.values : new Float32Array(0),
    cells,
    low: Array.from(low, Math.fround),
    high: Array.from(high, Math.fround),
  }
  return new Grid(dimensions, size, at, box, "issue" in given ? given.issue : undefined)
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
export function list(
  values: Float32Array | ReadonlyArray<number> | Computed<1>,
  options?: { readonly size?: 1 },
): List<1>
export function list<N extends Size>(
  values: Float32Array | ReadonlyArray<number> | Computed<N>,
  options: { readonly size: N },
): List<N>
export function list(
  values: Float32Array | ReadonlyArray<number> | Computed,
  options?: { readonly size?: Size },
): List {
  const size = options?.size ?? 1
  const count = isComputed(values) ? values.count : packed(values) ? Math.floor(values.length / size) : 0
  const given = !sizes.includes(size)
    ? { issue: `Space.list: size is ${size}: give each entry 1 to 4 floats` }
    : packed(values) && values.length % size !== 0
      ? { issue: `Space.list holds ${values.length} numbers: give ${size} an entry` }
      : numbers(values, size, count, "the list")
  return new List(
    size,
    count,
    "values" in given ? given.values : new Float32Array(0),
    "issue" in given ? given.issue : undefined,
  )
}

/** Whether a value's numbers are a run's output, which only a frame computes. */
export const isComputedIn = (value: Grid | Grids | List): boolean =>
  isGrids(value) ? value.grids.some(isComputedIn) : isComputed(value.values)
