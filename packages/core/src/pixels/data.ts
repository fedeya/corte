import * as Schema from "effect/Schema"

export type Size = 1 | 2 | 3 | 4
type Column = {
  readonly count: number
  readonly size: Size
  readonly label: string
  readonly issue: string | undefined
}
type Values = ReadonlyArray<number> | Float32Array
// A film hands the same array frame after frame. Keep the latest copy of each and hand it out
// again while it holds the same numbers, so the world names one buffer and hashes it once.
const copies = new WeakMap<object, Float32Array>()
export const snapshot = (values: Float32Array | ReadonlyArray<number>): Float32Array => {
  const known = copies.get(values)
  if (known !== undefined && known.length === values.length) {
    let same = true
    for (let i = 0; i < known.length && same; i++) same = Object.is(known[i], Math.fround(values[i] ?? Number.NaN))
    if (same) return known
  }
  const copy = Float32Array.from(values)
  copies.set(values, copy)
  return copy
}
/**
 * How an input reads past its edges: `"clamp"` holds the edge cell, `"repeat"` starts again from
 * the other side, and `"zero"` reads zeros. Each input chooses its own edge behavior.
 *
 * @also wrap mode, address mode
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
export type Axes<D extends 1 | 2 | 3> = D extends 1
  ? readonly [number]
  : D extends 2
    ? readonly [number, number]
    : readonly [number, number, number]

/**
 * Numbers laid out in cells along one, two or three axes, over a box of the world: a field a
 * program reads at any point between its cells, or a cell at a time. Make one with `grid` and
 * give it to an `input.grid` of the same dimensions and size.
 *
 * @category models
 */
export class Grid<D extends 1 | 2 | 3 = 1 | 2 | 3, N extends Size = Size, C = never> {
  // A value made by grid: a lookalike object skips its checks.
  declare private readonly brand: readonly [D, N]
  readonly dimensions: D
  readonly size: N
  readonly at: At
  readonly values: Float32Array | C
  readonly cells: ReadonlyArray<number>
  readonly low: ReadonlyArray<number>
  readonly high: ReadonlyArray<number>
  readonly issue: string | undefined

  constructor(
    dimensions: D,
    size: N,
    at: At,
    box: {
      readonly values: Float32Array | C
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
 * Entries in order, `size` floats each: a path, a table of colors, the spheres of an obstacle. A
 * program reads an entry by its index. Make one with `list`.
 *
 * @category models
 */
export class List<N extends Size = Size, C = never> {
  declare private readonly brand: N
  readonly size: N
  readonly count: number
  readonly values: Float32Array | C
  readonly issue: string | undefined

  constructor(size: N, count: number, values: Float32Array | C, issue: string | undefined) {
    this.size = size
    this.count = count
    this.values = values
    this.issue = issue
  }
}

const sizes: ReadonlyArray<number> = [1, 2, 3, 4]
const packed = Schema.is(Schema.Union([Schema.instanceOf(Float32Array), Schema.Array(Schema.Finite)]))

/** The numbers given, checked: a run's output of `size`, or `count` cells of `size` finite numbers. */
const numbers = <C extends Column>(
  isComputed: (v: unknown) => v is C,
  values: unknown,
  size: number,
  count: number,
  what: string,
): { readonly values: Float32Array | C } | { readonly issue: string } => {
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
  if (!packed(values)) return { issue: `Give ${what} an array of finite numbers` }
  if (values.length !== count * size) {
    return { issue: `${what} holds ${values.length} numbers for ${count} cells of ${size}: give ${count * size}` }
  }
  const copy = snapshot(values)
  const at = copy.findIndex((value) => !Number.isFinite(value))
  return at >= 0 ? { issue: `${what}[${at}] is ${values[at]}: give finite GPU numbers` } : { values: copy }
}

interface Box {
  readonly cells: ReadonlyArray<number>
  readonly low: ReadonlyArray<number>
  readonly high: ReadonlyArray<number>
  readonly size?: Size
  readonly at?: At
}

export const gridShape = (module: string, options: Box) => {
  const at = options.at ?? "centers"
  const { cells, low, high } = options
  const size = options.size ?? 1
  return !["centers", "corners"].includes(at)
    ? `${module}.grid: at is "${at}": give "centers" or "corners"`
    : cells.length < 1 || cells.length > 3
      ? `${module}.grid: give cells one to three counts, one an axis, not ${cells.length}`
      : !cells.every((n) => Number.isInteger(n) && n >= 1)
        ? `${module}.grid: cells are [${cells.join(", ")}]: give each axis a whole number of cells, 1 or more`
        : at === "corners" && cells.some((n) => n < 2)
          ? `${module}.grid: cells are [${cells.join(", ")}]: numbers on corners need two or more on each axis, one at low and one at high`
          : !sizes.includes(size)
            ? `${module}.grid: size is ${size}: give each cell 1 to 4 floats`
            : low.length !== cells.length || high.length !== cells.length
              ? `${module}.grid: give low and high ${cells.length} numbers each, one an axis, as cells has`
              : low.some(
                    (a, i) =>
                      !Number.isFinite(Math.fround(a)) ||
                      !Number.isFinite(Math.fround(high[i] ?? Number.NaN)) ||
                      !(Math.fround(a) < Math.fround(high[i] ?? Number.NaN)),
                  )
                ? `${module}.grid: the box goes from [${low.join(", ")}] to [${high.join(", ")}]: give finite corners, low below high on each axis`
                : undefined
}

export function makeGrid<C extends Column>(
  module: string,
  isComputed: (v: unknown) => v is C,
  values: Values | C,
  options: Box,
): Grid<1 | 2 | 3, Size, C> {
  const at = options.at ?? "centers"
  const { cells, low, high } = options
  const size = options.size ?? 1
  const count = cells.reduce((all, n) => all * n, 1)
  const shape = gridShape(module, options)
  const given = shape === undefined ? numbers(isComputed, values, size, count, "the grid") : { issue: shape }
  const dimensions = cells.length === 1 ? 1 : cells.length === 2 ? 2 : 3
  const box = {
    values: "values" in given ? given.values : new Float32Array(0),
    cells: [...cells],
    low: Array.from(low, Math.fround),
    high: Array.from(high, Math.fround),
  }
  return new Grid(dimensions, size, at, box, "issue" in given ? given.issue : undefined)
}

export function makeList<C extends Column>(
  module: string,
  isComputed: (v: unknown) => v is C,
  values: Values | C,
  options?: { readonly size?: Size },
): List<Size, C> {
  const size = options?.size ?? 1
  const count = isComputed(values) ? values.count : packed(values) ? Math.floor(values.length / size) : 0
  const given = !sizes.includes(size)
    ? { issue: `${module}.list: size is ${size}: give each entry 1 to 4 floats` }
    : packed(values) && values.length % size !== 0
      ? { issue: `${module}.list holds ${values.length} numbers: give ${size} an entry` }
      : numbers(isComputed, values, size, count, "the list")
  return new List(
    size,
    count,
    "values" in given ? given.values : new Float32Array(0),
    "issue" in given ? given.issue : undefined,
  )
}
