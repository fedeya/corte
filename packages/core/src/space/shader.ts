import * as Schema from "effect/Schema"
import { Vector } from "@corte/shapes/Solids"
import { Camera, CameraNode } from "./camera.ts"
import * as Css from "../scene/color.ts"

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
const Column = Schema.Struct({
  ...Attribute.fields,
  name: Schema.NonEmptyString,
  values: Schema.Array(
    Schema.Finite.check(Schema.makeFilter((n) => Number.isFinite(Math.fround(n)) || "Expected a finite GPU value")),
  ),
})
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
  // A film's own declarations, dependencies first, each once. Each one's uses and
  // the program's own map the names code calls to positions in the list.
  readonly declarations?: ReadonlyArray<{
    readonly name: string
    readonly wgsl: string
    readonly uses: Readonly<Record<string, number>>
  }>
  readonly uses?: Readonly<Record<string, number>>
}
