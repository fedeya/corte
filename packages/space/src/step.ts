import * as Cause from "effect/Cause"
import * as Schema from "effect/Schema"
import type { Uniform } from "@corte/core/Pixels"
import { type Definition, maxPoints } from "@corte/core/internal/space-engine"
import type { TransferCall } from "./transfer.ts"
import type { Layout, Sizes } from "./compute.ts"
import type { Bounds, Size } from "./computed.ts"
import { type BindInputs, type GivenValue, type Params, paramsIssue, paramsOf } from "./shader.ts"
import {
  type AnyInput,
  type Code,
  type CountedRead,
  mapHoles,
  type HolePiece,
  isCode,
  type ListInput,
  type NeighborsInput,
  type NeedsId,
  type NeedsOf,
  type StepRead,
  type ParticleRead,
  type CellRead,
  wgsl,
} from "./wgsl.ts"

export type Population = number | "state"
type Origin =
  | { readonly kind: "state" }
  | { readonly kind: "attributes" }
  | { readonly kind: "call"; readonly call: Call }
type Clock = "step" | "deltaTime" | "time" | "count"

export class Parameter<T = unknown, K extends Clock | "params" = Clock | "params"> {
  declare readonly [NeedsId]: (_: never) => StepRead
  declare readonly "~value": T
  readonly owner: symbol
  readonly kind: K
  readonly key: string
  constructor(owner: symbol, kind: K, key: string) {
    this.owner = owner
    this.kind = kind
    this.key = key
  }
}

export class Count {
  readonly owner: symbol
  readonly count: number
  constructor(owner: symbol, count: number) {
    this.owner = owner
    this.count = count
  }
}
const isCount = Schema.is(Schema.instanceOf(Count))

export type Domain = string | undefined
export class Column<N extends Size = Size, R = unknown, D extends Domain = Domain> {
  declare readonly [NeedsId]: (_: never) => (D extends string ? CellRead : ParticleRead) | R
  readonly grid: D
  readonly owner: symbol
  readonly from: Origin
  readonly key: string
  readonly size: N
  readonly count: Population
  constructor(owner: symbol, from: Origin, key: string, size: N, count: Population, grid: D) {
    this.grid = grid
    this.owner = owner
    this.from = from
    this.key = key
    this.size = size
    this.count = count
  }
}

export const isColumn = Schema.is(Schema.instanceOf(Column))
export const isParameter = Schema.is(Schema.instanceOf(Parameter))
export const symbolic = (v: unknown) => isColumn(v) || isParameter(v) || isCount(v)

export type Columns<Z extends Sizes, R = unknown, D extends Domain = undefined> = {
  readonly [K in keyof Z]: Column<Z[K], R, D>
}
type Attributes<A extends Layout> = { readonly [K in keyof A]: Column<A[K]["size"], never, undefined> }
export type Step<Z extends Sizes, A extends Layout, P> = {
  readonly elements: (count: number) => Count
  readonly state: Columns<Z, never>
  readonly attributes: Attributes<A>
  readonly params: { readonly [K in keyof P]: Parameter<P[K], "params"> }
} & { readonly [K in Clock]: Parameter<number, K> }

export type ExpressionReads =
  | StepRead
  | CountedRead
  | Exclude<AnyInput, { readonly kind: "picture" | "pass" | "layer" | "neighbors" }>
type Expression = Code<ExpressionReads | ParticleRead>
export type Next<Z extends Sizes> = { readonly [K in keyof Z]: Column<Z[K], unknown, undefined> | Expression }
export type Needs<V> = Extract<NeedsOf<V[keyof V]>, AnyInput>
type StepCount = number | Count | Parameter<number, "count">
type WithCount<A> = keyof A extends never ? { readonly count: StepCount } : { readonly count?: StepCount }
type Searches<R> = { readonly [I in Extract<R, NeighborsInput<string>> as I["name"]]: Column<3, unknown, undefined> }
type Rows<A extends Layout, D extends Domain> = { readonly [K in keyof A]: Column<A[K]["size"], unknown, D> }
type RowBindings<A extends Layout, R> = keyof Searches<R> extends never
  ? Rows<A, undefined> | Rows<A, string>
  : Rows<A, undefined>
export type Arguments<P, A extends Layout, R> = BindInputs<
  P,
  R,
  A,
  Searches<R> &
    RowBindings<A, R> & { readonly [K in keyof P]: P[K] | Parameter<P[K]> } & {
      readonly [I in Extract<R, ListInput<string, Size>> as I["name"]]?: Column<I["size"]>
    } & WithCount<A & Searches<R>>
>
type RowDomain<A, V> = [Extract<V[keyof V & keyof A], Column<Size, unknown, string>>] extends [never]
  ? undefined
  : string
export type ResultColumns<Z extends Sizes, R, V, A> = Columns<
  Z,
  Needs<V> | Exclude<Extract<R, AnyInput>, { readonly name: keyof V }>,
  RowDomain<A, V>
>
// Check every branch of a conditional return. keyof V alone sees only their shared keys.
export type ExactKeys<W, V> = {
  readonly [
    K in Exclude<V extends unknown ? keyof V : never, keyof W> as K extends string ? `remove unexpected field ${K}` : K
  ]: never
}
export type HasStep<V> = [Extract<V[keyof V], Column | Parameter | Count>] extends [never] ? never : unknown

type Fields = ReadonlyArray<{ readonly name: string; readonly size: Size }>
type Values = Readonly<Record<string, Uniform>>
export interface Program {
  readonly name: string
  readonly attributes: Fields
  readonly outputs: Fields
  readonly inputs: ReadonlyArray<AnyInput>
  readonly schema: Params
  readonly bounded: Fields
  readonly bounds: (values: Values) => Readonly<Record<string, Bounds>>
  readonly code: Code<unknown>
  readonly issue: string | undefined
}
export type Call = ComputeCall | TransferCall
interface ComputeCall {
  readonly kind: "compute"
  readonly program: Program
  readonly count: Population
  readonly reads: ReadonlyMap<string, Column>
  readonly params: Definition["params"]
  readonly moving: boolean
  readonly values: (args: Values, clock: Record<Clock, number>, occurrence: number) => Values
}

export const fail = (name: string, issue: string): never => {
  throw new Cause.IllegalArgumentError(`${name}: ${issue}`)
}

export type Bindings = Readonly<Record<string, GivenValue | Column | Parameter | Count | ReadonlyArray<number>>>
export const invoke = (program: Program, given: Bindings) => {
  const { name, schema, attributes, outputs, inputs, issue } = program
  if (issue !== undefined) return fail(name, issue)
  const owner = Object.values(given).find(symbolic)?.owner
  if (!owner) return fail(name, "give a column or parameter of this simulation step")
  const params = paramsOf(schema)
  const encode = Schema.encodeUnknownResult(schema)
  const reads = new Map<string, Column>()
  const count = isCount(given["count"]) ? given["count"].count : given["count"]
  let population: Population | undefined
  if (isParameter(count) && count.kind === "count") population = "state"
  else if (count !== undefined) {
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > maxPoints) {
      return fail(name, `give count from 1 to ${maxPoints} or the simulation's count`)
    }
    population = count
  }
  for (const value of Object.values(given)) {
    if (symbolic(value) && value.owner !== owner) {
      return fail(name, "columns and parameters must belong to the same simulation")
    }
  }
  let domain: Column | undefined
  const positions = inputs.flatMap((input) => (input.kind === "neighbors" ? [{ name: input.name, size: 3 }] : []))
  for (const { name: key, size } of [...attributes, ...positions]) {
    const column = given[key]
    if (!isColumn(column) || column.size !== size) return fail(name, `give ${key} a step column of size ${size}`)
    domain ??= column
    if (domain.grid !== column.grid) {
      return fail(
        name,
        `${key} belongs to a different grid. Use attributes from one grid or transfer them back to particles`,
      )
    }
    population ??= column.count
    if (column.count !== population) {
      return fail(name, `${key} has another count. Read a different population through Space.input.list`)
    }
    reads.set(key, column)
  }
  for (const input of inputs) {
    const column = given[input.name]
    if (input.kind === "neighbors" || column === undefined) continue
    if (input.kind !== "list" || !isColumn(column) || column.size !== input.size) {
      return fail(name, `give ${input.name} a matching step column or supply it at .simulate`)
    }
    reads.set(input.name, column)
  }
  for (const key of Object.keys(given)) {
    if (key !== "count" && !reads.has(key) && !params.some(([p]) => p === key)) {
      return fail(name, `unknown step input ${key}`)
    }
  }
  if (population === undefined) return fail(name, "give count or an attribute")
  const moving = Object.values(given).some((v) => isParameter(v) && (v.kind === "step" || v.kind === "time"))
  const call: Call = {
    kind: "compute",
    program,
    count: population,
    reads,
    params,
    moving,
    values: (args, clock, occurrence) => {
      const supplied = Object.fromEntries(
        params.flatMap(([key]) => {
          if (!Object.hasOwn(given, key)) return []
          const value = given[key]
          return [[key, isParameter(value) ? (value.kind === "params" ? args[value.key] : clock[value.kind]) : value]]
        }),
      )
      const made = schema.make(supplied, { disableChecks: true })
      const wrong = paramsIssue(params, made, encode)
      if (wrong !== undefined) return fail(`${name} #${occurrence}`, `step ${clock.step}: ${wrong}`)
      return made
    },
  }
  return Object.fromEntries(
    outputs.map(({ name: key, size }) => [
      key,
      new Column(owner, { kind: "call", call }, key, size, population, domain?.grid),
    ]),
  )
}

export const build = <Z extends Sizes, A extends Layout, P>(
  name: string,
  state: Fields,
  attributes: Fields,
  params: Definition["params"],
  update: (step: Step<Z, A, P>) => Next<Z>,
) => {
  const owner = Symbol(name)
  const columns = (fields: Fields, kind: "state" | "attributes") =>
    Object.fromEntries(
      fields.map(({ name: key, size }) => [key, new Column(owner, { kind }, key, size, "state", undefined)]),
    )
  const inputs = {
    elements: (count: number) => new Count(owner, count),
    state: columns(state, "state"),
    attributes: columns(attributes, "attributes"),
    params: Object.fromEntries(params.map(([key]) => [key, new Parameter(owner, "params", key)])),
    step: new Parameter<number, "step">(owner, "step", "step"),
    deltaTime: new Parameter<number, "deltaTime">(owner, "deltaTime", "deltaTime"),
    time: new Parameter<number, "time">(owner, "time", "time"),
    count: new Parameter<number, "count">(owner, "count", "count"),
  }
  const matches = (fields: Fields, columns: Readonly<Record<string, Column>>) =>
    fields.length === Object.keys(columns).length && fields.every(({ name: key, size }) => columns[key]?.size === size)
  const checked = (value: typeof inputs): value is typeof inputs & Step<Z, A, P> =>
    matches(state, value.state) &&
    matches(attributes, value.attributes) &&
    params.every(([key]) => value.params[key]?.key === key)
  if (!checked(inputs)) return fail(name, "a step lost one of its inputs")
  const next: Readonly<Record<string, Column | Expression>> = update(inputs)
  if (!next || Object.keys(next).length !== state.length) {
    return fail(name, "return exactly the declared state fields from update")
  }
  const calls: Array<Call> = []
  const visited = new Set<Call>()
  const active = new Set<Call>()
  const visit = (column: Column) => {
    if (column.owner !== owner) return fail(name, "a column belongs to another simulation")
    if (column.from.kind !== "call") return
    const { call } = column.from
    if (visited.has(call)) return
    if (active.has(call)) return fail(name, `cycle through ${call.program.name}`)
    active.add(call)
    for (const source of call.reads.values()) visit(source)
    active.delete(call)
    visited.add(call)
    calls.push(call)
  }
  // Keep every result used by the final expressions alive until the state write.
  // A column shared across fields or nested fragments is loaded once per element.
  const results = new Map<Column, string>()
  const row = (column: Column) => {
    if (column.grid !== undefined) return fail(name, "transfer grid columns back to particles before returning state")
    if (column.count !== "state") {
      return fail(
        name,
        "return columns with the simulation's count. Read a different population through Space.input.list in a compute",
      )
    }
    visit(column)
    if (column.from.kind !== "call") return `${column.from.kind}.${column.key}`
    const local = results.get(column) ?? `filmResult${results.size}`
    results.set(column, local)
    return local
  }
  const bind = (value: HolePiece): HolePiece => {
    if (isColumn(value)) return row(value)
    if (isParameter(value)) {
      if (value.owner !== owner) return fail(name, "a parameter belongs to another simulation")
      return value.kind === "params" ? `params.${value.key}` : `input.${value.kind}`
    }
    return isCode(value) ? mapHoles(value, bind) : value
  }
  const expressions = state.map(({ name: key, size }) => {
    const value = next[key]
    if (!isCode(value) && (!isColumn(value) || value.size !== size)) {
      return fail(name, `return ${key} as a WGSL expression or a column of size ${size}`)
    }
    const type = size === 1 ? "f32" : `vec${size}f`
    return wgsl`let filmNext_${key}: ${type} = (${bind(value)}
);`
  })
  const writes = state.map(({ name: key }) => wgsl`output.${key} = filmNext_${key};`)
  return {
    calls,
    results,
    update: wgsl`${expressions}
${writes}`,
  }
}
