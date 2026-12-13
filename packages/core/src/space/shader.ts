import * as Schema from "effect/Schema"
import * as Css from "../scene/color.ts"

const Value = Schema.Union([
  Schema.Finite,
  Css.Opaque,
  Schema.Tuple([Schema.Finite, Schema.Finite]),
  Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]),
  Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]),
])
const Role = Schema.Literals(["color", "data", "passColor", "passDepth", "passNormal", "passMask"])
export const Capture = Schema.Struct({
  name: Schema.NonEmptyString,
  params: Schema.Record(Schema.String, Value),
  inputs: Schema.Record(Schema.String, Schema.NonEmptyString),
  roles: Schema.Record(Schema.String, Role),
  maxDisplacement: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
})

type Roles = Readonly<Record<string, typeof Role.Type>>

export interface Definition {
  readonly name: string
  readonly roles: Roles
  readonly params: ReadonlyArray<readonly [string, number]>
  readonly inputs: ReadonlyArray<string>
  readonly vertex?: string
  readonly surface?: string
  readonly composite?: { readonly alpha: "preserve" | "blend"; readonly wgsl: string }
  readonly cutout?: string
}

// Raw shader channels share the same GPU upload and sampling path as normal maps.
export const mapRole = (program: Definition, key: string) => (program.roles[key] === "data" ? "normalMap" : "texture")

export const sameProgram = (a: Definition, b: Definition) => a === b || JSON.stringify(a) === JSON.stringify(b)
