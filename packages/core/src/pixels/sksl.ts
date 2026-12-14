import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Pixels from "../pixels.ts"
import * as Native from "@corte/runtime/Native"

import type { Image } from "./bindings.ts"
import type { Edge } from "./data.ts"
export interface Program {
  readonly edges: Readonly<Record<string, Edge>>
  readonly images: Readonly<Record<string, Image>>
  readonly name: string
  readonly source: string
  readonly uniforms: Readonly<Record<string, ReadonlyArray<number>>>
}

// The compositor binds these directly. Drawers still support rasterizers that work with RGBA.
export const preparedFilters = new WeakMap<
  Pixels.FilterDrawer,
  (params: unknown, names?: ReadonlyArray<string>) => Effect.Effect<Program, Pixels.SourceError>
>()
export const preparedSources = new WeakMap<
  Pixels.Drawer,
  (params: unknown, inputs: ReadonlyArray<string>) => Effect.Effect<Program, Pixels.SourceError>
>()

type Sizes = Readonly<Record<string, number>>
type Check = (source: string, params: Sizes, inputs: ReadonlyArray<string>) => void
type Apply = (
  input: Uint8Array,
  width: number,
  height: number,
  placement: Pixels.Placement,
  filter: Program,
  inputs: ReadonlyArray<Pixels.Canvas & { readonly name: string }>,
) => Promise<Uint8Array>
type Draw = (
  width: number,
  height: number,
  shader: Program,
  inputs: ReadonlyArray<Pixels.Canvas & { readonly name: string }>,
) => Promise<Uint8Array>

const decode = Schema.decodeUnknownEffect(
  Schema.Struct({
    checkSksl: Schema.declare((value): value is Check => Predicate.isFunction(value)),
    applySkslFilter: Schema.declare((value): value is Apply => Predicate.isFunction(value)),
    drawSkslSource: Schema.declare((value): value is Draw => Predicate.isFunction(value)),
  }),
)
const binding = Effect.runSync(Effect.cached(Native.open.pipe(Effect.flatMap(({ exports }) => decode(exports)))))
const bytes = Schema.decodeUnknownEffect(Schema.Uint8Array)
const Float = Schema.Finite.check(
  Schema.makeFilter((value) => Number.isFinite(Math.fround(value)) || "Expected a finite float"),
)
export const values = Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.Array(Float)))

class SkslCallError extends Schema.TaggedError<SkslCallError>()("SkslCallError", { cause: Schema.Defect() }) {
  override get message(): string {
    return Predicate.isError(this.cause) ? this.cause.message : String(this.cause)
  }
}

export class CompileError extends Schema.TaggedError<CompileError>()("SkslCompileError", {
  report: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return this.report
  }
}

const checked = Effect.fnUntraced(function* (source: string, params: Sizes, inputs: ReadonlyArray<string>) {
  const native = yield* binding
  yield* Effect.try({
    try: () => native.checkSksl(source, params, inputs),
    catch: (cause) => new CompileError({ cause, report: Predicate.isError(cause) ? cause.message : String(cause) }),
  })
  return native
})

export const compileFilter = Effect.fnUntraced(function* (
  source: string,
  params: Sizes,
  children: ReadonlyArray<string>,
) {
  const { applySkslFilter } = yield* checked(source, params, children)
  return Effect.fnUntraced(function* (
    input: Pixels.Canvas,
    placement: Pixels.Placement,
    filter: Program,
    inputs: Pixels.Inputs,
  ) {
    const result = yield* Effect.tryPromise({
      try: () =>
        applySkslFilter(
          input.rgba,
          input.width,
          input.height,
          placement,
          filter,
          [...inputs].map(([name, image]) => ({ ...image, name })),
        ),
      catch: (cause) => new SkslCallError({ cause }),
    })
    return yield* bytes(result)
  })
})

export const compileSource = Effect.fnUntraced(function* (
  source: string,
  params: Sizes,
  inputs: ReadonlyArray<string>,
) {
  const { drawSkslSource } = yield* checked(source, params, inputs)
  return Effect.fnUntraced(function* (
    size: Pick<Pixels.Canvas, "width" | "height">,
    shader: Program,
    images: Pixels.Inputs,
  ) {
    const result = yield* Effect.tryPromise({
      try: () =>
        drawSkslSource(
          size.width,
          size.height,
          shader,
          [...images].map(([name, image]) => ({ ...image, name })),
        ),
      catch: (cause) => new SkslCallError({ cause }),
    })
    return yield* bytes(result)
  })
})
