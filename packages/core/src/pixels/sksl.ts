import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Pixels from "../pixels.ts"
import * as Native from "@corte/runtime/Native"

import { InvalidParamsError, SourceError } from "./errors.ts"
import { floats, type Image } from "./bindings.ts"
import type { Edge } from "./data.ts"
export interface Program {
  readonly edges: Readonly<Record<string, Edge>>
  readonly images: Readonly<Record<string, Image>>
  readonly name: string
  readonly source: string
  readonly uniforms: Readonly<Record<string, ReadonlyArray<number>>>
}

type Field = Pick<Image, "width" | "height" | "size"> & { readonly buffer: number }
export type NativeProgram = Omit<Program, "images"> & { readonly images: Readonly<Record<string, Field>> }

// The same table serves an individual RGBA draw or every source and filter of
// an entire recorded frame. Indices live only until that draw finishes.
export class Fields {
  readonly buffers: Array<Float32Array> = []
  private readonly indices = new Map<Float32Array, number>()

  register(program: Program): Effect.Effect<NativeProgram, SourceError> {
    const images: Record<string, Field> = {}
    for (const [key, image] of Object.entries(program.images)) {
      const values = image[floats]
      if (values === undefined) {
        const name = key.slice("corte_image_".length)
        return Effect.fail(
          new SourceError({
            source: program.name,
            reason: new InvalidParamsError({
              issue: `Missing the float buffer for "${name}". Supply the data with .with()`,
            }),
          }),
        )
      }
      let buffer = this.indices.get(values)
      if (buffer === undefined) {
        buffer = this.buffers.length
        this.indices.set(values, buffer)
        this.buffers.push(values)
      }
      const { width, height, size } = image
      images[key] = { width, height, size, buffer }
    }
    return Effect.succeed({ ...program, images })
  }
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

// Each param's name and the SkSL type its uniform is declared as.
type UniformTypes = Readonly<Record<string, string>>
type Check = (source: string, params: UniformTypes, inputs: ReadonlyArray<string>) => void
type Apply = (
  input: Uint8Array,
  width: number,
  height: number,
  placement: Pixels.Placement,
  filter: NativeProgram,
  inputs: ReadonlyArray<Pixels.Canvas & { readonly name: string }>,
  buffers: ReadonlyArray<Float32Array>,
) => Promise<Uint8Array>
type Draw = (
  width: number,
  height: number,
  shader: NativeProgram,
  inputs: ReadonlyArray<Pixels.Canvas & { readonly name: string }>,
  buffers: ReadonlyArray<Float32Array>,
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

const checked = Effect.fnUntraced(function* (source: string, params: UniformTypes, inputs: ReadonlyArray<string>) {
  const native = yield* binding
  yield* Effect.try({
    try: () => native.checkSksl(source, params, inputs),
    catch: (cause) => new CompileError({ cause, report: Predicate.isError(cause) ? cause.message : String(cause) }),
  })
  return native
})

export const compileFilter = Effect.fnUntraced(function* (
  source: string,
  params: UniformTypes,
  children: ReadonlyArray<string>,
) {
  const { applySkslFilter } = yield* checked(source, params, children)
  return Effect.fnUntraced(function* (
    input: Pixels.Canvas,
    placement: Pixels.Placement,
    filter: Program,
    inputs: Pixels.Inputs,
  ) {
    const fields = new Fields()
    const bound = yield* fields.register(filter)
    const result = yield* Effect.tryPromise({
      try: () =>
        applySkslFilter(
          input.rgba,
          input.width,
          input.height,
          placement,
          bound,
          [...inputs].map(([name, image]) => ({ ...image, name })),
          fields.buffers,
        ),
      catch: (cause) => new SkslCallError({ cause }),
    })
    return yield* bytes(result)
  })
})

export const compileSource = Effect.fnUntraced(function* (
  source: string,
  params: UniformTypes,
  inputs: ReadonlyArray<string>,
) {
  const { drawSkslSource } = yield* checked(source, params, inputs)
  return Effect.fnUntraced(function* (
    size: Pick<Pixels.Canvas, "width" | "height">,
    shader: Program,
    images: Pixels.Inputs,
  ) {
    const fields = new Fields()
    const bound = yield* fields.register(shader)
    const result = yield* Effect.tryPromise({
      try: () =>
        drawSkslSource(
          size.width,
          size.height,
          bound,
          [...images].map(([name, image]) => ({ ...image, name })),
          fields.buffers,
        ),
      catch: (cause) => new SkslCallError({ cause }),
    })
    return yield* bytes(result)
  })
})
