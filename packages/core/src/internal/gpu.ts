import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type { Canvas } from "../pixels.ts"

// The GPU that 3D and shaders draw on, as a service: what Space and shaders use of it, typed. Its
// layer is corte's native renderer, a module that draws with wgpu and ships in a package of its own
// a platform, such as corte-space-darwin-arm64, which corte lists as an optional dependency. The
// layer decodes the module's exports here, at its boundary, and nowhere else.

/** The GPU couldn't be loaded, isn't the one corte expects, or refused what it was asked. */
export class GpuFailed extends Schema.TaggedError<GpuFailed>()("GpuFailed", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** A WGSL module compiled for the GPU. */
export interface Shader {
  /** Draws a frame `width` by `height` into straight RGBA: `params` are its uniform struct's floats, `inputs` in the order it names them. */
  readonly draw: (
    width: number,
    height: number,
    params: Float32Array,
    inputs: ReadonlyArray<Canvas>,
  ) => Effect.Effect<Uint8Array, GpuFailed>
}

/** A world's frame as the renderer reads it: its settings as JSON, a row of floats a thing, and its skins' joints. */
export interface WorldFrame {
  readonly json: string
  readonly rows: Float32Array
  readonly palette: Float32Array
}

/** One source's meshes and textures on the GPU, which draws worlds of them. */
export interface Stage {
  /** A mesh, twenty floats a vertex and three indices a triangle; its number is the order it was added in. */
  readonly addMesh: (
    vertices: Float32Array,
    indices: Uint32Array,
    doubleSided: boolean,
  ) => Effect.Effect<number, GpuFailed>
  /** A texture of straight RGBA, numbered like meshes. */
  readonly addTexture: (texture: Canvas, pixelated: boolean) => Effect.Effect<number, GpuFailed>
  /** Draws `frames`, averaged as exposures, into straight RGBA; `textures` are this frame's own, numbered after the stage's. */
  readonly render: (
    width: number,
    height: number,
    frames: ReadonlyArray<WorldFrame>,
    textures: ReadonlyArray<Canvas>,
  ) => Effect.Effect<Uint8Array, GpuFailed>
}

/** Text made solid: positions, normals and texture coordinates a vertex, three indices a triangle. */
export const SolidText = Schema.Struct({
  positions: Schema.instanceOf(Float32Array),
  normals: Schema.instanceOf(Float32Array),
  uvs: Schema.instanceOf(Float32Array),
  triangles: Schema.instanceOf(Uint32Array),
})
export type SolidText = typeof SolidText.Type

/**
 * The GPU that `Space` and `Pixels.shader` draw on: a source that needs it says so in its type,
 * and so does every composition that declares one. Provide `Gpu.layer`, corte's own renderer, at
 * the edge of the program with the platform's layers; it opens the renderer only when a source
 * first asks, so a composition that draws nothing on the GPU runs anywhere with it provided. Any
 * other implementation of these three can stand in for it, in a test or on a machine without one.
 */
export class Gpu extends Context.Service<
  Gpu,
  {
    /** Compiles `wgsl`, a whole module with `corte_vertex` and `corte_fragment` reading `inputs` textures; fails with the compiler's report, at `label`'s lines. */
    readonly shader: (label: string, wgsl: string, inputs: number) => Effect.Effect<Shader, GpuFailed>
    /** A new stage, empty, for one source of 3D. */
    readonly stage: Effect.Effect<Stage, GpuFailed>
    /** `text`'s outlines in a font made solid, `depth` deep, one unit an em, its baseline at y = 0 and centered across. */
    readonly solidText: (
      font: Uint8Array,
      text: string,
      options: { readonly depth: number; readonly tolerance: number; readonly spacing: number },
    ) => Effect.Effect<SolidText, GpuFailed>
  }
>()("corte/Pixels/Gpu") {
  static readonly layer = Layer.effect(
    Gpu,
    Effect.gen(function* () {
      const path = yield* Path.Path
      return yield* renderer(opened.pipe(Effect.provideService(Path.Path, path)))
    }),
  )
}

// corte's renderer: the module, opened once a process, and decoded once a layer.

export const describe = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

const failed = (message: string) => (cause: unknown) => new GpuFailed({ message, cause })

/** What a native addon fills in as it loads. */
interface NativeModule {
  exports: unknown
}

const open = Effect.gen(function* () {
  const platform = `${process.platform}-${process.arch}`
  const href = yield* Effect.try({
    try: () => import.meta.resolve(`corte-space-${platform}/corte_space.node`),
    catch: failed(
      `3D and shaders draw on the GPU through corte-space-${platform}, which isn't installed: corte has no build of it for ${platform} yet, or it was installed without its optional dependencies`,
    ),
  })
  const path = yield* Path.Path
  const binary = yield* path
    .fromFileUrl(new URL(href))
    .pipe(Effect.mapError(failed(`The GPU renderer resolved to an invalid path: ${href}`)))
  return yield* Effect.try({
    try: (): unknown => {
      const module: NativeModule = { exports: {} }
      process.dlopen(module, binary)
      return module.exports
    },
    catch: failed(`Could not load the GPU renderer from corte-space-${platform}. Reinstall corte.`),
  })
})

// A native module registers itself once a process: opened again, it gives empty exports. So the
// first open is kept for the process, whichever layer asks; making the cache opens nothing.
const opened = Effect.runSync(Effect.cached(open))

const NativeFunction = Schema.declare(Predicate.isFunction)
const decodeSpace = Schema.decodeUnknownEffect(Schema.Struct({ Renderer: NativeFunction, textMesh: NativeFunction }))
const decodeStage = Schema.decodeUnknownEffect(
  Schema.Struct({ addMesh: NativeFunction, addTexture: NativeFunction, render: NativeFunction }),
)
const decodeShaders = Schema.decodeUnknownEffect(Schema.Struct({ Shader: NativeFunction }))
const decodeShader = Schema.decodeUnknownEffect(Schema.Struct({ render: NativeFunction }))
const decodeIndex = Schema.decodeUnknownEffect(Schema.Int)
const decodeBytes = Schema.decodeUnknownEffect(Schema.Uint8Array)
const decodeSolidText = Schema.decodeUnknownEffect(SolidText)

/** The compiler's report, without wgpu's wrapping, pointing at `label`'s own lines. */
const report = (label: string, cause: unknown) => {
  const message = describe(cause)
  const at = message.indexOf("Shader '")
  return (at < 0 ? message : message.slice(at)).replaceAll("┌─ wgsl:", `┌─ ${label}:`).trimEnd()
}

/** A native call that may throw, its result decoded. */
const call = <A>(
  message: string,
  decode: (input: unknown) => Effect.Effect<A, Schema.SchemaError>,
  run: () => unknown,
) =>
  Effect.try({ try: run, catch: (cause) => new GpuFailed({ message: `${message}: ${describe(cause)}`, cause }) }).pipe(
    Effect.flatMap((made) =>
      decode(made).pipe(Effect.mapError(failed(`${message}: the renderer answered with something else`))),
    ),
  )

/** A native call that draws off the main thread, its pixels decoded. */
const drawn = (run: () => unknown) =>
  Effect.tryPromise({
    try: (): Promise<unknown> => Promise.resolve(run()),
    catch: (cause) => new GpuFailed({ message: describe(cause), cause }),
  }).pipe(
    Effect.flatMap((pixels) => decodeBytes(pixels).pipe(Effect.mapError(failed("The renderer's frame isn't pixels")))),
  )

/** The renderer's exports as the service: each part decoded once, the first time it's used. */
const renderer = Effect.fnUntraced(function* (addon: Effect.Effect<unknown, GpuFailed>) {
  const space = yield* Effect.cached(
    addon.pipe(
      Effect.flatMap((exports) =>
        decodeSpace(exports).pipe(
          Effect.flatMap((binding) =>
            decodeStage(binding.Renderer.prototype).pipe(Effect.map((methods) => ({ ...binding, methods }))),
          ),
          Effect.mapError(failed("The 3D renderer isn't the one corte expects")),
        ),
      ),
    ),
  )
  const shaders = yield* Effect.cached(
    addon.pipe(
      Effect.flatMap((exports) =>
        decodeShaders(exports).pipe(
          Effect.flatMap((binding) =>
            decodeShader(binding.Shader.prototype).pipe(Effect.map((methods) => ({ ...binding, methods }))),
          ),
          Effect.mapError(
            failed("The GPU renderer predates shaders: reinstall corte, or run bun run build:space in its repository"),
          ),
        ),
      ),
    ),
  )

  const shader = Effect.fnUntraced(function* (label: string, wgsl: string, inputs: number) {
    const { Shader, methods } = yield* shaders
    const compiled = yield* Effect.try({
      try: (): unknown => Reflect.construct(Shader, [label, wgsl, inputs]),
      catch: (cause) => new GpuFailed({ message: report(label, cause), cause }),
    })
    const draw = (width: number, height: number, params: Float32Array, frameInputs: ReadonlyArray<Canvas>) =>
      drawn((): unknown =>
        Reflect.apply(methods.render, compiled, [
          width,
          height,
          params,
          frameInputs.map(({ width, height, rgba }) => ({ width, height, rgba })),
        ]),
      )
    return { draw }
  })

  const stage = Effect.gen(function* () {
    const { Renderer, methods } = yield* space
    const made = yield* Effect.try({
      try: (): unknown => Reflect.construct(Renderer, []),
      catch: failed("The 3D renderer couldn't start"),
    })
    return {
      addMesh: (vertices: Float32Array, indices: Uint32Array, doubleSided: boolean) =>
        call("The renderer didn't take a mesh", decodeIndex, (): unknown =>
          Reflect.apply(methods.addMesh, made, [vertices, indices, doubleSided]),
        ),
      addTexture: ({ width, height, rgba }: Canvas, pixelated: boolean) =>
        call("The renderer didn't take a texture", decodeIndex, (): unknown =>
          Reflect.apply(methods.addTexture, made, [width, height, rgba, pixelated]),
        ),
      render: (width: number, height: number, frames: ReadonlyArray<WorldFrame>, textures: ReadonlyArray<Canvas>) =>
        drawn((): unknown =>
          Reflect.apply(methods.render, made, [
            width,
            height,
            frames.map(({ json }) => json),
            frames.map(({ rows }) => rows),
            frames.map(({ palette }) => palette),
            textures.map(({ width, height, rgba }) => ({ width, height, rgba, pixelated: false })),
          ]),
        ),
    }
  })

  const solidText = (
    font: Uint8Array,
    text: string,
    { depth, tolerance, spacing }: { readonly depth: number; readonly tolerance: number; readonly spacing: number },
  ) =>
    space.pipe(
      Effect.flatMap(({ textMesh }) =>
        call("The renderer couldn't make the text solid", decodeSolidText, (): unknown =>
          Reflect.apply(textMesh, undefined, [font, text, depth, tolerance, spacing]),
        ),
      ),
    )

  return Gpu.of({ shader, stage, solidText })
})
