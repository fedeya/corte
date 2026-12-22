import * as Schema from "effect/Schema"
import type { Uniform } from "@corte/core/Pixels"
import type { Definition, SimulationRead } from "@corte/core/internal/space-engine"
import type { Grid, Grids, List } from "./data.ts"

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

export { snapshot } from "@corte/core/internal/shader"
