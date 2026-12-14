import * as Schema from "effect/Schema"
import { Vector } from "@corte/shapes/Solids"
import { Camera, CameraNode } from "./camera.ts"
import * as Css from "../scene/color.ts"
import { maxPoints } from "./resources.ts"

const Value = Schema.Union([
  Schema.Finite,
  Css.Opaque,
  Schema.Tuple([Schema.Finite, Schema.Finite]),
  Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]),
  Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]),
])
const Role = Schema.Literals(["color", "data", "passColor", "passDepth", "passNormal", "passMask", "mask"])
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
  /** A simulation's state at a moment: what identifies its run, and where the moment falls among its steps. */
  readonly simulation?: SimulationRead
}
/**
 * Where a world reads a simulation: the held column of its parameters, a row of the program's
 * values for each step, its steps a second and its last step, and the step at or before the
 * moment with how far it is toward the next, from 0 up to 1.
 */
export interface SimulationRead {
  readonly params: string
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
  simulation: Schema.optionalKey(
    Schema.Struct({
      params: Schema.NonEmptyString,
      rate: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 })),
      steps: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      step: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      toward: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
    }),
  ),
})
export const ComputedColumn: Schema.Codec<ComputedColumn> = Schema.Struct({ run: Run, output: Schema.NonEmptyString })

const Column = Schema.Union([
  Schema.Struct({ ...Attribute.fields, name: Schema.NonEmptyString, values: Schema.Array(GpuFinite) }),
  Schema.Struct({ ...Attribute.fields, name: Schema.NonEmptyString, computed: ComputedColumn }),
])
export const BoundShader = Schema.Struct({
  name: Schema.NonEmptyString,
  params: Schema.Record(Schema.String, Value),
  attributes: Schema.optionalKey(Schema.Array(Column)),
  inputs: Schema.Record(Schema.String, Schema.NonEmptyString),
  roles: Schema.Record(Schema.String, Role),
  maxDisplacement: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  passes: Schema.optionalKey(Schema.Record(Schema.String, Output)),
  // The names of the film's own declarations the program links, dependencies first.
  declarations: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
})

type Roles = Readonly<Record<string, typeof Role.Type>>

export interface Definition {
  readonly name: string
  readonly roles: Roles
  readonly params: ReadonlyArray<readonly [string, number]>
  readonly inputs: ReadonlyArray<string>
  readonly attributes?: ReadonlyArray<typeof Attribute.Type & { readonly name: string }>
  readonly post?: string
  readonly vertex?: string
  readonly surface?: string
  readonly composite?: { readonly alpha: "preserve" | "blend"; readonly wgsl: string }
  readonly cutout?: string
  /** A compute program: its block, and the outputs it writes, an element at a time. */
  readonly compute?: {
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
