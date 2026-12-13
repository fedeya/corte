import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Semaphore from "effect/Semaphore"
import type { Canvas, Drawer, SourceError } from "../pixels.ts"
import * as Native from "@corte/runtime/Native"

// Space opens the platform package's wgpu renderer lazily. Only this boundary
// decodes the native exports. Tests can substitute the internal service.

// Why the GPU failed: it isn't installed, isn't the one corte expects, or refused what it was asked.

/**
 * corte has no build of its renderer for this machine, or it was installed without it.
 *
 * @category errors
 */
export class GpuNotInstalledError extends Schema.TaggedError<GpuNotInstalledError>("corte/Space/GpuNotInstalledError")(
  "GpuNotInstalledError",
  { platform: Schema.String, cause: Schema.Defect() },
) {
  /** Installing corte again, with its optional dependencies, fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `3D needs the GPU renderer from ${Native.nativePackageName(this.platform)}. Corte has no build for this platform, or it was installed without its optional dependencies.`
  }
}

/**
 * The renderer is installed and couldn't be opened.
 *
 * @category errors
 */
export class GpuLoadError extends Schema.TaggedError<GpuLoadError>("corte/Space/GpuLoadError")("GpuLoadError", {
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
export class GpuOutdatedError extends Schema.TaggedError<GpuOutdatedError>("corte/Space/GpuOutdatedError")(
  "GpuOutdatedError",
  { feature: Schema.Literal("space"), cause: Schema.Defect() },
) {
  /** Installing corte again, with its optional dependencies, fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return "The 3D renderer isn't the one corte expects: reinstall corte"
  }
}

/**
 * What the renderer was asked to do.
 *
 * @category services
 */
export const GpuOperation = Schema.Literals([
  "start",
  "addShader",
  "addMesh",
  "addTexture",
  "addPanorama",
  "draw",
  "solidText",
])
export type GpuOperation = typeof GpuOperation.Type

const operations: Record<GpuOperation, string> = {
  start: "The 3D renderer couldn't start",
  addShader: "The renderer could not compile a shader",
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
export class GpuCallError extends Schema.TaggedError<GpuCallError>("corte/Space/GpuCallError")("GpuCallError", {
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
export class GpuError extends Schema.TaggedError<GpuError>("corte/Space/GpuError")("GpuError", {
  reason: Schema.Union([GpuNotInstalledError, GpuLoadError, GpuOutdatedError, GpuCallError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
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
  /** Its texels kept square where a surface shows them larger, rather than blended. */
  readonly pixelated: boolean
}

/**
 * What a mesh's surface holds of its own, as the renderer reads it: the textures added before it
 * that it reads pixel by pixel, each -1 without one (its roughness in green and metalness in blue,
 * the colors it glows in, how much clear coat it has in red, and the coat's roughness in green);
 * the color it glows in, linear, which its glow map scales, or none to glow in its own color; the
 * alpha below which its picture cuts it out, 0 to read no alpha; and whether that alpha is how much
 * light it lets through instead, which the cutoff only cuts its shadow by.
 *
 * @category services
 */
export interface MeshSurface {
  readonly finish: number
  readonly glowMap: number
  readonly coat: number
  readonly coatRoughness: number
  readonly glow?: readonly [number, number, number] | undefined
  readonly cutoff: number
  readonly blend: boolean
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
   * A mesh, twenty-four floats a vertex and three indices a triangle, and what its surface holds
   * of its own; with `makeTangents`, its tangents made by MikkTSpace, whatever its vertices say.
   * Its number is the order it was added in. Which of its sides are drawn is each thing's, in
   * its instance's flags.
   */
  /** Compile a film material once for this stage. */
  readonly addShader?: (definition: string) => Effect.Effect<number, GpuError>
  readonly addMesh: (
    vertices: Float32Array,
    indices: Uint32Array,
    surface: MeshSurface,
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

export interface NativeSpaceBinding {
  readonly stage: unknown
  readonly frames: ReadonlyArray<WorldFrame>
  /** How each of the frame's own textures is read: as colors or numbers, blended or square. */
  readonly textures: ReadonlyArray<{ readonly color: boolean; readonly pixelated: boolean }>
}

export type NativeSpaceBinder = (
  size: Size,
  params: unknown,
  inputNames: ReadonlyArray<string>,
) => Effect.Effect<NativeSpaceBinding | undefined, SourceError>

// A native capability of the actual stage and its prepared drawer. Custom implementations of
// Gpu and Pixels keep their existing contracts and go through their normal RGBA path.
export type Retain = (nodes: Float64Array, rows: Float32Array) => (changes: Float64Array) => Float32Array
export const nativeStages = new WeakMap<Stage, { readonly renderer: unknown; readonly retain: Retain }>()
export const nativeSpaceBinders = new WeakMap<Drawer, NativeSpaceBinder>()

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

// Internal override for tests. A film never has to provide a 3D device.
export class Gpu extends Context.Service<
  Gpu,
  {
    /** A new stage, empty, for one source of 3D. */
    readonly stage: Effect.Effect<Stage, GpuError>
    /** `text`'s outlines in a font made solid, `depth` deep, one unit an em, its baseline at y = 0 and centered across. */
    readonly solidText: (
      font: Uint8Array,
      text: string,
      options: { readonly depth: number; readonly tolerance: number; readonly spacing: number },
    ) => Effect.Effect<SolidText, GpuError>
  }
>()("corte/internal/Gpu") {}

// corte's renderer: the module, opened once a process, and decoded once a layer.

const fail = (reason: GpuError["reason"]) => new GpuError({ reason })
const callFailed = (operation: GpuOperation, answered: boolean) => (cause: unknown) =>
  fail(new GpuCallError({ operation, answered, cause }))

// A native module opens once a process, whichever layer asks first.
const opened = Native.open.pipe(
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
const decodeSpace = Schema.decodeUnknownEffect(
  Schema.Struct({ Renderer: NativeFunction, PlacementTree: NativeFunction, textMesh: NativeFunction }),
)
const decodeStage = Schema.decodeUnknownEffect(
  Schema.Struct({
    addShader: NativeFunction,
    addMesh: NativeFunction,
    addTexture: NativeFunction,
    addPanorama: NativeFunction,
    render: NativeFunction,
  }),
)
const decodeTree = Schema.decodeUnknownEffect(Schema.Struct({ place: NativeFunction }))
const decodeRows = Schema.decodeUnknownSync(Schema.instanceOf(Float32Array))
const decodeIndex = Schema.decodeUnknownEffect(Schema.Int)
const decodeSolidText = Schema.decodeUnknownEffect(SolidText)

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

/**
 * A native call that draws into a canvas off the main thread, once the GPU has room for it. The
 * canvas is the caller's, and the draw writes into it until it's done: it can't be stopped, so an
 * interrupted caller waits for it, holding its permit, rather than get its canvas back half
 * written. A renderer built before draws wrote into the canvas answers with the pixels instead,
 * and leaves the canvas as it was: that's an outdated renderer, not a clear frame.
 */
const drawn = (permits: Semaphore.Semaphore, run: () => unknown) =>
  permits
    .withPermits(1)(
      Effect.uninterruptible(
        Effect.tryPromise({ try: (): Promise<unknown> => Promise.resolve(run()), catch: callFailed("draw", false) }),
      ),
    )
    .pipe(
      Effect.flatMap((answer) =>
        decodeDrawn(answer).pipe(Effect.mapError((cause) => fail(new GpuOutdatedError({ feature: "space", cause })))),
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
            Effect.all([decodeStage(binding.Renderer.prototype), decodeTree(binding.PlacementTree.prototype)]).pipe(
              Effect.map(([methods, tree]) => ({ ...binding, methods, tree })),
            ),
          ),
          Effect.mapError((cause) => fail(new GpuOutdatedError({ feature: "space", cause }))),
        ),
      ),
    ),
  )
  const stage = Effect.gen(function* () {
    const { Renderer, methods, PlacementTree, tree } = yield* space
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
      textures.map(({ canvas, color, pixelated }) => ({ ...canvas, pixelated, color })),
    ]
    const staged: Stage = {
      addShader: (json: string) =>
        call("addShader", decodeIndex, (): unknown => Reflect.apply(methods.addShader, made, [json])),
      addMesh: (vertices: Float32Array, indices: Uint32Array, surface: MeshSurface, makeTangents: boolean) =>
        call("addMesh", decodeIndex, (): unknown =>
          Reflect.apply(methods.addMesh, made, [
            vertices,
            indices,
            { ...surface, glow: surface.glow === undefined ? undefined : [...surface.glow] },
            makeTangents,
          ]),
        ),
      addTexture: ({ width, height, rgba }: Canvas, pixelated: boolean, color: boolean) =>
        call("addTexture", decodeIndex, (): unknown =>
          Reflect.apply(methods.addTexture, made, [width, height, rgba, pixelated, color]),
        ),
      addPanorama: (width: number, height: number, rgb: Float32Array) =>
        call("addPanorama", decodeIndex, (): unknown => Reflect.apply(methods.addPanorama, made, [width, height, rgb])),
      render: (canvas: Canvas, frames: ReadonlyArray<WorldFrame>, textures: ReadonlyArray<FrameTexture>) =>
        drawn(permits, (): unknown =>
          Reflect.apply(methods.render, made, [...args(canvas, frames, textures), canvas.rgba]),
        ),
    }
    nativeStages.set(staged, {
      renderer: made,
      retain: (nodes, rows) => {
        const kept: unknown = Reflect.construct(PlacementTree, [nodes])
        return (changes) => decodeRows(Reflect.apply(tree.place, kept, [rows, changes]))
      },
    })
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

  return Gpu.of({ stage, solidText })
})

// Share the decoded addon and its draw permits. Each source still gets its own stage.
const device = Effect.runSync(
  Effect.cached(
    Effect.gen(function* () {
      const path = yield* Path.Path
      return yield* renderer(opened.pipe(Effect.provideService(Path.Path, path)))
    }),
  ),
)

export const current = Effect.flatMap(
  Effect.serviceOption(Gpu),
  Option.match({ onNone: () => device, onSome: Effect.succeed }),
)

export const probe = Effect.flatMap(current, (gpu) => gpu.stage)
