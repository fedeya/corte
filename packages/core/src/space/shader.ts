import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as Types from "effect/Types"
import type { Uniform } from "../pixels.ts"
import { components } from "../pixels/uniforms.ts"
import * as Css from "../scene/color.ts"
import * as Pass from "./pass.ts"
import type { Paint } from "../space.ts"

type SurfaceMap = NonNullable<Paint<unknown>["texture"]>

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

type Params = Schema.Codec<Readonly<Record<string, Uniform>>, Schema.JsonObject> & {
  readonly fields: Schema.Struct.Fields & Readonly<Record<symbol, never>>
}
type Roles = Readonly<Record<string, typeof Role.Type>>
type Inputs<I extends Roles> = { readonly [K in keyof I]: I[K] extends Pass.Role ? Pass.Output<I[K]> : SurfaceMap }
type Vertex<P> = { readonly wgsl: string; readonly maxDisplacement: (params: P) => number }
type Stages<P> = { readonly vertex?: Vertex<P>; readonly surface?: string; readonly cutout?: string } & (
  | { readonly vertex: Vertex<P> }
  | { readonly surface: string }
  | { readonly cutout: string }
)

export interface Definition {
  readonly name: string
  readonly roles: Roles
  readonly params: ReadonlyArray<readonly [string, number]>
  readonly inputs: ReadonlyArray<string>
  readonly vertex?: string
  readonly surface?: string
  readonly cutout?: string
}

// Raw shader channels share the same GPU upload and sampling path as normal maps.
export const mapRole = (program: Definition, key: string) => (program.roles[key] === "data" ? "normalMap" : "texture")

export const sameProgram = (a: Definition, b: Definition) => a === b || JSON.stringify(a) === JSON.stringify(b)

export class Call<B extends Readonly<Record<string, unknown>>> {
  readonly program: Definition
  readonly bindings: B | undefined
  readonly params: Readonly<Record<string, Uniform>>
  readonly maxDisplacement: number
  readonly issue: string | undefined

  constructor(
    program: Definition,
    bindings: B | undefined,
    params: Readonly<Record<string, Uniform>>,
    maxDisplacement: number,
    issue: string | undefined,
  ) {
    this.program = program
    this.bindings = bindings
    this.params = params
    this.maxDisplacement = maxDisplacement
    this.issue = issue
  }
}
export const isCall = Schema.is(Schema.instanceOf(Call))

// The schema fixes the GPU layout once. Each .with supplies just one sample's values.
export const shader = <S extends Params, const I extends Roles = Record<never, never>>(
  name: string,
  options: {
    readonly params: S & { readonly Type: { readonly [K in keyof S["fields"]]-?: Uniform } }
    readonly inputs?: I
  } & Stages<S["Type"]> &
    (Extract<I[keyof I], Pass.Role> extends never ? unknown : { readonly surface: string }),
) => {
  const roles = options.inputs ?? {}
  const inputs = Object.keys(roles)
  const params = Object.entries(options.params.fields).map(([key, field]): readonly [string, number] => [
    key,
    components(field.ast) ?? 0,
  ])
  const program: Definition = {
    name,
    params,
    roles,
    inputs,
    ...(options.vertex === undefined ? {} : { vertex: options.vertex.wgsl }),
    ...(options.surface === undefined ? {} : { surface: options.surface }),
    ...(options.cutout === undefined ? {} : { cutout: options.cutout }),
  }
  const invalidName = [...inputs, ...params.map(([key]) => key)].find((key) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(key))
  const encode = Schema.encodeUnknownResult(options.params)
  const check = (
    values: Readonly<Record<string, Uniform>>,
    bindings: Readonly<Record<string, SurfaceMap | Pass.Output>> | undefined,
  ) => {
    if (!name.trim()) return "Give the shader a name"
    const verified = encode(values)
    if (Result.isFailure(verified)) return verified.failure.message
    if (invalidName !== undefined) return `Give "${invalidName}" a WGSL identifier starting with a letter`
    for (const [key, width] of params) {
      const value = values[key]
      if (!width || value === undefined) {
        return `Give "${key}" a number, an opaque color or a fixed tuple of two to four numbers`
      }
      if (typeof value === "string") {
        if (!Css.parseOpaque(value)) return `Give "${key}" an opaque CSS color`
      } else if (!(typeof value === "number" ? [value] : value).every((n) => Number.isFinite(Math.fround(n)))) {
        return `Give "${key}" finite GPU values`
      }
    }
    for (const key of inputs) {
      if (!bindings || !Object.hasOwn(bindings, key) || bindings[key] === undefined) {
        return `Supply the texture "${key}"`
      }
      const binding = bindings[key]
      if (Pass.isOutput(binding) ? binding.role !== program.roles[key] : program.roles[key]?.startsWith("pass")) {
        return "Give " + key + " a matching " + program.roles[key] + " input"
      }
    }
    return undefined
  }
  return {
    name,
    with<const A extends S["~type.make.in"], const B extends Inputs<I>>(
      values: A & Types.NoExcessProperties<S["~type.make.in"], A>,
      ...textures: keyof I extends never ? [] : [inputs: B & Readonly<Record<Exclude<keyof B, keyof I>, never>>]
    ) {
      const params = options.params.make(values, { disableChecks: true })
      const issue = check(params, textures[0])
      const extent = issue === undefined ? (options.vertex?.maxDisplacement(params) ?? 0) : 0
      return {
        shader: new Call<B>(
          program,
          issue === undefined ? textures[0] : undefined,
          params,
          extent,
          issue ??
            (Number.isFinite(Math.fround(extent)) && extent >= 0
              ? undefined
              : "maxDisplacement must be finite and non-negative"),
        ),
      }
    },
  }
}
