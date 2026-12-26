import * as Schema from "effect/Schema"
import type { Uniform } from "../pixels.ts"
import type { Definition, SimulationRead } from "./shader.ts"
import type { Vec3 } from "../space.ts"
import * as Data from "../pixels/data.ts"

type Grid<D extends 1 | 2 | 3 = 1 | 2 | 3, N extends Size = Size> = Data.Grid<D, N, Computed>
type List = Data.List<Size, Computed>

/** Floats an element of a column takes: a number, or a vector of two to four. */
export type Size = 1 | 2 | 3 | 4

/** The lowest and highest value of each component an output can take. */
export interface Bounds {
  readonly low: ReadonlyArray<number>
  readonly high: ReadonlyArray<number>
}

/**
 * One run of a compute program, as `.with` made it: the program, its values, how many elements,
 * the columns it reads (numbers it holds, or other runs' outputs) and the bounds its outputs
 * promise, or what's wrong with any of it.
 */
export interface Run {
  readonly program: Definition
  readonly params: Readonly<Record<string, Uniform>>
  readonly count: number
  readonly attributes: Readonly<Record<string, Float32Array | Computed>>
  readonly bounds: Readonly<Record<string, Bounds>>
  /** What it reads by position, by name. */
  readonly data: Readonly<Record<string, Grid | Grids | List>>
  readonly issue: string | undefined
  /** For a simulation's state, where it was read: `params` are then the first step's. */
  readonly simulation?: Stepped
}

/**
 * Where a simulation's state was read: its parameters, a row of vec4s a step as the GPU reads them
 * (one row where they don't change), its steps a second and its last step, and the step at or
 * before the moment with how far toward the next.
 */
export interface Stepped extends Pick<SimulationRead, "distanceFields" | "graph"> {
  readonly table: Float32Array
  readonly rate: number
  readonly steps: number
  readonly step: number
  readonly toward: number
}

/** Where a computed column keeps the run that writes it: Space's own, not a film's. */
export const RunOf = Symbol.for("corte/Space/Computed/run")

/**
 * One output of a `Space.compute` run, or one field of a simulation's state at a moment
 * (`Space.sample`): `count` elements of `size` floats each, written on the GPU at each shutter
 * sample and never read back. Give it where a column of numbers goes: to a point cloud's
 * `positions`, `colors`, `diameters` or `opacities`, to a `Space.shader` attribute, or to a compute
 * program's attribute. `bounds` holds what its program declared it stays within.
 *
 * @also compute buffer
 * @category models
 */
export class Computed<N extends Size = Size, Bounded extends boolean = boolean> {
  // A value made by .with: a lookalike object skips its checks.
  // Keep both parameters in emitted declarations. TypeScript erases private field types.
  declare protected readonly brand: readonly [N, Bounded]
  readonly size: N
  readonly count: number
  readonly output: string
  readonly [RunOf]: Run
  readonly bounds: Bounds | undefined

  constructor(run: Run, output: string, size: N) {
    this[RunOf] = run
    this.output = output
    this.size = size
    this.count = run.count
    this.bounds = run.bounds[output]
  }

  /** The program and output, as an error names them: `Swarm.position`. */
  get label() {
    return this[RunOf].program.name + "." + this.output
  }

  /** What's wrong with the run that writes it, if anything. */
  get issue() {
    const run = this[RunOf]
    return run.issue === undefined ? undefined : run.program.name + ": " + run.issue
  }
}

export const isComputed = Schema.is(Schema.instanceOf(Computed))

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

// Evaluate each axis in author precision, then round once for both CPU
// alignment and GPU sampling. Indices can extend beyond a crop when
// checking whether a larger source shares the same lattice.
export interface Lattice {
  readonly low: Vec3
  readonly high: Vec3
  readonly origin: Vec3
  readonly point: (axis: 0 | 1 | 2, index: number) => number
  readonly cells: Vec3
  readonly cellSize: number
  readonly count: number
}

/**
 * A 3D scalar grid sampled at corners with uniform spacing. Reuse this grid as
 * the second argument of `Space.field.toGrid` to keep its exact sampling box.
 *
 * @category models
 */
export class SampledGrid extends Data.Grid<3, 1, Computed<1>> {
  declare readonly at: "corners"
  declare readonly cells: Vec3
  declare readonly low: Vec3
  declare readonly high: Vec3
  readonly cellSize: number
  readonly #layout: Lattice

  static layout(grid: SampledGrid) {
    return grid.#layout
  }

  constructor(box: Lattice, values: Float32Array | Computed<1>, issue?: string) {
    super(3, 1, "corners", { ...box, values }, issue ?? (isComputed(values) ? values.issue : undefined))
    this.cellSize = box.cellSize
    this.#layout = Object.freeze(box)
    Object.freeze(this.cells)
    Object.freeze(this.low)
    Object.freeze(this.high)
    Object.freeze(this)
  }
}
