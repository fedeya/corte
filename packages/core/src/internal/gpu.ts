import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Semaphore from "effect/Semaphore"
import type { Canvas, Drawer, Inputs, SourceError } from "../pixels.ts"
import * as Native from "./native.ts"

// The GPU that 3D and shaders draw on, as a service: what Space and shaders use of it, typed. Its
// layer is corte's native renderer, a module that draws with wgpu and ships in the platform
// package, such as corte-native-linux-x64-gnu, which corte lists as an optional dependency. The
// layer decodes the module's exports here, at its boundary, and nowhere else.

// Why the GPU failed: it isn't installed, isn't the one corte expects, or refused what it was asked.

/**
 * corte has no build of its renderer for this machine, or it was installed without it.
 *
 * @category errors
 */
export class GpuNotInstalledError extends Schema.TaggedError<GpuNotInstalledError>("corte/Pixels/GpuNotInstalledError")(
  "GpuNotInstalledError",
  { platform: Schema.String, cause: Schema.Defect() },
) {
  /** Installing corte again, with its optional dependencies, fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `3D and shaders need the GPU renderer from ${Native.nativePackageName(this.platform)}. Corte has no build for this platform, or it was installed without its optional dependencies.`
  }
}

/**
 * The renderer is installed and couldn't be opened.
 *
 * @category errors
 */
export class GpuLoadError extends Schema.TaggedError<GpuLoadError>("corte/Pixels/GpuLoadError")("GpuLoadError", {
  platform: Schema.String,
  path: Schema.String,
  cause: Schema.Defect(),
}) {
  /** Installing corte again, with its optional dependencies, fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `Could not load the GPU renderer from ${Native.nativePackageName(this.platform)} (${this.path}). Reinstall corte.`
  }
}

/**
 * The renderer installed lacks what this corte draws with.
 *
 * @category errors
 */
export class GpuOutdatedError extends Schema.TaggedError<GpuOutdatedError>("corte/Pixels/GpuOutdatedError")(
  "GpuOutdatedError",
  { feature: Schema.Literals(["space", "shaders"]), cause: Schema.Defect() },
) {
  /** Installing corte again, with its optional dependencies, fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return this.feature === "space"
      ? "The 3D renderer isn't the one corte expects: reinstall corte"
      : "The GPU renderer is older than this corte: reinstall corte"
  }
}

/**
 * The compiler's report on a shader's WGSL, pointing at the shader's own lines.
 *
 * @category errors
 */
export class ShaderCompileError extends Schema.TaggedError<ShaderCompileError>("corte/Pixels/ShaderCompileError")(
  "ShaderCompileError",
  { shader: Schema.String, report: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return this.report
  }
}

/**
 * What the renderer was asked to do.
 *
 * @category services
 */
export const GpuOperation = Schema.Literals(["start", "addMesh", "addTexture", "addPanorama", "draw", "solidText"])
export type GpuOperation = typeof GpuOperation.Type

const operations: Record<GpuOperation, string> = {
  start: "The 3D renderer couldn't start",
  addMesh: "The renderer didn't take a mesh",
  addTexture: "The renderer didn't take a texture",
  addPanorama: "The renderer didn't take a panorama",
  draw: "The renderer couldn't draw",
  solidText: "The renderer couldn't make the text solid",
}

/**
 * The renderer threw, or answered with something other than what it was asked for.
 *
 * @category errors
 */
export class GpuCallError extends Schema.TaggedError<GpuCallError>("corte/Pixels/GpuCallError")("GpuCallError", {
  operation: GpuOperation,
  answered: Schema.Boolean,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    const said = operations[this.operation]
    return this.answered
      ? `${said}: it answered with something else`
      : `${said}: ${Predicate.isError(this.cause) ? this.cause.message : String(this.cause)}`
  }
}

/**
 * The GPU couldn't be loaded, isn't the one corte expects, or refused what it was asked.
 *
 * @category errors
 */
export class GpuError extends Schema.TaggedError<GpuError>("corte/Pixels/GpuError")("GpuError", {
  reason: Schema.Union([GpuNotInstalledError, GpuLoadError, GpuOutdatedError, ShaderCompileError, GpuCallError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

/**
 * A WGSL module compiled for the GPU.
 *
 * @category services
 */
export interface Shader {
  /**
   * Draws a frame into `canvas`, straight RGBA at its size, off the main thread: `params` are its
   * uniform struct's floats, `inputs` in the order it names them.
   */
  readonly draw: (canvas: Canvas, params: Float32Array, inputs: ReadonlyArray<Canvas>) => Effect.Effect<void, GpuError>
}

/**
 * A texture of one frame, drawn for it: a picture of colors, or, not `color`, of numbers read as
 * they are, as a normal map's.
 *
 * @category services
 */
export interface FrameTexture {
  readonly canvas: Canvas
  readonly color: boolean
}

/**
 * A world's frame as the renderer reads it: its settings as JSON, a row of floats a thing, and its
 * skins' joints.
 *
 * @category services
 */
export interface WorldFrame {
  readonly json: string
  readonly rows: Float32Array
  readonly palette: Float32Array
}

/**
 * One source's meshes and textures on the GPU, which draws worlds of them.
 *
 * @category services
 */
export interface Stage {
  /**
   * A mesh, twenty-four floats a vertex and three indices a triangle, and the texture added
   * before it that its roughness (green) and metalness (blue) are read from, or -1; with
   * `makeTangents`, its tangents made by MikkTSpace, whatever its vertices say. Its number is the
   * order it was added in.
   */
  readonly addMesh: (
    vertices: Float32Array,
    indices: Uint32Array,
    doubleSided: boolean,
    finish: number,
    makeTangents: boolean,
  ) => Effect.Effect<number, GpuError>
  /**
   * A texture of straight RGBA, numbered like meshes: colors encoded as sRGB, decoded as it's
   * sampled, or, not `color`, numbers read as they are, as a finish's.
   */
  readonly addTexture: (texture: Canvas, pixelated: boolean, color: boolean) => Effect.Effect<number, GpuError>
  /**
   * A panorama, `width` by `height` texels of linear light, three floats each, made ready to light
   * worlds with: its light from everywhere, and the picture as each roughness reflects it.
   * Numbered apart from textures, in the order added.
   */
  readonly addPanorama: (width: number, height: number, rgb: Float32Array) => Effect.Effect<number, GpuError>
  /**
   * Draws `frames`, averaged as exposures, into `canvas`, straight RGBA at its size, off the main
   * thread; `textures` are this frame's own, numbered after the stage's, each holding colors or,
   * not `color`, numbers read as they are, as a normal map's.
   */
  readonly render: (
    canvas: Canvas,
    frames: ReadonlyArray<WorldFrame>,
    textures: ReadonlyArray<FrameTexture>,
  ) => Effect.Effect<void, GpuError>
}

type Size = Pick<Canvas, "width" | "height">
export interface MetalTexture {
  readonly handle: object
}
type TextureStage = (
  size: Size,
  frames: ReadonlyArray<WorldFrame>,
  textures: ReadonlyArray<FrameTexture>,
  driverKey: string,
) => Effect.Effect<MetalTexture | undefined, GpuError>
type TextureDrawer = (
  size: Size,
  params: unknown,
  inputs: Inputs,
  driverKey: string,
) => Effect.Effect<MetalTexture | undefined, SourceError>

// A native capability of the actual stage and its prepared drawer. Custom implementations of
// Gpu and Pixels keep their existing contracts and go through their normal RGBA path.
export const textureStages = new WeakMap<Stage, TextureStage>()
export const textureDrawers = new WeakMap<Drawer, TextureDrawer>()

/**
 * Text made solid: positions, normals and texture coordinates a vertex, three indices a triangle.
 *
 * @category services
 */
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
 *
 * @category services
 */
export class Gpu extends Context.Service<
  Gpu,
  {
    /** Compiles `wgsl`, a whole module with `corte_vertex` and `corte_fragment` reading `inputs` textures; fails with the compiler's report, at `label`'s lines. */
    readonly shader: (label: string, wgsl: string, inputs: number) => Effect.Effect<Shader, GpuError>
    /** A new stage, empty, for one source of 3D. */
    readonly stage: Effect.Effect<Stage, GpuError>
    /** `text`'s outlines in a font made solid, `depth` deep, one unit an em, its baseline at y = 0 and centered across. */
    readonly solidText: (
      font: Uint8Array,
      text: string,
      options: { readonly depth: number; readonly tolerance: number; readonly spacing: number },
    ) => Effect.Effect<SolidText, GpuError>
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

const fail = (reason: GpuError["reason"]) => new GpuError({ reason })
const callFailed = (operation: GpuOperation, answered: boolean) => (cause: unknown) =>
  fail(new GpuCallError({ operation, answered, cause }))

// A native module opens once a process, whichever layer asks first.
const opened = Native.open("corte-space").pipe(
  Effect.mapError((cause) =>
    fail(
      cause._tag === "NativeNotInstalledError"
        ? new GpuNotInstalledError({ platform: cause.platform, cause: cause.cause })
        : new GpuLoadError({ platform: cause.platform, path: cause.path, cause: cause.cause }),
    ),
  ),
  Effect.map(({ exports }) => exports),
)

const NativeFunction = Schema.declare(Predicate.isFunction)
const decodeSpace = Schema.decodeUnknownEffect(Schema.Struct({ Renderer: NativeFunction, textMesh: NativeFunction }))
const decodeStage = Schema.decodeUnknownEffect(
  Schema.Struct({
    addMesh: NativeFunction,
    addTexture: NativeFunction,
    addPanorama: NativeFunction,
    render: NativeFunction,
    renderTexture: Schema.optional(NativeFunction),
  }),
)
const decodeShaders = Schema.decodeUnknownEffect(Schema.Struct({ Shader: NativeFunction }))
const decodeShader = Schema.decodeUnknownEffect(Schema.Struct({ render: NativeFunction }))
const decodeIndex = Schema.decodeUnknownEffect(Schema.Int)
const decodeSolidText = Schema.decodeUnknownEffect(SolidText)

/** The compiler's report, without wgpu's wrapping, pointing at `label`'s own lines. */
const report = (label: string, cause: unknown) => {
  const message = Predicate.isError(cause) ? cause.message : String(cause)
  const at = message.indexOf("Shader '")
  return (at < 0 ? message : message.slice(at)).replaceAll("┌─ wgsl:", `┌─ ${label}:`).trimEnd()
}

/** A native call that may throw, its result decoded. */
const call = <A>(
  operation: GpuOperation,
  decode: (input: unknown) => Effect.Effect<A, Schema.SchemaError>,
  run: () => unknown,
) =>
  Effect.try({ try: run, catch: callFailed(operation, false) }).pipe(
    Effect.flatMap((made) => decode(made).pipe(Effect.mapError(callFailed(operation, true)))),
  )

/**
 * Frames drawing on the GPU at once, as many as the renderer keeps targets for. A draw runs on a
 * thread of the pool native work shares, and one past these would hold its thread waiting for
 * the GPU while a rasterizer's frames queue behind it: here it waits as a fiber, holding nothing.
 */
const framesInFlight = 3

const decodeDrawn = Schema.decodeUnknownEffect(Schema.Undefined)
const decodeTexture = Schema.decodeUnknownEffect(Schema.NullishOr(Schema.declare(Predicate.isObject)))

/**
 * A native call that draws into a canvas off the main thread, once the GPU has room for it. The
 * canvas is the caller's, and the draw writes into it until it's done: it can't be stopped, so an
 * interrupted caller waits for it, holding its permit, rather than get its canvas back half
 * written. A renderer built before draws wrote into the canvas answers with the pixels instead,
 * and leaves the canvas as it was: that's an outdated renderer, not a clear frame.
 */
const drawn = (permits: Semaphore.Semaphore, feature: GpuOutdatedError["feature"], run: () => unknown) =>
  permits
    .withPermits(1)(
      Effect.uninterruptible(
        Effect.tryPromise({ try: (): Promise<unknown> => Promise.resolve(run()), catch: callFailed("draw", false) }),
      ),
    )
    .pipe(
      Effect.flatMap((answer) =>
        decodeDrawn(answer).pipe(Effect.mapError((cause) => fail(new GpuOutdatedError({ feature, cause })))),
      ),
    )

/** The renderer's exports as the service: each part decoded once, the first time it's used. */
const renderer = Effect.fnUntraced(function* (addon: Effect.Effect<unknown, GpuError>) {
  const permits = yield* Semaphore.make(framesInFlight)
  const space = yield* Effect.cached(
    addon.pipe(
      Effect.flatMap((exports) =>
        decodeSpace(exports).pipe(
          Effect.flatMap((binding) =>
            decodeStage(binding.Renderer.prototype).pipe(Effect.map((methods) => ({ ...binding, methods }))),
          ),
          Effect.mapError((cause) => fail(new GpuOutdatedError({ feature: "space", cause }))),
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
          Effect.mapError((cause) => fail(new GpuOutdatedError({ feature: "shaders", cause }))),
        ),
      ),
    ),
  )

  const shader = Effect.fnUntraced(function* (label: string, wgsl: string, inputs: number) {
    const { Shader, methods } = yield* shaders
    const compiled = yield* Effect.try({
      try: (): unknown => Reflect.construct(Shader, [label, wgsl, inputs]),
      catch: (cause) => fail(new ShaderCompileError({ shader: label, report: report(label, cause), cause })),
    })
    const draw = (canvas: Canvas, params: Float32Array, frameInputs: ReadonlyArray<Canvas>) =>
      drawn(permits, "shaders", (): unknown =>
        Reflect.apply(methods.render, compiled, [
          canvas.width,
          canvas.height,
          params,
          frameInputs.map(({ width, height, rgba }) => ({ width, height, rgba })),
          canvas.rgba,
        ]),
      )
    return { draw }
  })

  const stage = Effect.gen(function* () {
    const { Renderer, methods } = yield* space
    const made = yield* Effect.try({
      try: (): unknown => Reflect.construct(Renderer, []),
      catch: callFailed("start", false),
    })
    const args = (
      { width, height }: Size,
      frames: ReadonlyArray<WorldFrame>,
      textures: ReadonlyArray<FrameTexture>,
    ) => [
      width,
      height,
      frames.map(({ json }) => json),
      frames.map(({ rows }) => rows),
      frames.map(({ palette }) => palette),
      textures.map(({ canvas, color }) => ({ ...canvas, pixelated: false, color })),
    ]
    const staged: Stage = {
      addMesh: (
        vertices: Float32Array,
        indices: Uint32Array,
        doubleSided: boolean,
        finish: number,
        makeTangents: boolean,
      ) =>
        call("addMesh", decodeIndex, (): unknown =>
          Reflect.apply(methods.addMesh, made, [vertices, indices, doubleSided, finish, makeTangents]),
        ),
      addTexture: ({ width, height, rgba }: Canvas, pixelated: boolean, color: boolean) =>
        call("addTexture", decodeIndex, (): unknown =>
          Reflect.apply(methods.addTexture, made, [width, height, rgba, pixelated, color]),
        ),
      addPanorama: (width: number, height: number, rgb: Float32Array) =>
        call("addPanorama", decodeIndex, (): unknown => Reflect.apply(methods.addPanorama, made, [width, height, rgb])),
      render: (canvas: Canvas, frames: ReadonlyArray<WorldFrame>, textures: ReadonlyArray<FrameTexture>) =>
        drawn(permits, "space", (): unknown =>
          Reflect.apply(methods.render, made, [...args(canvas, frames, textures), canvas.rgba]),
        ),
    }
    const renderTexture = methods.renderTexture
    if (renderTexture !== undefined) {
      textureStages.set(staged, (size, frames, textures, driverKey) =>
        permits
          .withPermits(1)(
            Effect.uninterruptible(
              Effect.tryPromise({
                try: (): Promise<unknown> =>
                  Promise.resolve(Reflect.apply(renderTexture, made, [...args(size, frames, textures), driverKey])),
                catch: callFailed("draw", false),
              }),
            ),
          )
          .pipe(
            Effect.flatMap((image) => decodeTexture(image).pipe(Effect.mapError(callFailed("draw", true)))),
            Effect.map((image) => (image === null || image === undefined ? undefined : { handle: image })),
          ),
      )
    }
    return staged
  })

  const solidText = (
    font: Uint8Array,
    text: string,
    { depth, tolerance, spacing }: { readonly depth: number; readonly tolerance: number; readonly spacing: number },
  ) =>
    space.pipe(
      Effect.flatMap(({ textMesh }) =>
        call("solidText", decodeSolidText, (): unknown =>
          Reflect.apply(textMesh, undefined, [font, text, depth, tolerance, spacing]),
        ),
      ),
    )

  return Gpu.of({ shader, stage, solidText })
})
