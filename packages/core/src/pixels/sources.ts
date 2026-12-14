import type { Resource } from "../space/resources.ts"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Assets from "../assets/assets.ts"
import type * as Scope from "effect/Scope"
import type * as Types from "effect/Types"
import type * as Pixels from "../pixels.ts"
import { MissingInputError, SourceError, UnknownInputError } from "./errors.ts"

/**
 * What marks a `Pixels.filter`.
 *
 * @category symbols
 */
export const FilterTypeId = "~corte/Pixels/Filter" as const

// The key a source or filter keeps how it gets ready under: corte's own, as a film keeps how
// it prepares, so a film writes a source with `Pixels.source` and doesn't build one by hand.
export const PrepareId = "~corte/Pixels/prepare" as const

// The key a `Pixels.load` keeps what it loads and how its data decodes under.
export const LoadId = "~corte/Pixels/load" as const

// A call carries its authoring value as far as the UI adapter. The Scene keeps only
// the name and JSON. Values never get looked up by name across films.
export type Ready = Definition<Pixels.Drawer> | FilterDefinition
export const ProgramError = Symbol.for("corte/Pixels/programError")
export const CheckInputs = Symbol.for("corte/Pixels/checkInputs")
export declare const InputNames: unique symbol
export const Pictures = Symbol.for("corte/Pixels/pictures")
export const Owner = Symbol.for("corte/Pixels/owner")

// The files, sources and filters a film resolves where a view or timeline uses them.
export type Bound = Resource | Ready | Assets.ImageFile | Assets.VideoFile | Assets.FontFile | Assets.SoundFile

export class Bindings {
  readonly values: ReadonlyArray<Bound>
  constructor(values: ReadonlyArray<Bound>) {
    this.values = values
  }
}
export const isBindings = Schema.is(Schema.instanceOf(Bindings))

// Optional record fields can be omitted when a call becomes scene data.
export type Param =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<Param>
  | { readonly [key: string]: Param | undefined }

// Optional fields with explicit undefined are absent in JSON. Invalid numbers must
// still reach the parameter decoder, which reports the filter and its layer.
const isList = (value: Param): value is ReadonlyArray<Param> => Array.isArray(value)
export const toJson = (value: Param): Schema.Json => {
  if (value === null || typeof value !== "object") return value
  if (isList(value)) return value.map(toJson)
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, field]) => (field === undefined ? [] : [[key, toJson(field)]])),
  )
}

export type CheckInputs = (names: ReadonlyArray<string>) => Effect.Effect<void, SourceError>

// Only a fixed tuple of literal names promises that each name is present.
// A computed list, or a choice of lists or names, is checked when binding.
export type InputKeys<A extends ReadonlyArray<string>> = number extends A["length"]
  ? string
  : Types.IsUnion<A> extends true
    ? string
    : A extends readonly []
      ? never
      : A extends readonly [infer Head extends string, ...infer Tail extends ReadonlyArray<string>]
        ? Types.IsUnion<Head> extends true
          ? string
          : Record<never, never> extends Record<Head, never>
            ? string
            : Head | InputKeys<Tail>
        : string

export const checkInputs = (name: string, inputs: ReadonlyArray<string>): CheckInputs => {
  const failed = (reason: SourceError["reason"]) => new SourceError({ source: name, reason })
  return (names) => {
    const extra = names.find((key) => !inputs.includes(key))
    if (extra !== undefined) return Effect.fail(failed(new UnknownInputError({ input: extra, inputs })))
    const missing = inputs.find((key) => !names.includes(key))
    return missing === undefined ? Effect.void : Effect.fail(failed(new MissingInputError({ input: missing })))
  }
}

export interface Definition<D, E = never, R = never> {
  readonly [ProgramError]?: SourceError | undefined
  readonly [CheckInputs]?: CheckInputs | undefined
  readonly name: string
  readonly [PrepareId]: Effect.Effect<D, SourceError | E, Pixels.Platform | Scope.Scope | R>
}

export type FilterDefinition<E = never, R = never> = Definition<Pixels.FilterDrawer, E, R> & {
  readonly [FilterTypeId]: typeof FilterTypeId
}

export type Any<E, R> = Definition<Pixels.Drawer, E, R> | FilterDefinition<E, R>

export const picture = <P, K extends string = string>(
  name: string,
  encode: (params: P) => Schema.Json,
  prepare: Definition<Pixels.Drawer>[typeof PrepareId],
  checkInputs?: CheckInputs,
): Pixels.Source<P, K> => {
  const source: Pixels.Source<P, K> = {
    name,
    with: (params) => ({ source: name, params: encode(params), [Owner]: source }),
    [PrepareId]: prepare,
    [CheckInputs]: checkInputs,
  }
  return source
}

// The frame decodes and clamps params with the layer's path available for errors.
export const filter = <S extends Schema.Codec<unknown, Param>>(
  name: string,
  params: S,
  prepare: Definition<Pixels.FilterDrawer>[typeof PrepareId],
): Pixels.Filter<S["~type.make.in"]> => {
  const encode = Schema.encodeSync(params)
  const unchecked = { disableChecks: true }
  const definition: Pixels.Filter<S["~type.make.in"]> = {
    [FilterTypeId]: FilterTypeId,
    name,
    with: (value) => ({
      filter: name,
      params: toJson(encode(params.make(value, unchecked), unchecked)),
      [Owner]: definition,
    }),
    [PrepareId]: prepare,
  }
  return definition
}

export class Preparation extends Context.Service<
  Preparation,
  { readonly context: Context.Context<Pixels.Platform | Scope.Scope> }
>()("corte/Pixels/Preparation") {}

// Concurrent frames may encounter a definition together. Publish the cached
// effect before starting it so they share the first draw's result or failure.
export const memoize = <K extends object, A, E, R>(open: (key: K) => Effect.Effect<A, E, R>) => {
  const known = new WeakMap<K, Effect.Effect<A, E, R>>()
  return (key: K) =>
    Effect.suspend(() => {
      const ready = known.get(key)
      if (ready !== undefined) return ready
      return Effect.flatMap(Effect.cached(open(key)), (first) => {
        const concurrent = known.get(key)
        if (concurrent !== undefined) return concurrent
        known.set(key, first)
        return first
      })
    })
}

// The timeline may run several times. Its scope ends before drawing, so acquire
// data on the film's scope even on a timeline replay.
export const once = <A, E, R>(open: Effect.Effect<A, E, R | Pixels.Platform | Scope.Scope>) =>
  Effect.flatMap(
    Preparation,
    memoize((film: Preparation["Service"]) => open.pipe(Effect.provide(film.context))),
  )

export type Use = (value: Bound) => Effect.Effect<void, SourceError | Assets.AssetError | Assets.UndeclaredAssetError>
export const Using = Context.Reference<Use | undefined>("corte/Pixels/Using", { defaultValue: () => undefined })

export const UseId = "~corte/Pixels/use" as const
