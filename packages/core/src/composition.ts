import * as Context from "effect/Context"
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
import * as Audio from "./audio.ts"
import * as Captions from "./captions.ts"
import * as Internal from "./internal/composition.ts"
import * as Decoded from "./internal/decoded.ts"
import type { Gpu } from "./internal/gpu.ts"
import * as Assets from "./render/assets.ts"
import * as Scene from "./scene.ts"
import * as Speech from "./speech/speech.ts"

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))

/**
 * A film's size in pixels and its frame rate: what a film whose length comes from its timeline,
 * `Film.composition`, is given.
 *
 * @category models
 */
export const Format = Schema.Struct({ ...Scene.Viewport.fields, fps: PositiveInt })
export type Format = typeof Format.Type

/**
 * A composition's format and how many frames it lasts: what `Composition.make` is given, and what
 * every prepared composition has.
 *
 * @category models
 */
export const Spec = Schema.Struct({ ...Format.fields, durationInFrames: PositiveInt })
export type Spec = typeof Spec.Type

export { FrameIndex } from "./internal/frame.ts"
import type { FrameIndex } from "./internal/frame.ts"

/**
 * How a scene enters over the end of the one before it: a `fade`, a `wipe` from the left, a `slide`
 * that pushes the last one out, an `iris` that opens from the middle, a `slice` that cuts the last
 * one in two and parts the halves, or a `zoom` that fades in as it settles.
 *
 * @category models
 */
export const Transition = Schema.Struct({
  kind: Schema.Literals(["fade", "wipe", "slide", "iris", "slice", "zoom"]),
  durationInFrames: PositiveInt,
})
export type Transition = typeof Transition.Type

/**
 * A named scene of a composition: where it starts, how long it lasts, how it enters, and where the
 * audio it starts plays in it.
 *
 * @category models
 */
export interface SceneSpan {
  readonly name: string
  readonly startFrame: FrameIndex
  readonly durationInFrames: number
  /**
   * How it enters, and the frames it blends with the scene before: in a `Sequence`, its first
   * `durationInFrames`; in a film made with `Film.composition`, as many centred on `startFrame`, its
   * cut.
   */
  readonly transition?: Transition
  readonly audioCues?: ReadonlyArray<{
    readonly localFrame: FrameIndex
    readonly role?: typeof Audio.Clip.Type.role
    readonly source: string
  }>
}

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
export interface Definition<Props, E, P, R, RA, S> {
  readonly video: Spec
  /**
   * The props `prepare` gets. `--input` holds them as JSON, decoded with this Schema's JSON form,
   * so a `Schema.Date` takes an ISO string. No input decodes `{}`: give a prop a default with
   * `Schema.withDecodingDefaultKey`.
   */
  readonly props?: Schema.Codec<Props, unknown>
  /** What it draws with. A source whose own `prepare` fails puts its errors in `E`. */
  readonly assets: Assets.Options<RA, S>
  readonly audio?: Audio.Declaration
  /** Burned-in captions from the audio's captioned clips: how long they linger and how they're drawn. */
  readonly captions?: Captions.Options<E>
  readonly scenes?: ReadonlyArray<SceneSpan>
  /** Moments by name, in the composition's frames, that clips can start `at` or `after`. */
  readonly cues?: Readonly<Record<string, number>>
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
  /** Its size and frame rate. How long it lasts is known once it's prepared: `Prepared.video`. */
  readonly video: Format
  /** The Schema of its props, which `Composition.decodeInput` decodes `--input` with. */
  readonly props: Schema.Codec<Props, unknown>
  /** corte's own: what `Composition.prepare` runs, with the props decoded. */
  [Internal.PrepareId](props: Props): Effect.Effect<Prepared<E>, E | PrepareError, R | PrepareRequirements>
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

type WithoutProps<E, P, R, RA, S> = Omit<Definition<NoProps, E, P, R, RA, S>, "props"> & { readonly props?: undefined }
type WithProps<Props, E, P, R, RA, S> = Definition<Props, E, P, R, RA, S> & {
  readonly props: Schema.Codec<Props, unknown>
}

/**
 * A composition: its format, props, assets and audio, and how it renders each frame. Its error is
 * whatever `prepare`, the frames it returns, and its sources fail with, each inferred on its own.
 *
 * ```ts
 * import { Composition, Scene } from "corte"
 * import { Effect, Schema } from "effect"
 *
 * const video = { width: 1920, height: 1080, fps: 30, durationInFrames: 90 }
 *
 * // A title that fades in over the three seconds: each frame is a scene, as data.
 * export default Composition.entry(
 *   Composition.make({
 *     video,
 *     props: Schema.Struct({ title: Schema.String }),
 *     assets: { fonts: { Inter: new URL("./Inter-SemiBold.otf", import.meta.url) } },
 *     prepare: ({ title }) =>
 *       Effect.succeed((frame) =>
 *         Effect.succeed(
 *           Scene.frame(
 *             video,
 *             Scene.group([
 *               Scene.rect({ x: 0, y: 0, width: 1920, height: 1080, fill: "#101018" }),
 *               Scene.text(
 *                 { x: 960, y: 560, fontSize: 96, fill: "#FFFFFF", anchor: "middle", opacity: frame / 89 },
 *                 title,
 *               ),
 *             ]),
 *           ),
 *         ),
 *       ),
 *   }),
 * )
 * ```
 *
 * @category constructors
 */
export function make<E = never, P = never, R = never, RA = never, S = never>(
  definition: WithoutProps<E, P, R, RA, S>,
): Composition<E | P | S, Exclude<R, Assets.Assets> | RA, NoProps>
export function make<Props, E = never, P = never, R = never, RA = never, S = never>(
  definition: WithProps<Props, E, P, R, RA, S>,
): Composition<E | P | S, Exclude<R, Assets.Assets> | RA, Props>
export function make<Props, E, P, R, RA, S>(
  definition: WithoutProps<E, P, R, RA, S> | WithProps<Props, E, P, R, RA, S>,
):
  | Composition<E | P | S, Exclude<R, Assets.Assets> | RA, NoProps>
  | Composition<E | P | S, Exclude<R, Assets.Assets> | RA, Props> {
  if (definition.props === undefined) {
    const { props: _, ...rest } = definition
    return new Internal.CompositionImpl<E | P | S, Exclude<R, Assets.Assets> | RA, NoProps>(
      definition.video,
      NoProps,
      (props) => run(rest, props),
    )
  }
  return new Internal.CompositionImpl<E | P | S, Exclude<R, Assets.Assets> | RA, Props>(
    definition.video,
    definition.props,
    (props) => run(definition, props),
  )
}

/**
 * A film's entry: the composition its module exports as default, for the command to run. The type
 * checker checks here that it needs nothing besides what the command provides, `Provided`; what
 * else it needs, it provides itself with `Composition.provide`. The command runs only an entry, so
 * the check can't be skipped.
 *
 * ```ts
 * import { Composition, Video, VideoUI } from "corte"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   view: (h) =>
 *     h.label.geometry({ x: 960, y: 540 }).style({ fontSize: 96, fill: "#FFFFFF", anchor: "middle" }).children("corte"),
 * })
 *
 * // What `corte render Film.ts` runs: the module's default export.
 * export default Composition.entry(
 *   VideoUI.composition({
 *     video: { width: 1920, height: 1080, fps: 30, durationInFrames: 90 },
 *     assets: { fonts: { Inter: new URL("./Inter-SemiBold.otf", import.meta.url) } },
 *     component: Title,
 *   }),
 * )
 * ```
 *
 * @category constructors
 */
export const entry = <E, R, Props>(composition: Composition<E, R, Props> & Unprovided<R>): Entry<E, R, Props> =>
  new Internal.EntryImpl(composition.video, composition.props, (props) => composition[Internal.PrepareId](props))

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
 * import { Composition, Scene } from "corte"
 * import { Context, Effect, Layer } from "effect"
 *
 * // What the film needs that the command doesn't provide.
 * class Palette extends Context.Service<Palette, { readonly ground: string }>()("Palette") {}
 *
 * const video = { width: 1920, height: 1080, fps: 30, durationInFrames: 30 }
 *
 * const film = Composition.make({
 *   video,
 *   assets: { fonts: { Inter: new URL("./Inter-SemiBold.otf", import.meta.url) } },
 *   prepare: () =>
 *     Effect.gen(function* () {
 *       const { ground } = yield* Palette
 *       const scene = Scene.frame(video, Scene.group([Scene.rect({ x: 0, y: 0, width: 1920, height: 1080, fill: ground })]))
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
  new Internal.CompositionImpl(self.video, self.props, (props) =>
    // Built in the preparation's scope, not just around `prepare`, so the services outlive it and
    // serve every frame: `Effect.provide` would release them as soon as `prepare` returned.
    Layer.build(layer).pipe(Effect.flatMap((context) => self[Internal.PrepareId](props).pipe(Effect.provide(context)))),
  )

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

/**
 * A scene name the composition doesn't have: `available` lists the ones it has.
 *
 * @category errors
 */
export class UnknownSceneError extends Schema.TaggedError<UnknownSceneError>("corte/Composition/UnknownSceneError")(
  "UnknownSceneError",
  { scene: Schema.String, available: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `Unknown scene "${this.scene}". ${
      this.available.length === 0 ? "This composition has no named scenes." : `Available: ${this.available.join(", ")}`
    }`
  }
}

/**
 * A frame number past the end of the scene it's counted in.
 *
 * @category errors
 */
export class OutsideSceneError extends Schema.TaggedError<OutsideSceneError>("corte/Composition/OutsideSceneError")(
  "OutsideSceneError",
  { scene: Schema.String, frame: Schema.Int, durationInFrames: Schema.Int },
) {
  override get message(): string {
    return `Frame ${this.frame} is outside scene "${this.scene}" [0, ${this.durationInFrames})`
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
 * A frame couldn't be drawn: its number is out of range, its size is wrong, it names a scene there
 * isn't, or it isn't a valid scene frame. `reason` says which.
 *
 * @category errors
 */
export class FrameError extends Schema.TaggedError<FrameError>("corte/Composition/FrameError")("FrameError", {
  reason: Schema.Union([FrameOutOfRangeError, FrameSizeError, UnknownSceneError, OutsideSceneError, InvalidSceneError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

/**
 * The composition's cues, for its frames to keep time with: every moment declared by name, and every
 * clip with an `id`, from where it starts to where it stops, once the audio is placed and said.
 *
 * @category services
 */
export class CueSheet extends Context.Service<
  CueSheet,
  { readonly cues: Effect.Effect<Audio.Cues, Audio.AudioError | Speech.SpeechError> }
>()("corte/Composition/CueSheet") {}

/**
 * A composition ready to render: its format, its assets loaded, its frames by number, its scenes
 * and its audio. `Composition.prepare` makes it, and `Movie.render` and `Strip.write` take it.
 *
 * @category preparing
 */
export interface Prepared<E> {
  readonly video: Spec
  /** The composition's fonts, images and videos, loaded once, for the rasterizer to draw with. */
  readonly assets: Assets.Loaded
  readonly sceneAt: (frame: FrameIndex) => Effect.Effect<Scene.Frame, E | FrameError>
  readonly scenes: ReadonlyArray<SceneSpan>
  /** The audio timeline, built the first time it is asked for, with its speech said. */
  readonly audio: Effect.Effect<Audio.TimelineInput | undefined, Audio.AudioError | Speech.SpeechError>
  /** The subtitles of the audio's captioned clips, timed as they show on screen. */
  readonly captions: Effect.Effect<
    ReadonlyArray<Captions.Cue>,
    Captions.CaptionError | Audio.AudioError | Speech.SpeechError
  >
  /** Every cue by name: the declared moments, and the clips with an `id` as they were placed and said. */
  readonly cues: Effect.Effect<Audio.Cues, Audio.AudioError | Speech.SpeechError>
  /**
   * What it likely gets wrong, at the frame where it happens: voices over each other or cut short,
   * and, in a film, sounds that start before it or play past its end. `corte timeline` lists them.
   */
  readonly problems: Effect.Effect<ReadonlyArray<Audio.Problem>, Audio.AudioError | Speech.SpeechError>
}

const decodeSpec = Schema.decodeUnknownEffect(Spec, { onExcessProperty: "error" })

/**
 * Why a composition couldn't be prepared: its props don't decode, a file can't be read, its assets
 * don't load, or its captions, audio or speech fail.
 *
 * @category preparing
 */
export type PrepareError =
  | Schema.SchemaError
  | PlatformError.PlatformError
  | Assets.LoadError
  | Captions.CaptionError
  | Audio.AudioError
  | Speech.SpeechError

/**
 * Prepares a composition with these props, or, without them, the ones `{}` decodes to: loads its
 * assets, runs its `prepare` and checks every frame it renders: in range, the declared size, and a
 * valid scene. Burned-in captions draw on top. It needs a `Scope`: what the composition was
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

const run = Effect.fnUntraced(function* <Props, E, P, R, RA, S>(
  definition: Omit<Definition<Props, E, P, R, RA, S>, "props">,
  props: Props,
) {
  const video = Object.freeze({ ...(yield* decodeSpec(definition.video)) })
  const assets = yield* Assets.load(definition.assets, video)
  const render = yield* definition.prepare(props).pipe(Effect.provideService(Assets.Assets, assets))

  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
  // Lines said by Speech.say need a synthesizer; a composition without them needs none.
  const synthesizer = yield* Effect.serviceOption(Speech.Synthesizer)
  const audio = yield* Effect.cached(
    Audio.resolve(definition.audio).pipe(
      Effect.flatMap((timeline) => (timeline === undefined ? Effect.undefined : Speech.resolve(timeline, synthesizer))),
      // Once every line has its length, the ones said one after another find their frames.
      Effect.flatMap((timeline) =>
        timeline === undefined ? Effect.undefined : Audio.place(timeline, video.fps, definition.cues),
      ),
      Effect.provideContext(platform),
    ),
  )
  const cueSheet = yield* Effect.cached(
    audio.pipe(
      Effect.flatMap((timeline) => Audio.cues(timeline, video.fps, definition.cues)),
      Effect.provideContext(platform),
    ),
  )
  const captions = yield* Effect.cached(
    audio.pipe(
      Effect.flatMap((timeline) =>
        timeline === undefined || !timeline.clips.some((clip) => clip.caption !== undefined)
          ? Effect.succeed([])
          : Captions.cues({
              clips: timeline.clips,
              fps: video.fps,
              totalFrames: video.durationInFrames,
              ...(definition.captions?.lingerFrames === undefined
                ? {}
                : { lingerFrames: definition.captions.lingerFrames }),
            }),
      ),
      Effect.provideContext(platform),
    ),
  )
  const draw = definition.captions?.draw
  const cues = draw === undefined ? [] : yield* captions
  // Captions come from the audio, so drawing them waits for it anyway: they keep time with its cues too.
  const sheet = draw === undefined ? {} : yield* cueSheet

  const checked = Effect.fnUntraced(function* (frame: FrameIndex, scene: Scene.Frame) {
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

  const sceneAt = Effect.fnUntraced(function* (frame: FrameIndex) {
    if (frame >= video.durationInFrames) {
      return yield* new FrameError({
        reason: new FrameOutOfRangeError({ frame, durationInFrames: video.durationInFrames }),
      })
    }
    // A frame that keeps time with its cues asks for them; the others never wait for the audio.
    const picture = yield* checked(
      frame,
      yield* render(frame).pipe(Effect.provideService(CueSheet, { cues: cueSheet })),
    )
    const caption = draw === undefined ? undefined : Captions.at(cues, frame)
    if (draw === undefined || caption === undefined) return picture
    const overlay = yield* checked(frame, yield* draw(caption, { frame, video, fonts: assets.fonts, cues: sheet }))
    return Decoded.mark(Scene.frame(video, Scene.group([picture.root, overlay.root])))
  })

  const { scenes = [] } = definition
  const problems = audio.pipe(
    Effect.flatMap((timeline) => Audio.problems(timeline, video.fps)),
    Effect.provideContext(platform),
  )
  const prepared: Prepared<E> = { video, assets, sceneAt, scenes, audio, captions, cues: cueSheet, problems }
  return prepared
})

/**
 * What preparing a composition needs besides what the composition does: the platform, to load its
 * assets and run FFmpeg, and a scope for them to last.
 *
 * @category preparing
 */
export type PrepareRequirements = Assets.LoadRequirements | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
