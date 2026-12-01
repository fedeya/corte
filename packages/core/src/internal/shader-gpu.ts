import { Effect, Schema } from "effect"
import { addon, describe, GpuFailed, NativeFunction } from "./gpu.ts"

// The adapter between `Pixels.shader` and the GPU addon: a WGSL module compiled once, and drawn a
// frame at a time with its params as floats and its inputs as straight RGBA.

const decodeBinding = Schema.decodeUnknownEffect(Schema.Struct({ Shader: NativeFunction }))
const decodeMethods = Schema.decodeUnknownEffect(Schema.Struct({ render: NativeFunction }))
const decodeBytes = Schema.decodeUnknownEffect(Schema.Uint8Array)

/** The compiler's report, without wgpu's wrapping, pointing at `label`'s own lines. */
const report = (label: string, cause: unknown) => {
  const message = describe(cause)
  const at = message.indexOf("Shader '")
  return (at < 0 ? message : message.slice(at)).replaceAll("┌─ wgsl:", `┌─ ${label}:`).trimEnd()
}

/** An input of a frame: its size and its straight RGBA. */
export interface Input {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

/** Compiles `source`, a whole module, which reads `inputs` textures; fails with the compiler's report. */
export const compile = Effect.fnUntraced(function* (label: string, source: string, inputs: number) {
  const exports = yield* addon
  const { Shader } = yield* decodeBinding(exports).pipe(Effect.mapError((cause) =>
    new GpuFailed({ message: "The GPU renderer predates shaders: reinstall corte, or run bun run build:space in its repository", cause })))
  const { render } = yield* decodeMethods(Shader.prototype).pipe(Effect.mapError((cause) =>
    new GpuFailed({ message: "The GPU renderer's shaders aren't the ones corte expects", cause })))
  const shader: object = yield* Effect.try({
    try: () => Reflect.construct(Shader, [label, source, inputs]),
    catch: (cause) => new GpuFailed({ message: report(label, cause), cause }),
  })
  /** Draws a frame `width` by `height`: `params` are the uniform struct's bytes, as floats. */
  const draw = (width: number, height: number, params: Float32Array, frameInputs: ReadonlyArray<Input>) =>
    Effect.tryPromise({
      try: (): Promise<unknown> => Promise.resolve(Reflect.apply(render, shader, [
        width, height, params, frameInputs.map(({ width, height, rgba }) => ({ width, height, rgba })),
      ])),
      catch: (cause) => new GpuFailed({ message: describe(cause), cause }),
    }).pipe(Effect.flatMap((drawn) => decodeBytes(drawn).pipe(Effect.mapError((cause) =>
      new GpuFailed({ message: "The shader's frame isn't pixels", cause })))))
  return { draw }
})
