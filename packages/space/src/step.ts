import * as Cause from "effect/Cause"
import * as Schema from "effect/Schema"
import type { Uniform } from "@corte/core/Pixels"
import { type Definition, maxPoints } from "@corte/core/internal/space-engine"
import type { Layout, Sizes } from "./compute.ts"
import type { Bounds, Size } from "./computed.ts"
import { type GivenValue, type Params, paramsIssue, paramsOf } from "./shader.ts"
import type { AnyInput, Code, ListInput } from "./wgsl.ts"

export type Population = number | "state"
type Origin =
  | { readonly kind: "state" }
  | { readonly kind: "attributes" }
  | { readonly kind: "call"; readonly call: Call }
type Clock = "step" | "seconds" | "time" | "count"

export class Parameter<T = unknown, K extends Clock | "params" = Clock | "params"> {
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

export class Column<N extends Size = Size, R = unknown> {
  declare readonly "~reads": R
  readonly owner: symbol
  readonly from: Origin
  readonly key: string
  readonly size: N
  readonly count: Population
  constructor(owner: symbol, from: Origin, key: string, size: N, count: Population) {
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

export type Columns<Z extends Sizes, R = unknown> = { readonly [K in keyof Z]: Column<Z[K], R> }
type Attributes<A extends Layout> = { readonly [K in keyof A]: Column<A[K]["size"], never> }
export type Step<Z extends Sizes, A extends Layout, P> = {
  readonly elements: (count: number) => Count
  readonly state: Columns<Z, never>
  readonly attributes: Attributes<A>
  readonly params: { readonly [K in keyof P]: Parameter<P[K], "params"> }
} & { readonly [K in Clock]: Parameter<number, K> }

type Reads<C> = C extends Column<Size, infer R> ? R : never
export type Needs<V> = Reads<V[keyof V]>
export type Arguments<P, A extends Layout, R> = { readonly [K in keyof P]: P[K] | Parameter<P[K]> } & {
  readonly [K in keyof A]: Column<A[K]["size"]>
} & { readonly [I in Extract<R, ListInput<string, Size>> as I["name"]]?: Column<I["size"]> } & (keyof A extends never
    ? { readonly count: number | Count | Parameter<number, "count"> }
    : { readonly count?: number | Count | Parameter<number, "count"> })
export type ResultColumns<Z extends Sizes, R, V> = Columns<
  Z,
  Needs<V> | Exclude<Extract<R, AnyInput>, { readonly name: keyof V }>
>
export type ExactKeys<W, V> = { readonly [K in Exclude<keyof V, keyof W>]: never }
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
export interface Call {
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
  for (const { name: key, size } of attributes) {
    const column = given[key]
    if (!isColumn(column) || column.size !== size) return fail(name, `give ${key} a step column of size ${size}`)
    population ??= column.count
    if (column.count !== population) {
      return fail(name, `${key} has another count. Read a different population through Space.input.list`)
    }
    reads.set(key, column)
  }
  for (const input of inputs) {
    const column = given[input.name]
    if (column === undefined) continue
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
    outputs.map(({ name: key, size }) => [key, new Column(owner, { kind: "call", call }, key, size, population)]),
  )
}

export const build = <Z extends Sizes, A extends Layout, P>(
  name: string,
  state: Fields,
  attributes: Fields,
  params: Definition["params"],
  update: (step: Step<Z, A, P>) => Columns<Z>,
) => {
  const owner = Symbol(name)
  const columns = (fields: Fields, kind: "state" | "attributes") =>
    Object.fromEntries(fields.map(({ name: key, size }) => [key, new Column(owner, { kind }, key, size, "state")]))
  const inputs = {
    elements: (count: number) => new Count(owner, count),
    state: columns(state, "state"),
    attributes: columns(attributes, "attributes"),
    params: Object.fromEntries(params.map(([key]) => [key, new Parameter(owner, "params", key)])),
    step: new Parameter<number, "step">(owner, "step", "step"),
    seconds: new Parameter<number, "seconds">(owner, "seconds", "seconds"),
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
  const next: Readonly<Record<string, Column>> = update(inputs)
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
  for (const { name: key, size } of state) {
    const column = next[key]
    if (!isColumn(column) || column.size !== size || column.count !== "state") {
      return fail(name, `return ${key} with size ${size} and the simulation's count`)
    }
    visit(column)
  }
  return { calls, next }
}
