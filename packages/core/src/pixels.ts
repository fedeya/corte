import * as Program from "./pixels/program.ts"
import { assemble, bindData, encodeData } from "./pixels/bindings.ts"
import type { Texture } from "./effect-ui/elements.ts"
export {
  sksl,
  input,
  declare,
  grid,
  list,
  type PictureInput,
  type ListInput,
  type GridInput,
  type Edge,
  type At,
  type Code,
  type Declaration,
  type List,
  type Grid,
} from "./pixels/program.ts"
import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import { halves, numbersOf, type ParamShape, shapeOf } from "./pixels/uniforms.ts"
import type * as Scope from "effect/Scope"
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Css from "./scene/color.ts"
import * as Sksl from "./pixels/sksl.ts"
import * as SourceThreads from "./pixels/threads.ts"
import * as Sources from "./pixels/sources.ts"
import {
  DrawFailedError,
  InvalidDataError,
  InvalidParamsError,
  InvalidShaderNameError,
  ShaderCompileError,
  SourceError,
  UnsupportedParamError,
} from "./pixels/errors.ts"
import type * as Scene from "./scene.ts"

// Pixels from code: a source is a pure function from its params to pixels, which a frame names
// and gives params as data. Rasterizers call it while they draw the frame's layers, at the
// resolution the frame shows it, so a layer's filters work on it like on anything else.

/**
 * The pixels a source fills: straight RGBA, `width` by `height` of them row by row, clear to start
 * with.
 *
 * @category sources
 */
export interface Canvas {
  /** How many pixels across. */
  readonly width: number
  /** How many pixels down. */
  readonly height: number
  /** Four bytes a pixel, red, green, blue and alpha, not premultiplied, row by row from the top left. */
  readonly rgba: Uint8Array
}

export * from "./pixels/errors.ts"

const sourceError =
  (source: string) =>
  (reason: SourceError["reason"]): SourceError =>
    new SourceError({ source, reason })

const shaderFailed = (name: string, report: (message: string) => string) => (cause: unknown) =>
  sourceError(name)(
    Schema.is(Sksl.CompileError)(cause)
      ? new ShaderCompileError({ shader: name, report: report(cause.report), cause: cause.cause })
      : new DrawFailedError({ cause }),
  )

/**
 * What a frame gives a source to draw with besides its params: its inputs, drawn to pixels, by
 * name. With fixed names, `get` accepts only those names and returns the validated image.
 * For computed lists check whether the image is present.
 *
 * @category sources
 */
export type Inputs<K extends string = string> = string extends K
  ? ReadonlyMap<string, Canvas>
  : Omit<ReadonlyMap<K, Canvas>, "get"> & { get(name: K): Canvas }

/**
 * A rectangle in a canvas's pixels, from its top-left pixel: it can start before the canvas and
 * reach past it, and between two of its pixels.
 *
 * @category filters
 */
export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * Where a layer's box is in the pixels a filter gets: `box`, in those pixels, and `scale`, how many
 * of them a unit of the layer's own coordinates is.
 *
 * @category filters
 */
export interface Placement {
  readonly box: Box
  readonly scale: number
}

/**
 * The pixels a filter writes, and where the layer's box is in them. They hold what the frame shows
 * of the layer, plus what its filters read around it, so the box can start left of them when the
 * layer runs off the frame's left edge, or reach past them; the pattern a filter draws stays on
 * the layer as it moves when it's measured from `box`, in units of `scale`. A layer whose pixels
 * are the frame's, moved but not turned or scaled, lands on them as they are: its box starts
 * between two pixels as it does on the frame, and a pattern of single pixels, measured from the
 * pixel `box` starts nearest, moves with it in whole pixels and stays sharp.
 *
 * @category filters
 */
export interface Placed extends Canvas, Placement {}

/**
 * A source, ready to draw: decodes params as a frame holds them and fills a canvas with them.
 *
 * @category sources
 */
export interface Drawer {
  readonly fill: (canvas: Canvas, params: unknown, inputs?: Inputs) => Effect.Effect<void, SourceError>
}

/**
 * A filter, ready to draw: decodes params as a frame holds them and fills a canvas with the layer
 * filtered, `layer` as it drew and `placement` where its box is. `reach` is how far, in the layer's
 * units, it reads around a pixel for these params.
 *
 * @category filters
 */
export interface FilterDrawer {
  readonly fill: (
    canvas: Canvas,
    params: unknown,
    layer: Canvas,
    placement: Placement,
    inputs?: Inputs,
  ) => Effect.Effect<void, SourceError>
  readonly reach: (params: unknown) => Effect.Effect<number, SourceError>
}

/**
 * A source with its parameters. A view keeps the definition until it makes a scene,
 * whose `Scene.PixelsSource` holds just the name and encoded parameters.
 *
 * @category sources
 */
export interface SourceCall<in out K extends string = string, X extends object = Record<string, never>>
  extends Scene.PixelsSource {
  readonly [Sources.Pictures]?: X
  readonly [Sources.Owner]: Sources.Definition<Drawer>
  readonly [Sources.InputNames]?: (key: K) => K
}

/**
 * A source a view can draw with `h.pixels.source(Rings.with(params))`.
 *
 * @category sources
 */
export interface Source<P, K extends string = string> extends Sources.Definition<Drawer> {
  readonly with: (params: P) => SourceCall<K>
}

/** A SkSL source. Its call binds the parameters and every input read by its code. @category sources */
export interface ShaderSource<P, R> extends Sources.Definition<Drawer> {
  readonly with: <const V extends Program.Values<P, R, Texture<unknown, unknown>>>(
    ...args: Program.Args<Program.Values<P, R, Texture<unknown, unknown>>, V>
  ) => SourceCall<never, Program.Pictures<R, V>>
}

/** A SkSL filter. Its call binds the parameters and every input read by its code. @category filters */
export interface ShaderFilter<P, R> extends Sources.FilterDefinition {
  readonly with: <const V extends Program.Values<P, R, Texture<unknown, unknown>>>(
    ...args: Program.Args<Program.Values<P, R, Texture<unknown, unknown>>, V>
  ) => FilterCall<Program.Pictures<R, V>>
}

export { FilterTypeId } from "./pixels/sources.ts"

/**
 * A filter with its parameters. A scene keeps only the name and encoded parameters.
 *
 * @category filters
 */
export interface FilterCall<X extends object = Record<string, never>> extends Scene.Filter {
  readonly [Sources.Pictures]?: X
  readonly [Sources.Owner]: Sources.FilterDefinition
}

/**
 * A filter a view can run with `h.layer.style({ filters: [Rings.with(params)] })`.
 *
 * @category filters
 */
export interface Filter<P> extends Sources.FilterDefinition {
  readonly with: (params: P) => FilterCall
}

/**
 * A source or filter with a `load`. In the timeline, `const rings = yield* Rings.prepare`
 * loads its data once per film preparation and gives a view the value to call `.with` on.
 * The film needs the services `R` and can fail with the errors `E` of that load.
 *
 * @category sources
 */
export type Loading<A extends Sources.Ready, E = never, R = never> = (A extends Filter<never>
  ? Sources.FilterDefinition<E, R>
  : Sources.Definition<Drawer, E, R>) & { readonly prepare: Effect.Effect<A, E | SourceError, R | Sources.Preparation> }

/**
 * Any source or filter, including one with data to load. Let TypeScript infer
 * the members of an array passed to `Assets.load` to preserve their requirements.
 *
 * @category sources
 */
export type Any = Sources.Any<unknown, unknown>

/**
 * What a source needs to get ready beyond the platform and its `Scope`, as `Effect.Services` reads
 * an Effect's: `Pixels.Services<typeof Hero>`. Of a union of sources, what any of them needs.
 *
 * @category type-level
 */
export type Services<S extends Any> = Exclude<Effect.Services<S[typeof Sources.PrepareId]>, Platform | Scope.Scope>

/**
 * What getting a source ready fails with of its own, its `E`, besides the `SourceError` any source
 * may fail with. Of a union of sources, what any of them fails with.
 *
 * @category type-level
 */
export type Error<S extends Any> = Exclude<Effect.Error<S[typeof Sources.PrepareId]>, SourceError>

/**
 * What a source has to get ready without asking for it: the file system and paths, and processes
 * such as FFmpeg.
 *
 * @category sources
 */
export type Platform = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner

/**
 * How a source draws a frame: a pure function of the canvas, its params, its inputs and the data its
 * `load` made (`undefined` for a source that loads nothing). `corte render` may run it on threads
 * of its own, each of which loads the film's module again and is sent the data, so it reads nothing
 * else: a value the module makes as it loads, such as a seed from `Math.random()`, or one the film
 * changes later is another on each thread. Take randomness from `Animation.random(seed, ...keys)`,
 * with the seed in the params.
 *
 * @category sources
 */
export type Draw<P, D = undefined, K extends string = string> = (
  canvas: Canvas,
  params: P,
  inputs: Inputs<K>,
  data: D,
) => void

// `with` keeps params as given, unchecked, and the frame decodes them when it draws: a value its
// schema clamps or rejects fails, or is clamped, then, with the source's name and the layer's path,
// rather than throwing where the film is written.
const unchecked = { disableChecks: true }

/**
 * A source named `name`, whose params `params` decodes, drawn into a canvas as many pixels across
 * as the frame shows it. Drawing must be a pure function of the canvas and the params, so the same
 * frame draws the same on every render: give it the frame number as a param for pixels that move.
 *
 * A source that needs something first, such as a model or a table read from a file, or a service of
 * the film's own, gets it with `load: Pixels.load(schema, effect)`. In the timeline, yield
 * `const rings = yield* Rings.prepare` once and pass `rings` to the view. The last argument
 * to `draw` is the loaded data. Provide any services the load reads with `Film.provide`.
 *
 * When a source takes a while to draw, `corte render` draws it on threads of its own, as many as
 * the frames it draws at once. Each thread loads the film's module again, finds a unique definition
 * at module scope and is sent what it loaded once: `load` runs only on the
 * render's own thread, and the film's services are never built again. `corte render --json` counts
 * the frames each source drew on threads, in `sourcesOnThreads`, and names one a thread couldn't
 * draw, in `sourcesOnMainThread`, with its reason.
 *
 * ```ts
 * import { Film, Pixels, Video } from "corte-video"
 * import { Effect, Schema } from "effect"
 *
 * // Rings rippling out from the middle, moved along by `phase`.
 * const Rings = Pixels.source("rings", {
 *   params: Schema.Struct({ phase: Schema.Finite }),
 *   draw: ({ width, height, rgba }, { phase }) => {
 *     for (let y = 0; y < height; y++) {
 *       for (let x = 0; x < width; x++) {
 *         const shade = 128 + 127 * Math.sin(Math.hypot(x - width / 2, y - height / 2) / 12 - phase)
 *         rgba.set([shade, shade, 255, 255], (y * width + x) * 4)
 *       }
 *     }
 *   },
 * })
 *
 * const Ripples = Video.view({
 *   name: "Ripples",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     h.pixels
 *       .source(Rings.with({ phase: h.reads.time.age * 8 }))
 *       .geometry({ width: "fill", height: "fill" }),
 * })
 *
 * export default Film.entry(
 *   Film.make({
 *     video: { width: 1920, height: 1080, fps: 30 },
 *     timeline: () => Film.shot(Ripples, Effect.void, { length: "4 seconds" }),
 *   }),
 * )
 * ```
 *
 * A source that needs a service of the film's own reads it in `load`, and the film needs it
 * until `Film.provide` gives it:
 *
 * ```ts
 * import { Film, Pixels, Video } from "corte-video"
 * import { Context, Effect, Layer, Schema } from "effect"
 *
 * class Palette extends Context.Service<Palette, ReadonlyArray<readonly [number, number, number]>>()("film/Palette") {}
 *
 * const Rgb = Schema.Tuple([Schema.Int, Schema.Int, Schema.Int])
 *
 * // Bands of the film's palette, one a color, `shift` bands along.
 * const Bands = Pixels.source("Bands", {
 *   params: Schema.Struct({ shift: Schema.Int }),
 *   load: Pixels.load(
 *     Schema.Struct({ colors: Schema.Array(Rgb) }),
 *     Effect.map(Effect.service(Palette), (colors) => ({ colors })),
 *   ),
 *   draw: ({ width, height, rgba }, { shift }, _inputs, { colors }) => {
 *     for (let x = 0; x < width; x++) {
 *       const [r, g, b] = colors[(Math.floor((x / width) * colors.length) + shift) % colors.length] ?? [0, 0, 0]
 *       for (let y = 0; y < height; y++) rgba.set([r, g, b, 255], (y * width + x) * 4)
 *     }
 *   },
 * })
 *
 * const flag = (bands: Pixels.Source<{ shift: number }>) => Video.view({
 *   name: "Flag",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     h.pixels
 *       .source(bands.with({ shift: Math.floor(h.reads.time.age * 2) }))
 *       .geometry({ width: "fill", height: "fill" }),
 * })
 *
 * export default Film.make({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   timeline: () => Effect.gen(function* () {
 *     const bands = yield* Bands.prepare
 *     yield* Film.shot(flag(bands), { length: "4 seconds" })
 *   }),
 * }).pipe(
 *   Film.provide(
 *     Layer.succeed(Palette, [
 *       [255, 100, 67],
 *       [220, 255, 71],
 *       [91, 61, 213],
 *     ]),
 *   ),
 *   Film.entry,
 * )
 * ```
 *
 * @category sources
 */
export function source<
  S extends Schema.Codec<unknown, Sources.Param>,
  D,
  E = never,
  R = never,
  const A extends ReadonlyArray<string> = ReadonlyArray<string>,
>(
  name: string,
  options: {
    /** The Schema for the values the film passes to `.with`. Supply time or a seed explicitly. */
    readonly params: S
    readonly sksl?: never
    /** Data to prepare once with `Pixels.load`. The timeline yields `Source.prepare`. */
    readonly load: Load<D, E, R>
    /** Fill the canvas from the parameters, input drawings and prepared data, in any frame order. */
    readonly draw: Draw<S["Type"], D, Sources.InputKeys<A>>
    /** Names of drawings passed to `h.pixels.source` as a second argument. */
    readonly inputs?: A
  },
): Loading<Source<S["~type.make.in"], Sources.InputKeys<A>>, E, Exclude<R, Platform | Scope.Scope>>
/**
 * A source that loads nothing. List the names in `inputs` for drawings the view must supply.
 * Without a list a JavaScript source accepts a dynamic map, including no inputs.
 *
 * @category sources
 */
export function source<
  S extends Schema.Codec<unknown, Sources.Param>,
  const A extends ReadonlyArray<string> = ReadonlyArray<string>,
>(
  name: string,
  options: {
    readonly params: S
    readonly sksl?: never
    readonly load?: never
    readonly draw: Draw<S["Type"], undefined, Sources.InputKeys<A>>
    readonly inputs?: A
  },
): Source<S["~type.make.in"], Sources.InputKeys<A>>
/**
 * A source of pixels from a SkSL shader, placed with `h.pixels.source(...)`. For an effect
 * applied to the contents of a layer, use `Pixels.filter`.
 *
 * Define `half4 main(float2 p)`, where `p` runs from the top left across the source's raster
 * pixels. Corte provides `canvasSize` and each parameter as uniforms. Make drawings with
 * `Pixels.input.picture`, sample them at normalized coordinates and supply them in `.with`.
 * The shader returns premultiplied RGBA.
 *
 * Each param field is a uniform of the same name. Numbers use `float`, whole numbers and booleans
 * use `int`, and opaque CSS colors use `float3` of RGB from 0 to 1. Tuples give vectors such as
 * `float2` and `int3`. Square matrices use `float2x2`, `float3x3` or `float4x4`, one column per tuple.
 * Optional fields default to zero. The first use of an invalid program fails with the compiler's report.
 *
 * ```ts
 * import { Pixels, Scene, Video } from "corte-video"
 * import { Schema } from "effect"
 *
 * const picture = Pixels.input.picture("picture")
 * const Tint = Pixels.source("Tint", {
 *   params: Schema.Struct({ tint: Scene.Color, amount: Schema.Finite }),
 *   sksl: Pixels.sksl`
 *     half4 main(float2 p) {
 *       half4 seen = ${picture.sample}(p / canvasSize);
 *       return half4(seen.rgb * half3(mix(float3(1), tint, amount)), seen.a);
 *     }
 *   `,
 * })
 *
 * export const Tinted = Video.view({
 *   name: "Tinted",
 *   view: (h) =>
 *     h.pixels
 *       .source(Tint.with({ tint: "#FF00AA", amount: 0.5,
 *         picture: h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#F0E7D5" }),
 *       }))
 *       .geometry({ width: "fill", height: "fill" }),
 * })
 * ```
 *
 * @category sources
 */
export function source<R, S extends SkslParams = typeof emptyParams>(
  name: string,
  options: ShaderOptions<S, R, "canvasSize">,
): ShaderSource<S["~type.make.in"], R>
// The platform and the Scope are what `Source` always has, so the signature above leaves them out
// of `R`; here `R` keeps them, which TypeScript can't take out of a type parameter itself.
export function source<S extends Schema.Codec<unknown, Sources.Param>, D, E, R, const A extends ReadonlyArray<string>>(
  name: string,
  options: { readonly params?: S; readonly inputs?: A } & (
    | { readonly sksl: Program.Code<unknown>; readonly params?: SkslParams; readonly inputs?: never }
    | { readonly params: S; readonly draw: Draw<S["Type"], undefined, Sources.InputKeys<A>> }
    | { readonly params: S; readonly load: Load<D, E, R>; readonly draw: Draw<S["Type"], D, Sources.InputKeys<A>> }
  ),
): Sources.Definition<Drawer> | Loading<Sources.Definition<Drawer>, E, R> {
  if ("sksl" in options) return shadedSource(name, options.params ?? emptyParams, options.sksl)
  const { params } = options
  const encode = Schema.encodeSync(params)
  const decode = Schema.decodeUnknownEffect(params)
  const failed = sourceError(name)
  const check = options.inputs === undefined ? undefined : Sources.checkInputs(name, options.inputs)
  // What fills a canvas from params as a frame holds them, with the data given.
  const filling =
    <X>(draw: Draw<S["Type"], X, Sources.InputKeys<A>>) =>
    (data: X): Drawer["fill"] =>
    (canvas, input, inputs = new Map()) =>
      Effect.gen(function* () {
        const images = yield* checkedImages<A>(check, inputs)
        const value = yield* decode(input).pipe(
          Effect.mapError(({ message }) => failed(new InvalidParamsError({ issue: message }))),
        )
        yield* Effect.try({
          try: () => draw(canvas, value, images, data),
          catch: (cause) => failed(new DrawFailedError({ cause })),
        })
      })
  const call = (value: S["~type.make.in"]) => Sources.toJson(encode(params.make(value, unchecked), unchecked))
  if (!("load" in options)) {
    const { prepare, bind } = loadingNothing(filling(options.draw)(undefined))
    const form = SourceThreads.drawnByFunction(name, { kind: "source", loads: false, bind })
    return Sources.picture(
      name,
      call,
      Effect.map(prepare, ({ bound }) => SourceThreads.movableDrawer<Drawer>({ fill: bound }, undefined, form)),
      check,
    )
  }
  const loaded = loading(name, options.load, filling(options.draw))
  const form = SourceThreads.drawnByFunction(name, { kind: "source", loads: true, bind: loaded.bind })
  const open = Effect.map(loaded.prepare, ({ bound, sent }) =>
    SourceThreads.movableDrawer<Drawer>({ fill: bound }, sent, form),
  )
  return {
    name,
    [Sources.PrepareId]: open,
    prepare: Sources.once(Effect.map(open, (drawer) => Sources.picture(name, call, Effect.succeed(drawer), check))),
  }
}

/**
 * What a source or filter loads first, once a preparation, made with `Pixels.load`: given to its
 * `draw` as `D`, on the render's own thread and on each of its threads alike. `E` and `R` are what
 * loading fails with and needs.
 *
 * @category sources
 */
export interface Load<D, E = never, R = never> {
  /** corte's own: what loads it, and how the data it loads decodes, wherever the source draws. */
  readonly [Sources.LoadId]: {
    readonly effect: Effect.Effect<unknown, E, R>
    readonly decode: (encoded: unknown) => Effect.Effect<D, Schema.SchemaError>
  }
}

/**
 * Loads what a source or filter needs first, once a preparation, for its `draw`. `effect` returns
 * it as data, in the form `data`, a Schema, encodes to: plain numbers, strings, arrays and typed
 * arrays. `data` decodes it into what `draw` is given, on the render's own thread and again on each
 * of the threads `corte render` draws a slow source on, from the same data, sent once: every draw
 * is given the same, and `effect` runs only once, with the film's services. A decode can build what
 * isn't data, such as a lookup structure or a compiled program, from the data on each thread.
 *
 * `effect` may read files, as `Assets` would, run processes and fail with errors of its own, which
 * the film receives unchanged when the timeline yields the source's `prepare` effect.
 * Supply its services with `Film.provide`. Data
 * that doesn't decode fails the preparation with an `InvalidDataError`. Each thread is sent a copy
 * of the data, but a typed array in shared memory, described with `SharedMemory.schema` from
 * `effect/workers` and made with `SharedMemory.make`, reaches every thread without a copy.
 *
 * ```ts
 * import { Effect, FileSystem, Schema } from "effect"
 * import { Pixels } from "corte-video"
 *
 * // A height map read from a file once, drawn as gray, `rise` lifting it.
 * export const Terrain = Pixels.source("Terrain", {
 *   params: Schema.Struct({ rise: Schema.Finite }),
 *   load: Pixels.load(
 *     Schema.Struct({ heights: Schema.Uint8Array }),
 *     Effect.gen(function* () {
 *       const fs = yield* FileSystem.FileSystem
 *       return { heights: yield* fs.readFile(new URL("./heights.raw", import.meta.url).pathname) }
 *     }),
 *   ),
 *   draw: ({ width, height, rgba }, { rise }, _inputs, { heights }) => {
 *     for (let at = 0; at < width * height; at++) {
 *       const shade = Math.min(255, (heights[at % heights.length] ?? 0) + rise)
 *       rgba.set([shade, shade, shade, 255], at * 4)
 *     }
 *   },
 * })
 * ```
 *
 * @category sources
 */
export const load = <S extends Schema.Codec<unknown, unknown>, E = never, R = never>(
  data: S,
  effect: Effect.Effect<S["Encoded"], E, R>,
): Load<S["Type"], E, R> => ({ [Sources.LoadId]: { effect, decode: Schema.decodeUnknownEffect(data) } })

/**
 * A source's or a filter's drawing bound to what its `load` made: ready once a preparation, and on a
 * thread from the data it's sent.
 */
interface Loaded<B, E, R> {
  readonly prepare: Effect.Effect<
    { readonly bound: B; readonly sent: SourceThreads.Sent | undefined },
    E | SourceError,
    R
  >
  readonly bind: (sent: SourceThreads.Sent | undefined) => Effect.Effect<B, string>
}

/** Drawing that loads nothing: the same everywhere, with nothing to send. */
const loadingNothing = <B>(bound: B): Loaded<B, never, never> => ({
  prepare: Effect.succeed({ bound, sent: undefined }),
  bind: () => Effect.succeed(bound),
})

/**
 * Drawing with what `load` made: the data its effect returned, decoded by its Schema here and on
 * each thread it's sent to, so every draw is given the same wherever it runs.
 */
const loading = <X, E, R, B>(name: string, load: Load<X, E, R>, bind: (data: X) => B): Loaded<B, E, R> => {
  const { effect, decode } = load[Sources.LoadId]
  const invalid = ({ message }: Schema.SchemaError) => sourceError(name)(new InvalidDataError({ issue: message }))
  return {
    prepare: Effect.gen(function* () {
      // A Schema error of the effect's own is its own, and fails as it is: only decoding is ours.
      const encoded = yield* effect
      const data = yield* Effect.mapError(decode(encoded), invalid)
      return { bound: bind(data), sent: { encoded } }
    }),
    bind: (sent) =>
      sent === undefined
        ? Effect.fail("it loads data, and the thread was sent none")
        : decode(sent.encoded).pipe(
            Effect.mapError(({ message }) => `its data doesn't decode: ${message}`),
            Effect.map(bind),
          ),
  }
}

/**
 * How a filter draws a frame of a layer: a pure function of the layer's pixels, its params and the
 * data its `load` made, as a source's `draw` is. `canvas` starts as a copy of `layer`, on the same
 * grid: write what changes, and read neighbours from `layer`, which stays as the layer drew.
 * Measure what the filter draws from `canvas.box`, in units of `canvas.scale`, and it stays on the
 * layer as the layer moves and scales, and as more or less of it shows.
 *
 * @category filters
 */
export type FilterDraw<P, D = undefined> = (canvas: Placed, params: P, layer: Canvas, data: D) => void

/** How far a filter reads for params, as `reach` gives it: a length in the layer's units, 0 or more. */
const lengthOf = (reach: number): number => (Number.isNaN(reach) ? 0 : Math.max(0, reach))

type FilterParams<S extends Schema.Codec<unknown, unknown>> = {
  /** The Schema its params decode with: `Filter.with(params)` takes them, and the frame decodes them when it draws. */
  readonly params: S
  /**
   * How far around a pixel it reads, in the layer's units, for these params: the layer is drawn
   * that much past what the frame shows, so the edge isn't read as empty. Reaches of a layer's
   * filters add up.
   */
  readonly reach?: ((params: S["Type"]) => number) | undefined
}

const filterReach = <S extends Schema.Codec<unknown, unknown>>(
  name: string,
  params: S,
  reach: FilterParams<S>["reach"],
): FilterDrawer["reach"] => {
  if (reach === undefined) return () => Effect.succeed(0)
  const decode = Schema.decodeUnknownEffect(params)
  const failed = sourceError(name)
  return (input) =>
    decode(input).pipe(
      Effect.mapError(({ message }) => failed(new InvalidParamsError({ issue: message }))),
      Effect.flatMap((value) =>
        Effect.try({ try: () => lengthOf(reach(value)), catch: (cause) => failed(new DrawFailedError({ cause })) }),
      ),
    )
}

type SkslParams = Schema.Codec<Readonly<Record<string, SkslUniform>>, Schema.JsonObject> & {
  readonly fields: Schema.Struct.Fields & Readonly<Record<symbol, never>>
}

/**
 * A filter named `name`, whose params `params` decodes, that draws a layer's pixels anew: a layer
 * runs it with `h.layer.style({ filters: [Rings.with(params)] })`, after the filters before it and
 * before the next. It draws as a source does: `draw` a pure
 * function of the pixels and the params, given what a `Pixels.load` loaded first, last, when it
 * needs something. It moves to the render's threads when it takes a while, as a source does.
 *
 * A filter that reads pixels around the one it writes says how far, in the layer's units, with
 * `reach`: the layer is drawn that much past what the frame shows, so what it reads at the frame's
 * edge is the layer and not the edge. The reaches of a layer's filters add up.
 *
 * A `Pixels.sksl` filter reads `layer` for the previous filter’s image, or the
 * layer itself if this is the first. Parameters bind as they do in a SkSL source.
 * An omitted optional field is zero. The shader's `half4 main(float2 p)`
 * receives the layer's local coordinates, in the same units as `reach`. Read
 * `layerSize` for the layer's layout width and height in those units. Additional drawings,
 * lists and grids are bound through `.with`, just as on a source.
 * Sample with `layer.eval(p)` and return premultiplied RGBA. Time can be passed as any other param.
 * Corte supplies `layer` and `layerSize`, so those names are reserved. A compiler error fails the first frame
 * that uses the filter, with its name and the compiler's report.
 *
 * ```ts
 * import { Pixels } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Ripple = Pixels.filter("Ripple", {
 *   params: Schema.Struct({ amount: Schema.Finite, phase: Schema.Finite }),
 *   reach: ({ amount }) => Math.abs(amount),
 *   sksl: Pixels.sksl`
 *     half4 main(float2 p) {
 *       return layer.eval(p + float2(amount * sin(p.y / 16.0 + phase), 0.0));
 *     }
 *   `,
 * })
 *
 * export const filters = [Ripple.with({ amount: 6, phase: 0 })]
 * ```
 *
 * ```ts
 * import { Film, Pixels, Video } from "corte-video"
 * import { Effect, Schema } from "effect"
 *
 * // Darker rings round the middle of the layer, `spacing` units apart, wherever the layer is.
 * const Rings = Pixels.filter("Rings", {
 *   params: Schema.Struct({ spacing: Schema.Finite }),
 *   draw: ({ width, height, rgba, box, scale }, { spacing }) => {
 *     const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
 *     for (let y = 0; y < height; y++) {
 *       for (let x = 0; x < width; x++) {
 *         if (Math.floor(Math.hypot(x - middle.x, y - middle.y) / scale / spacing) % 2 === 0) continue
 *         const at = (y * width + x) * 4
 *         for (let channel = at; channel < at + 3; channel++) rgba[channel] = (rgba[channel] ?? 0) * 0.6
 *       }
 *     }
 *   },
 * })
 *
 * const Card = Video.view({
 *   name: "Card",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     h.layer
 *       .geometry({ align: "center", width: 600, height: 400 })
 *       // Slides across from the left of the middle: the rings move with it.
 *       .style({ fill: "#E8E2D0", translate: { x: h.reads.time.age * 240 - 480, y: 0 }, filters: [Rings.with({ spacing: 40 })] })
 *       .children(h.label.geometry({ align: "center" }).style({ fontSize: 80, fill: "#202020" }).children("card")),
 * })
 *
 * export default Film.entry(
 *   Film.make({
 *     video: { width: 1920, height: 1080, fps: 30 },
 *     timeline: () => Film.shot(Card, Effect.void, { length: "4 seconds" }),
 *   }),
 * )
 * ```
 *
 * @category filters
 */
export function filter<R, S extends SkslParams = typeof emptyParams>(
  name: string,
  options: ShaderOptions<S, R, "layer" | "layerSize"> & Pick<FilterParams<S>, "reach">,
): ShaderFilter<S["~type.make.in"], R>
/**
 * A filter that loads data first, once a preparation, with `load`, described by the Schema `data`,
 * and draws with it. In the timeline, get the filter with `const tint = yield* Tint.prepare`.
 *
 * @category filters
 */
export function filter<S extends Schema.Codec<unknown, Sources.Param>, D, E = never, R = never>(
  name: string,
  options: FilterParams<S> & {
    readonly sksl?: never
    readonly load: Load<D, E, R>
    /** Draw from the layer, parameters and prepared data without relying on earlier frames. */
    readonly draw: FilterDraw<S["Type"], D>
  },
): Loading<Filter<S["~type.make.in"]>, E, Exclude<R, Platform | Scope.Scope>>
/**
 * A filter drawn by `draw`, a function of the layer's pixels and its params.
 *
 * @category filters
 */
export function filter<S extends Schema.Codec<unknown, Sources.Param>>(
  name: string,
  options: FilterParams<S> & { readonly sksl?: never; readonly load?: never; readonly draw: FilterDraw<S["Type"]> },
): Filter<S["~type.make.in"]>
// As `source`'s: `R` keeps the platform and the Scope here.
export function filter<S extends Schema.Codec<unknown, Sources.Param>, D, E, R>(
  name: string,
  options: Pick<FilterParams<S>, "reach"> &
    (
      | { readonly sksl: Program.Code<unknown>; readonly params?: SkslParams }
      | { readonly params: S; readonly draw: FilterDraw<S["Type"]> }
      | { readonly params: S; readonly load: Load<D, E, R>; readonly draw: FilterDraw<S["Type"], D> }
    ),
): Sources.FilterDefinition | Loading<Filter<S["~type.make.in"]>, E, R> {
  if ("sksl" in options) return shadedFilter(name, options.params ?? emptyParams, options.sksl, options.reach)
  const params: S = options.params
  const decode = Schema.decodeUnknownEffect(params)
  const failed = sourceError(name)
  const decoded = (input: unknown) =>
    decode(input).pipe(Effect.mapError(({ message }) => failed(new InvalidParamsError({ issue: message }))))
  // What fills a canvas over a layer from params as a frame holds them, with the data given.
  const filling =
    <X>(draw: FilterDraw<S["Type"], X>) =>
    (data: X): FilterDrawer["fill"] =>
    (canvas, input, layer, placement) =>
      Effect.gen(function* () {
        const value = yield* decoded(input)
        if (canvas.rgba !== layer.rgba) canvas.rgba.set(layer.rgba)
        yield* Effect.try({
          try: () =>
            draw({ width: canvas.width, height: canvas.height, rgba: canvas.rgba, ...placement }, value, layer, data),
          catch: (cause) => failed(new DrawFailedError({ cause })),
        })
      })
  const reachOf = filterReach(name, params, options.reach)
  const ready = (prepare: Filter<never>[typeof Sources.PrepareId]) => Sources.filter(name, params, prepare)
  if ("load" in options) {
    const loaded = loading(name, options.load, filling(options.draw))
    const form = SourceThreads.drawnByFunction(name, { kind: "filter", loads: true, bind: loaded.bind })
    const open = Effect.map(loaded.prepare, ({ bound, sent }) =>
      SourceThreads.movableDrawer<FilterDrawer>({ fill: bound, reach: reachOf }, sent, form),
    )
    return {
      [Sources.FilterTypeId]: Sources.FilterTypeId,
      name,
      [Sources.PrepareId]: open,
      prepare: Sources.once(Effect.map(open, (drawer) => ready(Effect.succeed(drawer)))),
    }
  }
  const { prepare, bind } = loadingNothing(filling(options.draw)(undefined))
  const form = SourceThreads.drawnByFunction(name, { kind: "filter", loads: false, bind })
  return ready(
    Effect.map(prepare, ({ bound }) =>
      SourceThreads.movableDrawer<FilterDrawer>({ fill: bound, reach: reachOf }, undefined, form),
    ),
  )
}

/**
 * Whether a declared source of pixels is a filter, made with `Pixels.filter`.
 *
 * @category guards
 */
export const isFilter = (u: unknown): u is Sources.FilterDefinition<unknown, unknown> =>
  Predicate.hasProperty(u, Sources.FilterTypeId)

type Vector<T> = readonly [T, T] | readonly [T, T, T] | readonly [T, T, T, T]
// Two to four columns of one length.
type Columns<V> = readonly [V, V] | readonly [V, V, V] | readonly [V, V, V, V]
type Matrix =
  | Columns<readonly [number, number]>
  | Columns<readonly [number, number, number]>
  | Columns<readonly [number, number, number, number]>
// SkSL's matrices are square.
type SquareMatrix =
  | readonly [readonly [number, number], readonly [number, number]]
  | readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]]
  | readonly [
      readonly [number, number, number, number],
      readonly [number, number, number, number],
      readonly [number, number, number, number],
      readonly [number, number, number, number],
    ]

/**
 * The values a shader's params hold: a number, whole or not, a boolean, a color, a vector of two
 * to four numbers or booleans, or a matrix, two to four columns of one length, two to four numbers
 * each. A matrix is written a column at a time, as WGSL and SkSL read it: a matrix laid out in rows
 * on paper is written turned.
 *
 * @category sources
 */
export type Uniform = number | boolean | string | Vector<number> | Vector<boolean> | Matrix

/** The values an SkSL shader's params hold: a `Uniform`, its matrices square. */
type SkslUniform = number | boolean | string | Vector<number> | Vector<boolean> | SquareMatrix

// The SkSL type a param of this shape is declared as: SkSL has no booleans or unsigned numbers
// among uniforms, so both are `int`s, and only square matrices.
const skslType = ({ scalar, columns, rows }: ParamShape): string | undefined => {
  if (columns > 1) return scalar === "f32" && columns === rows ? `float${columns}x${rows}` : undefined
  const base = scalar === "f32" ? "float" : "int"
  return rows === 1 ? base : `${base}${rows}`
}

const Name = Schema.String.check(
  Schema.makeFilter((name: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || "Expected a SkSL identifier"),
)
const decodeNames = Schema.decodeUnknownEffect(Schema.Array(Name))

// SkSL sources and filters use the same schema, uniform types, color conversion and defaults.
const uniformsOf = Effect.fnUntraced(function* (name: string, params: SkslParams, linked: Program.Linked) {
  const failed = sourceError(name)
  const decode = Schema.decodeUnknownEffect(params)
  yield* decodeNames(Object.keys(params.fields)).pipe(
    Effect.mapError(({ message }) => failed(new InvalidShaderNameError({ of: "param", issue: message }))),
  )
  const issue = programError(name, linked)
  if (issue !== undefined) return yield* issue
  const reserved = linked.filter ? ["layer", "layerSize"] : ["canvasSize"]
  for (const key of Object.keys(params.fields)) {
    if (reserved.includes(key) || key.startsWith("corte_") || linked.inputs.some((i) => i.name === key)) {
      return yield* failed(
        new InvalidShaderNameError({
          of: "param",
          issue: `"${key}" is supplied by corte or names an input. Give the parameter its own name`,
        }),
      )
    }
  }
  const shapes: Array<readonly [string, ParamShape, string]> = []
  for (const [key, field] of Object.entries(params.fields)) {
    const shape = shapeOf(field.ast)
    const type = shape === undefined ? undefined : skslType(shape)
    if (shape === undefined || type === undefined) return yield* failed(new UnsupportedParamError({ param: key }))
    shapes.push([key, shape, type])
  }
  const compiled = assemble(
    linked,
    shapes.map(([key, , type]) => [key, type]),
  )
  const bind = Effect.fnUntraced(function* (input: unknown) {
    const values = yield* decode(input).pipe(
      Effect.mapError(({ message }) => failed(new InvalidParamsError({ issue: message }))),
    )
    const floats: Array<readonly [string, ReadonlyArray<number>]> = []
    for (const [key, shape] of shapes) {
      const value = values[key]
      if (typeof value === "string") {
        const color = Css.parseOpaque(value)
        if (color === undefined) {
          return yield* failed(new InvalidParamsError({ issue: `"${key}" must be an opaque CSS color` }))
        }
        floats.push([key, Css.channels(color)])
        continue
      }
      const numbers =
        value === undefined ? Array.from({ length: shape.columns * shape.rows }, () => 0) : numbersOf(shape, value)
      if (typeof numbers === "string") return yield* failed(new InvalidParamsError({ issue: `"${key}": ${numbers}` }))
      // What an int uniform holds, whole numbers and booleans, goes in two halves, which Skia puts
      // back together.
      floats.push([key, shape.scalar === "f32" ? numbers : halves(numbers)])
    }
    const uniforms = yield* Sksl.values(Object.fromEntries(floats)).pipe(
      Effect.mapError(({ message }) => failed(new InvalidParamsError({ issue: message }))),
    )
    const data = yield* bindData(name, linked, input)
    return {
      name,
      source: compiled.source,
      uniforms: { ...uniforms, ...data.uniforms },
      images: data.images,
      edges: linked.edges,
    }
  })
  return { ...compiled, bind }
})

const emptyParams = Schema.Struct({})
type ShaderOptions<S extends SkslParams, R, B extends string> = {
  readonly params?: S & { readonly fields: { readonly [K in B | Program.ReadInputs<NoInfer<R>>["name"]]?: never } }
  readonly inputs?: never
  /** A `Pixels.sksl` template returning premultiplied RGBA. Bind its named inputs in `.with`. */
  readonly sksl: Program.Code<R>
  readonly draw?: never
  readonly load?: never
}

// A fixed list gives a total get only after the same name check used by the view.
function checkedImages<A extends ReadonlyArray<string>>(
  check: Sources.CheckInputs | undefined,
  images: Inputs,
): Effect.Effect<Inputs<Sources.InputKeys<A>>, SourceError>
function checkedImages(check: Sources.CheckInputs | undefined, images: Inputs): Effect.Effect<Inputs, SourceError> {
  return check === undefined ? Effect.succeed(images) : Effect.as(check([...images.keys()]), images)
}

// Public overloads check each name and shape. Only the picture fields are
// drawings. Carry them by value up to the builder and encode the rest as data.
const programError = (name: string, linked: Program.Linked) =>
  linked.issue === undefined
    ? undefined
    : sourceError(name)(new ShaderCompileError({ shader: name, report: linked.issue, cause: linked.issue }))

const argumentsOf = (params: SkslParams, linked: Program.Linked) => {
  const encode = Schema.encodeSync(params)
  const names = linked.pictures.map((i) => i.name)
  return {
    names,
    call: (
      value: Readonly<
        Record<string, Uniform | Texture<unknown, unknown> | Program.Grid | Program.List | undefined>
      > = {},
    ) => {
      const fields = Object.entries(value).filter(([key]) => Object.hasOwn(params.fields, key))
      const encoded = encode(params.make(Object.fromEntries(fields), unchecked), unchecked)
      const data = encodeData(linked, value)
      return {
        params: Object.fromEntries([...Object.entries(encoded), ...Object.entries(data)]),
        [Sources.Pictures]: Object.fromEntries(
          names.filter((key) => Object.hasOwn(value, key)).map((key) => [key, value[key]]),
        ),
      }
    },
  }
}

const shadedSource = (name: string, params: SkslParams, code: Program.Code<unknown>): Sources.Definition<Drawer> => {
  const linked = Program.link(name, code, false)
  const { names, call } = argumentsOf(params, linked)
  const check = Sources.checkInputs(name, names)
  const prepare = Effect.gen(function* () {
    const { source, uniformTypes, children, report, bind: program } = yield* uniformsOf(name, params, linked)
    const draw = yield* Sksl.compileSource(source, uniformTypes, children).pipe(
      Effect.mapError(shaderFailed(name, report)),
    )
    const bind = Effect.fnUntraced(function* (input: unknown, names: ReadonlyArray<string>) {
      yield* check(names)
      return yield* program(input)
    })
    const drawer: Drawer = {
      fill: (canvas, input, images = new Map()) =>
        Effect.gen(function* () {
          const program = yield* bind(input, [...images.keys()])
          const rgba = yield* draw(canvas, program, images).pipe(
            Effect.mapError((cause) =>
              cause._tag === "SourceError" ? cause : sourceError(name)(new DrawFailedError({ cause })),
            ),
          )
          canvas.rgba.set(rgba)
        }),
    }
    Sksl.preparedSources.set(drawer, bind)
    return drawer
  })
  const definition = {
    name,
    [Sources.PrepareId]: prepare,
    [Sources.CheckInputs]: check,
    [Sources.ProgramError]: programError(name, linked),
    with: (value: Parameters<typeof call>[0]) => ({ source: name, ...call(value), [Sources.Owner]: definition }),
  }
  return definition
}

const shadedFilter = <S extends SkslParams>(
  name: string,
  params: S,
  code: Program.Code<unknown>,
  reach?: (p: S["Type"]) => number,
): Sources.FilterDefinition => {
  const linked = Program.link(name, code, true)
  const { names, call } = argumentsOf(params, linked)
  const check = Sources.checkInputs(name, names)
  const failed = sourceError(name)
  const drawFailed = (cause: unknown) => failed(new DrawFailedError({ cause }))
  const prepare = Effect.gen(function* () {
    const { source, uniformTypes, children, report, bind } = yield* uniformsOf(name, params, linked)
    const apply = yield* Sksl.compileFilter(source, uniformTypes, children).pipe(
      Effect.mapError(shaderFailed(name, report)),
    )
    const drawer: FilterDrawer = {
      reach: filterReach(name, params, reach),
      fill: (canvas, input, layer, placement, images = new Map()) =>
        Effect.gen(function* () {
          yield* check([...images.keys()])
          const program = yield* bind(input)
          const rgba = yield* apply(layer, placement, program, images).pipe(
            Effect.mapError((cause) => (cause._tag === "SourceError" ? cause : drawFailed(cause))),
          )
          canvas.rgba.set(rgba)
        }),
    }
    Sksl.preparedFilters.set(drawer, (value, names) =>
      names === undefined ? bind(value) : Effect.andThen(check(names), bind(value)),
    )
    return drawer
  })
  const definition = {
    name,
    [Sources.FilterTypeId]: Sources.FilterTypeId,
    [Sources.PrepareId]: prepare,
    [Sources.CheckInputs]: check,
    [Sources.ProgramError]: programError(name, linked),
    with: (value: Parameters<typeof call>[0]) => ({ filter: name, ...call(value), [Sources.Owner]: definition }),
  } as const
  return definition
}
