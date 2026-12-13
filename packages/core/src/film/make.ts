import type * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Types from "effect/Types"
import type * as Captions from "../captions.ts"
import { type Film, type Format, NoProps } from "./value.ts"
import type { SceneTreeError } from "../effect-ui/renderer.ts"
import * as Internal from "./definition.ts"
import type { Timeline } from "./timeline.ts"
import type { InvalidValueError } from "./timing.ts"
import type * as Sources from "../pixels/sources.ts"
import * as Assets from "../assets/assets.ts"
import type * as Fonts from "../assets/fonts.ts"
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
  readonly props?: undefined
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
  /** The props `--input` gives as JSON, decoded with this Schema's JSON form. */
  readonly props: Schema.Codec<Props, Input>
  /** A fixed format or a pure function of the decoded props, evaluated before the timeline. */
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
   * The face for text without an explicit font. Omit for Inter. When Inter is unavailable,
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

export const make = (provider: Fonts.Provider) => {
  const load = Assets.load(provider)
  function make<
    E = never,
    R = never,
    const T extends Captions.Options = Captions.Options,
    const F extends VideoSettings = VideoSettings,
  >(
    options: FixedOptions<E, R, F> & CheckCaptions<T>,
  ): Film<NoProps, Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError, Needs<R>>
  function make<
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
  function make<Props, E, R, Input>(options: FixedOptions<E, R> | InputOptions<Props, E, R, Input>) {
    type Failure = Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError
    const build = <P, I>(
      props: Schema.Codec<P, I>,
      video: VideoSettings | ((props: P) => VideoSettings),
      timeline: (props: P) => Effect.Effect<void, E, R>,
    ): Film<P, Failure, Needs<R>, boolean> =>
      new Internal.FilmImpl<P, Failure, Needs<R>, boolean>({
        video: typeof video === "function" ? video : () => video,
        props,
        prepare: (input, format) => prepare(load, options, format, timeline(input)),
      })
    return options.props === undefined
      ? build(NoProps, options.video, options.timeline)
      : build(options.props, options.video, options.timeline)
  }
  return make
}
