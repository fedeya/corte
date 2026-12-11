import * as Context from "effect/Context"
import type * as Duration from "effect/Duration"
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
import type * as Captions from "./captions.ts"
import type * as Film from "./film.ts"
import * as Internal from "./internal/composition.ts"
import * as DeclaredSources from "./internal/declared-sources.ts"
import * as Decoded from "./internal/decoded.ts"
import * as Measure from "./internal/measure.ts"
import type { Gpu } from "./internal/gpu.ts"
import type * as Pixels from "./pixels.ts"
import { FrameRate } from "./internal/rate.ts"
import * as Assets from "./render/assets.ts"
import * as Scene from "./scene.ts"
import type * as Speech from "./speech/speech.ts"

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))

/**
 * A film's size in pixels and its frame rate: what a film whose length comes from its timeline,
 * `Film.composition`, is given. A film writes it as plain numbers, its encoded form,
 * `{ width: 1920, height: 1080, fps: 30 }` or `fps: 30000 / 1001`, and it's decoded when the film is
 * prepared: what corte hands back has its `fps` a `Moment.FrameRate`.
 *
 * @category models
 */
export const Format = Schema.Struct({ ...Scene.Viewport.fields, fps: FrameRate })
export type Format = typeof Format.Type

/**
 * A composition's format and how many frames it lasts: what `Composition.make` is given, as plain
 * numbers, its encoded form, and what every prepared composition has, decoded.
 *
 * @category models
 */
export const Spec = Schema.Struct({ ...Format.fields, durationInFrames: PositiveInt })
export type Spec = typeof Spec.Type

export { FrameIndex } from "./internal/frame.ts"
import { FrameIndex } from "./internal/frame.ts"

/**
 * How a scene transitions in over the end of the one before it, in frames, as a film's shot
 * transitions by its `Transition`: its name (such as `"fade"`, `"iris"`, or a transition made
 * with `Transition.make`), where the blend starts, and how many frames it lasts.
 *
 * @category models
 */
export const SceneTransition = Schema.Struct({
  name: Schema.NonEmptyString,
  /** The first frame that blends: a film's transition is centred on the cut, so it starts before the scene does. */
  startFrame: FrameIndex,
  durationInFrames: PositiveInt,
})
export type SceneTransition = typeof SceneTransition.Type

const sceneFields = { name: Schema.NonEmptyString, startFrame: FrameIndex, durationInFrames: PositiveInt }

/**
 * A named scene of a composition: where it starts, how long it lasts, and, in a film, how it enters.
 * A film's scenes are its shots; `--scene` renders one alone.
 *
 * @category models
 */
export const SceneSpan = Schema.Struct({
  ...sceneFields,
  /**
   * How it enters, and the frames it blends with the scene before: `durationInFrames` of them from
   * the transition's own `startFrame`, centred on the scene's, its cut.
   */
  transition: Schema.optionalKey(SceneTransition),
})
export type SceneSpan = typeof SceneSpan.Type

/**
 * How a composition draws: the scene frame at each frame number.
 *
 * @category models
 */
export type SceneAt<E> = (frame: FrameIndex) => Effect.Effect<Scene.Frame, E>

/**
 * What a composition is made from. `prepare` gets its props, and may use the composition's assets
 * (`Assets.Assets`) and anything else it requires: that goes in `R`, for `Composition.provide` or
 * the command to provide.
 *
 * @category models
 */
export interface Definition<Props, E, P, R, Sources extends Pixels.Any> {
  /** Its format and length, as numbers: `{ width: 1920, height: 1080, fps: 30, durationInFrames: 90 }`. */
  readonly video: typeof Spec.Encoded
  /**
   * The props `prepare` gets. `--input` holds them as JSON, decoded with this Schema's JSON form,
   * so a `Schema.Date` takes an ISO string. No input decodes `{}`: give a prop a default with
   * `Schema.withDecodingDefaultKey`.
   */
  readonly props?: Schema.Codec<Props, unknown> | undefined
  /**
   * What it draws with: fonts, images, videos and sources. Left out, it declares none. A source
   * whose own `prepare` fails puts its errors in `E`.
   */
  readonly assets?:
    | (Omit<Assets.Options<Sources>, "sounds"> & {
        /** A composition drawn frame by frame is silent: a film plays sound files, `Sound.play` in `Film.composition`. */
        readonly sounds?: "A composition drawn frame by frame is silent: play sounds in Film.composition" | undefined
      })
    | undefined
  /** Its scenes by name, for `--scene` to render one alone: whole frames, checked when it's prepared. */
  readonly scenes?: ReadonlyArray<
    Omit<typeof SceneSpan.Encoded, "transition"> & {
      /** Only a film's shots enter with a transition: its own, `Film.shot`'s `transition`. */
      readonly transition?: never
    }
  >
  /** Runs once per preparation, and returns what draws each frame; it captures what frames need. */
  readonly prepare: (props: Props) => Effect.Effect<SceneAt<E>, P, R>
}

/**
 * The key that marks a composition, for `isComposition`.
 *
 * @category symbols
 */
export const TypeId = Internal.TypeId

/**
 * A film: its format, its props, and how it prepares and draws its frames. `E` is what it fails
 * with, `R` what it needs that nothing has provided yet. It's a value: `Composition.provide` gives
 * it services, as `Effect.provide` gives an Effect them.
 *
 * @category models
 */
export interface Composition<out E = unknown, out R = never, out Props = unknown> extends Pipeable.Pipeable {
  readonly [Internal.TypeId]: {
    readonly _E: Types.Covariant<E>
    readonly _R: Types.Covariant<R>
    readonly _Props: Types.Covariant<Props>
  }
  /**
   * Its size and frame rate, as it was written. How long it lasts is known once it's prepared, and
   * its rate decoded: `Prepared.video`.
   */
  readonly video: typeof Format.Encoded
  /** The Schema of its props, which `Composition.decodeInput` decodes `--input` with. */
  readonly props: Schema.Codec<Props, unknown>
  /** corte's own: what `Composition.prepare` runs, with the props decoded. */
  [Internal.PrepareId](props: Props): Effect.Effect<Prepared<E>, E | PrepareError, R | PrepareRequirements>
  /** corte's own: how a render's thread prepares one of its declared sources, by name. */
  readonly [Internal.SourcesId]: Internal.PrepareSources<E, R>
}

/**
 * What `corte` provides a film: the platform, the GPU that `Space` and shaders draw on, and the
 * `Speech.Synthesizer` that says its voices' lines with the models `corte install speech` downloads.
 *
 * @category type-level
 */
export type Provided =
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | Gpu
  | Speech.Synthesizer

/**
 * A film the command can run: a composition that needs nothing besides what the command provides,
 * as `Composition.entry` checks. It's what a film's module exports as default.
 *
 * @category models
 */
export interface Entry<out E = unknown, out R = Provided, out Props = unknown> extends Composition<E, R, Props> {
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

type WithoutProps<E, P, R, Sources extends Pixels.Any> = Omit<Definition<NoProps, E, P, R, Sources>, "props"> & {
  readonly props?: undefined
}
type WithProps<Props, E, P, R, Sources extends Pixels.Any> = Definition<Props, E, P, R, Sources> & {
  readonly props: Schema.Codec<Props, unknown>
}

/**
 * A composition drawn frame by frame: its format, props and assets, and how it renders each frame.
 * It's silent: a film with sound, voices and captions is made from its timeline, with
 * `Film.composition`. Its error is whatever `prepare`, the frames it returns, and its sources fail
 * with, each inferred on its own.
 *
 * ```ts
 * import { Composition, Scene } from "corte-video"
 * import { Effect, Schema } from "effect"
 *
 * const video = { width: 1920, height: 1080, fps: 30, durationInFrames: 90 }
 *
 * // A title that fades in over the three seconds: each frame is a scene, as data.
 * export default Composition.entry(
 *   Composition.make({
 *     video,
 *     props: Schema.Struct({ title: Schema.String }),
 *     prepare: ({ title }) =>
 *       Effect.succeed((frame) =>
 *         Effect.succeed(
 *           Scene.Frame({
 *             width: 1920,
 *             height: 1080,
 *             root: Scene.Group({
 *               fill: "#101018",
 *               children: [Scene.Text({ align: "center", fontSize: 96, fill: "#FFFFFF", opacity: frame / 89, text: title })],
 *             }),
 *           }),
 *         ),
 *       ),
 *   }),
 * )
 * ```
 *
 * @category constructors
 */
export function make<E = never, P = never, R = never, Sources extends Pixels.Any = never>(
  definition: WithoutProps<E, P, R, Sources>,
): Composition<E | P | Pixels.Error<Sources>, Exclude<R, Assets.Assets> | Pixels.Services<Sources>, NoProps>
export function make<Props, E = never, P = never, R = never, Sources extends Pixels.Any = never>(
  definition: WithProps<Props, E, P, R, Sources>,
): Composition<E | P | Pixels.Error<Sources>, Exclude<R, Assets.Assets> | Pixels.Services<Sources>, Props>
export function make<Props, E, P, R, Sources extends Pixels.Any>(
  definition: WithoutProps<E, P, R, Sources> | WithProps<Props, E, P, R, Sources>,
):
  | Composition<E | P | Pixels.Error<Sources>, Exclude<R, Assets.Assets> | Pixels.Services<Sources>, NoProps>
  | Composition<E | P | Pixels.Error<Sources>, Exclude<R, Assets.Assets> | Pixels.Services<Sources>, Props> {
  const sources = DeclaredSources.preparer(definition.assets?.sources ?? [])
  if (definition.props === undefined) {
    const { props: _, ...rest } = definition
    return new Internal.CompositionImpl<
      E | P | Pixels.Error<Sources>,
      Exclude<R, Assets.Assets> | Pixels.Services<Sources>,
      NoProps
    >({ video: definition.video, props: NoProps, prepare: (props) => run(rest, props), sources })
  }
  return new Internal.CompositionImpl<
    E | P | Pixels.Error<Sources>,
    Exclude<R, Assets.Assets> | Pixels.Services<Sources>,
    Props
  >({ video: definition.video, props: definition.props, prepare: (props) => run(definition, props), sources })
}

/**
 * A film's entry: the composition its module exports as default, for the command to run. The type
 * checker checks here that it needs nothing besides what the command provides, `Provided`; what
 * else it needs, it provides itself with `Composition.provide`. The command runs only an entry, so
 * the check can't be skipped.
 *
 * ```ts
 * import { Composition, Film, Video } from "corte-video"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   view: (h) =>
 *     h.label.geometry({ align: "center" }).style({ fontSize: 96, fill: "#FFFFFF" }).children("corte"),
 * })
 *
 * // What `corte render Film.ts` runs: the module's default export.
 * export default Composition.entry(
 *   Film.composition({
 *     video: { width: 1920, height: 1080, fps: 30 },
 *     timeline: () => Film.shot(Title, { length: "3 seconds" }),
 *   }),
 * )
 * ```
 *
 * @category constructors
 */
export const entry = <E, R, Props>(composition: Composition<E, R, Props> & Unprovided<R>): Entry<E, R, Props> =>
  new Internal.EntryImpl({
    video: composition.video,
    props: composition.props,
    prepare: (props) => composition[Internal.PrepareId](props),
    sources: composition[Internal.SourcesId],
  })

/**
 * What `Composition.entry` asks of a composition besides being one: nothing when it needs only what
 * the command provides; otherwise the services it still needs, named in the type checker's error
 * as what to provide with `Composition.provide`.
 *
 * @category type-level
 */
export type Unprovided<R> = [Exclude<R, Provided>] extends [never]
  ? unknown
  : { readonly "Provide these with Composition.provide": Exclude<R, Provided> }

/**
 * True for a composition from any copy of corte, which `instanceof` can't promise.
 *
 * @category guards
 */
export const isComposition = (value: unknown): value is Composition<unknown, unknown, unknown> =>
  Predicate.hasProperty(value, Internal.TypeId) && Predicate.hasProperty(value, Internal.PrepareId)

/**
 * True for a composition that went through `Composition.entry`, which checked that it needs only
 * what the command provides: a module loaded at run time has no types left to check.
 *
 * @category guards
 */
export const isEntry = (value: unknown): value is Entry =>
  isComposition(value) && Predicate.hasProperty(value, Internal.EntryId) && value[Internal.EntryId] === Internal.EntryId

/**
 * Gives a composition services, from a Layer, several, or a Context: what it needs that they
 * provide leaves its `R`, and what they need joins it. As with `Effect.provide`, the Layers of a
 * tuple don't feed each other: provide one after another for that. They're built once a
 * preparation, before its assets load, and last as long as it: frames drawn later still use them.
 * A Layer that fails fails the preparation.
 *
 * ```ts
 * import { Composition, Scene } from "corte-video"
 * import { Context, Effect, Layer } from "effect"
 *
 * // What the film needs that the command doesn't provide.
 * class Palette extends Context.Service<Palette, { readonly ground: string }>()("Palette") {}
 *
 * const video = { width: 1920, height: 1080, fps: 30, durationInFrames: 30 }
 *
 * const film = Composition.make({
 *   video,
 *   prepare: () =>
 *     Effect.gen(function* () {
 *       const { ground } = yield* Palette
 *       const scene = Scene.Frame({
 *         width: 1920,
 *         height: 1080,
 *         root: Scene.Group({ fill: ground, children: [] }),
 *       })
 *       return () => Effect.succeed(scene)
 *     }),
 * })
 *
 * // Without the Layer, `Palette` stays in its requirements, and `Composition.entry` doesn't compile.
 * export default Composition.entry(film.pipe(Composition.provide(Layer.succeed(Palette, { ground: "#101018" }))))
 * ```
 *
 * @category combinators
 */
export const provide: {
  <const Layers extends [Layer.Any, ...Array<Layer.Any>]>(
    layers: Layers,
  ): <E, R, Props>(
    self: Composition<E, R, Props>,
  ) => Composition<
    E | Layer.Error<Layers[number]>,
    Layer.Services<Layers[number]> | Exclude<R, Layer.Success<Layers[number]>>,
    Props
  >
  <ROut, E2, RIn>(
    layer: Layer.Layer<ROut, E2, RIn>,
  ): <E, R, Props>(self: Composition<E, R, Props>) => Composition<E | E2, RIn | Exclude<R, ROut>, Props>
  <R2>(
    context: Context.Context<R2>,
  ): <E, R, Props>(self: Composition<E, R, Props>) => Composition<E, Exclude<R, R2>, Props>
  <E, R, Props, const Layers extends [Layer.Any, ...Array<Layer.Any>]>(
    self: Composition<E, R, Props>,
    layers: Layers,
  ): Composition<
    E | Layer.Error<Layers[number]>,
    Layer.Services<Layers[number]> | Exclude<R, Layer.Success<Layers[number]>>,
    Props
  >
  <E, R, Props, ROut, E2, RIn>(
    self: Composition<E, R, Props>,
    layer: Layer.Layer<ROut, E2, RIn>,
  ): Composition<E | E2, RIn | Exclude<R, ROut>, Props>
  <E, R, Props, R2>(self: Composition<E, R, Props>, context: Context.Context<R2>): Composition<E, Exclude<R, R2>, Props>
} = Function.dual(
  2,
  <E, R, Props>(
    self: Composition<E, R, Props>,
    source: AnyLayer | readonly [AnyLayer, ...Array<AnyLayer>] | Context.Context<never>,
  ) =>
    provideLayer(
      self,
      Context.isContext(source) ? Layer.succeedContext(source) : isLayers(source) ? Layer.mergeAll(...source) : source,
    ),
)

// Every Layer is one of these: a Layer is contravariant in what it provides.
type AnyLayer = Layer.Layer<never, unknown, unknown>
const isLayers = (
  layers: AnyLayer | readonly [AnyLayer, ...Array<AnyLayer>],
): layers is readonly [AnyLayer, ...Array<AnyLayer>] => !Layer.isLayer(layers)

const provideLayer = <E, R, Props, ROut, E2, RIn>(
  self: Composition<E, R, Props>,
  layer: Layer.Layer<ROut, E2, RIn>,
): Composition<E | E2, RIn | Exclude<R, ROut>, Props> =>
  new Internal.CompositionImpl({
    video: self.video,
    props: self.props,
    // Built in the preparation's scope, not just around `prepare`, so the services outlive it and
    // serve every frame: `Effect.provide` would release them as soon as `prepare` returned.
    prepare: (props) =>
      Layer.build(layer).pipe(
        Effect.flatMap((context) => self[Internal.PrepareId](props).pipe(Effect.provide(context))),
      ),
    // A thread prepares its sources with the same services, built once on that thread.
    sources: Layer.build(layer).pipe(
      Effect.flatMap((context) => self[Internal.SourcesId].pipe(Effect.provide(context))),
    ),
  })

/**
 * The error a composition fails with.
 *
 * @category type-level
 */
export type Error<C> = C extends Composition<infer E, infer _R, infer _Props> ? E : never
/**
 * What a composition needs that nothing has provided yet.
 *
 * @category type-level
 */
export type Services<C> = C extends Composition<infer _E, infer R, infer _Props> ? R : never
/**
 * The props a composition's `prepare` gets.
 *
 * @category type-level
 */
export type Props<C> = C extends Composition<infer _E, infer _R, infer P> ? P : never

// Why a frame can't be had: each reason says what the frame was and what it should have been.

/**
 * A frame number past the composition's end.
 *
 * @category errors
 */
export class FrameOutOfRangeError extends Schema.TaggedError<FrameOutOfRangeError>(
  "corte/Composition/FrameOutOfRangeError",
)("FrameOutOfRangeError", { frame: Schema.Int, durationInFrames: Schema.Int }) {
  override get message(): string {
    return `Frame ${this.frame} is outside [0, ${this.durationInFrames})`
  }
}

/**
 * A frame drawn at a size other than the composition's.
 *
 * @category errors
 */
export class FrameSizeError extends Schema.TaggedError<FrameSizeError>("corte/Composition/FrameSizeError")(
  "FrameSizeError",
  { frame: Schema.Int, width: Schema.Int, height: Schema.Int, expected: Scene.Viewport },
) {
  override get message(): string {
    return `Frame ${this.frame} is ${this.width}×${this.height}; expected ${this.expected.width}×${this.expected.height}`
  }
}

// Where a shot the film doesn't have is: in nests it lays out, each a composition of its own.
const inNests = (what: string, nests: ReadonlyArray<string> | undefined) =>
  nests === undefined || nests.length === 0
    ? ""
    : `. ${what} is in the nest${nests.length === 1 ? "" : "s"} ${nests.map((nest) => `"${nest}"`).join(", ")}: a nest's shots are its own, so take the nest with Film.nestOf(prepared, "${nests[0]}"), or pass --nest ${nests[0]}`

/**
 * A scene name the composition doesn't have: `available` lists the ones it has, and `nests` the
 * nests of a film that have a scene of that name.
 *
 * @category errors
 */
export class UnknownSceneError extends Schema.TaggedError<UnknownSceneError>("corte/Composition/UnknownSceneError")(
  "UnknownSceneError",
  {
    scene: Schema.String,
    available: Schema.Array(Schema.String),
    nests: Schema.optionalKey(Schema.Array(Schema.String)),
  },
) {
  override get message(): string {
    return `Unknown scene "${this.scene}". ${
      this.available.length === 0 ? "This composition has no named scenes." : `Available: ${this.available.join(", ")}`
    }${inNests(`"${this.scene}"`, this.nests)}`
  }
}

/**
 * A film has no nest named `nest`: `available` are the nests it lays out, by name, none when the
 * composition isn't a film or lays none out.
 *
 * @category errors
 */
export class UnknownNestError extends Schema.TaggedError<UnknownNestError>("corte/Composition/UnknownNestError")(
  "UnknownNestError",
  { nest: Schema.String, available: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `Unknown nest "${this.nest}". ${
      this.available.length === 0
        ? "This composition lays out no nests: Film.nest lays one out."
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
  "corte/Composition/NestInsideItselfError",
)("NestInsideItselfError", { through: Schema.TupleWithRest(Schema.Tuple([NestFrame]), [NestFrame, NestFrame]) }) {
  override get message(): string {
    const { nest, frame } = this.through[0]
    const loop = this.through.map(({ nest, frame }) => `${nest}[${frame}]`).join(" → ")
    return `Frame ${frame} of the nest "${nest}" is drawn inside itself, through ${loop}. Change a clip in the loop to show a frame that doesn't lead back to this one`
  }
}

/**
 * A film has no shot of `view`, keyed `key` when one was asked for, to draw alone: `shots` are the
 * shots it has, each its key and its view's name, none when the composition isn't a film, and
 * `nests` the nests it lays out that have one.
 *
 * @category errors
 */
export class UnknownShotError extends Schema.TaggedError<UnknownShotError>("corte/Composition/UnknownShotError")(
  "UnknownShotError",
  {
    view: Schema.String,
    key: Schema.optionalKey(Schema.String),
    shots: Schema.Array(Schema.Struct({ key: Schema.String, view: Schema.String })),
    /** The nests the film lays out that have such a shot. */
    nests: Schema.optionalKey(Schema.Array(Schema.String)),
  },
) {
  override get message(): string {
    if (this.shots.length === 0) {
      return `There's no shot of ${this.view} to draw alone: this composition isn't a film, so draw its frames with sceneAt`
    }
    const listed = this.shots.map((shot) => (shot.key === shot.view ? shot.key : `"${shot.key}" (${shot.view})`))
    const other = this.shots.find((shot) => shot.key === this.key)
    if (other !== undefined) return `The shot "${this.key}" is a shot of ${other.view}, not of ${this.view}`
    const shot = this.key === undefined ? `A shot of ${this.view}` : `The shot "${this.key}"`
    return (
      (this.key === undefined
        ? `The film has no shot of ${this.view}. Its shots: ${listed.join(", ")}`
        : `The film has no shot "${this.key}". Its shots: ${listed.join(", ")}`) + inNests(shot, this.nests)
    )
  }
}

/**
 * A frame number outside the scene it's counted in, which counts from the scene's start. When the
 * number, counted from the composition's start instead, falls in that same scene, `meant` is the
 * scene's own frame it names there: the frame likely meant.
 *
 * @category errors
 */
export class OutsideSceneError extends Schema.TaggedError<OutsideSceneError>("corte/Composition/OutsideSceneError")(
  "OutsideSceneError",
  { scene: Schema.String, frame: Schema.Int, durationInFrames: Schema.Int, meant: Schema.optionalKey(FrameIndex) },
) {
  override get message(): string {
    const outside = `Frame ${this.frame} is outside scene "${this.scene}" [0, ${this.durationInFrames})`
    return this.meant === undefined
      ? outside
      : `${outside}. A scene's frames count from its start: did you mean its frame ${this.meant}, which is frame ${this.frame} counted from the start of the whole?`
  }
}

/**
 * A frame the composition's code returned is not a valid scene frame.
 *
 * @category errors
 */
export class InvalidSceneError extends Schema.TaggedError<InvalidSceneError>("corte/Composition/InvalidSceneError")(
  "InvalidSceneError",
  { frame: Schema.Int, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Frame ${this.frame} is not a valid scene: ${this.cause instanceof Error ? this.cause.message : String(this.cause)}`
  }
}

/**
 * A frame couldn't be drawn: its number is out of range, its size is wrong, it names a scene, a shot
 * or a nest there isn't, it draws a nest inside itself, or it isn't a valid scene frame. `reason`
 * says which.
 *
 * @category errors
 */
export class FrameError extends Schema.TaggedError<FrameError>("corte/Composition/FrameError")("FrameError", {
  reason: Schema.Union([
    FrameOutOfRangeError,
    FrameSizeError,
    UnknownSceneError,
    UnknownShotError,
    UnknownNestError,
    NestInsideItselfError,
    OutsideSceneError,
    InvalidSceneError,
  ]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

/**
 * Something in a composition, or in its mix, that is likely a mistake, at the frame where it
 * happens: `corte timeline` prints a composition's, and `corte listen` its mix's.
 *
 * @category models
 */
export const Warning = Schema.Struct({ frame: FrameIndex, message: Schema.String })
export type Warning = typeof Warning.Type

/**
 * A composition ready to render: its format, its assets loaded, its frames by number, its scenes,
 * and, for a film, its layout, which its sound is mixed from. `Composition.prepare` makes it, and
 * `Movie.render` and `Strip.write` take it.
 *
 * @category preparing
 */
export interface Prepared<E> {
  readonly video: Spec
  /** The composition's fonts, images and videos, loaded once, for the rasterizer to draw with. */
  readonly assets: Assets.Loaded
  readonly sceneAt: (frame: FrameIndex) => Effect.Effect<Scene.Frame, E | FrameError>
  readonly scenes: ReadonlyArray<SceneSpan>
  /**
   * A film's sound, laid out: when each shot, sound and line starts and ends, exact to the flick,
   * the sounds and takes they play, which `Movie` mixes, and the nests it lays out, for
   * `Cut.fromLayout`. A composition drawn frame by frame has none, and no sound.
   */
  readonly layout?: Pick<Film.Layout, "timing" | "sounds" | "takes" | "nests"> | undefined
  /** A film's subtitles, from its lines with a caption, timed as they show on screen. */
  readonly captions: ReadonlyArray<Captions.Cue>
  /**
   * What it likely gets wrong, at the frame where it happens: in a film, sounds and lines past its
   * end, and a voice that starts a line before its last one ends. `corte timeline` lists them.
   */
  readonly warnings: ReadonlyArray<Warning>
  /**
   * corte's own, a film's alone: what `Film.still` draws one shot with, by its view's name, its key
   * when the film has two shots of the view, and how far into the shot.
   */
  readonly [Internal.StillId]?:
    | ((view: string, key: string | undefined, at: Duration.Input) => Effect.Effect<Scene.Frame, E | FrameError>)
    | undefined
  /** corte's own, a film's alone: each nest it lays out, as a composition of its own, by name. */
  readonly [Internal.NestsId]?: ReadonlyMap<string, Prepared<E>> | undefined
  /**
   * corte's own, a film's alone: its frame before the nests it draws are drawn into it, each a
   * video node named for its nest, without captions.
   */
  readonly [Internal.UnnestedId]?: ((frame: FrameIndex) => Effect.Effect<Scene.Frame, E | FrameError>) | undefined
}

const decodeSpec = Schema.decodeUnknownEffect(Spec, { onExcessProperty: "error" })

/**
 * Why a composition couldn't be prepared: its props or scenes don't decode, a file can't be read,
 * or its assets don't load. A film that can't be laid out, its lines unsaid among them, fails with
 * its own `Film.LayoutError`.
 *
 * @category preparing
 */
export type PrepareError = Schema.SchemaError | PlatformError.PlatformError | Assets.LoadError

/**
 * Prepares a composition with these props, or, without them, the ones `{}` decodes to: loads its
 * assets, runs its `prepare` and checks every frame it renders: in range, the declared size, and a
 * valid scene. A film lays its timeline out here. It needs a `Scope`: what the composition was
 * provided lasts as long as it. Props from JSON go through `Composition.decodeInput` first.
 *
 * The props are checked against the composition's Schema even when they type-check: a
 * `Composition<E, R, unknown>`, such as an entry in a list of films, takes any props, and a wrong
 * one fails here with a `SchemaError` instead of reaching `prepare`.
 *
 * @category preparing
 */
export const prepare = <E, R, Props>(
  composition: Composition<E, R, Props>,
  props?: Props,
): Effect.Effect<Prepared<E>, E | PrepareError, R | PrepareRequirements> =>
  (props === undefined
    ? decodeInput(composition, undefined)
    : Schema.decodeEffect(Schema.toType(composition.props))(props)
  ).pipe(
    Effect.flatMap((props) => composition[Internal.PrepareId](props)),
    Effect.withSpan("Composition.prepare"),
  )

/**
 * A composition's props from JSON, as `--input` holds them, decoded with the JSON form of its
 * `props` Schema. No input is `{}`; a key the Schema doesn't name is an error, not a typo to ignore.
 *
 * @category preparing
 */
export const decodeInput = <E, R, Props>(
  composition: Composition<E, R, Props>,
  input: unknown,
): Effect.Effect<Props, Schema.SchemaError> =>
  Schema.decodeUnknownEffect(Schema.toCodecJson(composition.props))(input === undefined ? {} : input, {
    onExcessProperty: "error",
  })

const decodeScenes = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct(sceneFields)), { onExcessProperty: "error" })

const run = Effect.fnUntraced(function* <Props, E, P, R, Sources extends Pixels.Any>(
  definition: Omit<Definition<Props, E, P, R, Sources>, "props">,
  props: Props,
) {
  const video = Object.freeze({ ...(yield* decodeSpec(definition.video)) })
  const scenes = yield* decodeScenes(definition.scenes ?? [])
  // Silent: what `sounds` holds is only the message that says so.
  const { sounds: _silent, ...declared } = definition.assets ?? {}
  const assets = yield* Assets.load(declared, video)
  const render = yield* definition
    .prepare(props)
    .pipe(Effect.provideService(Assets.Assets, assets), Effect.withSpan(Measure.preparing.composition))

  const sceneAt = Effect.fnUntraced(function* (frame: FrameIndex) {
    if (frame >= video.durationInFrames) {
      return yield* new FrameError({
        reason: new FrameOutOfRangeError({ frame, durationInFrames: video.durationInFrames }),
      })
    }
    const scene = yield* render(frame)
    if (scene.width !== video.width || scene.height !== video.height) {
      return yield* new FrameError({
        reason: new FrameSizeError({ frame, width: scene.width, height: scene.height, expected: video }),
      })
    }
    // Views come decoded from VideoUI; frames built by hand are checked, and clamped, here.
    return Decoded.has(scene)
      ? scene
      : yield* Scene.decode(scene).pipe(
          Effect.mapError((cause) => new FrameError({ reason: new InvalidSceneError({ frame, cause }) })),
        )
  })

  const prepared: Prepared<E> = { video, assets, sceneAt, scenes, captions: [], warnings: [] }
  return prepared
})

/**
 * What preparing a composition needs besides what the composition does: the platform, to load its
 * assets and run FFmpeg, and a scope for them to last.
 *
 * @category preparing
 */
export type PrepareRequirements = Assets.LoadRequirements | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
