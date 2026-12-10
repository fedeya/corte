import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Pixels from "../pixels.ts"
import * as Native from "./native.ts"

export interface Filter {
  readonly name: string
  readonly source: string
  readonly uniforms: Readonly<Record<string, number>>
}

// The native compositor can bind a prepared filter directly. Any rasterizer that works with
// straight RGBA can still use its ordinary FilterDrawer.
export const prepared = new WeakMap<
  Pixels.FilterDrawer,
  (params: unknown) => Effect.Effect<Filter, Pixels.SourceError>
>()

type Check = (source: string, names: ReadonlyArray<string>) => void
type Apply = (
  input: Uint8Array,
  width: number,
  height: number,
  placement: Pixels.Placement,
  filter: Filter,
) => Promise<Uint8Array>

const decode = Schema.decodeUnknownEffect(
  Schema.Struct({
    checkSkslFilter: Schema.declare((value): value is Check => Predicate.isFunction(value)),
    applySkslFilter: Schema.declare((value): value is Apply => Predicate.isFunction(value)),
  }),
)
const binding = Effect.runSync(Effect.cached(Native.open.pipe(Effect.flatMap(({ exports }) => decode(exports)))))
const bytes = Schema.decodeUnknownEffect(Schema.Uint8Array)
export const uniforms = Schema.decodeUnknownEffect(
  Schema.Record(
    Schema.String,
    Schema.Finite.check(Schema.makeFilter((value) => Number.isFinite(Math.fround(value)) || "Expected a finite float")),
  ),
)

class SkslCallError extends Schema.TaggedError<SkslCallError>()("SkslCallError", { cause: Schema.Defect() }) {
  override get message(): string {
    return Predicate.isError(this.cause) ? this.cause.message : String(this.cause)
  }
}

export const compile = Effect.fnUntraced(function* (source: string, names: ReadonlyArray<string>) {
  const { checkSkslFilter, applySkslFilter } = yield* binding
  yield* Effect.try({ try: () => checkSkslFilter(source, names), catch: (cause) => new SkslCallError({ cause }) })
  return Effect.fnUntraced(function* (input: Pixels.Canvas, placement: Pixels.Placement, filter: Filter) {
    const result = yield* Effect.tryPromise({
      try: () => applySkslFilter(input.rgba, input.width, input.height, placement, filter),
      catch: (cause) => new SkslCallError({ cause }),
    })
    return yield* bytes(result)
  })
})
