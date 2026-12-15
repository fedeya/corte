import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import type { Canvas } from "@corte/core/Pixels"
import {
  GpuCallError,
  GpuError,
  GpuLoadError,
  GpuNotInstalledError,
  type GpuOperation,
  GpuOutdatedError,
  type WorldFrame,
  type Size,
} from "@corte/core/internal/gpu"
import * as Native from "@corte/runtime/Native"

// Space opens the platform package's wgpu renderer lazily. Only this boundary
// decodes the native exports. Tests can substitute the internal service.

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
 * the colors it glows in), and its layer maps, from `addLayers`, or -1;
 * the color it glows in, linear, which its glow map scales, or none to glow in its own color; the
 * alpha below which its picture cuts it out, 0 to read no alpha; and whether that alpha is how much
 * light it lets through instead, which the cutoff only cuts its shadow by.
 *
 * @category services
 */
export interface MeshSurface {
  readonly finish: number
  readonly glowMap: number
  readonly layers: number
  readonly glow?: readonly [number, number, number] | undefined
  readonly cutoff: number
  readonly blend: boolean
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
   * A mesh's layer maps: `LayerMaps.layers` pictures of numbers `width` by `height`, one after
   * another in `rgba`: its coat's strength and roughness and its thin film's strength and
   * thickness; its anisotropy's direction and strength; its sheen's color, encoded as sRGB, and
   * roughness. Numbered apart from textures, in the order added. A stage without it draws no
   * surface's layer maps, and reads their numbers as the material says them all over.
   */
  readonly addLayers?: (maps: Canvas) => Effect.Effect<number, GpuError>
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

// A native capability of the actual stage and its prepared drawer. Custom implementations of
// Gpu and Pixels keep their existing contracts and go through their normal RGBA path.
export type Retain = (nodes: Float64Array, rows: Float32Array) => (changes: Float64Array) => Float32Array
export const nativeStages = new WeakMap<Stage, { readonly renderer: unknown; readonly retain: Retain }>()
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
  Schema.Struct({
    SimulationLease: NativeFunction,
    Renderer: NativeFunction,
    PlacementTree: NativeFunction,
    textMesh: NativeFunction,
  }),
)
const decodeStage = Schema.decodeUnknownEffect(
  Schema.Struct({
    addShader: NativeFunction,
    addMesh: NativeFunction,
    addTexture: NativeFunction,
    addLayers: NativeFunction,
    addPanorama: NativeFunction,
    render: NativeFunction,
  }),
)
const decodeLease = Schema.decodeUnknownEffect(Schema.Struct({ release: NativeFunction }))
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
            Effect.all([
              decodeStage(binding.Renderer.prototype),
              decodeTree(binding.PlacementTree.prototype),
              decodeLease(binding.SimulationLease.prototype),
            ]).pipe(Effect.map(([methods, tree, lease]) => ({ ...binding, methods, tree, lease }))),
          ),
          Effect.mapError((cause) => fail(new GpuOutdatedError({ feature: "space", cause }))),
        ),
      ),
    ),
  )
  const stage = Effect.fnUntraced(function* (lease: unknown) {
    const { Renderer, methods, PlacementTree, tree } = yield* space
    const made = yield* Effect.try({
      try: (): unknown => Reflect.construct(Renderer, [lease]),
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
      addLayers: ({ width, height, rgba }: Canvas) =>
        call("addLayers", decodeIndex, (): unknown => Reflect.apply(methods.addLayers, made, [width, height, rgba])),
      addPanorama: (width: number, height: number, rgb: Float32Array) =>
        call("addPanorama", decodeIndex, (): unknown => Reflect.apply(methods.addPanorama, made, [width, height, rgb])),
      render: (canvas: Canvas, frames: ReadonlyArray<WorldFrame>, textures: ReadonlyArray<FrameTexture>) =>
        drawn(permits, (): unknown =>
          Reflect.apply(methods.render, made, [
            ...args(canvas, frames, textures),
            canvas.rgba,
            frames.map((frame) => frame.attributes ?? []),
          ]),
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

  // One lease per prepared source. Only the first draw opens the addon, and
  // rotating a stage keeps simulation state without retaining its meshes.
  return Effect.fnUntraced(function* () {
    const scope = yield* Effect.scope
    const lease = yield* Effect.cached(
      Effect.acquireRelease(
        Effect.gen(function* () {
          const { SimulationLease, lease } = yield* space
          const owner = yield* Effect.try({
            try: (): unknown => Reflect.construct(SimulationLease, []),
            catch: callFailed("start", false),
          })
          return { owner, release: lease.release }
        }),
        ({ owner, release }) => Effect.sync(() => void Reflect.apply(release, owner, [])),
      ).pipe(Scope.provide(scope)),
    )
    return Gpu.of({ stage: Effect.flatMap(lease, ({ owner }) => stage(owner)), solidText })
  })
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
  Option.match({ onNone: () => Effect.flatMap(device, (forSource) => forSource()), onSome: Effect.succeed }),
)

export const probe = Effect.scoped(Effect.flatMap(current, (gpu) => gpu.stage))

/**
 * The steps of drawing a world on the GPU, as a measure names them: the world's settings that
 * draw (`shadows`, `occlusion`, `focus`, `bloom`, `outline`, `rays`, `post`, `passes`,
 * `reflections`, `computes`, `simulations`, `fog scatter`, `antialias`, `shutter`), what it draws
 * (`solid things`, `clear things`), and the renderer's own work (`textures`, the frame's pictures
 * made ready; `composite`, fog and sky over the solid things; `output`, the picture read back).
 *
 * @category models
 */
export const GpuStepName = Schema.Literals([
  "textures",
  "simulations",
  "computes",
  "shadows",
  "passes",
  "reflections",
  "occlusion",
  "solid things",
  "antialias",
  "composite",
  "fog scatter",
  "fog volume",
  "outline",
  "clear things",
  "post",
  "rays",
  "focus",
  "bloom",
  "shutter",
  "output",
])
/** @category models */
export type GpuStepName = typeof GpuStepName.Type

/**
 * A step of drawing a world on the GPU: what it draws, the milliseconds its passes took there in
 * all, and in how many of the world's samples it ran.
 *
 * @category models
 */
export const GpuStep = Schema.Struct({ step: GpuStepName, ms: Schema.Finite, samples: Schema.Int })
/** @category models */
export type GpuStep = typeof GpuStep.Type

/**
 * A world drawn while timed: its shutter's samples, 1 without one, and its steps in the order each
 * first ran.
 *
 * @category models
 */
export const GpuWorld = Schema.Struct({
  samples: Schema.Int,
  steps: Schema.Array(GpuStep),
  work: Schema.optionalKey(
    Schema.Struct({
      uploadedBytes: Schema.Finite,
      readbackBytes: Schema.Finite,
      readbackWaitMs: Schema.Finite,
      targetWaitMs: Schema.Finite,
      targetHits: Schema.Finite,
      targetMisses: Schema.Finite,
      columnHits: Schema.Finite,
      columnMisses: Schema.Finite,
      pipelineHits: Schema.Finite,
      pipelineMisses: Schema.Finite,
      coveredPixels: Schema.Finite,
      transparentLayers: Schema.Finite,
      peakLayers: Schema.Finite,
    }),
  ),
})
/** @category models */
export type GpuWorld = typeof GpuWorld.Type

/**
 * The worlds drawn on the GPU while timed, in the order they were drawn, and how many more a GPU
 * drew that writes no times at the ends of its passes, which can't be timed.
 *
 * @category models
 */
export const GpuTimes = Schema.Struct({ worlds: Schema.Array(GpuWorld), untimed: Schema.Int })
/** @category models */
export type GpuTimes = typeof GpuTimes.Type

const isMeasure = (value: unknown): value is (on: boolean, coverage?: boolean) => unknown => Predicate.isFunction(value)
const isMeasured = (value: unknown): value is () => unknown => Predicate.isFunction(value)
const decodeTiming = Schema.decodeUnknownEffect(
  Schema.Struct({ spaceMeasure: Schema.declare(isMeasure), spaceMeasured: Schema.declare(isMeasured) }),
)
const decodeTimes = Schema.decodeUnknownEffect(GpuTimes)
const noTimes: GpuTimes = { worlds: [], untimed: 0 }

/**
 * Runs `effect` with the 3D it draws timed on the GPU, and gives those times with what it gave, as
 * `Effect.timed` gives its duration. Each world drawn is timed apart, its steps with its samples.
 * Meant for an effect run alone, as a measure of one frame is: what other frames draw meanwhile in
 * the process is timed with it. Where the renderer isn't installed there are no worlds.
 *
 * @category measuring
 */
export const timed = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  coverage = false,
): Effect.Effect<readonly [times: GpuTimes, result: A], E, R | Path.Path> =>
  Effect.gen(function* () {
    const native = yield* opened.pipe(Effect.flatMap(decodeTiming), Effect.option)
    if (Option.isNone(native)) return [noTimes, yield* effect] as const
    const { spaceMeasure, spaceMeasured } = native.value
    // Read each time it runs: what was timed until then, which the renderer then forgets.
    const times = Effect.suspend(() => decodeTimes(spaceMeasured())).pipe(Effect.orElseSucceed(() => noTimes))
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => void spaceMeasure(true, coverage)).pipe(Effect.andThen(times)),
      // The times once the effect has drawn.
      () => Effect.zipWith(effect, times, (result, taken) => [taken, result] as const),
      () => Effect.sync(() => void spaceMeasure(false)),
    )
  })
