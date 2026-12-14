import * as Context from "effect/Context"
import type * as Moment from "../moment.ts"
import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import * as Function from "effect/Function"
import * as Layer from "effect/Layer"
import type * as Path from "effect/Path"
import type * as Pipeable from "effect/Pipeable"
import type * as PlatformError from "effect/PlatformError"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Types from "effect/Types"
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import type * as Captions from "../captions.ts"
import type * as Cut from "../cut.ts"
import type { FramedLayout } from "./cut.ts"
import * as Internal from "./definition.ts"
import * as Replay from "../speech/replay.ts"
import { FrameRate } from "../time/rate.ts"
import type * as Assets from "../assets/assets.ts"
import * as Scene from "../scene.ts"

// The film as a value, preparing it, and a prepared film: public as part of `Film`, which exports
// all of this module. Renderers can import its types and errors without loading
// the code that records a timeline or draws a shot.

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))

/**
 * A film's size in pixels and its frame rate: what `Film.make` is given, and nothing else, as a
 * film lasts as long as its timeline keeps a shot on screen. A film writes it as plain numbers, its encoded form,
 * `{ width: 1920, height: 1080, fps: 30 }` or `fps: 30000 / 1001`, and it's decoded when the film is
 * prepared: what corte hands back has its `fps` a `Moment.FrameRate`.
 *
 * @category models
 */
export const Format = Schema.Struct({
  ...Scene.Viewport.fields,
  /**
   * Frames a second: a whole number, or NTSC's written as the division, `30000 / 1001`. `29.97`
   * isn't a rate corte keeps exactly and fails with what to write instead.
   */
  fps: FrameRate,
})
export type Format = typeof Format.Type

/**
 * A film's format and how many frames it lasts: what every prepared film has, decoded, and what
 * `Movie.write` is given as plain numbers, its encoded form.
 *
 * @category models
 */
export const Spec = Schema.Struct({ ...Format.fields, durationInFrames: PositiveInt })
export type Spec = typeof Spec.Type

export { FrameIndex } from "../time/frame-index.ts"
import { FrameIndex } from "../time/frame-index.ts"

/**
 * The key that marks a film, for `isFilm`.
 *
 * @category symbols
 */
export const TypeId = Internal.TypeId

/**
 * A film as a value: its format, its props, and how it prepares and draws its frames. `Film.make`
 * makes one from a timeline, and `Film.provide` gives it services, as `Effect.provide` gives an
 * Effect them. `Props` is what its timeline gets, `E` what it fails with and `R` what it needs that
 * nothing has provided yet, in the order Effect's types have them: `Film.Film` alone is a film
 * without props that can't fail and needs nothing, and `Film.Film<unknown, unknown, unknown>` is
 * any film. `HasDefaults` records whether the input type allows an empty object.
 *
 * @category models
 */
export interface Film<
  out Props = NoProps,
  out E = never,
  out R = never,
  out HasDefaults extends boolean = Types.EqualsWith<Props, NoProps, true, boolean>,
>
  extends Pipeable.Pipeable {
  readonly [Internal.TypeId]: {
    readonly _HasDefaults: Types.Covariant<HasDefaults>
    readonly _Props: Types.Covariant<Props>
    readonly _E: Types.Covariant<E>
    readonly _R: Types.Covariant<R>
  }
  /** The props codec. Both the format and the timeline see its decoded value. */
  readonly props: Schema.Codec<Props, unknown>
  /** corte's own. Use `Film.format` to read the format without loading the film's assets. */
  [Internal.FormatId](props: Props): typeof Format.Encoded
  /** corte's own. Both arguments are validated before acquiring the film's services. */
  [Internal.PrepareId](
    props: Props,
    format: Format,
  ): Effect.Effect<Prepared<E>, E | PrepareError, R | PrepareRequirements>
}

/**
 * The platform services `corte` provides a film.
 *
 * @category type-level
 */
export type Provided = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner

/**
 * A film the command can run: one that needs nothing besides what the command provides, as
 * `Film.entry` checks. It's what a film's module exports as default.
 *
 * @category models
 */
export interface Entry<
  out Props = NoProps,
  out E = never,
  out R = Provided,
  out HasDefaults extends boolean = Types.EqualsWith<Props, NoProps, true, boolean>,
> extends Film<Props, E, R, HasDefaults> {
  readonly [Internal.EntryId]: typeof Internal.EntryId
}

/**
 * The props of a film that declares none: an empty object, and nothing else decodes to it.
 *
 * @category models
 */
export const NoProps = Schema.Record(
  Schema.String,
  Schema.Never.annotate({ message: "This film takes no props: give it no --input, or {}" }),
)
export type NoProps = typeof NoProps.Type

/**
 * A film's entry: the film its module exports as default, for the command to run. The type
 * checker checks here that it needs nothing besides what the command provides, `Provided`; what
 * else it needs, it provides itself with `Film.provide`. The command runs only an entry, so the
 * check can't be skipped.
 *
 * ```ts
 * import { Film, Video } from "corte-video"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   view: (h) =>
 *     h.label.geometry({ align: "center" }).style({ fontSize: 96, fill: "#FFFFFF" }).children("corte"),
 * })
 *
 * // What `corte render Film.ts` runs: the module's default export.
 * export default Film.entry(
 *   Film.make({
 *     video: { width: 1920, height: 1080, fps: 30 },
 *     timeline: () => Film.shot(Title, { length: "3 seconds" }),
 *   }),
 * )
 * ```
 *
 * @category constructors
 */
export const entry = <Props, E, R, HasDefaults extends boolean>(
  film: Film<Props, E, R, HasDefaults> & Unprovided<R>,
): Entry<Props, E, R, HasDefaults> =>
  new Internal.EntryImpl({ video: film[Internal.FormatId], props: film.props, prepare: film[Internal.PrepareId] })

/**
 * What `Film.entry` asks of a film besides being one: nothing when it needs only what the command
 * provides; otherwise the services it still needs, named in the type checker's error as what to
 * provide with `Film.provide`.
 *
 * @category type-level
 */
export type Unprovided<R> = [Exclude<R, Provided>] extends [never]
  ? unknown
  : { readonly "Provide these with Film.provide": Exclude<R, Provided> }

/**
 * True for a film from any copy of corte, which `instanceof` can't promise.
 *
 * @category guards
 */
export const isFilm = (value: unknown): value is Film<unknown, unknown, unknown> =>
  Predicate.hasProperty(value, Internal.TypeId) &&
  Predicate.hasProperty(value, Internal.FormatId) &&
  Predicate.hasProperty(value, Internal.PrepareId)

/**
 * True for a film that went through `Film.entry`, which checked that it needs only what the
 * command provides: a module loaded at run time has no types left to check.
 *
 * @category guards
 */
export const isEntry = (value: unknown): value is Entry<unknown, unknown> =>
  isFilm(value) && Predicate.hasProperty(value, Internal.EntryId) && value[Internal.EntryId] === Internal.EntryId

/**
 * Gives a film services, from a Layer, several, or a Context: what it needs that they
 * provide leaves its `R`, and what they need joins it. As with `Effect.provide`, the Layers of a
 * tuple don't feed each other: provide one after another for that. They're built once a
 * preparation, before its assets load, and last as long as it: frames drawn later still use them.
 * A Layer that fails fails the preparation.
 *
 * ```ts
 * import { Film, Video } from "corte-video"
 * import { Context, Effect, Layer, Schema } from "effect"
 *
 * // What the film needs that the command doesn't provide.
 * class Palette extends Context.Service<Palette, { readonly ground: string }>()("Palette") {}
 *
 * const Ground = Video.view({
 *   name: "Ground",
 *   props: Schema.Struct({ ground: Schema.String }),
 *   view: (h) => h.group.style({ fill: h.props.ground }),
 * })
 *
 * // The timeline reads the service once, and the shot draws with what it gave.
 * const film = Film.make({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       const { ground } = yield* Palette
 *       yield* Film.shot(Ground, Effect.as(Effect.sleep("1 second"), { ground }))
 *     }),
 * })
 *
 * // Without the Layer, `Palette` stays in its requirements, and `Film.entry` doesn't compile.
 * export default film.pipe(Film.provide(Layer.succeed(Palette, { ground: "#101018" })), Film.entry)
 * ```
 *
 * @category combinators
 */
export const provide: {
  <const Layers extends [Layer.Any, ...Array<Layer.Any>]>(
    layers: Layers,
  ): <Props, E, R, HasDefaults extends boolean>(
    self: Film<Props, E, R, HasDefaults>,
  ) => Film<
    Props,
    E | Layer.Error<Layers[number]>,
    Layer.Services<Layers[number]> | Exclude<R, Layer.Success<Layers[number]>>,
    HasDefaults
  >
  <ROut, E2, RIn>(
    layer: Layer.Layer<ROut, E2, RIn>,
  ): <Props, E, R, HasDefaults extends boolean>(
    self: Film<Props, E, R, HasDefaults>,
  ) => Film<Props, E | E2, RIn | Exclude<R, ROut>, HasDefaults>
  <R2>(
    context: Context.Context<R2>,
  ): <Props, E, R, HasDefaults extends boolean>(
    self: Film<Props, E, R, HasDefaults>,
  ) => Film<Props, E, Exclude<R, R2>, HasDefaults>
  <Props, E, R, HasDefaults extends boolean, const Layers extends [Layer.Any, ...Array<Layer.Any>]>(
    self: Film<Props, E, R, HasDefaults>,
    layers: Layers,
  ): Film<
    Props,
    E | Layer.Error<Layers[number]>,
    Layer.Services<Layers[number]> | Exclude<R, Layer.Success<Layers[number]>>,
    HasDefaults
  >
  <Props, E, R, HasDefaults extends boolean, ROut, E2, RIn>(
    self: Film<Props, E, R, HasDefaults>,
    layer: Layer.Layer<ROut, E2, RIn>,
  ): Film<Props, E | E2, RIn | Exclude<R, ROut>, HasDefaults>
  <Props, E, R, HasDefaults extends boolean, R2>(
    self: Film<Props, E, R, HasDefaults>,
    context: Context.Context<R2>,
  ): Film<Props, E, Exclude<R, R2>, HasDefaults>
} = Function.dual(
  2,
  <Props, E, R, HasDefaults extends boolean>(
    self: Film<Props, E, R, HasDefaults>,
    source: AnyLayer | readonly [AnyLayer, ...Array<AnyLayer>] | Context.Context<never>,
  ) =>
    provideLayer(
      self,
      Context.isContext(source) ? Layer.succeedContext(source) : isLayers(source) ? Layer.mergeAll(...source) : source,
      !Context.isContext(source) && (isLayers(source) ? source.every(Replay.isCast) : Replay.isCast(source)),
    ),
)

// Every Layer is one of these: a Layer is contravariant in what it provides.
type AnyLayer = Layer.Layer<never, unknown, unknown>
const isLayers = (
  layers: AnyLayer | readonly [AnyLayer, ...Array<AnyLayer>],
): layers is readonly [AnyLayer, ...Array<AnyLayer>] => !Layer.isLayer(layers)

const provideLayer = <Props, E, R, HasDefaults extends boolean, ROut, E2, RIn>(
  self: Film<Props, E, R, HasDefaults>,
  layer: Layer.Layer<ROut, E2, RIn>,
  castOnly: boolean,
): Film<Props, E | E2, RIn | Exclude<R, ROut>, HasDefaults> =>
  new Internal.FilmImpl<Props, E | E2, RIn | Exclude<R, ROut>, HasDefaults>({
    video: self[Internal.FormatId],
    props: self.props,
    // Built in the preparation's scope, not just around `prepare`, so the services outlive it and
    // serve every frame: `Effect.provide` would release them as soon as `prepare` returned.
    prepare: (props, format) =>
      Layer.build(layer).pipe(
        Effect.flatMap((context) => self[Internal.PrepareId](props, format).pipe(Effect.provide(context))),
        Effect.map((prepared) => (castOnly ? prepared : { ...prepared, [Internal.BoundId]: true })),
      ),
  })

/**
 * The error a film fails with.
 *
 * @category type-level
 */
export type Error<F> = F extends Film<infer _Props, infer E, infer _R, boolean> ? E : never
/**
 * What a film needs that nothing has provided yet.
 *
 * @category type-level
 */
export type Services<F> = F extends Film<infer _Props, infer _E, infer R, boolean> ? R : never
/**
 * The props a film's timeline gets.
 *
 * @category type-level
 */
export type Props<F> = F extends Film<infer P, infer _E, infer _R, boolean> ? P : never

// Why a frame can't be had: each reason says what the frame was and what it should have been.

/**
 * A frame number past the film's end.
 *
 * @category errors
 */
export class FrameOutOfRangeError extends Schema.TaggedError<FrameOutOfRangeError>("corte/Film/FrameOutOfRangeError")(
  "FrameOutOfRangeError",
  { frame: Schema.Int, durationInFrames: Schema.Int },
) {
  override get message(): string {
    return `Frame ${this.frame} is outside [0, ${this.durationInFrames})`
  }
}

// Where a shot the film doesn't have is: in nests it lays out, each with shots of its own.
const inNests = (what: string, nests: ReadonlyArray<string> | undefined) =>
  nests === undefined || nests.length === 0
    ? ""
    : `. ${what} is in the nest${nests.length === 1 ? "" : "s"} ${nests.map((nest) => `"${nest}"`).join(", ")}: a nest's shots are its own, so take the nest with Film.nestOf(prepared, "${nests[0]}"), or pass --nest ${nests[0]}`

/**
 * A prepared film has no nest named `nest`. Its `available` names are the keys of `layout.nests`.
 *
 * @category errors
 */
export class UnknownNestError extends Schema.TaggedError<UnknownNestError>("corte/Film/UnknownNestError")(
  "UnknownNestError",
  { nest: Schema.String, available: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `Unknown nest "${this.nest}". ${
      this.available.length === 0
        ? "No nests are available here. Look up a defined nest on the root film, or place one in this cut with Footage.play."
        : `Available: ${this.available.join(", ")}`
    }`
  }
}

const NestFrame = Schema.Struct({ nest: Scene.AssetId, frame: FrameIndex })

/**
 * A frame of a nest shows the same frame again, directly or through other nest frames, so drawing
 * it would never end. `through` lists the frames in the loop in order, starting and ending with
 * the repeated frame. Each frame number is in its own nest's time.
 *
 * @category errors
 */
export class NestInsideItselfError extends Schema.TaggedError<NestInsideItselfError>(
  "corte/Film/NestInsideItselfError",
)("NestInsideItselfError", { through: Schema.TupleWithRest(Schema.Tuple([NestFrame]), [NestFrame, NestFrame]) }) {
  override get message(): string {
    const { nest, frame } = this.through[0]
    const loop = this.through.map(({ nest, frame }) => `${nest}[${frame}]`).join(" → ")
    return `Frame ${frame} of the nest "${nest}" is drawn inside itself, through ${loop}. Change a clip in the loop to show a frame that doesn't lead back to this one`
  }
}

/**
 * A film doesn't have the shot asked for. `asked` says how it was asked: by its key, as `--shot` and
 * a render's `shot` ask, or as a view's shot, keyed `key` when one was given, as `Film.still` asks.
 * `shots` are the shots the film has, each its key and its view's name, and `nests` the nests it
 * lays out that have such a shot.
 *
 * @category errors
 */
export class UnknownShotError extends Schema.TaggedError<UnknownShotError>("corte/Film/UnknownShotError")(
  "UnknownShotError",
  {
    asked: Schema.TaggedUnion({
      Key: { key: Schema.String },
      View: { view: Schema.String, key: Schema.optionalKey(Schema.String) },
    }),
    shots: Schema.Array(Schema.Struct({ key: Schema.String, view: Schema.String })),
    /** The nests the film lays out that have such a shot. */
    nests: Schema.optionalKey(Schema.Array(Schema.String)),
  },
) {
  override get message(): string {
    const listed = this.shots.map((shot) => (shot.key === shot.view ? shot.key : `"${shot.key}" (${shot.view})`))
    const has = this.shots.length === 0 ? "It has no shots" : `Its shots: ${listed.join(", ")}`
    const { asked } = this
    if (asked._tag === "Key") {
      return `The film has no shot "${asked.key}". ${has}${inNests(`The shot "${asked.key}"`, this.nests)}`
    }
    const other = this.shots.find((shot) => shot.key === asked.key)
    if (other !== undefined) return `The shot "${asked.key}" is a shot of ${other.view}, not of ${asked.view}`
    return asked.key === undefined
      ? `The film has no shot of ${asked.view}. ${has}${inNests(`A shot of ${asked.view}`, this.nests)}`
      : `The film has no shot "${asked.key}". ${has}${inNests(`The shot "${asked.key}"`, this.nests)}`
  }
}

/**
 * A frame number outside the shot it's counted in, which counts from the shot's start. When the
 * number, counted from the film's start instead, falls in that same shot, `meant` is the
 * shot's own frame it names there: the frame likely meant.
 *
 * @category errors
 */
export class OutsideShotError extends Schema.TaggedError<OutsideShotError>("corte/Film/OutsideShotError")(
  "OutsideShotError",
  { key: Schema.String, frame: Schema.Int, durationInFrames: Schema.Int, meant: Schema.optionalKey(FrameIndex) },
) {
  override get message(): string {
    const outside = `Frame ${this.frame} is outside the shot "${this.key}" [0, ${this.durationInFrames})`
    return this.meant === undefined
      ? outside
      : `${outside}. A shot's frames count from its start: did you mean its frame ${this.meant}, which is frame ${this.frame} counted from the start of the whole?`
  }
}

/**
 * What was asked of a prepared film isn't there or can't be drawn: a frame number out of range, a
 * shot or a nest it doesn't have, a frame outside the shot it's counted in, or a nest drawn inside
 * itself. `reason` says which.
 *
 * @category errors
 */
export class FrameError extends Schema.TaggedError<FrameError>("corte/Film/FrameError")("FrameError", {
  reason: Schema.Union([
    FrameOutOfRangeError,
    UnknownShotError,
    UnknownNestError,
    NestInsideItselfError,
    OutsideShotError,
  ]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

/**
 * Something in a film, or in its mix, that is likely a mistake, at the frame where it happens:
 * `corte timeline` prints a film's, and `corte listen` its mix's.
 *
 * @category models
 */
export const Warning = Schema.Struct({ frame: FrameIndex, message: Schema.String })
export type Warning = typeof Warning.Type

/**
 * A film ready to render: its format and length, its assets so far, its frames by number, its
 * shots, and its layout, which its sound is mixed from. Only `Film.prepare` makes one, and
 * `Film.nestOf` gives one of its nests as one: it isn't a record to build by hand. `Movie.render`,
 * `Film.still` and the `corte` command take it.
 *
 * @category preparing
 */
export interface Prepared<E> {
  readonly video: Spec
  /** The film's assets so far. Drawing a frame can add fonts, images, videos, sources and filters. */
  readonly assets: Assets.Loaded
  readonly sceneAt: (frame: FrameIndex) => Effect.Effect<Scene.Frame, E | FrameError>
  /** Its shots in order, each where the timeline placed it and on the frames that show it. */
  readonly shots: ReadonlyArray<Cut.Shot>
  /**
   * Its sound, laid out: when each shot, sound and line starts and ends, exact to the flick, the
   * sounds and takes they play, which `Movie` mixes, and the nests available to `Cut.fromLayout`.
   * `layout.nests.keys()` lists the names `Film.nestOf` accepts here. The root lists every
   * definition. A nest lists what it places at any depth, once per name.
   */
  readonly layout: FramedLayout
  /** Its subtitles, from its lines with a caption, timed as they show on screen. */
  readonly captions: ReadonlyArray<Captions.Cue>
  /**
   * What it likely gets wrong, at the frame where it happens: sounds and lines past its end, and a
   * voice that starts a line before its last one ends. `corte timeline` lists them.
   */
  readonly warnings: ReadonlyArray<Warning>
  /**
   * corte's own: what `Film.still` draws one shot with, by its view's name, its key when the film
   * has two shots of the view, and how far into the shot.
   */
  readonly [Internal.StillId]: (
    view: string,
    key: string | undefined,
    at: Moment.PictureSpan,
  ) => Effect.Effect<Scene.Frame, E | FrameError>
  /** corte's own: one shared index of prepared cuts. Only names in this layout's nests are in scope. */
  readonly [Internal.NestsId]: ReadonlyMap<string, Prepared<E>>
}

/**
 * Why a film couldn't be prepared: its props don't decode, a file can't be read, or its assets
 * don't load. A film that can't be laid out, its lines unsaid among them, fails with its own
 * `Film.LayoutError`.
 *
 * @category preparing
 */
export type PrepareError = Schema.SchemaError | PlatformError.PlatformError | Assets.LoadError

const decodeFormat = Schema.decodeUnknownEffect(
  Format.annotate({
    messageUnexpectedKey:
      "A film's video takes its width, height and fps alone: it lasts as long as its timeline keeps a shot on screen",
  }),
  { onExcessProperty: "error" },
)

// Omitting input means decoding {}. A decoding default can make a required field
// optional on the encoded side only. Erased codecs promise no defaults.
type Arguments<Props, HasDefaults extends boolean> = [HasDefaults] extends [true] ? [props?: Props] : [props: Props]

const resolve = <Props, E, R>(film: Film<Props, E, R, boolean>, args: [props?: Props]) =>
  (args.length === 0 || (args[0] === undefined && !Schema.is(film.props)(undefined))
    ? decodeInput(film, undefined)
    : Schema.decodeUnknownEffect(Schema.toType(film.props))(args[0])
  ).pipe(
    Effect.flatMap((decoded) =>
      decodeFormat(film[Internal.FormatId](decoded)).pipe(
        Effect.map((video) => ({ props: decoded, video: Object.freeze(video) })),
      ),
    ),
  )

/**
 * Reads the size and frame rate for these decoded props without running the timeline,
 * loading assets or acquiring the film's services. Omit props when the input accepts `{}`.
 * The duration is known only after `Film.prepare`.
 *
 * @category preparing
 */
export const format = <Props, E, R, HasDefaults extends boolean>(
  film: Film<Props, E, R, HasDefaults>,
  ...args: Arguments<NoInfer<Props>, NoInfer<HasDefaults>>
): Effect.Effect<Format, Schema.SchemaError> => Effect.map(resolve(film, args), ({ video }) => video)

/**
 * Prepares a film with decoded props. Omit them when the input accepts `{}`. Loads its assets
 * and lays its timeline out, which says how long it lasts and what each frame draws. It needs a
 * `Scope`: what the film was provided lasts as long as it. Props from JSON go through
 * `Film.decodeInput` first.
 *
 * Preparation loads the default and fallback faces, then reads files requested by
 * `Assets.info`, `Footage.play`, `Sound.play` or `Sound.loop` between timeline runs.
 * Images, videos and fonts used only in views load on the first frame that needs them. A failure
 * opening such a file reaches `sceneAt` as a `SceneTreeError` with an `AssetError` reason.
 *
 * A timeline loads data explicitly with `yield* Terrain.prepare`. The first frame that uses
 * a shader or 3D source compiles its program or loads its models. A failure there reaches
 * `sceneAt` as a `SceneTreeError` with the original `SourceError` or `AssetError` as its reason.
 *
 * The props are checked against the film's Schema even when they type-check: a
 * `Film<unknown, E, R>`, such as an entry in a list of films, takes any props, and a wrong one
 * fails here with a `SchemaError` instead of reaching its timeline.
 *
 * @category preparing
 */
export const prepare = <Props, E, R, HasDefaults extends boolean>(
  film: Film<Props, E, R, HasDefaults>,
  ...args: Arguments<NoInfer<Props>, NoInfer<HasDefaults>>
): Effect.Effect<Prepared<E>, E | PrepareError, R | PrepareRequirements> =>
  resolve(film, args).pipe(
    Effect.flatMap(({ props, video }) => film[Internal.PrepareId](props, video)),
    Effect.withSpan("Film.prepare"),
  )

/**
 * A film's props from JSON, as `--input` holds them, decoded with the JSON form of its
 * `props` Schema. No input is `{}`; a key the Schema doesn't name is an error, not a typo to ignore.
 *
 * @category preparing
 */
export const decodeInput = <Props, E, R>(
  film: Film<Props, E, R, boolean>,
  input: unknown,
): Effect.Effect<Props, Schema.SchemaError> =>
  Schema.decodeUnknownEffect(Schema.toCodecJson(film.props))(input === undefined ? {} : input, {
    onExcessProperty: "error",
  })

/**
 * What preparing a film needs besides what the film does: the platform, to load its
 * assets and run FFmpeg, and a scope for them to last.
 *
 * @category preparing
 */
export type PrepareRequirements = Assets.LoadRequirements | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
