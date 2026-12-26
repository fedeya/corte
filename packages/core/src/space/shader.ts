import * as Schema from "effect/Schema"
import { Vector } from "@corte/shapes/Solids"
import { Camera, CameraNode } from "./camera.ts"
import * as Css from "../scene/color.ts"
import { maxPoints } from "./resources.ts"

// Two to four of one schema, as a vector's numbers or a matrix's columns.
const vectors = <S extends Schema.Top>(of: S) => [
  Schema.Tuple([of, of]),
  Schema.Tuple([of, of, of]),
  Schema.Tuple([of, of, of, of]),
]
const Value = Schema.Union([
  Schema.Finite,
  Schema.Boolean,
  Css.Opaque,
  ...vectors(Schema.Finite),
  ...vectors(Schema.Boolean),
  // A matrix: two to four columns of one length.
  ...vectors(Schema.Tuple([Schema.Finite, Schema.Finite])),
  ...vectors(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])),
  ...vectors(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite])),
])
const Role = Schema.Literals(["passColor", "passDepth", "passNormal", "passMask", "mask"])
/** What a program reads of a camera: a pass's color, depth, normals or mask, or a layer's mask. */
export type CameraRole = typeof Role.Type
/**
 * The shape of an input a program reads by position: a grid of 1 to 3 dimensions, read between
 * cells at a point of its box or a cell at a time, or a list, read an entry at a time. Each cell
 * or entry holds `size` floats.
 */
export type InputShape =
  | {
      readonly kind: "grid"
      readonly dimensions: 1 | 2 | 3
      readonly size: 1 | 2 | 3 | 4
      readonly edge: "clamp" | "repeat" | "zero"
    }
  | {
      readonly kind: "grids"
      readonly dimensions: 1 | 2 | 3
      readonly size: 1 | 2 | 3 | 4
      readonly edge: "clamp" | "repeat" | "zero"
    }
  | { readonly kind: "list"; readonly size: 1 | 2 | 3 | 4 }
  | { readonly kind: "picture"; readonly read: "color" | "data"; readonly edge: "clamp" | "repeat" | "zero" }
const PassPlane = Schema.Struct({
  point: Vector,
  normal: Vector.check(Schema.makeFilter((n) => Math.hypot(...n) > 0 || "Give the plane a nonzero normal")),
})
const Pass = Schema.Struct({
  name: Schema.NonEmptyString,
  exclude: Schema.Array(Schema.NonEmptyString),
  camera: Schema.optionalKey(Schema.Union([Camera, CameraNode])),
  mirror: Schema.optionalKey(Schema.Union([PassPlane, Schema.Literal("surface")])),
  clip: Schema.optionalKey(PassPlane),
}).check(Schema.makeFilter((p) => !p.mirror || (!p.camera && !p.clip) || "A mirror reflects and clips the main camera"))
const Output = Schema.Struct({
  pass: Pass,
  channel: Schema.Literals(["color", "normal", "depth", "mask"]),
  layer: Schema.optionalKey(Schema.NonEmptyString),
})
export const Attribute = Schema.Struct({
  step: Schema.Literals(["instance", "vertex"]),
  size: Schema.Literals([1, 2, 3, 4]),
})
const GpuFinite = Schema.Finite.check(
  Schema.makeFilter((n) => Number.isFinite(Math.fround(n)) || "Expected a finite GPU value"),
)
const Bounds = Schema.Struct({ low: Schema.Array(GpuFinite), high: Schema.Array(GpuFinite) })
const Edge = Schema.Literals(["clamp", "repeat", "zero"])

/**
 * A run of a compute program, as a world names it: by value, so two runs of the same program with
 * the same values, count and inputs are one run. Its attributes are the keys of buffers the shot
 * holds or other runs' outputs, and its bounds what each bounded output promises.
 */
export interface ComputeRun {
  readonly name: string
  readonly params: { readonly [key: string]: typeof Value.Type }
  readonly count: number
  readonly attributes: {
    readonly [key: string]: { readonly size: 1 | 2 | 3 | 4; readonly column: string | ComputedColumn }
  }
  readonly outputs: { readonly [key: string]: 1 | 2 | 3 | 4 }
  readonly bounds: { readonly [key: string]: typeof Bounds.Type }
  /** What it reads by position, by name. */
  readonly data: { readonly [key: string]: DataBinding }
  /** A simulation's state at a moment: what identifies its run, and where the moment falls among its steps. */
  readonly simulation?: SimulationRead
}
const Neighborhoods = Schema.Array(
  Schema.Struct({
    name: Schema.NonEmptyString,
    radius: Schema.Finite,
    column: Schema.NonEmptyString,
    source: Schema.Union([Schema.Literal("state"), Schema.Literal("attributes"), Schema.Natural]),
    indexPass: Schema.Natural,
  }),
)
const Transfer = Schema.Struct({
  direction: Schema.Literals(["toGrid", "toParticles"]),
  kernel: Schema.Literal("quadratic"),
  cells: Schema.Tuple([Schema.Natural, Schema.Natural, Schema.Natural]),
  low: Vector,
  high: Vector,
  cellSize: Vector,
})
const StepGraph = Schema.Struct({
  temporaryBytes: Schema.Natural,
  calls: Schema.Array(
    Schema.Struct({
      program: Schema.NonEmptyString,
      count: Schema.Natural,
      dependencies: Schema.Array(Schema.Natural),
      neighbors: Schema.optionalKey(Neighborhoods),
      transfer: Schema.optionalKey(Transfer),
    }),
  ),
})
const DistanceFields = Schema.Array(
  Schema.Struct({
    name: Schema.NonEmptyString,
    cells: Schema.Tuple([Schema.Natural, Schema.Natural, Schema.Natural]),
    low: Vector,
    high: Vector,
    cellSize: GpuFinite,
    margin: GpuFinite,
    bytes: Schema.Natural,
    pose: Schema.Array(GpuFinite).check(Schema.isBetweenLength(12, 12)),
  }),
)
/**
 * Where a world reads a simulation: the held column of its parameters, a row of the program's
 * values for each step, its steps a second and its last step, and the step at or before the
 * moment with how far it is toward the next, from 0 up to 1.
 */
export interface SimulationRead {
  readonly graph?: typeof StepGraph.Type
  readonly params: string
  readonly distanceFields?: typeof DistanceFields.Type
  readonly rate: number
  readonly steps: number
  readonly step: number
  readonly toward: number
}
/** One output of a compute run, as a world names it. */
export interface ComputedColumn {
  readonly run: ComputeRun
  readonly output: string
}
const Run: Schema.Codec<ComputeRun> = Schema.Struct({
  name: Schema.NonEmptyString,
  params: Schema.Record(Schema.String, Value),
  count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxPoints })),
  attributes: Schema.Record(
    Schema.String,
    Schema.Struct({
      size: Attribute.fields.size,
      column: Schema.Union([Schema.NonEmptyString, Schema.suspend((): Schema.Codec<ComputedColumn> => ComputedColumn)]),
    }),
  ),
  outputs: Schema.Record(Schema.String, Attribute.fields.size),
  bounds: Schema.Record(Schema.String, Bounds),
  data: Schema.Record(
    Schema.String,
    Schema.suspend((): Schema.Codec<DataBinding> => DataBinding),
  ),
  simulation: Schema.optionalKey(
    Schema.Struct({
      params: Schema.NonEmptyString,
      distanceFields: Schema.optionalKey(DistanceFields),
      graph: Schema.optionalKey(StepGraph),
      rate: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 })),
      steps: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      step: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      toward: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
    }),
  ),
})
export const ComputedColumn: Schema.Codec<ComputedColumn> = Schema.Struct({ run: Run, output: Schema.NonEmptyString })

/**
 * What a call gives an input it reads by position, as a world names it: a grid's numbers, a
 * picture over a 2D grid's picture space, or a list's entries. Numbers are an array the shot
 * holds, by its key, or a run's output.
 */
/**
 * A grid of numbers, as a world names it: its cells, its box, whether its numbers sit at the cells'
 * centers or on the lattice's corners, how it reads past its edges and its numbers.
 */
export interface GridBinding {
  readonly kind: "grid"
  readonly cells: ReadonlyArray<number>
  readonly low: ReadonlyArray<number>
  readonly high: ReadonlyArray<number>
  readonly at: "centers" | "corners"
  readonly edge: "clamp" | "repeat" | "zero"
  readonly values: string | ComputedColumn
}
export type DataBinding =
  | GridBinding
  | { readonly kind: "grids"; readonly grids: ReadonlyArray<GridBinding> }
  | {
      readonly kind: "picture"
      readonly picture: string
      readonly read: "color" | "data"
      readonly edge: "clamp" | "repeat" | "zero"
    }
  | { readonly kind: "list"; readonly count: number; readonly values: string | ComputedColumn }
const Cells = Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)))
const Numbers = Schema.Union([Schema.NonEmptyString, ComputedColumn])
const GridBinding: Schema.Codec<GridBinding> = Schema.Struct({
  kind: Schema.Literal("grid"),
  cells: Cells,
  low: Schema.Array(GpuFinite),
  high: Schema.Array(GpuFinite),
  at: Schema.Literals(["centers", "corners"]),
  edge: Edge,
  values: Numbers,
})
export const DataBinding: Schema.Codec<DataBinding> = Schema.Union([
  GridBinding,
  Schema.Struct({ kind: Schema.Literal("grids"), grids: Schema.Array(GridBinding) }),
  Schema.Struct({
    kind: Schema.Literal("picture"),
    picture: Schema.NonEmptyString,
    read: Schema.Literals(["color", "data"]),
    edge: Edge,
  }),
  Schema.Struct({
    kind: Schema.Literal("list"),
    count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    values: Numbers,
  }),
])

const Column = Schema.Union([
  Schema.Struct({ ...Attribute.fields, name: Schema.NonEmptyString, values: Schema.Array(GpuFinite) }),
  Schema.Struct({ ...Attribute.fields, name: Schema.NonEmptyString, computed: ComputedColumn }),
])
export const BoundShader = Schema.Struct({
  name: Schema.NonEmptyString,
  params: Schema.Record(Schema.String, Value),
  attributes: Schema.optionalKey(Schema.Array(Column)),
  // What it reads of a camera: a layer's name for a mask, a pass's output for the rest.
  camera: Schema.Record(Schema.String, Schema.NonEmptyString),
  roles: Schema.Record(Schema.String, Role),
  data: Schema.optionalKey(Schema.Record(Schema.String, DataBinding)),
  maxDisplacement: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  passes: Schema.optionalKey(Schema.Record(Schema.String, Output)),
  // The names of the film's own declarations the program links, dependencies first.
  declarations: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
})

export interface Definition {
  readonly name: string
  /** Each parameter's name and the WGSL type it's read as. */
  readonly params: ReadonlyArray<readonly [string, string]>
  /** What it reads by position, in order. */
  readonly inputs: ReadonlyArray<InputShape & { readonly name: string }>
  /** What it reads of a camera, by name and role, in order. */
  readonly camera: ReadonlyArray<readonly [string, CameraRole]>
  readonly attributes?: ReadonlyArray<typeof Attribute.Type & { readonly name: string }>
  readonly post?: string
  readonly vertex?: string
  readonly surface?: string
  readonly composite?: { readonly alpha: "preserve" | "blend"; readonly wgsl: string }
  readonly cutout?: string
  /** A compute program: its block, and the outputs it writes, an element at a time. */
  readonly compute?: {
    /** An ordered index of the input list, built before the output rows read it. */
    readonly index?: string
    readonly wgsl: string
    readonly outputs: ReadonlyArray<{ readonly name: string; readonly size: 1 | 2 | 3 | 4 }>
  }
  /**
   * A simulation: the state each element carries from one step to the next, the block that makes
   * its first state, the block that makes each next one from the last, and the block that reads a
   * moment between two steps (each field blended in a straight line without one).
   */
  readonly simulation?: {
    readonly state: ReadonlyArray<{ readonly name: string; readonly size: 1 | 2 | 3 | 4 }>
    readonly init: string
    readonly update: string
    readonly graph?: {
      readonly indexed?: boolean
      readonly fixed: number
      readonly stride: number
      readonly checks: ReadonlyArray<string>
      readonly passes: ReadonlyArray<{
        readonly name: string
        readonly wgsl: string
        readonly count?: number
        readonly dependencies: ReadonlyArray<number>
        readonly neighbors?: typeof Neighborhoods.Type
        readonly transfer?: typeof Transfer.Type
      }>
    }
    readonly between?: string
  }
  // A film's own declarations, dependencies first, each once. Each one's uses and
  // the program's own map the names code calls to positions in the list.
  readonly declarations?: ReadonlyArray<{
    readonly name: string
    readonly wgsl: string
    readonly uses: Readonly<Record<string, number>>
  }>
  readonly uses?: Readonly<Record<string, number>>
}
