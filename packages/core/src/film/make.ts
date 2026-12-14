import type * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Types from "effect/Types"
import type * as Captions from "../captions.ts"
import { type Film, type Format, NoProps } from "./value.ts"
import type { SceneTreeError } from "../effect-ui/errors.ts"
import * as Internal from "./definition.ts"
import type { Timeline } from "./timeline.ts"
import type { InvalidValueError } from "./timing.ts"
import type * as Sources from "../pixels/sources.ts"
import type * as Assets from "../assets/assets.ts"
import type { LayoutError, ShotBetweenFramesError } from "./errors.ts"
import { prepare } from "./prepare.ts"

/**
 * What a film is made from: its size and frame rate, what it draws with, and its timeline, which
 * gets the film's props. A film taking input declares its `props` schema. Without one, use
 * `Film.NoProps`. Set `captions: { view: Captions.box() }` to draw subtitles.
 *
 * @category models
 */
export type Options<Props = NoProps, E = never, R = never, Input = unknown> = Types.EqualsWith<
  Props,
  NoProps,
  FixedOptions<E, R>,
  InputOptions<Props, E, R, Input>
>

type FixedOptions<E, R, F extends VideoSettings = VideoSettings> = Settings<Record<never, never>, E, R> & {
  /**
   * A film that takes input gives the Schema of its props: `--input` decodes JSON with it, as
   * `--input '{"columns":2}'`, `--input props.json` or `--input -` for stdin, and the timeline gets
   * the decoded value. Left out, the film takes none.
   */
  readonly props?: undefined
  /**
   * The picture's size in pixels and its frame rate, `{ width: 1920, height: 1080, fps: 30 }`. It
   * has no duration: the film lasts as long as its timeline keeps a shot on screen.
   */
  readonly video: StrictVideo<F>
}
type InputOptions<
  Props,
  E,
  R,
  Input,
  F extends VideoSettings = VideoSettings,
  D extends VideoSettings = VideoSettings,
> = Settings<Props, E, R> & {
  /**
   * The props `--input` gives as JSON, decoded with this Schema's JSON form: `--input
   * '{"columns":2}'`, `--input props.json`, or `--input -` for one JSON value from stdin. The
   * timeline gets the decoded value, and `Film.format` and `Film.prepare` take it, left out when
   * the Schema accepts `{}`.
   */
  readonly props: Schema.Codec<Props, Input>
  /**
   * A fixed format or a pure function of the decoded props, evaluated before the timeline:
   * `video: ({ columns }) => ({ width: 960 * columns, height: 1080, fps: 24 })`. It has no
   * duration: the timeline sets it.
   */
  readonly video: StrictVideo<F> | ((props: NoInfer<Props>) => StrictVideo<D>)
}

type StrictVideo<T extends VideoSettings> = T & Types.NoExcessProperties<VideoSettings, NoInfer<T>>
type HasDefaults<Input> = unknown extends Input ? boolean : Record<never, never> extends Input ? true : false

// Catch misspelled fields even in settings saved in a variable. Missing `view` means export only.
type CheckCaptions<T extends Captions.Options> = {
  readonly captions?: (T & Types.NoExcessProperties<Captions.Options, T>) | undefined
}

/**
 * Size and frame rate in plain numbers. Use `fps: 30000 / 1001` for NTSC at 29.97.
 * The timeline determines duration.
 */
type VideoSettings = typeof Format.Encoded & {
  /** A film has no length to give: the type says so where a number is written. */
  readonly durationInFrames?:
    | "A film lasts as long as its timeline keeps a shot on screen: give a shot its length instead, Film.shot(View, { length: '3 seconds' })"
    | undefined
}

interface Settings<Props, E, R> {
  /**
   * The face for text without an explicit font. Omit for the provider's default. If unavailable,
   * the first fallback sets unstyled text. Labels, spans, captions and
   * `Text.layout` can choose their own face without adding it to the film's fallbacks.
   */
  readonly defaultFont?: Assets.FontFile | undefined
  /** Additional faces to try in order when a character is missing, after the default face. */
  readonly fallbackFonts?: ReadonlyArray<Assets.FontFile> | undefined
  /** Use defaultFont for the primary face and fallbackFonts for missing characters. */
  readonly fonts?: { readonly "Use defaultFont for one face and fallbackFonts for missing characters": never }
  /** Files are passed directly to the view or timeline that uses them. */
  readonly assets?: { readonly "Remove assets, pass files at use and set defaultFont in Film.make": never }
  /** The film's timeline, laid out once a preparation, with the film's props. */
  readonly timeline: (props: Props) => Effect.Effect<void, E, R>
  /**
   * How long each caption stays after its line and the view that draws it above the picture,
   * `captions: { view: Captions.box() }`. Leave out the view to export subtitles only.
   */
  readonly captions?: Captions.Options | undefined
}

/**
 * What a film's timeline needs that the film doesn't provide itself: all but its timeline, its
 * Scope, the files it loads and the preparation shared by pixel sources.
 *
 * @category type-level
 */
export type Needs<R> = Exclude<Exclude<Exclude<Exclude<R, Assets.Assets>, Sources.Preparation>, Scope.Scope>, Timeline>

/**
 * A film made from its timeline: it lays the timeline out when it's prepared, lasts as long as its
 * picture, draws each frame from the shot on screen then, blending two over a transition centred on
 * their cut, and plays what the timeline plays. A shot is on screen from the frame its start falls
 * in, so what starts with it is heard on its first frame. Every shot's view reads the moment, the fonts and
 * the cut (`Cut.Cut`). What the timeline needs, such as a `Tempo`, goes in `R`, for
 * `Film.provide`. The timeline can run again while the film prepares speech and the files
 * requested by `Assets.info`, `Footage.play`, `Sound.play` and `Sound.loop`. A view loads an image,
 * video or font on first use. Prepare other external data in a Layer given with `Film.provide`, built once.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Animation, Film, Moment, Sound, Tempo, Transition, Video } from "corte-video"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ text: Schema.String }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { text } = h.props
 *     return h.label
 *       .geometry({ align: "center" })
 *       .style({ fontSize: 96, fill: "#FFFFFF", opacity: Animation.progress(h.reads.time, { length: "0.4 seconds" }) })
 *       .children(text)
 *   },
 * })
 *
 * const Ball = Video.view({
 *   name: "Ball",
 *   props: Schema.Struct({ drop: Moment.Moment, land: Moment.Moment }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { drop, land } = h.props
 *     const fall = Animation.progress(h.reads.time, { start: drop, end: land })
 *     return h.ellipse
 *       .geometry({ at: { x: "50%", y: 100 + 800 * fall * fall }, anchor: "center", width: 120, height: 120 })
 *       .style({ fill: "#FFFFFF" })
 *   },
 * })
 *
 * const thud = Sound.synth("thud", {
 *   length: "0.4 seconds",
 *   points: { hit: "20 millis" },
 *   render: (age) => Math.sin(2 * Math.PI * 60 * age) * Math.exp(-age * 12),
 * })
 *
 * export default Film.make({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       yield* Film.shot(Title, Effect.as(Tempo.next("bar"), { text: "Una pelota" }))
 *       yield* Film.shot(
 *         Ball,
 *         Effect.gen(function* () {
 *           const drop = yield* Film.now
 *           yield* Effect.sleep("0.6 seconds")
 *           yield* Sound.play(thud, { sync: "hit" })
 *           const land = yield* Film.now
 *           yield* Effect.sleep("1 second")
 *           return { drop, land }
 *         }),
 *         { transition: Transition.fade("0.4 seconds") },
 *       )
 *     }),
 * }).pipe(Film.provide(Tempo.layer({ bpm: 96 })), Film.entry)
 * ```
 *
 * @category constructors
 */
export function make<
  E = never,
  R = never,
  const T extends Captions.Options = Captions.Options,
  const F extends VideoSettings = VideoSettings,
>(
  options: FixedOptions<E, R, F> & CheckCaptions<T>,
): Film<NoProps, Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError, Needs<R>>
/**
 * A film with input. The same decoded props determine the video format and the timeline.
 * Give `video` a fixed format or a pure function that returns the width, height and frame rate.
 * Read the result with `Film.format` before preparation or `prepared.video` afterwards.
 *
 * ```ts
 * import { Film, Video } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Card = Video.view({ name: "Card", view: (h) => h.group.style({ fill: "#164640" }) })
 * const film = Film.make({
 *   props: Schema.Struct({ vertical: Schema.Boolean }),
 *   video: ({ vertical }) => ({
 *     width: vertical ? 1080 : 1920,
 *     height: vertical ? 1920 : 1080,
 *     fps: 24,
 *   }),
 *   timeline: () => Film.shot(Card, { length: "2 seconds" }),
 * })
 * const portrait = Film.format(film, { vertical: true })
 * ```
 *
 * @category constructors
 */
export function make<
  Props,
  E = never,
  R = never,
  const T extends Captions.Options = Captions.Options,
  Input = unknown,
  const F extends VideoSettings = VideoSettings,
  const D extends VideoSettings = VideoSettings,
>(
  options: InputOptions<Props, E, R, Input, F, D> & CheckCaptions<T>,
): Film<
  Props,
  Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError,
  Needs<R>,
  HasDefaults<Input>
>
export function make<Props, E, R, Input>(options: FixedOptions<E, R> | InputOptions<Props, E, R, Input>) {
  type Failure = Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError
  const build = <P, I>(
    props: Schema.Codec<P, I>,
    video: VideoSettings | ((props: P) => VideoSettings),
    timeline: (props: P) => Effect.Effect<void, E, R>,
  ): Film<P, Failure, Needs<R>, boolean> =>
    new Internal.FilmImpl<P, Failure, Needs<R>, boolean>({
      video: typeof video === "function" ? video : () => video,
      props,
      prepare: (input, format) => prepare(options, format, timeline(input)),
    })
  return options.props === undefined
    ? build(NoProps, options.video, options.timeline)
    : build(options.props, options.video, options.timeline)
}
