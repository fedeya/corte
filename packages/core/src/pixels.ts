import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"
import type * as Scope from "effect/Scope"
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Css from "./internal/color.ts"
import { GpuError } from "./internal/gpu.ts"
import * as Sksl from "./internal/sksl.ts"
import * as SourceThreads from "./internal/source-threads.ts"
import * as Sources from "./internal/sources.ts"
import { SpaceError } from "./internal/space-errors.ts"
import type * as Scene from "./scene.ts"

export {
  GpuCallError,
  Gpu,
  GpuError,
  GpuLoadError,
  GpuNotInstalledError,
  GpuOperation,
  GpuOutdatedError,
  type SolidText,
  type MeshSurface as GpuMeshSurface,
  type Stage as GpuStage,
  type WorldFrame,
} from "./internal/gpu.ts"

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
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

// Why a source drew nothing: each reason says what was wrong with it, and `SourceError` names it.

/**
 * The params a frame gave don't decode with the source's Schema.
 *
 * @category errors
 */
export class InvalidParamsError extends Schema.TaggedError<InvalidParamsError>("corte/Pixels/InvalidParamsError")(
  "InvalidParamsError",
  { issue: Schema.String },
) {
  override get message(): string {
    return `Its params don't fit: ${this.issue}`
  }
}

/**
 * What its `Pixels.load` returned doesn't decode with the Schema given with it: return the data in
 * the form that Schema encodes to.
 *
 * @category errors
 */
export class InvalidDataError extends Schema.TaggedError<InvalidDataError>("corte/Pixels/InvalidDataError")(
  "InvalidDataError",
  { issue: Schema.String },
) {
  override get message(): string {
    return `What it loaded doesn't decode with its data Schema: ${this.issue}`
  }
}

/**
 * Its drawing failed or its native renderer could not be opened.
 *
 * @category errors
 */
export class DrawFailedError extends Schema.TaggedError<DrawFailedError>("corte/Pixels/DrawFailedError")(
  "DrawFailedError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return Predicate.isError(this.cause) ? this.cause.message : String(this.cause)
  }
}

/**
 * Skia rejected the shader program, its declared inputs or its uniform bindings during preparation.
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
 * A mesh or a texture a 3D source reads, by its key, failed to load.
 *
 * @category errors
 */
export class PartUnreadableError extends Schema.TaggedError<PartUnreadableError>("corte/Pixels/PartUnreadableError")(
  "PartUnreadableError",
  { part: Schema.String, cause: SpaceError },
) {
  override get message(): string {
    return `Cannot load "${this.part}": ${this.cause.message}`
  }
}

/**
 * A 3D frame names a mesh, texture, normal map, animation clip, surface or panorama that the source
 * doesn't hold, or asks of it what it can't do. `at` is where in the world, as
 * `things[2].texture`, `sky.panorama` or `exposures[1].things[2].texture` for a shutter sample.
 * `field` is the field there, `named` the name it gives, and `issue` says what's wrong.
 *
 * @category errors
 */
export class InvalidPartError extends Schema.TaggedError<InvalidPartError>("corte/Pixels/InvalidPartError")(
  "InvalidPartError",
  {
    at: Schema.String,
    field: Schema.Literals(["mesh", "texture", "normalMap", "animation", "materials", "panorama"]),
    named: Schema.String,
    issue: Schema.String,
  },
) {
  override get message(): string {
    return `${this.at}: ${this.issue}`
  }
}

/**
 * The GPU it draws on failed.
 *
 * @category errors
 */
export class GpuFailedError extends Schema.TaggedError<GpuFailedError>("corte/Pixels/GpuFailedError")(
  "GpuFailedError",
  { cause: GpuError },
) {
  override get message(): string {
    return this.cause.message
  }
}

/**
 * A shader's param or input has an invalid SkSL name.
 *
 * @category errors
 */
export class InvalidShaderNameError extends Schema.TaggedError<InvalidShaderNameError>(
  "corte/Pixels/InvalidShaderNameError",
)("InvalidShaderNameError", { of: Schema.Literals(["param", "input"]), issue: Schema.String }) {
  override get message(): string {
    return `${this.of === "param" ? "A param's" : "An input's"} name: ${this.issue}`
  }
}

/**
 * A shader's param isn't a number, a color, or a vector of two to four numbers.
 *
 * @category errors
 */
export class UnsupportedParamError extends Schema.TaggedError<UnsupportedParamError>(
  "corte/Pixels/UnsupportedParamError",
)("UnsupportedParamError", { param: Schema.String }) {
  override get message(): string {
    return `Its param "${this.param}" isn't a number, a color, or a vector of two to four numbers`
  }
}

/**
 * A frame gave a shader an input it doesn't take.
 *
 * @category errors
 */
export class UnknownInputError extends Schema.TaggedError<UnknownInputError>("corte/Pixels/UnknownInputError")(
  "UnknownInputError",
  { input: Schema.String, inputs: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `It has no input named "${this.input}"; ${this.inputs.length === 0 ? "it takes none" : `it takes ${this.inputs.join(", ")}`}`
  }
}

/**
 * A shader reads an input the frame doesn't give it.
 *
 * @category errors
 */
export class MissingInputError extends Schema.TaggedError<MissingInputError>("corte/Pixels/MissingInputError")(
  "MissingInputError",
  { input: Schema.String },
) {
  override get message(): string {
    return `It reads an input named "${this.input}", and the frame gives it none`
  }
}

/**
 * A source or a filter drew nothing. `source` names it, `layer` the layer it filtered, and `reason`
 * says why.
 *
 * @category errors
 */
export class SourceError extends Schema.TaggedError<SourceError>("corte/Pixels/SourceError")("SourceError", {
  source: Schema.String,
  /** Where the layer is, when it drew as one of a layer's filters: as `corte frame --json` names nodes. */
  layer: Schema.optional(Schema.String),
  reason: Schema.Union([
    InvalidParamsError,
    InvalidDataError,
    DrawFailedError,
    ShaderCompileError,
    PartUnreadableError,
    InvalidPartError,
    GpuFailedError,
    InvalidShaderNameError,
    UnsupportedParamError,
    UnknownInputError,
    MissingInputError,
  ]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.layer === undefined
      ? `The source "${this.source}": ${this.reason.message}`
      : `The filter "${this.source}" on the layer at ${this.layer}: ${this.reason.message}`
  }
}

const sourceError =
  (source: string) =>
  (reason: SourceError["reason"]): SourceError =>
    new SourceError({ source, reason })

const shaderFailed = (name: string) => (cause: unknown) =>
  sourceError(name)(
    Schema.is(Sksl.CompileError)(cause)
      ? new ShaderCompileError({ shader: name, report: cause.report, cause: cause.cause })
      : new DrawFailedError({ cause }),
  )

/**
 * What a frame gives a source to draw with besides its params: its inputs, drawn to pixels, by
 * name.
 *
 * @category sources
 */
export type Inputs = ReadonlyMap<string, Canvas>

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
  ) => Effect.Effect<void, SourceError>
  readonly reach: (params: unknown) => Effect.Effect<number, SourceError>
}

/**
 * A source of pixels. Declare it in the composition's `assets.sources`, and show it with
 * `h.pixels.source(Rings.with(params)).geometry({ width: "fill", height: "fill" })`. `R` is what it needs to
 * get ready beyond the platform and its preparation's `Scope`, such as `Gpu` for 3D or
 * a service of the film's own its `load` reads; a composition that declares it needs it too, for
 * `Composition.provide`. `E` is what its own `load` fails with, besides `SourceError`; loading
 * the composition's assets fails with it, unchanged.
 *
 * @category sources
 */
export interface Source<P, R = never, E = never> {
  readonly name: string
  /** This source drawing `params`, as a `pixels` node holds it: its name, and the params as data. */
  readonly with: (params: P) => Scene.PixelsSource
  /** corte's own: how it gets ready, once a preparation, when the composition's assets load. */
  readonly [Sources.PrepareId]: Effect.Effect<Drawer, SourceError | E, Platform | Scope.Scope | R>
}

/**
 * What marks a `Pixels.filter`, which a composition's `assets.sources` holds beside its sources.
 *
 * @category symbols
 */
export const FilterTypeId = "~corte/Pixels/Filter" as const

/**
 * A filter of a layer's pixels, the film's own. Declare it in the composition's `assets.sources`,
 * beside its sources, and run it over a layer with
 * `h.layer.style({ filters: [Rings.with(params)] })`. `R` and `E` are what its `load` needs and
 * fails with, as a source's are.
 *
 * @category filters
 */
export interface Filter<P, R = never, E = never> {
  readonly [FilterTypeId]: typeof FilterTypeId
  readonly name: string
  /** This filter with `params`, as a layer's `filters` hold it: its name, and the params as data. */
  readonly with: (params: P) => Scene.Filter
  /** corte's own: how it gets ready, once a preparation, as a source does. */
  readonly [Sources.PrepareId]: Effect.Effect<FilterDrawer, SourceError | E, Platform | Scope.Scope | R>
}

/**
 * Any source or filter, whatever it draws and needs, for a type parameter's constraint. A list of
 * them is left to be inferred: one annotated `ReadonlyArray<Pixels.Any>` forgets what they need,
 * and the composition then needs `unknown`, which nothing provides. Its params are `never`, as a
 * `with` takes its own params and any source is one whose params can't be named.
 *
 * @category sources
 */
export type Any = Source<never, unknown, unknown> | Filter<never, unknown, unknown>

/**
 * What a source needs to get ready beyond the platform and its `Scope`, as `Effect.Services` reads
 * an Effect's: `Pixels.Services<typeof Hero>`. Of a union of sources, what any of them needs.
 *
 * @category type-level
 */
export type Services<S extends Any> =
  S extends Source<never, infer R, infer _E> ? R : S extends Filter<never, infer R, infer _E> ? R : never

/**
 * What getting a source ready fails with of its own, its `E`, besides the `SourceError` any source
 * may fail with. Of a union of sources, what any of them fails with.
 *
 * @category type-level
 */
export type Error<S extends Any> =
  S extends Source<never, infer _R, infer E> ? E : S extends Filter<never, infer _R, infer E> ? E : never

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
export type Draw<P, D = undefined> = (canvas: Canvas, params: P, inputs: Inputs, data: D) => void

const toJson = Schema.decodeUnknownSync(Schema.Json)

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
 * the film's own, gets it with `load`, a `Pixels.load`, once a preparation; `draw` is then given
 * what it loaded, last. A service it reads the composition then needs, for `Composition.provide`.
 *
 * When a source takes a while to draw, `corte render` draws it on threads of its own, as many as
 * the frames it draws at once. Each thread loads the film's module again, finds the source among
 * the composition's `assets.sources`, and is sent what it loaded once: `load` runs only on the
 * render's own thread, and the film's services are never built again. `corte render --json` counts
 * the frames each source drew on threads, in `sourcesOnThreads`, and names one a thread couldn't
 * draw, in `sourcesOnMainThread`, with its reason.
 *
 * ```ts
 * import { Composition, Film, Pixels, Video } from "corte-video"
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
 *       .source(Rings.with({ phase: h.reads.time.frame / 4 }))
 *       .geometry({ width: "fill", height: "fill" }),
 * })
 *
 * export default Composition.entry(
 *   Film.composition({
 *     video: { width: 1920, height: 1080, fps: 30 },
 *     assets: { sources: [Rings] },
 *     timeline: () => Film.shot(Ripples, Effect.void, { length: "4 seconds" }),
 *   }),
 * )
 * ```
 *
 * A source that needs a service of the film's own reads it in `load`, and the composition needs it
 * until `Composition.provide` gives it:
 *
 * ```ts
 * import { Composition, Film, Pixels, Video } from "corte-video"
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
 * const Flag = Video.view({
 *   name: "Flag",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     h.pixels
 *       .source(Bands.with({ shift: Math.floor(h.reads.time.frame / 15) }))
 *       .geometry({ width: "fill", height: "fill" }),
 * })
 *
 * export default Film.composition({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   assets: { sources: [Bands] },
 *   timeline: () => Film.shot(Flag, Effect.void, { length: "4 seconds" }),
 * }).pipe(
 *   Composition.provide(
 *     Layer.succeed(Palette, [
 *       [255, 100, 67],
 *       [220, 255, 71],
 *       [91, 61, 213],
 *     ]),
 *   ),
 *   Composition.entry,
 * )
 * ```
 *
 * @category sources
 */
export function source<S extends Schema.Codec<unknown, unknown>, D, E = never, R = never>(
  name: string,
  options: { readonly params: S; readonly load: Load<D, E, R>; readonly draw: Draw<S["Type"], D> },
): Source<S["~type.make.in"], Exclude<R, Platform | Scope.Scope>, E>
/**
 * A source that loads nothing: `draw` alone, a function of the canvas, its params and its inputs.
 *
 * @category sources
 */
export function source<S extends Schema.Codec<unknown, unknown>>(
  name: string,
  options: { readonly params: S; readonly draw: Draw<S["Type"]> },
): Source<S["~type.make.in"]>
// The platform and the Scope are what `Source` always has, so the signature above leaves them out
// of `R`; here `R` keeps them, which TypeScript can't take out of a type parameter itself.
export function source<S extends Schema.Codec<unknown, unknown>, D, E, R>(
  name: string,
  options: { readonly params: S } & (
    | { readonly draw: Draw<S["Type"]> }
    | { readonly load: Load<D, E, R>; readonly draw: Draw<S["Type"], D> }
  ),
): Source<S["~type.make.in"], R, E> {
  const { params } = options
  const encode = Schema.encodeSync(params)
  const decode = Schema.decodeUnknownEffect(params)
  const failed = sourceError(name)
  // What fills a canvas from params as a frame holds them, with the data given.
  const filling =
    <X>(draw: Draw<S["Type"], X>) =>
    (data: X): Drawer["fill"] =>
    (canvas, input, inputs = new Map()) =>
      decode(input).pipe(
        Effect.mapError(({ message }) => failed(new InvalidParamsError({ issue: message }))),
        Effect.flatMap((value) =>
          Effect.try({
            try: () => draw(canvas, value, inputs, data),
            catch: (cause) => failed(new DrawFailedError({ cause })),
          }),
        ),
      )
  const loaded: Loaded<Drawer["fill"], E, R> =
    "load" in options
      ? loading(name, options.load, filling(options.draw))
      : loadingNothing(filling(options.draw)(undefined))
  const made: Source<S["~type.make.in"], R, E> = {
    name,
    with: (value) => ({ source: name, params: toJson(encode(params.make(value, unchecked), unchecked)) }),
    // Drawn by a function of the film's own, with data a thread is sent, so a render's threads can
    // draw it too.
    [Sources.PrepareId]: Effect.map(loaded.prepare, ({ bound, sent }) =>
      SourceThreads.movableDrawer<Drawer>({ fill: bound }, sent),
    ),
  }
  return SourceThreads.drawnByFunction(made, { kind: "source", loads: "load" in options, bind: loaded.bind })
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
 * loading the composition's assets fails with unchanged; a service it reads the composition then
 * needs, for `Composition.provide`. It runs before the composition's assets are loaded, so it can't
 * read `Assets.Assets`: read a file from a path of its own, `new URL("./x", import.meta.url)`. Data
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
  readonly params: S
  readonly reach?: ((params: S["Type"]) => number) | undefined
}

type SkslParams = Schema.Codec<Readonly<Record<string, number>>, Schema.JsonObject> & {
  readonly fields: Schema.Struct.Fields & Readonly<Record<symbol, never> & { layer?: never; layerSize?: never }>
}

/**
 * A filter named `name`, whose params `params` decodes, that draws a layer's pixels anew: a layer
 * runs it with `h.layer.style({ filters: [Rings.with(params)] })`, after the filters before it and
 * before the next. It's declared in `assets.sources` and drawn as a source is: `draw` a pure
 * function of the pixels and the params, given what a `Pixels.load` loaded first, last, when it
 * needs something. It moves to the render's threads when it takes a while, as a source does.
 *
 * A filter that reads pixels around the one it writes says how far, in the layer's units, with
 * `reach`: the layer is drawn that much past what the frame shows, so what it reads at the frame's
 * edge is the layer and not the edge. The reaches of a layer's filters add up.
 *
 * An `sksl` filter declares `uniform shader layer;` for the previous filter's image, or the
 * layer itself if this is the first. Each field of its params struct is a `uniform float` with
 * the same name. An optional number left out is zero. The shader's `half4 main(float2 p)`
 * receives the layer's local coordinates, in the same units as `reach`. Declare
 * `uniform float2 layerSize;` to read the layer's layout width and height in those units.
 * Sample with `layer.eval(p)` and return premultiplied RGBA. Time can be passed as any other param.
 * Corte supplies `layer` and `layerSize`, so those names are reserved. A compiler error fails
 * asset preparation with the filter's name and the compiler's report.
 *
 * ```ts
 * import { Pixels } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Ripple = Pixels.filter("Ripple", {
 *   params: Schema.Struct({ amount: Schema.Finite, phase: Schema.Finite }),
 *   reach: ({ amount }) => Math.abs(amount),
 *   sksl: `
 *     uniform shader layer;
 *     uniform float amount;
 *     uniform float phase;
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
 * import { Composition, Film, Pixels, Video } from "corte-video"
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
 *       .style({ fill: "#E8E2D0", translate: { x: h.reads.time.frame * 8 - 480, y: 0 }, filters: [Rings.with({ spacing: 40 })] })
 *       .children(h.label.geometry({ align: "center" }).style({ fontSize: 80, fill: "#202020" }).children("card")),
 * })
 *
 * export default Composition.entry(
 *   Film.composition({
 *     video: { width: 1920, height: 1080, fps: 30 },
 *     assets: { sources: [Rings] },
 *     timeline: () => Film.shot(Card, Effect.void, { length: "4 seconds" }),
 *   }),
 * )
 * ```
 *
 * @category filters
 */
export function filter<S extends SkslParams>(
  name: string,
  options: FilterParams<S> & { readonly sksl: string },
): Filter<S["~type.make.in"]>
/**
 * A filter that loads data first, once a preparation, with `load`, described by the Schema `data`,
 * and draws with it.
 *
 * @category filters
 */
export function filter<S extends Schema.Codec<unknown, unknown>, D, E = never, R = never>(
  name: string,
  options: FilterParams<S> & { readonly load: Load<D, E, R>; readonly draw: FilterDraw<S["Type"], D> },
): Filter<S["~type.make.in"], Exclude<R, Platform | Scope.Scope>, E>
/**
 * A filter drawn by `draw`, a function of the layer's pixels and its params.
 *
 * @category filters
 */
export function filter<S extends Schema.Codec<unknown, unknown>>(
  name: string,
  options: FilterParams<S> & { readonly draw: FilterDraw<S["Type"]> },
): Filter<S["~type.make.in"]>
// As `source`'s: `R` keeps the platform and the Scope here.
export function filter<S extends Schema.Codec<unknown, unknown>, D, E, R>(
  name: string,
  options: FilterParams<S> &
    (
      | { readonly sksl: string; readonly params: SkslParams }
      | { readonly draw: FilterDraw<S["Type"]> }
      | { readonly load: Load<D, E, R>; readonly draw: FilterDraw<S["Type"], D> }
    ),
): Filter<S["~type.make.in"], R, E> {
  const params: S = options.params
  const encode = Schema.encodeSync(params)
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
  const reach: FilterParams<S>["reach"] = options.reach
  const reachOf: FilterDrawer["reach"] =
    reach === undefined
      ? () => Effect.succeed(0)
      : (input) =>
          decoded(input).pipe(
            Effect.flatMap((value) =>
              Effect.try({
                try: () => lengthOf(reach(value)),
                catch: (cause) => failed(new DrawFailedError({ cause })),
              }),
            ),
          )
  const drawFailed = (cause: unknown) => failed(new DrawFailedError({ cause }))
  const with_: Filter<S["~type.make.in"], R, E>["with"] = (value) => ({
    filter: name,
    params: toJson(encode(params.make(value, unchecked), unchecked)),
  })
  if (!("sksl" in options)) {
    // As a source's: drawn by a function of the film's own, with data a thread is sent, so a
    // render's threads can draw it too.
    const loaded: Loaded<FilterDrawer["fill"], E, R> =
      "load" in options
        ? loading(name, options.load, filling(options.draw))
        : loadingNothing(filling(options.draw)(undefined))
    const made: Filter<S["~type.make.in"], R, E> = {
      [FilterTypeId]: FilterTypeId,
      name,
      with: with_,
      [Sources.PrepareId]: Effect.map(loaded.prepare, ({ bound, sent }) =>
        SourceThreads.movableDrawer<FilterDrawer>({ fill: bound, reach: reachOf }, sent),
      ),
    }
    return SourceThreads.drawnByFunction(made, { kind: "filter", loads: "load" in options, bind: loaded.bind })
  }
  const shaded = options
  const decodeShaded = Schema.decodeUnknownEffect(shaded.params)
  return {
    [FilterTypeId]: FilterTypeId,
    name,
    with: with_,
    [Sources.PrepareId]: Effect.gen(function* () {
      const source = shaded.sksl
      const names = Object.keys(shaded.params.fields)
      const apply = yield* Sksl.compileFilter(source, names).pipe(Effect.mapError(shaderFailed(name)))
      const bind = (input: unknown) =>
        decodeShaded(input).pipe(
          Effect.mapError(({ message }) => failed(new InvalidParamsError({ issue: message }))),
          Effect.flatMap((value) =>
            Sksl.uniforms(value).pipe(
              Effect.mapError(({ message }) => failed(new InvalidParamsError({ issue: message }))),
            ),
          ),
          Effect.map((values) => ({
            name,
            source,
            uniforms: Object.fromEntries(names.map((key) => [key, [values[key] ?? 0]])),
          })),
        )
      const compiled: FilterDrawer = {
        reach: reachOf,
        fill: (canvas, input, layer, placement) =>
          bind(input).pipe(
            Effect.flatMap((filter) => apply(layer, placement, filter).pipe(Effect.mapError(drawFailed))),
            Effect.tap((pixels) => Effect.sync(() => canvas.rgba.set(pixels))),
            Effect.asVoid,
          ),
      }
      Sksl.preparedFilters.set(compiled, bind)
      return compiled
    }),
  }
}

/**
 * Whether a declared source of pixels is a filter, made with `Pixels.filter`.
 *
 * @category guards
 */
export const isFilter = (u: unknown): u is Filter<never, unknown, unknown> => Predicate.hasProperty(u, FilterTypeId)

/** The values a shader's params hold: a number, a color or a vector of two to four numbers.
 *
 * @category sources
 */
export type Uniform =
  | number
  | string
  | readonly [number, number]
  | readonly [number, number, number]
  | readonly [number, number, number, number]

const components = (ast: SchemaAST.AST): number | undefined => {
  const type = SchemaAST.toType(ast)
  if (type._tag === "Number") return 1
  if (type._tag === "String") return 3
  if (type._tag === "Literal") {
    if (typeof type.literal === "number") return 1
    if (typeof type.literal === "string") return 3
    return undefined
  }
  if (type._tag === "Union") {
    const widths = new Set(type.types.map(components))
    return widths.size === 1 ? widths.values().next().value : undefined
  }
  if (type._tag !== "Arrays" || type.rest.length > 0) return undefined
  if (!type.elements.every((element) => components(element) === 1)) return undefined
  const length = type.elements.length
  return length >= 2 && length <= 4 ? length : undefined
}

const Name = Schema.String.check(
  Schema.makeFilter((name: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || "Expected a SkSL identifier"),
)
const decodeNames = Schema.decodeUnknownEffect(Schema.Array(Name))

/**
 * A source of pixels from a SkSL shader, placed with `h.pixels.source(...)`. For an effect
 * applied to the contents of a layer, use `Pixels.filter`.
 *
 * Define `half4 main(float2 p)`, where `p` runs from the top left across the source's raster
 * pixels. Declare `uniform float2 canvasSize;` if you need the source's raster size. Each named
 * input is a `uniform shader` sampled with `input.eval(p)` in that input's pixels, clamped at
 * its edges. Declare a `uniform float2` with the input name followed by `Size` to read its size.
 * The shader returns premultiplied RGBA.
 *
 * Each param field is a uniform of the same name. Numbers use `float`, vectors use `float2`,
 * `float3` or `float4`, and opaque CSS colors use `float3` of RGB from 0 to 1. Optional fields default
 * to zero. Compilation fails during asset preparation with the compiler's report.
 *
 * ```ts
 * import { Pixels, Scene, Video } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Tint = Pixels.shader("Tint", {
 *   params: Schema.Struct({ tint: Scene.Color, amount: Schema.Finite }),
 *   inputs: ["picture"],
 *   sksl: `
 *     uniform shader picture;
 *     uniform float2 pictureSize;
 *     uniform float2 canvasSize;
 *     uniform float3 tint;
 *     uniform float amount;
 *     half4 main(float2 p) {
 *       half4 seen = picture.eval(p * pictureSize / canvasSize);
 *       return half4(seen.rgb * half3(mix(float3(1), tint, amount)), seen.a);
 *     }
 *   `,
 * })
 *
 * export const Tinted = Video.view({
 *   name: "Tinted",
 *   view: (h) =>
 *     h.pixels
 *       .source(Tint.with({ tint: "#FF00AA", amount: 0.5 }))
 *       .geometry({ width: "fill", height: "fill" })
 *       .children(
 *         h.texture.name("picture").geometry({ width: 1920, height: 1080 })
 *           .children(h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#F0E7D5" })),
 *       ),
 * })
 * ```
 *
 * @category sources
 */
export const shader = <
  S extends Schema.Codec<Readonly<Record<string, Uniform>>, Schema.JsonObject> & {
    readonly fields: Schema.Struct.Fields & Readonly<Record<symbol, never>>
  },
>(
  name: string,
  options: { readonly params: S; readonly inputs?: ReadonlyArray<string>; readonly sksl: string },
): Source<S["~type.make.in"]> => {
  const { params, inputs = [], sksl } = options
  const encode = Schema.encodeSync(params)
  const decode = Schema.decodeUnknownEffect(params)
  const failed = sourceError(name)
  const drawFailed = (cause: unknown) => failed(new DrawFailedError({ cause }))
  return {
    name,
    with: (value) => ({ source: name, params: toJson(encode(params.make(value, unchecked), unchecked)) }),
    [Sources.PrepareId]: Effect.gen(function* () {
      yield* decodeNames(Object.keys(params.fields)).pipe(
        Effect.mapError(({ message }) => failed(new InvalidShaderNameError({ of: "param", issue: message }))),
      )
      yield* decodeNames(inputs).pipe(
        Effect.mapError(({ message }) => failed(new InvalidShaderNameError({ of: "input", issue: message }))),
      )
      if (new Set(inputs).size !== inputs.length) {
        return yield* failed(new InvalidShaderNameError({ of: "input", issue: "List each input name once" }))
      }
      const sizes: Array<readonly [string, number]> = []
      for (const [key, field] of Object.entries(params.fields)) {
        const count = components(field.ast)
        if (count === undefined) return yield* failed(new UnsupportedParamError({ param: key }))
        sizes.push([key, count])
      }
      const draw = yield* Sksl.compileSource(sksl, Object.fromEntries(sizes), inputs).pipe(
        Effect.mapError(shaderFailed(name)),
      )
      const bind = Effect.fnUntraced(function* (input: unknown, names: ReadonlyArray<string>) {
        const values = yield* decode(input).pipe(
          Effect.mapError(({ message }) => failed(new InvalidParamsError({ issue: message }))),
        )
        const extra = names.find((key) => !inputs.includes(key))
        if (extra !== undefined) return yield* failed(new UnknownInputError({ input: extra, inputs }))
        const missing = inputs.find((key) => !names.includes(key))
        if (missing !== undefined) return yield* failed(new MissingInputError({ input: missing }))
        const floats: Array<readonly [string, ReadonlyArray<number>]> = []
        for (const [key, length] of sizes) {
          const value = values[key]
          if (typeof value === "string") {
            const color = Css.parse(value)
            if (color === undefined) {
              return yield* failed(new InvalidParamsError({ issue: `"${key}" must be an opaque CSS color` }))
            }
            floats.push([key, Css.channels(color)])
          } else {
            floats.push([
              key,
              value === undefined ? Array.from({ length }, () => 0) : typeof value === "number" ? [value] : value,
            ])
          }
        }
        const uniforms = yield* Sksl.values(Object.fromEntries(floats)).pipe(
          Effect.mapError(({ message }) => failed(new InvalidParamsError({ issue: message }))),
        )
        return { name, source: sksl, uniforms }
      })
      const drawer: Drawer = {
        fill: (canvas, input, images = new Map()) =>
          Effect.gen(function* () {
            const program = yield* bind(input, [...images.keys()])
            const rgba = yield* draw(canvas, program, images).pipe(Effect.mapError(drawFailed))
            canvas.rgba.set(rgba)
          }),
      }
      Sksl.preparedSources.set(drawer, bind)
      return drawer
    }),
  }
}
