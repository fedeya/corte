import * as Span from "./internal/span.ts"
import type * as Component from "effect/ui/Component"
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Formatter from "effect/Formatter"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"
import * as Scope from "effect/Scope"
import * as Struct from "effect/Struct"
import type * as Types from "effect/Types"
import * as Easing from "./easing.ts"
import type * as Captions from "./captions.ts"
import {
  type Film,
  Format,
  FrameError,
  FrameIndex,
  FrameOutOfRangeError,
  NestInsideItselfError,
  NoProps,
  type Prepared,
  type Spec,
  UnknownShotError,
} from "./internal/film-value.ts"
import * as Cut from "./cut.ts"
import type { Elements } from "./effect-ui/elements.ts"
import { PictureSizes, SceneTreeError } from "./effect-ui/renderer.ts"
import * as Internal from "./internal/film-impl.ts"
import * as Decoded from "./internal/decoded.ts"
import * as Tiles from "./internal/tiles.ts"
import * as DrawnBy from "./internal/drawn-by.ts"
import { pictureFit } from "./internal/picture-fit.ts"
import * as Measure from "./internal/measure.ts"
import { type Nest, NestTypeId } from "./internal/nest.ts"
import * as Nests from "./internal/nests.ts"
import {
  type Given,
  type Draw,
  type Drawer,
  drawerOf,
  drawWithProps,
  type TransitionDraw,
  type TransitionDrawer,
} from "./internal/film-render.ts"
import { nestFrame } from "./internal/footage-clip.ts"
import { findNest, outsideShot, overlayFrames } from "./internal/shots.ts"
import { captionsOf, unheard } from "./internal/film-sound.ts"
import * as Metrics from "./text/metrics.ts"
import * as Files from "./internal/files.ts"
import * as FilmTime from "./internal/film-time.ts"
import { layoutAt, shotsAt } from "./internal/cut.ts"
import { bounds, contains, endFrame, framesBefore, onLine, spanAt } from "./internal/frames.ts"
import * as Rate from "./internal/rate.ts"
import type { ReadsOnly } from "./internal/reads.ts"
import { idleChanges } from "./internal/changes.ts"
import { whole } from "./internal/whole.ts"
import {
  type Change,
  now as filmNow,
  countAt,
  frameLength,
  describeTarget,
  describeTempo,
  groupTarget,
  invalid,
  InvalidValueError,
  isTempo,
  makeNestRecorder,
  makeRecorder,
  type OpenOverlay,
  type OpenShot,
  type ShotLength,
  pickShot,
  type Filter,
  type Placed,
  type PlacedNest,
  type Recorder,
  registerKey,
  registerNest,
  registerTransition,
  refuse,
  registerView,
  type Request,
  Spoken,
  type Strip,
  type Take,
  type Target,
  targetKey,
  Timeline,
  voiceTarget,
  type Problem,
  type Timing,
  type Transition,
} from "./internal/timeline.ts"
import * as Wav from "./internal/wav.ts"
import * as Clock from "./internal/clock.ts"
import * as Moment from "./moment.ts"
import * as Sources from "./internal/sources.ts"
import type * as Pixels from "./pixels.ts"
import * as Assets from "./render/assets.ts"
import * as Laying from "./render/layout.ts"
import * as Scene from "./scene.ts"
import * as Sound from "./sound.ts"
import * as Speech from "./speech/synthesizer.ts"
import { Tempo } from "./tempo.ts"
import { boundOf as boundTransitionOf } from "./internal/transition-bound.ts"
import type * as TransitionModule from "./transition.ts"

// A film's timeline is an ordinary Effect, run in film time: `Effect.sleep` is a pause, `yield*` is
// "then", `Effect.all` with concurrency is "together", `Effect.repeat` with a Schedule is a rhythm,
// `Effect.race` cuts on whichever comes first, and a shot is a Scope. Laying it out runs it,
// synchronously, on a clock only waiting moves, and records what plays when.

export {
  Timing,
  Transition,
  Shot,
  ShotLength,
  Overlay,
  Placed,
  PlacedNest,
  Spoken,
  TempoChange,
  Change,
  Target,
  Strip,
  Problem,
  InvalidValueError,
} from "./internal/timeline.ts"
// Only `Film.layout` provides the timeline's service, so only its type is public: it's what `R` names.
export type { Timeline } from "./internal/timeline.ts"
// The film as a value, preparing it and a prepared film: `Film.Film`, `Film.provide`, `Film.entry`,
// `Film.prepare`, `Film.Prepared`, `Film.FrameIndex` and the errors a frame fails with.
export * from "./internal/film-value.ts"

/**
 * The film's moment now: one clock for the whole film, from its start.
 *
 * @category film time
 */
export const now: Effect.Effect<Moment.Moment, never, Timeline> = Effect.gen(function* () {
  yield* Timeline
  return yield* filmNow
})

/**
 * Waits until `moment`; at or past it, it doesn't wait.
 *
 * @category film time
 */
export const until = Effect.fnUntraced(function* (moment: Moment.Moment) {
  const here = yield* now
  if (Moment.isLessThan(here, moment)) yield* Effect.sleep(Moment.distance(here, moment))
})

/**
 * A view a film draws as a shot: corte's elements, reading what every shot has above it, the moment,
 * the fonts and the cut, and what its shot shares, `S`.
 *
 * @category type-level
 */
export type View<Name extends string, Props, Model, Msg, Events, S = never> = Component.Component<
  Name,
  Props,
  Model,
  Msg,
  Events,
  Given | S,
  Elements
>

// A union can have no common keys and still require props in every branch.
type PropsKeys<Props> = Props extends unknown ? keyof Props : never

type FieldlessProps<Props> = [Props, PropsKeys<Props>] extends [object, never]
  ? Record<never, never> extends Props
    ? true
    : false
  : false

/**
 * What a shot's program returns for its view: the props, or anything for a view whose Schema has no fields.
 *
 * @category type-level
 */
export type ShotValue<Props> = FieldlessProps<Props> extends true ? unknown : Props

/**
 * A view whose Schema has no fields: the only kind a shot that shares a value draws.
 *
 * @category type-level
 */
export type WithoutProps<Props> =
  FieldlessProps<Props> extends true
    ? unknown
    : { readonly "a shot that shares a value draws a view without props": never }

/**
 * How a shot is told apart, how it transitions in and how long it lasts: its `key`, its
 * `transition` and its `length`.
 *
 * @category models
 */
export interface ShotOptions {
  /**
   * The shot's name in the film, and no other shot's: the layout fails with a `DuplicateShotError`
   * when two share one. The view's name by default, so two shots of one view each take a key.
   * `corte timeline`, `--shot`, errors and `Cut.find` name the shot by it.
   */
  readonly key?: string | undefined
  /**
   * How this shot transitions in over the end of the shot before it, centred on the cut — e.g.
   * `Transition.fade("0.5 seconds")`, `Transition.iris("0.6 seconds", { at: { x: "30%", y: "60%" } })`,
   * or a transition defined with `Transition.make`. Without it, the shot cuts in.
   */
  readonly transition?: TransitionModule.Transition | undefined
  /**
   * How long it lasts, from its start, as a sound's `length` is how long it plays. Without it, as
   * long as its program.
   *
   * - A whole frame count, as `"2 frames"`: count the frame the shot starts in
   *   as its first, ending at the next frame boundary after the requested count.
   *   If the cut falls between samples, that first frame is already partly spent.
   * - A time span, as `"2 seconds"` or a Duration: exactly that long. A program that returns sooner is held to it. One that runs past
   *   it, by more than a microsecond, fails the layout with a `ShotOverrunError` that says by how
   *   much, so the cuts after it stay where they were. It isn't a timeout: the program isn't cut, as
   *   a line cut off mid-word isn't what a fixed length means.
   * - `{ atLeast }`: that long, or longer while its program runs, "at least" as a filmmaker says it;
   *   `corte timeline` says by how much it ran over.
   *
   * A length in bars is the tempo's when it's computed: set the tempo before the shot, then
   * `{ length: yield* Tempo.bars(2) }`; a shot with a length that changes the tempo inside it is
   * warned of. While the shot holds, what its program started in its Scope goes on, a loop included.
   */
  readonly length?: Moment.PictureSpan | { readonly atLeast: Moment.PictureSpan } | undefined
}

/**
 * A shot: its view on screen while its program runs, and what the program returns its props. The
 * shot lasts as long as its program, or the `length` it's given; what the program starts in its
 * Scope, such as a `Sound.loop`, stops with it, while a sound played once and a line said without
 * waiting play on past the cut, as long as they are. It returns what its program returns, so a
 * later shot can use a moment from an earlier one.
 *
 * If the view takes no props and nothing needs to happen in the shot, give it just a `length`:
 * `Film.shot(Title, { length: "3 seconds" })`. Add a program before the options when the shot
 * needs to play a sound, say a line, or give its view props.
 *
 * A shot cut short from outside, by `Effect.race` or a timeout, ends there, and one whose view
 * needs a value fails the layout unless its program returned it first. To cut an action short and
 * keep the shot's props, race inside the program and return them after it, or give the shot a
 * `length`: its program returns its props, and the shot holds them to its length.
 * The shot ends after its Scope closes, so cleanup that waits in film time can delay the cut.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Film, Moment, Video } from "corte-video"
 *
 * const Ball = Video.view({
 *   name: "Ball",
 *   props: Schema.Struct({ drop: Moment.Moment, land: Moment.Moment }),
 *   view: (h) => h.group(),
 * })
 *
 * // The ball drops a second in and lands 0.6 s later: its view gets both moments.
 * export const fall = Film.shot(
 *   Ball,
 *   Effect.gen(function* () {
 *     yield* Effect.sleep("1 second")
 *     const drop = yield* Film.now
 *     yield* Effect.sleep("0.6 seconds")
 *     return { drop, land: yield* Film.now }
 *   }),
 * )
 * ```
 *
 * @category shots
 */
export function shot<
  const Name extends string,
  Props,
  Model,
  Msg,
  Events,
  A extends NoInfer<ShotValue<Props>>,
  E = never,
  R = never,
  S = never,
>(
  view: View<Name, Props, Model, Msg, Events, S> &
    ReadsOnly<
      Exclude<S, Given>,
      "a shot's view reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut: share the rest, Film.shot(view, program, { shares: Key })",
      "a shot's view needs no service and no atom: give it what it needs as props, or share it"
    >,
  program: Effect.Effect<A, E, R>,
  options?: ShotOptions & { readonly shares?: never },
): Effect.Effect<A, E | InvalidValueError, Exclude<R, Scope.Scope> | Timeline>
/**
 * A shot with a length and no program. Its view takes no props.
 */
export function shot<const Name extends string, Props, Model, Msg, Events, S = never>(
  view: View<Name, Props, Model, Msg, Events, S> &
    ReadsOnly<
      Exclude<S, Given>,
      "a shot without a program reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut",
      "a shot's view needs no service and no atom: give it what it needs as props, or share it"
    > &
    (FieldlessProps<Props> extends true
      ? unknown
      : { readonly "give this shot a program that returns its view's props": never }),
  options: ShotOptions & {
    readonly length: NonNullable<ShotOptions["length"]>
    readonly shares?: never
    readonly [Effect.TypeId]?: never
  },
): Effect.Effect<void, InvalidValueError, Timeline>
/**
 * A shot that shares what its program returns with every component inside it, at any depth, under
 * the Effect UI key `shares`: they read it with `reads`, as they read `Video.Time`. Its view takes
 * no props. A component that reads a key its shot doesn't share doesn't compile.
 */
export function shot<
  const Name extends string,
  Props,
  Model,
  Msg,
  Events,
  const Owner extends string,
  A,
  E = never,
  R = never,
  S = never,
>(
  view: View<Name, Props, Model, Msg, Events, S> &
    ReadsOnly<
      Exclude<S, Given | Component.Shared<NoInfer<Owner>>>,
      "a shot's view reads only Video.Time, Video.Fonts, Video.Size, Cut.Cut and the key its shot shares",
      "a shot's view needs no service and no atom: give it what it needs in the value its shot shares"
    > &
    WithoutProps<Props>,
  program: Effect.Effect<A, E, R>,
  options: ShotOptions & { readonly shares: Component.SharedKey<Owner, A> },
): Effect.Effect<A, E | InvalidValueError, Exclude<R, Scope.Scope> | Timeline>
// The overloads check what a view reads and what a shot shares; past them, a view reads what every
// shot has, and a key's value is decoded with its own Schema.
export function shot<Props, A, E, R>(
  view: View<string, Props, unknown, unknown, unknown>,
  programOrOptions: Effect.Effect<A, E, R> | ShotOptions,
  programOptions?: ShotOptions & { readonly shares?: Component.SharedKey<string, unknown> | undefined },
): Effect.Effect<A | void, E | InvalidValueError, Exclude<R, Scope.Scope> | Timeline> {
  const hasProgram = Effect.isEffect(programOrOptions)
  const program: Effect.Effect<A | void, E, R> = hasProgram ? programOrOptions : Effect.void
  const options = hasProgram ? (programOptions ?? {}) : programOrOptions
  return Effect.gen(function* () {
    const recorder = yield* Timeline
    const name = view.definition.name
    const key = options.key ?? name
    if (hasProgram && programOptions === undefined && "length" in programOrOptions) {
      return yield* refuse(
        "shot",
        `The shot "${key}" was given an Effect with a length: put the length in a separate options object`,
      )
    }
    const needsProps = hasFields(view.props)
    if (!hasProgram && needsProps) {
      return yield* refuse("shot", `The shot "${key}" needs a program that returns its view's props`)
    }
    registerView(recorder, name, view)
    const shares = hasProgram ? programOptions?.shares : undefined
    if (shares !== undefined) registerKey(recorder, shares)
    const transition =
      options.transition === undefined ? undefined : yield* transitionOf(recorder, key, options.transition)
    const start = yield* filmNow
    const planned = options.length === undefined ? undefined : yield* lengthOf(key, start, options.length, recorder)
    const record: OpenShot = {
      key,
      view: name,
      needsValue: shares !== undefined || needsProps,
      start,
      end: undefined,
      value: undefined,
      outcome: "running",
      ...(transition === undefined ? {} : { transition }),
      ...(planned === undefined ? {} : { length: planned.length }),
    }
    recorder.shots.push(record)
    if (!recorder.drawers.has(record.key)) {
      recorder.drawers.set(record.key, drawerOf(view, shares, shares?.sharesSchema))
    }
    // What the program returns is the shot's as it returns, so a shot cut short while it holds to its
    // length still has it. Recorded encoded, with the view's or the key's own Schema, and decoded where
    // it's drawn: a value that doesn't encode leaves the shot nothing to draw, and the layout fails.
    // The shot holds in the program's Scope, so what the program started goes on while it does.
    const held = Effect.gen(function* () {
      const value = yield* Effect.provideService(program, InShot, record.key)
      const encoded = record.needsValue
        ? encode(record.key, shares !== undefined ? shares.sharesSchema : view.props, value)
        : Result.succeed({})
      if (Result.isFailure(encoded)) yield* invalid("shot", encoded.failure)
      else if (shares !== undefined) record.value = { _tag: "Shares", shares: shares.name, value: encoded.success }
      else record.value = { _tag: "Props", props: encoded.success }
      if (planned !== undefined) yield* until(planned.due)
      return value
    })
    // However it ends, the shot ends there: returned, failed, or cut short.
    return yield* Effect.scoped(held).pipe(
      Effect.onExit((exit) =>
        Effect.map(filmNow, (end) => {
          record.end = end
          record.outcome = Exit.isSuccess(exit) ? "returned" : Exit.hasInterrupts(exit) ? "interrupted" : "failed"
          const refused = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none()
          if (Option.isSome(refused) && refused.value instanceof InvalidValueError) record.refused = refused.value
        }),
      ),
    )
  })
}

/**
 * What an overlay of a view with props `Props` is given: its props, encoded with its view's Schema,
 * which a view without props, or with only optional ones, may leave out; and its `key`, its view's
 * name unless given, which tells it apart in `Timing.overlays` and `corte timeline`.
 *
 * @category models
 */
export type OverlayOptions<Props = Record<never, never>> = { readonly key?: string | undefined } & (Record<
  never,
  never
> extends Props
  ? { readonly props?: Props | undefined }
  : { readonly props: Props })

/**
 * An overlay on screen: where it started, and how to take it off before its Scope closes.
 *
 * @category models
 */
export interface Overlaying {
  /** Where it started. */
  readonly start: Moment.Moment
  /**
   * Takes it off now, if it's still on, as `Sound.Looping`'s `stop` stops a loop. Taken off again,
   * or once its Scope has closed, nothing changes.
   */
  readonly stop: Effect.Effect<void, never, Timeline>
}

// The shot whose program a part of the timeline runs in, by key: what an overlay started there is
// part of. None outside every shot, and in a nest until one of its own starts.
const InShot = Context.Reference<string | undefined>("corte/Film/InShot", { defaultValue: () => undefined })

/**
 * Draws `view` over the film from now until the Scope it was started in closes, and goes on at once,
 * as `Sound.loop` plays. `stop` takes it off sooner.
 *
 * - **Started in a shot's program,** it's part of that shot: on until the shot's cut, over the
 *   shot's own picture, and blended with it through the shot's transitions, as a name over an
 *   interview is. `Film.still` draws the shot with it. The overlay's `Video.ref`s can read its own
 *   drawing's IDs and those of the shot's picture. Give the target an ID known to both views,
 *   for example one passed to both through props.
 * - **Started outside every shot,** it's over the film: above every shot, and drawn once over a
 *   transition, whole, as a logo all film long is. One started in an `Effect.scoped` around a few
 *   shots is on across them.
 * - Of each kind, a later overlay is drawn over an earlier one; captions are drawn over them all.
 * - Its view reads what a shot's reads: its `Video.Time` counts from the overlay's own start, over
 *   its own span, so a view can animate its entrance and its exit.
 * - Its props are given here, encoded with its view's Schema, as a shot's program returns them;
 *   props that don't encode fail with `Film.InvalidValueError`.
 * - The film's end ends it. One that's on no frame, started past the end or taken off within a
 *   frame, is warned of.
 *
 * `Timing.overlays` lists them, with the shot each was started in, and `corte timeline` shows them.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Film, Transition, Video } from "corte-video"
 *
 * const Logo = Video.view({
 *   name: "Logo",
 *   view: (h) => h.group.overlap({ padding: 40, align: { x: "end", y: "start" } }).children(h.label.children("corte")),
 * })
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ name: Schema.String }),
 *   view: (h) => {
 *     const { name } = h.props
 *     return h.group.overlap({ padding: { x: 120, y: 80 }, align: { x: "start", y: "end" } }).children(h.label.children(name))
 *   },
 * })
 * const Black = Video.view({ name: "Black", view: (h) => h.group() })
 *
 * export const timeline = Effect.gen(function* () {
 *   // Over the film: started outside every shot, it's on all film long, whole through the fade.
 *   yield* Film.overlay(Logo)
 *   for (const name of ["Ada", "Grace"]) {
 *     yield* Film.shot(
 *       Black,
 *       Effect.gen(function* () {
 *         // Part of this shot: it fades out with it.
 *         yield* Film.overlay(Title, { props: { name } })
 *         yield* Effect.sleep("3 seconds")
 *       }),
 *       { key: name, transition: Transition.fade("1 second") },
 *     )
 *   }
 * })
 * ```
 *
 * @category overlays
 */
export function overlay<const Name extends string, Props, Model, Msg, Events, S = never>(
  view: View<Name, Props, Model, Msg, Events, S> &
    ReadsOnly<
      Exclude<S, Given>,
      "an overlay's view reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut",
      "an overlay's view needs no service and no atom: give it what it needs as props"
    >,
  ...options: Record<never, never> extends Props
    ? [options?: OverlayOptions<NoInfer<Props>>]
    : [options: OverlayOptions<NoInfer<Props>>]
): Effect.Effect<Overlaying, InvalidValueError, Timeline | Scope.Scope>
export function overlay<Props>(
  view: View<string, Props, unknown, unknown, unknown>,
  options?: { readonly key?: string | undefined; readonly props?: Props | undefined },
): Effect.Effect<Overlaying, InvalidValueError, Timeline | Scope.Scope> {
  return startOverlay(view, options ?? {})
}

const startOverlay = Effect.fnUntraced(function* <Props>(
  view: View<string, Props, unknown, unknown, unknown>,
  options: { readonly key?: string | undefined; readonly props?: Props | undefined },
) {
  const recorder = yield* Timeline
  const name = view.definition.name
  registerView(recorder, name, view)
  const key = options.key ?? name
  // Recorded encoded, as a shot's props are, and decoded where it's drawn; a view whose props are all
  // optional may be given none, and props given, `null` included, are its Schema's to judge.
  const encoded = hasFields(view.props)
    ? Schema.encodeUnknownExit(Schema.toCodecJson(view.props))(options.props === undefined ? {} : options.props)
    : Exit.succeed({})
  if (Exit.isFailure(encoded)) {
    return yield* refuse(
      "overlay",
      `The props given the overlay "${key}" don't encode with its view's Schema: ${Cause.pretty(encoded.cause)}`,
    )
  }
  const shot = yield* InShot
  const record: OpenOverlay = {
    key,
    view: name,
    start: yield* filmNow,
    end: undefined,
    props: encoded.value,
    ...(shot === undefined ? {} : { shot }),
  }
  recorder.overlays.push(record)
  // One view draws one way: what tells two overlays of it apart is their props.
  if (!recorder.overlayDrawers.has(name)) recorder.overlayDrawers.set(name, drawerOf(view, undefined, undefined))
  const stop = Effect.map(filmNow, (here) => {
    if (record.end === undefined) record.end = here
  })
  yield* Effect.addFinalizer(() => stop)
  const overlaying: Overlaying = { start: record.start, stop }
  return overlaying
})

// Whether a shot's length is a least one, held longer while its program runs.
const isAtLeast = (length: NonNullable<ShotOptions["length"]>): length is { readonly atLeast: Moment.PictureSpan } =>
  typeof length === "object" && "atLeast" in length

const unreadSpan = (input: unknown) =>
  `${Formatter.format(input)}. Give a time such as "2 seconds", a Duration or a whole frame count such as "2 frames"`

// A shot's length, some time and finite. Another fails the shot.
const lengthOf = Effect.fnUntraced(function* (
  key: string,
  start: Moment.Moment,
  length: NonNullable<ShotOptions["length"]>,
  recorder: Recorder,
) {
  const input = isAtLeast(length) ? length.atLeast : length
  const frames = Span.frames(input)
  const span =
    frames === undefined
      ? Span.parse(input)
      : Option.some(yield* frameLength(recorder, "shot", `The shot "${key}"`, start, frames))
  if (Option.isNone(span)) return yield* refuse("shot", `The shot "${key}" lasts ${unreadSpan(input)}`)
  if (!Duration.isFinite(span.value) || !Duration.isPositive(span.value)) {
    return yield* refuse(
      "shot",
      `The shot "${key}" lasts ${String(input)}: a shot's length is some time, finite and more than none. Leave length out for a shot as long as its program`,
    )
  }
  const due = Option.flatMap(Moment.make(span.value), (offset) => Moment.fromFlicks(start.flicks + offset.flicks))
  if (Option.isNone(due)) {
    return yield* refuse("shot", `The shot "${key}" lasts ${String(input)}: its end is too far into the film`)
  }
  const planned: ShotLength = { _tag: isAtLeast(length) ? "AtLeast" : "Exactly", duration: span.value }
  return { length: planned, due: due.value }
})

const decodeEasing = Schema.decodeUnknownResult(Easing.Easing)

// A shot's transition: any `Transition` value (built-in or made with `Transition.make`), over a
// finite positive span and an optional easing. Another fails the shot.
const transitionOf = Effect.fnUntraced(function* (
  recorder: Recorder,
  key: string,
  given: NonNullable<ShotOptions["transition"]>,
) {
  const bound = boundTransitionOf(given)
  if (bound === undefined) {
    return yield* refuse(
      "transition",
      `The shot "${key}" was given a transition that wasn't made with Transition (use Transition.fade("0.5 seconds"), Transition.iris(...), or one made with Transition.make). Leave transition out for a cut`,
    )
  }
  if (bound.name.length === 0) {
    return yield* refuse(
      "transition",
      `The shot "${key}" uses an unnamed transition: give Transition.make a non-empty name`,
    )
  }
  const frames = Span.frames(bound.over)
  if (frames !== undefined) yield* countAt(recorder, "transition", `The transition into "${key}"`)
  const over: Option.Option<Transition["over"]> =
    frames === undefined ? Span.parse(bound.over) : Option.some({ frames })
  if (Option.isNone(over)) {
    return yield* refuse("transition", `The shot "${key}" transitions over ${unreadSpan(bound.over)}`)
  }
  if (
    Duration.isDuration(over.value)
      ? !Duration.isFinite(over.value) || Duration.toMillis(over.value) <= 0
      : over.value.frames <= 0
  ) {
    return yield* refuse(
      "transition",
      `The shot "${key}" transitions over ${String(bound.over)}: a transition takes some time, finite and more than none. Leave transition out for a cut`,
    )
  }
  const easing = decodeEasing(bound.easing === undefined ? Easing.linear : bound.easing)
  if (Result.isFailure(easing)) {
    return yield* refuse(
      "transition",
      `The transition "${bound.name}" needs an Easing curve, such as Easing.easeOut: ${easing.failure.message}`,
    )
  }
  const encoded = bound.encodeProps(bound.props, bound.explicit)
  if (Result.isFailure(encoded)) return yield* refuse("transition", encoded.failure)
  registerTransition(recorder, bound.name, bound.definition)
  if (!recorder.transitionDrawers.has(bound.name)) {
    recorder.transitionDrawers.set(bound.name, bound.drawer)
  }
  return {
    name: bound.name,
    props: encoded.success,
    over: over.value,
    ...(bound.easing === undefined ? {} : { easing: easing.success }),
  } satisfies Transition
})

// A view takes props only when its Schema has fields: one without ignores what its program returns.
const hasFields = (schema: Schema.Top) => {
  const ast = schema.ast
  return !SchemaAST.isObjects(ast) || ast.propertySignatures.length > 0 || ast.indexSignatures.length > 0
}

// Encodes what a shot returned, as JSON; what doesn't encode says why, and the layout fails with it.
const encode = (
  key: string,
  schema: Schema.Codec<unknown, unknown> | undefined,
  value: unknown,
): Result.Result<unknown, string> => {
  // Effect UI's keys made with `Component.sharedKey` always have one; a film records what's shared, so it needs it.
  if (schema === undefined) {
    return Result.fail(`The shot "${key}" shares under a key without a Schema: a film records what it shares`)
  }
  const encoded = Schema.encodeUnknownExit(Schema.toCodecJson(schema))(value)
  if (Exit.isSuccess(encoded)) return Result.succeed(encoded.value)
  return Result.fail(`What the shot "${key}" returned doesn't encode with its Schema: ${Cause.pretty(encoded.cause)}`)
}

// ---------------------------------------------------------------------------
// Why a layout fails.
// ---------------------------------------------------------------------------

/**
 * The timeline waited on something film time can't move, and nothing in it was left to move time:
 * something outside the film, such as a file, a request or a promise, or something in it that never
 * happens, such as a `Deferred` nothing completes or `Effect.never`. `shot` is the key of the shot
 * still running it waited in, if any; a shot's own errors call it `key`. Film time doesn't wait on
 * the real world, and a layout may run the timeline more than once, so what the timeline reads from
 * outside is prepared before it: in a Layer given with `Film.provide`, built once, whose
 * service the timeline reads.
 *
 * @category errors
 */
export class WaitsOutsideError extends Schema.TaggedError<WaitsOutsideError>("corte/Film/WaitsOutsideError")(
  "WaitsOutsideError",
  { at: Moment.Moment, shot: Schema.optionalKey(Schema.String) },
) {
  override get message(): string {
    const where = this.shot === undefined ? "" : `In the shot "${this.shot}", `
    const when = `${where}at ${Moment.toSeconds(this.at)} s`
    return `${when.charAt(0).toUpperCase()}${when.slice(1)} the timeline waits on something film time can't move: something outside the film, such as a file, a request or a promise, or something in it that never happens, such as a Deferred nothing completes or Effect.never. Prepare what it reads from outside before the film: build it in a Layer given with Film.provide, which runs once, before film time starts, and read its service in the timeline`
  }
}

/**
 * The timeline waited forever: an infinite `Duration`, or one past what a moment holds.
 *
 * @category errors
 */
export class WaitsForeverError extends Schema.TaggedError<WaitsForeverError>("corte/Film/WaitsForeverError")(
  "WaitsForeverError",
  { at: Moment.Moment },
) {
  override get message(): string {
    return `At ${Moment.toSeconds(this.at)} s the timeline waits forever: an infinite Duration, or a tempo that isn't one`
  }
}

/**
 * The timeline was still running at the longest a film lays out, six hours.
 *
 * @category errors
 */
export class TooLongError extends Schema.TaggedError<TooLongError>("corte/Film/TooLongError")("TooLongError", {
  at: Moment.Moment,
}) {
  override get message(): string {
    return `The timeline is still running at ${Moment.toSeconds(this.at)} s, the longest a film lays out: a loop that never ends?`
  }
}

/**
 * The timeline kept working at one moment without letting time move: a loop that never waits.
 *
 * @category errors
 */
export class StuckError extends Schema.TaggedError<StuckError>("corte/Film/StuckError")("StuckError", {
  at: Moment.Moment,
}) {
  override get message(): string {
    return `At ${Moment.toSeconds(this.at)} s the timeline keeps working without letting time move: a loop whose every pass waits no time?`
  }
}

/**
 * The timeline interrupted itself, as with `Effect.interrupt`: a film ends when its timeline
 * returns.
 *
 * @category errors
 */
export class InterruptedError extends Schema.TaggedError<InterruptedError>("corte/Film/InterruptedError")(
  "InterruptedError",
  {},
) {
  override get message(): string {
    return "The timeline interrupted itself: a film ends when its timeline returns"
  }
}

/**
 * Two shots were on screen at once: one inside another, or two started together.
 *
 * @category errors
 */
export class ShotsOverlapError extends Schema.TaggedError<ShotsOverlapError>("corte/Film/ShotsOverlapError")(
  "ShotsOverlapError",
  { first: Schema.String, second: Schema.String },
) {
  override get message(): string {
    return `The shots "${this.first}" and "${this.second}" overlap: a shot inside another, or two started together`
  }
}

/**
 * A stretch of the film had no shot on screen.
 *
 * @category errors
 */
export class NoPictureError extends Schema.TaggedError<NoPictureError>("corte/Film/NoPictureError")("NoPictureError", {
  from: Moment.Moment,
  to: Moment.Moment,
}) {
  override get message(): string {
    return `Nothing is on screen from ${Moment.toSeconds(this.from)} s to ${Moment.toSeconds(this.to)} s`
  }
}

/**
 * A shot's program ended where it started, so the shot lasts no time.
 *
 * @category errors
 */
export class EmptyShotError extends Schema.TaggedError<EmptyShotError>("corte/Film/EmptyShotError")("EmptyShotError", {
  key: Schema.String,
}) {
  override get message(): string {
    return `The shot "${this.key}" lasts no time: its program ended where it started`
  }
}

/**
 * Two shots had one key: give each a key of its own with `{ key }`.
 *
 * @category errors
 */
export class DuplicateShotError extends Schema.TaggedError<DuplicateShotError>("corte/Film/DuplicateShotError")(
  "DuplicateShotError",
  { key: Schema.String },
) {
  override get message(): string {
    return `Two shots have the key "${this.key}": give each a key of its own`
  }
}

/**
 * Two different views, keys or sounds had one name, or a sound had the name of a video whose sound
 * `Footage.play` plays: the film finds each by its name.
 *
 * @category errors
 */
export class DuplicateNameError extends Schema.TaggedError<DuplicateNameError>("corte/Film/DuplicateNameError")(
  "DuplicateNameError",
  {
    kind: Schema.Literals(["view", "key", "sound", "voice", "group", "footage", "nest", "transition"]),
    named: Schema.String,
  },
) {
  override get message(): string {
    if (this.kind === "nest") {
      return `A nest is named "${this.named}", as another nest, a video or a sound of the film is: Footage.play finds each by its name, so give the nest a name of its own`
    }
    if (this.kind === "footage") {
      return `A sound and a video are both named "${this.named}": a video's sound, played by Footage.play, goes by the video's name, so give the sound another name, or play the video's sound with Footage.play alone`
    }
    const advice =
      this.kind === "sound"
        ? "so make each once, as a value, and make sounds that differ by a value with Sound.make(name, { args }, …), which gives the same args the same sound"
        : "so make each once and give it a name of its own"
    return `Two different ${this.kind}s are named "${this.named}": the film finds each by its name, ${advice}`
  }
}

/**
 * A shot that needs what its program returns, its view's props or the value it shares, was cut
 * short from outside, by a race or a timeout, at `at`, before its program returned it.
 *
 * @category errors
 */
export class ShotCutShortError extends Schema.TaggedError<ShotCutShortError>("corte/Film/ShotCutShortError")(
  "ShotCutShortError",
  { key: Schema.String, at: Moment.Moment },
) {
  override get message(): string {
    return `The shot "${this.key}" was cut short at ${secondsAt(this.at)}, before its program returned what its view needs: its props, or the value it shares. Race inside its program and return them after, or return them first and give the shot a length to hold them to`
  }
}

/**
 * A shot given an exact `length` whose program ran past it: it would have moved every cut after it.
 * `lines` are the lines its program waited on that ended past its length. With `running`, its program
 * was still running at `end`, when the timeline stopped: it never ends.
 *
 * @category errors
 */
export class ShotOverrunError extends Schema.TaggedError<ShotOverrunError>("corte/Film/ShotOverrunError")(
  "ShotOverrunError",
  {
    key: Schema.String,
    length: Schema.Duration,
    start: Moment.Moment,
    end: Moment.Moment,
    lines: Schema.Array(
      Schema.Struct({ voice: Spoken.fields.voice, text: Spoken.fields.text, end: Spoken.fields.end }),
    ),
    running: Schema.optionalKey(Schema.Boolean),
  },
) {
  override get message(): string {
    const ran = Moment.distance(this.start, this.end)
    const over = Duration.subtract(ran, this.length)
    const lines = this.lines.map(({ voice, text, end }) => `"${voice}" says "${text}" to ${secondsAt(end)}`)
    const exactly = `The shot "${this.key}" lasts exactly ${seconds(this.length)}, to ${secondsAt(Moment.add(this.start, this.length))}`
    if (this.running === true) {
      return `${exactly}, but its program was still running at ${secondsAt(this.end)}, when the timeline stopped: it never ends. End it inside the program, as Effect.race with Film.until does, or start what never ends outside the shot`
    }
    return (
      `${exactly}, but its program ran ${seconds(ran)}, to ${secondsAt(this.end)}: ${seconds(over)} over` +
      (lines.length === 0 ? "" : `. Past its length, ${lines.join(", and ")}`) +
      `. Shorten what it does, cut it short inside its program, as Effect.race with Film.until does, or give it length: { atLeast } to let it run on and move the cuts after it`
    )
  }
}

/**
 * A shot that needs what its program returns, its view's props or the value it shares, failed, and
 * the failure was recovered, before its program returned it.
 *
 * @category errors
 */
export class ShotFailedError extends Schema.TaggedError<ShotFailedError>("corte/Film/ShotFailedError")(
  "ShotFailedError",
  { key: Schema.String },
) {
  override get message(): string {
    return `The shot "${this.key}" failed before its program returned what its view needs: its props, or the value it shares`
  }
}

/**
 * A shot was still running when the timeline returned: one forked and never waited for.
 *
 * @category errors
 */
export class ShotUnfinishedError extends Schema.TaggedError<ShotUnfinishedError>("corte/Film/ShotUnfinishedError")(
  "ShotUnfinishedError",
  { key: Schema.String },
) {
  override get message(): string {
    return `The shot "${this.key}" was still running when the timeline returned: wait for it, or start it in the timeline's own flow`
  }
}

/**
 * The first shot entered with a transition, with no shot before it to enter over.
 *
 * @category errors
 */
export class NothingToTransitionFromError extends Schema.TaggedError<NothingToTransitionFromError>(
  "corte/Film/NothingToTransitionFromError",
)("NothingToTransitionFromError", { key: Schema.String }) {
  override get message(): string {
    return `The shot "${this.key}" enters with a transition, and it's the first: there's nothing to enter over`
  }
}

// A transition has to fit the picture even when the shot starts between samples.
// Check a frame-counted edit at layout, others when a film puts them on frames.
const transitionProblem = (shots: ReadonlyArray<Cut.Shot>, fps: Moment.FrameRate) => {
  const share = (over: Transition["over"] | undefined, incoming: boolean) =>
    over === undefined
      ? Duration.zero
      : Duration.isDuration(over)
        ? Duration.divideUnsafe(over, 2)
        : Duration.seconds((incoming ? Math.ceil(over.frames / 2) : Math.floor(over.frames / 2)) / fps)
  for (const [index, shot] of shots.entries()) {
    const next = shots[index + 1]
    const entering = shot.transition
    const leaving = next?.transition
    const enteredUntil = entering === undefined ? shot.startFrame : endFrame(entering)
    const leavingFrom = leaving === undefined ? endFrame(shot) : leaving.startFrame
    if (
      enteredUntil > leavingFrom ||
      (leaving !== undefined &&
        !Duration.isDuration(leaving.over) &&
        Math.floor(leaving.over.frames / 2) > shot.durationInFrames)
    ) {
      return new TransitionTooLongError({
        key: shot.key,
        length: Duration.seconds(shot.durationInFrames / fps),
        entering: share(entering?.over, true),
        leaving: share(leaving?.over, false),
        ...(next?.transition === undefined ? {} : { next: next.key }),
      })
    }
  }
  return undefined
}

/**
 * A shot is too short for its transitions. Each transition spans the cut, with an odd frame
 * going to the incoming shot. Together the two shares exceed the shot's length. `key` is that shot,
 * `next` the one whose entrance it also covers. A film checks it again on its frames, where a shot
 * lasts from the frame its start falls in to the one the next shot's does, a little less than it was
 * laid out at times: `length` is then how long it's on screen.
 *
 * @category errors
 */
export class TransitionTooLongError extends Schema.TaggedError<TransitionTooLongError>(
  "corte/Film/TransitionTooLongError",
)("TransitionTooLongError", {
  key: Schema.String,
  /** How long the shot lasts. */
  length: Schema.Duration,
  /** Its share of its own entrance: zero when it cuts in. */
  entering: Schema.Duration,
  /** Its share of the next shot's entrance: zero when the next one cuts in, or there is none. */
  leaving: Schema.Duration,
  next: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    const parts = [
      ...(Duration.isZero(this.entering) ? [] : [`its entrance takes ${seconds(this.entering)}`]),
      ...(Duration.isZero(this.leaving)
        ? []
        : [`the entrance of "${this.next ?? "the next shot"}" takes ${seconds(this.leaving)}`]),
    ]
    return `The shot "${this.key}" lasts ${seconds(this.length)}, and its transitions take ${seconds(Duration.sum(this.entering, this.leaving))} of it: ${parts.join(", and ")}. Make the shot longer or shorten a transition`
  }
}

/**
 * A voice couldn't say its lines: its model isn't installed, or failed. `voice` is its key, `lines`
 * what it was asked to say, and `cause` its error, which says what to do.
 *
 * @category errors
 */
export class UnsaidError extends Schema.TaggedError<UnsaidError>("corte/Film/UnsaidError")("UnsaidError", {
  voice: Schema.String,
  lines: Schema.Array(Schema.String),
  cause: Speech.SpeechError,
}) {
  override get message(): string {
    const [first] = this.lines
    const what = this.lines.length === 1 && first !== undefined ? `"${first}"` : `its ${this.lines.length} lines`
    return `"${this.voice}" couldn't say ${what}: ${this.cause.message}`
  }
}

/**
 * Every run of the timeline met lines it had no takes for, as many runs as a layout makes. A line's
 * length is known once it's said, so the layout runs again with its take: a line whose text depends
 * on how long others last can keep asking for new ones.
 *
 * @category errors
 */
export class TakesKeepChangingError extends Schema.TaggedError<TakesKeepChangingError>(
  "corte/Film/TakesKeepChangingError",
)("TakesKeepChangingError", { runs: Schema.Int, lines: Schema.Array(Schema.String) }) {
  override get message(): string {
    const said = this.lines
      .slice(0, 3)
      .map((line) => `"${line}"`)
      .join(", ")
    return `Each of the timeline's ${this.runs} runs met lines it had no take for, the last ${said}${this.lines.length > 3 ? ", …" : ""}: what a line says mustn't change from one run to the next, as it does when it depends on how long other lines last`
  }
}

const seconds = (span: Duration.Duration) => {
  const count = Number(Duration.toSeconds(span).toFixed(3))
  return `${count} ${count === 1 ? "second" : "seconds"}`
}

// A moment as an error says it: seconds into the film, to the millisecond.
const secondsAt = (moment: Moment.Moment) => `${Number(Moment.toSeconds(moment).toFixed(3))} s`

/**
 * A film's timeline put no shot on screen: a film lasts as long as its picture, so a timeline with
 * no shot isn't one.
 *
 * @category errors
 */
export class NoShotsError extends Schema.TaggedError<NoShotsError>("corte/Film/NoShotsError")("NoShotsError", {}) {
  override get message(): string {
    return "The timeline put no shot on screen: a film lasts as long as its picture, so start one with Film.shot"
  }
}

/**
 * Why a film can't be laid out.
 *
 * @category errors
 */
const LayoutReason = Schema.Union([
  WaitsOutsideError,
  WaitsForeverError,
  TooLongError,
  StuckError,
  InterruptedError,
  ShotsOverlapError,
  NoPictureError,
  EmptyShotError,
  DuplicateShotError,
  DuplicateNameError,
  ShotCutShortError,
  ShotOverrunError,
  ShotFailedError,
  ShotUnfinishedError,
  InvalidValueError,
  NothingToTransitionFromError,
  TransitionTooLongError,
  NoShotsError,
  UnsaidError,
  TakesKeepChangingError,
])

/**
 * Why a film can't be laid out, or one of its nests: `nest` is then the nest's name, as `Film.nest`
 * was given it, and the moments `reason` holds are the nest's own, from its zero, not the film's.
 *
 * @category errors
 */
export class LayoutError extends Schema.TaggedError<LayoutError>("corte/Film/LayoutError")("LayoutError", {
  reason: LayoutReason,
  /** The nest that can't be laid out, when it's a nest and not the film. */
  nest: Schema.optionalKey(Schema.String),
}) {
  override readonly cause = this.reason

  override get message(): string {
    const why = this.reason.message
    if (this.nest === undefined) return why
    return this.reason._tag === "WaitsOutsideError"
      ? `The nest "${this.nest}" can't be laid out: ${why}. A nest is laid out whole where Film.nest is called, before the film goes on, so it can't wait on the film's timeline either: pass it what it needs as a value`
      : `The nest "${this.nest}" can't be laid out: ${why}`
  }
}

const fail = (reason: LayoutError["reason"]) => Effect.fail(new LayoutError({ reason }))

// ---------------------------------------------------------------------------
// Laying a timeline out.
// ---------------------------------------------------------------------------

/**
 * A film laid out: its `Timing`, which is data, and what its names stand for, for the renderer and the mix.
 *
 * @category models
 */
export interface Layout {
  readonly timing: Timing
  /** The views its shots draw, by name. */
  readonly views: ReadonlyMap<string, Component.Any>
  /** The Effect UI keys its shots share values under, by name. */
  readonly keys: ReadonlyMap<string, Component.SharedKey.Any>
  /**
   * The sounds it plays, by name. The sound of the footage it plays is decoded once it's laid out,
   * by `Film.make`: a layout of its own has the placements, not those sounds.
   */
  readonly sounds: ReadonlyMap<string, Sound.Sound>
  /** The WAV of each line's take, by the key `Timing`'s lines give. */
  readonly takes: ReadonlyMap<string, Uint8Array>
  /** The nests it lays out, by the name `Film.nest` gave each: its size and its own `Timing`. */
  readonly nests: ReadonlyMap<string, { readonly size: Scene.Viewport; readonly timing: Timing }>
}

/** The longest a film lays out. */
const longest = Moment.makeUnsafe("6 hours")

/** How much may happen at one instant before the timeline is taken for stuck. */
const tasksPerInstant = 100_000

/** How many times a layout runs a timeline to learn how long its lines last. */
const runs = 8

/**
 * Lays a film out: runs its timeline in film time, synchronously, and returns when every shot and
 * sound starts and ends. It runs on corte's own clock, scheduler and random generator, whatever the
 * caller's are: a layout depends only on the film, seeded, the same every time. What the timeline
 * needs besides is provided around it, built before film time starts.
 *
 * What a timeline may do, and what it can't count on:
 *
 * - `Effect.sleep` moves film time, not the wall's, and `Clock` reads film time. `Random` is seeded,
 *   the same on every layout.
 * - A wait on the real world, a file, a request or a promise, never ends in film time: the layout
 *   fails with `WaitsOutsideError`, naming the shot it waited in.
 * - `Film.prepare` reads files for `Assets.info`, `Footage.play`, `Sound.play` and `Sound.loop` between runs.
 *   With `Film.layout` alone, provide the loaded files through `Assets.Assets` before layout.
 * - The timeline may run up to eight times while its voices say lines it met
 *   without a take: each run lays out with what the last one learned, and the last is the layout.
 *   What it places, shots, sounds and lines, is kept from the last run only; anything else it does,
 *   a counter, a log, a write, happens once a run.
 * - So what the timeline needs from outside is prepared before it, in a Layer around it (with
 *   `Film.provide` in a film), built once, and read in the timeline as a service.
 *
 * Give `{ fps: 24 }` for a timeline that counts picture frames. `Film.make` supplies
 * the rate itself. To revise the rate of a frame-counted edit, run its timeline again.
 *
 * @category laying out
 */
export const layout = <E, R>(
  timeline: Effect.Effect<void, E, R>,
  options?: { readonly fps: number },
): Effect.Effect<Layout, LayoutError | Exclude<E, InvalidValueError>, Exclude<Exclude<R, Scope.Scope>, Timeline>> =>
  Effect.gen(function* () {
    let fps: Moment.FrameRate | undefined
    if (options !== undefined) {
      const rate = Schema.decodeOption(Moment.FrameRate)(options.fps)
      if (Option.isNone(rate)) {
        return yield* fail(new InvalidValueError({ what: "shot", detail: Rate.problem(options.fps) }))
      }
      fps = rate.value
    }
    const { layout } = yield* run(timeline, fps)
    return layout
  })

// Lays a film out, and keeps what draws each of its shots, for `Film.make`. A line lasts as
// long as its take, which its voice says between runs: a run that meets lines without takes guesses
// how long they last, and the layout asks for them and runs the timeline again, until one meets none.
const run = Effect.fnUntraced(function* <E, R, Failure = never>(
  timeline: Effect.Effect<void, E, R>,
  fps: Moment.FrameRate | undefined,
  read?: (provisional: boolean) => Effect.Effect<boolean, Failure>,
) {
  const context = yield* Effect.context<Exclude<Exclude<R, Scope.Scope>, Timeline>>()
  const takes = new Map<string, Take>()
  for (let round = 1; ;) {
    const { recorder, outcome } = yield* once(timeline, context, takes, fps)
    // A file may be chosen by the duration of a line. Discard requests
    // made with guessed durations and discover them again with the takes.
    const { requests } = recorder.film
    if (read !== undefined && (yield* read(requests.size > 0))) continue
    // A run that met every take is the layout; so is one that can't be a film whatever its takes, so
    // a voice isn't asked for takes for nothing. What a run refused after a line it met without its
    // take may be the guess's, timed from it: say the takes and run again.
    if (requests.size === 0 || final(recorder, outcome)) return yield* finish(recorder, outcome, context)
    if (round === runs) {
      return yield* fail(
        new TakesKeepChangingError({ runs, lines: [...requests.values()].map(({ line }) => line.text) }),
      )
    }
    yield* sayRequested(requests, takes)
    round++
  }
})

// Whether what a run found wrong is wrong whatever its takes: a clash or a value found across the film,
// or one refused before any line met without its take started, so not timed from a guess.
const final = <E>(recorder: Recorder, outcome: FilmTime.Outcome<void, E>) => {
  if (recorder.clash !== undefined || recorder.invalid !== undefined) return true
  if (outcome._tag !== "Done" || Exit.isSuccess(outcome.exit)) return false
  const refused = Cause.findErrorOption(outcome.exit.cause)
  if (Option.isNone(refused) || !(refused.value instanceof InvalidValueError)) return false
  const at = refused.value.at
  // A nest timed from a guess may have moved anything after it: a placement's bounds, the film's cuts.
  if (recorder.guessedInNests) return false
  const guessed = recorder.lines.filter(({ take }) => recorder.film.requests.has(take))
  return at !== undefined && guessed.every(({ start }) => Moment.isGreaterThan(start, at))
}

// One run of the timeline in film time, with the takes said so far.
const once = Effect.fnUntraced(function* <E, R>(
  timeline: Effect.Effect<void, E, R>,
  context: Context.Context<Exclude<Exclude<R, Scope.Scope>, Timeline>>,
  takes: ReadonlyMap<string, Take>,
  fps: Moment.FrameRate | undefined,
) {
  const scope = yield* Scope.make()
  const recorder = makeRecorder(scope, takes, fps)
  const outcome = FilmTime.run(
    (inFilmTime) =>
      timeline.pipe(
        // The film's own Scope: what the timeline starts outside every shot stops when the film ends,
        // and its finalizers see how it ended, as a shot's do.
        Effect.onExit((exit) => Scope.close(scope, exit)),
        Effect.provideService(Scope.Scope, scope),
        Effect.provideService(Timeline, recorder),
        // Film time's clock, scheduler and random generator, inside the caller's services, so theirs never reach it.
        inFilmTime,
        Effect.provideContext(context),
      ),
    {
      seed: "corte/Film",
      limit: longest,
      tasksPerInstant,
      // Which shots were still running when it stopped, before stopping it interrupts them too.
      onStop: () => {
        recorder.runningAtStop = recorder.shots.filter(({ outcome }) => outcome === "running")
      },
    },
  )
  return { recorder, outcome }
})

// Asks each voice for the takes a run met without, all of a voice's at once, and keeps them.
const sayRequested = Effect.fnUntraced(function* (requests: ReadonlyMap<string, Request>, takes: Map<string, Take>) {
  // By voice, each cast once: an implementation two voices share says each one's lines apart.
  const groups = new Map<string, Array<[string, Request]>>()
  for (const entry of requests) {
    const asked = groups.get(entry[1].voice)
    if (asked === undefined) groups.set(entry[1].voice, [entry])
    else asked.push(entry)
  }
  for (const asked of groups.values()) {
    const [first] = asked
    if (first === undefined) continue
    const { voice, implementation } = first[1]
    const unsaid = (lines: ReadonlyArray<string>, cause: Speech.SpeechError) =>
      new LayoutError({ reason: new UnsaidError({ voice, lines, cause }) })
    const wavs = yield* implementation.speak(asked.map(([, { line }]) => line)).pipe(
      Effect.mapError((cause) =>
        unsaid(
          asked.map(([, { line }]) => line.text),
          cause,
        ),
      ),
    )
    for (const [index, [key, { line }]] of asked.entries()) {
      const wav = wavs[index]
      const read = wav === undefined ? undefined : Wav.read(wav)
      const samples = read?.channels[0]?.length ?? 0
      if (wav === undefined || read === undefined || samples === 0) {
        const message =
          wav === undefined
            ? "its voice said nothing for it"
            : read === undefined
              ? "its voice's take isn't a WAV corte reads: 16-bit PCM or 32-bit float samples, at a sample rate above 0, as Speech.wav writes"
              : "its voice's take has no samples"
        return yield* unsaid([line.text], new Speech.SpeechError({ message }))
      }
      takes.set(key, { wav, length: Duration.seconds(samples / read.sampleRate) })
    }
  }
})

// How a timeline that ran to its end ended: an operation given a value no film can keep, which the
// timeline didn't catch, fails the layout with it as the reason.
function surface<A, E>(exit: Exit.Exit<A, E>): Effect.Effect<A, LayoutError | Exclude<E, InvalidValueError>>
function surface<A>(exit: Exit.Exit<A, unknown>): Effect.Effect<A, unknown> {
  return Effect.catchIf(
    exit,
    (error): error is InvalidValueError => error instanceof InvalidValueError,
    (error) => fail(error),
  )
}

// The shot a timeline that stopped waiting was in: the latest started of those still running when
// film time stopped it, before stopping interrupted them; not one that returned, failed or was cut
// short before, even at that moment.
const waitedIn = (recorder: Recorder): string | undefined => recorder.runningAtStop.at(-1)?.key

// Resolve how the timeline ran, leaving its program's exit for the caller to handle.
const timelineExit = <A, E>(
  recorder: Recorder,
  outcome: FilmTime.Outcome<A, E>,
): Effect.Effect<Exit.Exit<A, E>, LayoutError["reason"]> =>
  Match.valueTags(outcome, {
    Done: ({ exit }) =>
      Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
        ? Effect.fail(new InterruptedError())
        : Effect.succeed(exit),
    Waiting: ({ at }) => {
      const shot = waitedIn(recorder)
      return Effect.fail(new WaitsOutsideError({ at, ...(shot === undefined ? {} : { shot }) }))
    },
    Forever: ({ at }) => Effect.fail(neverEnds(recorder, at) ?? new WaitsForeverError({ at })),
    TooLong: ({ at }) => Effect.fail(neverEnds(recorder, at) ?? new TooLongError({ at })),
    Stuck: ({ at }) => Effect.fail(new StuckError({ at })),
  })

// A run that met every line's take: how it ended, checked, and what it recorded, settled.
const finish = Effect.fnUntraced(function* <E, R>(
  recorder: Recorder,
  outcome: FilmTime.Outcome<void, E>,
  context: Context.Context<Exclude<Exclude<R, Scope.Scope>, Timeline>>,
) {
  const exit = yield* timelineExit(recorder, outcome).pipe(Effect.mapError((reason) => new LayoutError({ reason })))
  yield* surface(exit)
  // A film provided a tempo has it from the start, whether or not its timeline asked for it.
  const tempo = Context.getOption(context, Tempo)
  if (recorder.tempo.length === 0 && Option.isSome(tempo)) {
    const { bpm, beatsPerBar } = tempo.value
    if (isTempo(tempo.value)) recorder.tempo.push({ at: Moment.zero, bpm, beatsPerBar })
    else if (recorder.invalid === undefined) {
      recorder.invalid = new InvalidValueError({
        what: "tempo",
        detail: `A tempo of ${describeTempo(tempo.value)} isn't one a film can keep`,
      })
    }
  }
  const timing = yield* settle(recorder)
  const { film } = recorder
  // The takes its lines play, and its nests' own.
  const takes = new Map(
    [...timing.lines, ...[...film.nests.values()].flatMap((nest) => nest.timing.lines)].flatMap(({ take }) => {
      const said = film.takes.get(take)
      return said === undefined ? [] : [[take, said.wav] as const]
    }),
  )
  const laidOut: Layout = {
    timing,
    views: film.views,
    keys: film.keys,
    sounds: film.soundsByName,
    takes,
    nests: new Map([...film.nests].map(([name, { size, timing: nested }]) => [name, { size, timing: nested }])),
  }
  return {
    layout: laidOut,
    drawers: recorder.drawers,
    overlayDrawers: recorder.overlayDrawers,
    transitionDrawers: recorder.transitionDrawers,
    footage: film.footage,
    nests: film.nests,
  }
})

// What the layout says of an overlay no frame shows.
const neverSeen = (key: string, start: Moment.Moment) =>
  `The overlay "${key}", started at ${secondsAt(start)}, is on no frame of the film: it starts past the film's end, or it's taken off before the next frame, as one in an Effect.scoped of its own is. Start it sooner, or keep it on longer`

// The recording closed and checked: what can't render fails, what's only likely wrong is a problem.
const settle = Effect.fnUntraced(function* (recorder: Recorder) {
  if (recorder.clash !== undefined) {
    return yield* fail(new DuplicateNameError({ kind: recorder.clash.kind, named: recorder.clash.name }))
  }
  if (recorder.invalid !== undefined) return yield* fail(recorder.invalid)
  const keys = new Set<string>()
  for (const shot of recorder.shots) {
    if (keys.has(shot.key)) return yield* fail(new DuplicateShotError({ key: shot.key }))
    keys.add(shot.key)
    if (shot.outcome === "running") return yield* fail(new ShotUnfinishedError({ key: shot.key }))
    // A shot whose program was refused, caught outside it, fails with what was refused, not with what it left.
    const empty = shot.end === undefined || !Moment.isGreaterThan(shot.end, shot.start)
    if (shot.refused !== undefined && ((shot.needsValue && shot.value === undefined) || empty)) {
      return yield* fail(shot.refused)
    }
    if (shot.needsValue && shot.value === undefined) {
      return yield* fail(
        shot.outcome === "failed"
          ? new ShotFailedError({ key: shot.key })
          : new ShotCutShortError({ key: shot.key, at: shot.end ?? shot.start }),
      )
    }
    const overrun = overrunOf(recorder, shot)
    if (overrun !== undefined) return yield* fail(overrun)
  }
  if (recorder.shots.length === 0) return yield* fail(new NoShotsError())
  const shots = recorder.shots.map((shot) => ({ ...shot, end: shot.end ?? shot.start }))
  const ordered = [...shots].sort((a, b) => Moment.Order(a.start, b.start))
  let covered = Moment.zero
  // Half a shot's transition: centred on its cut, half over each shot.
  const half = (shot: { readonly transition?: Transition } | undefined) =>
    shot?.transition === undefined || !Duration.isDuration(shot.transition.over)
      ? Duration.zero
      : Duration.divideUnsafe(shot.transition.over, 2)
  for (const [index, shot] of ordered.entries()) {
    if (!Moment.isGreaterThan(shot.end, shot.start)) return yield* fail(new EmptyShotError({ key: shot.key }))
    if (Moment.isGreaterThan(shot.start, covered)) {
      return yield* fail(new NoPictureError({ from: covered, to: shot.start }))
    }
    const before = ordered[index - 1]
    if (before !== undefined && Moment.isGreaterThan(before.end, shot.start)) {
      return yield* fail(new ShotsOverlapError({ first: before.key, second: shot.key }))
    }
    if (shot.transition !== undefined && before === undefined) {
      return yield* fail(new NothingToTransitionFromError({ key: shot.key }))
    }
    // A shot covers the second half of its own entrance and the first half of the next one's.
    const next = ordered[index + 1]
    // A frame-counted transition is checked on the occupied frames below, including a partial first frame.
    const entering = half(shot)
    const leaving = half(next)
    const length = Moment.distance(shot.start, shot.end)
    if (Duration.isGreaterThan(Duration.sum(entering, leaving), length)) {
      return yield* fail(
        new TransitionTooLongError({
          key: shot.key,
          length,
          entering,
          leaving,
          ...(next === undefined || Duration.isZero(leaving) ? {} : { next: next.key }),
        }),
      )
    }
    covered = shot.end
  }
  const end = covered
  const sounds = recorder.sounds.map((sound) => ({ ...sound, end: Moment.max(sound.start, sound.end ?? end) }))
  const lines = recorder.lines.map((line) => ({ ...line, end: line.end ?? line.start }))
  const nests = recorder.placements.map((placed): PlacedNest => ({ ...placed }))
  // An overlay is on until it's taken off or the film ends, whichever is first; one on for no time
  // is never seen, and warned of.
  const overlays = recorder.overlays.map(({ end: stopped, ...overlay }) => ({
    ...overlay,
    end: Moment.max(overlay.start, Moment.min(stopped ?? end, end)),
  }))
  // A change lasts until it's stopped or its Scope closes, by the timing's end at the latest.
  const changes = recorder.changes.map((change): Change => ({
    ...change,
    end: Moment.max(change.start, Moment.min(change.end ?? end, end)),
  }))
  const used = new Set<string>()
  addRoutes(used, sounds, lines)
  const problems: Array<Timing["problems"][number]> = [
    ...sounds.flatMap((sound) =>
      Moment.isLessThan(sound.start, Moment.zero)
        ? [{ _tag: "SoundBeforeStart" as const, sound: sound.sound, start: sound.start }]
        : [],
    ),
    ...sounds.flatMap((sound) =>
      !sound.loop && sound.role !== "music" && sound.role !== "ambience" && Moment.isGreaterThan(sound.end, end)
        ? [{ _tag: "SoundPastEnd" as const, sound: sound.sound, end: sound.end }]
        : [],
    ),
    ...lines.flatMap((line) =>
      Moment.isGreaterThan(line.end, end)
        ? [{ _tag: "LinePastEnd" as const, voice: line.voice, text: line.text, end: line.end }]
        : [],
    ),
    ...overlaps(lines),
    ...overlays
      .filter((overlay) => !Moment.isLessThan(overlay.start, overlay.end))
      .map(({ key, start }) => ({ _tag: "OverlayNeverSeen" as const, key, start })),
    ...recorder.tempoInShots.flatMap(({ key, at }) =>
      recorder.shots.some((shot) => shot.key === key && shot.length !== undefined)
        ? [{ _tag: "TempoSetInShot" as const, key, at }]
        : [],
    ),
    // Checked once the film is laid out, as a nest may be placed inside another one laid out after it.
    ...(recorder.nest === undefined
      ? [...recorder.film.nests.values()].flatMap(({ name, at }) =>
          recorder.film.placed.has(name) ? [] : [{ _tag: "NestNeverPlaced" as const, nest: name, at }],
        )
      : []),
    ...idleChanges(changes, (target) => recorder.strips.get(targetKey(target))).map((change) => ({
      _tag: "ChangeChangesNothing" as const,
      target: change.target,
      change: change._tag,
      at: change.start,
      because: !Moment.isGreaterThan(change.end, change.start)
        ? ("lastsNoTime" as const)
        : change._tag === "Insert"
          ? ("noFilter" as const)
          : ("setsWhatIsInForce" as const),
    })),
    ...unheardChanges(changes, sounds, lines, (target) => recorder.strips.get(targetKey(target))).map((change) => ({
      _tag: "ChangeChangesNothing" as const,
      target: change.target,
      change: change._tag,
      at: change.start,
      because: "nothingGoesThrough" as const,
    })),
    ...silentListenings(recorder, used),
    ...recorder.refused.flatMap(({ what, detail, at, shot }) =>
      at === undefined ? [] : [{ _tag: "Refused" as const, what, detail, at, ...(shot === undefined ? {} : { shot }) }],
    ),
  ]
  for (const change of changes) used.add(targetKey(change.target))
  const strips = [...recorder.strips].flatMap(([key, strip]) => (used.has(key) ? [strip] : []))
  const timing: Timing = {
    ...(recorder.film.requiredFps !== undefined ? { requiredFps: recorder.film.requiredFps } : {}),
    end,
    shots: shots.map(({ key, view, start, end, value, transition, length }) => {
      const shared = {
        key,
        view,
        start,
        end,
        ...(transition === undefined ? {} : { transition }),
        ...(length === undefined ? {} : { length }),
      }
      return value?._tag === "Shares"
        ? { _tag: "Shares" as const, ...shared, shares: value.shares, value: value.value }
        : { _tag: "Props" as const, ...shared, props: value?._tag === "Props" ? value.props : {} }
    }),
    overlays,
    sounds,
    lines,
    nests,
    tempo: recorder.tempo,
    changes,
    problems,
    ...(strips.length === 0 ? {} : { strips }),
    listenings: [...recorder.listenings.values()],
  }
  if (timing.requiredFps !== undefined) {
    const problem = transitionProblem(shotsAt(timing, timing.requiredFps), timing.requiredFps)
    if (problem !== undefined) return yield* fail(problem)
  }
  return timing
})

// Only a cut's own sounds and lines pass through its groups and voices.
const addRoutes = (used: Set<string>, sounds: ReadonlyArray<Placed>, lines: ReadonlyArray<Spoken>) => {
  for (const placed of [...sounds, ...lines]) {
    if ("voice" in placed) used.add(targetKey(voiceTarget(placed.voice)))
    if (placed.group !== undefined) used.add(targetKey(groupTarget(placed.group)))
  }
}

const silentListenings = (recorder: Recorder, used: ReadonlySet<string>): Array<Problem> => {
  const unused = [...recorder.listenings.values()].flatMap(({ id, of }) =>
    typeof of !== "string" && (of._tag === "Voice" || of._tag === "Group") && !used.has(targetKey(of))
      ? [{ id, target: of }]
      : [],
  )
  if (unused.length === 0) return []
  const inNests = new Set<string>()
  const met = new Set<string>()
  const walk = (names: ReadonlyArray<string>) => {
    for (const name of names) {
      if (met.has(name)) continue
      met.add(name)
      const nest = recorder.film.nests.get(name)
      if (nest === undefined) continue
      addRoutes(inNests, nest.timing.sounds, nest.timing.lines)
      walk(nest.timing.nests.map((placed) => placed.nest))
    }
  }
  walk(recorder.placements.map((placed) => placed.nest))
  return unused.map(({ id, target }) => ({
    _tag: "ListensToUnusedStrip",
    id,
    target,
    inNest: inNests.has(targetKey(target)),
    at: Moment.zero,
  }))
}

/**
 * The changes to a group or a voice that nothing of their own timing goes through while they last,
 * their release included: a sound or a line said in a nest goes through the nest's strips, not the
 * film's. A change that already lasts no time is left to that warning. What rings on, through a
 * reverb or an echo of its own, of its voice's, of its group's or inserted on either, may still be
 * heard after it ends, so it goes through every change from its start on.
 */
const unheardChanges = (
  changes: ReadonlyArray<Change>,
  sounds: ReadonlyArray<Placed>,
  lines: ReadonlyArray<Spoken>,
  stripOf: (target: Target) => Strip | undefined,
): ReadonlyArray<Change> => {
  const rings = (filters: ReadonlyArray<Filter>) =>
    filters.some((filter) => filter._tag === "Reverb" || filter._tag === "Echo")
  const ringsOn = (target: Target) =>
    rings(stripOf(target)?.filters ?? []) ||
    changes.some(
      (change) => change._tag === "Insert" && targetKey(change.target) === targetKey(target) && rings(change.filters),
    )
  const own = [...sounds, ...lines].flatMap((placed) => {
    const path = [
      ...("voice" in placed ? [voiceTarget(placed.voice)] : []),
      ...(placed.group === undefined ? [] : [groupTarget(placed.group)]),
    ]
    return [
      { placed, heardTo: rings(placed.filters) || path.some(ringsOn) ? undefined : (placed.ringsTo ?? placed.end) },
    ]
  })
  return changes.filter((change) => {
    const { target } = change
    if (typeof target === "string" || !Moment.isGreaterThan(change.end, change.start)) return false
    const until = change._tag === "Insert" ? change.end : Moment.add(change.end, change.release.over)
    return !own.some(({ placed, heardTo }) => {
      const through =
        target._tag === "Group" ? placed.group === target.name : "voice" in placed && placed.voice === target.voice
      return (
        through &&
        Moment.isLessThan(placed.start, until) &&
        (heardTo === undefined || Moment.isGreaterThan(heardTo, change.start))
      )
    })
  })
}

// Past a moment by more than a microsecond: a beat or bar line is at its nearest flick, and a length
// in bars lands within a flick of it, so a program that ends on the line is on time.
const pastBy = (moment: Moment.Moment, due: Moment.Moment) => moment.flicks - due.flicks > onLine

// A shot of an exact length whose program ran past it, with the lines its program waited on that ended
// past it, whenever they started: a line said with { wait: false }, to ring out past the cut, isn't
// what ran over.
const overrunOf = (recorder: Recorder, shot: OpenShot) => {
  if (shot.length?._tag !== "Exactly" || shot.end === undefined) return undefined
  const due = Moment.add(shot.start, shot.length.duration)
  const end = shot.end
  if (!pastBy(end, due)) return undefined
  const lines = recorder.lines.flatMap((line) => {
    const said = line.end
    return recorder.waited.get(line) === shot && said !== undefined && pastBy(said, due)
      ? [{ voice: line.voice, text: line.text, end: said }]
      : []
  })
  return new ShotOverrunError({ key: shot.key, length: shot.length.duration, start: shot.start, end, lines })
}

// A shot of an exact length still running past it when the timeline stopped, never ending: the
// latest started of those running then.
const neverEnds = (recorder: Recorder, at: Moment.Moment) => {
  const shot = recorder.runningAtStop.at(-1)
  if (shot?.length?._tag !== "Exactly" || !pastBy(at, Moment.add(shot.start, shot.length.duration))) return undefined
  return new ShotOverrunError({
    key: shot.key,
    length: shot.length.duration,
    start: shot.start,
    end: at,
    lines: [],
    running: true,
  })
}

// One voice says one line at a time: a line it starts before its last ends is likely a mistake.
const overlaps = (lines: ReadonlyArray<Spoken>) => {
  const last = new Map<string, Spoken>()
  const found: Array<Timing["problems"][number]> = []
  for (const line of [...lines].sort((a, b) => Moment.Order(a.start, b.start))) {
    const before = last.get(line.voice)
    if (before !== undefined && Moment.isLessThan(line.start, before.end)) {
      found.push({ _tag: "LinesOverlap", voice: line.voice, first: before.text, second: line.text, at: line.start })
    }
    if (before === undefined || Moment.isGreaterThan(line.end, before.end)) last.set(line.voice, line)
  }
  return found
}

// ---------------------------------------------------------------------------
// Nests: cuts the film edits itself, placed as footage.
// ---------------------------------------------------------------------------

export { isNest, type Nest } from "./internal/nest.ts"

/**
 * What a nest is drawn at: its size, both sides at once, as `Video.Size` is.
 *
 * @category models
 */
export interface NestOptions {
  /** Its own width and height, in whole pixels: its shots' views read it in `Video.Size`. */
  readonly size: Scene.Viewport
}

const isNestName = Schema.is(Scene.AssetId)

/**
 * Lays `program` out as a cut of its own, and returns it as footage the film plays with
 * `Footage.play` and draws with `h.video.clip`, as often as it likes: a split screen, a grid, a
 * replay, a picture in a picture, a screen in a 3D scene.
 *
 * It takes no film time: the film's timeline goes on at the moment it called `Film.nest`. The
 * program runs from its own zero, on the film's rules: `Effect.sleep` moves its time, `Film.now`
 * reads it, each `Film.shot` it starts is a shot of the nest, and `Film.overlay` started outside a
 * shot draws over it. It starts with the tempo in effect where it's called, and its `Random` is
 * seeded by its name. It's laid out whole there, so it can't wait on the film's timeline. When it
 * can't be laid out, it fails as a film does, with a `LayoutError`, whose `nest` is its name.
 *
 * - **Its name** is required. In the timeline, code passes the nest by value; outside it there's no
 *   value to pass, so the name finds it: `Film.nestOf(prepared, name)`, `--nest name`, what tools
 *   print and what errors name.
 *   It's a valid asset id, `^[\w-]+$`, and no video, sound or other nest of the film has it.
 * - **Its size** is required, as a film's is: its shots' views read it in `Video.Size`.
 * - **Its sound** is mixed once, alone, in its own time, as a film's is: its groups, voices, fades
 *   and master's inserts are its own. Each placement plays that mix, a stem for each role, as a clip
 *   of footage plays a video's sound: from its in point, at its rate, through its own gain, pan,
 *   fades and filters, each stem out as its role, under the film's changes to that role and ducked
 *   with it. Its captions are the film's where a placement plays its lines.
 * - **Its value**: what the program returns, in the nest's own time. A moment of it, a shot's start
 *   it marked, is turned into the film's by the placement that plays it: `placed.at(nest.value.mark)`.
 * - **Its keys**: shot keys are the nest's own, so one program can be nested twice.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Film, Footage, Video } from "corte-video"
 *
 * const Card = Video.view({
 *   name: "Card",
 *   view: (h) => h.group.style({ fill: "#222" }),
 * })
 *
 * // One edit in two halves of the frame, the right one at half speed and silent.
 * const Split = Video.view({
 *   name: "Split",
 *   props: Schema.Struct({ left: Footage.Clip, right: Footage.Clip }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { left, right } = h.props
 *     return h.group
 *       .row()
 *       .children(
 *         h.video.clip(left, h.reads.time).geometry({ width: "fill", height: "fill" }),
 *         h.video.clip(right, h.reads.time).geometry({ width: "fill", height: "fill" }),
 *       )
 *   },
 * })
 *
 * export const timeline = Effect.gen(function* () {
 *   const edit = yield* Film.nest("edit", Film.shot(Card, Effect.sleep("4 seconds")), {
 *     size: { width: 960, height: 1080 },
 *   })
 *   yield* Film.shot(
 *     Split,
 *     Effect.gen(function* () {
 *       const left = yield* Footage.play(edit)
 *       const right = yield* Footage.play(edit, { length: "4 seconds", rate: 0.5, gain: 0 })
 *       yield* Film.until(left.end)
 *       return { left, right }
 *     }),
 *   )
 * })
 * ```
 *
 * @category constructors
 */
export const nest = <A, E, R>(
  name: string,
  program: Effect.Effect<A, E, R>,
  options: NestOptions,
): Effect.Effect<Nest<A>, E | InvalidValueError | LayoutError, Exclude<Exclude<R, Scope.Scope>, Timeline> | Timeline> =>
  Effect.gen(function* () {
    if (!isNestName(name)) {
      return yield* refuse(
        "nest",
        `A nest is named "${name}": a name is letters, digits, "_" and "-", as an asset id is, such as "recap"`,
      )
    }
    const parent = yield* Timeline
    const { size } = options
    if (!isSide(size.width) || !isSide(size.height)) {
      return yield* refuse(
        "nest",
        `The nest "${name}" is ${size.width} by ${size.height}: a size is whole pixels above 0 on both sides`,
      )
    }
    const at = yield* filmNow
    // The tempo in effect here is the nest's from its zero: the film's, or the one it was provided,
    // which the film records only once it's laid out.
    const provided = yield* Effect.context<Exclude<Exclude<R, Scope.Scope>, Timeline>>()
    const given = Option.filter(Context.getOption(provided, Tempo), isTempo)
    const current =
      parent.tempo.filter((change) => Moment.isLessThanOrEqualTo(change.at, at)).at(-1) ?? Option.getOrUndefined(given)
    const tempo = current === undefined ? [] : [{ at: Moment.zero, bpm: current.bpm, beatsPerBar: current.beatsPerBar }]
    const context =
      current !== undefined && Option.isSome(Context.getOption(provided, Tempo))
        ? Context.add(provided, Tempo, { bpm: current.bpm, beatsPerBar: current.beatsPerBar })
        : provided
    const scope = yield* Scope.make()
    const recorder = makeNestRecorder(parent, name, scope, tempo)
    const outcome = FilmTime.run(
      (inFilmTime) =>
        program.pipe(
          Effect.onExit((exit) => Scope.close(scope, exit)),
          Effect.provideService(Scope.Scope, scope),
          Effect.provideService(Timeline, recorder),
          // Not in the shot it's called in: the nest's shots are its own.
          Effect.provideService(InShot, undefined),
          inFilmTime,
          Effect.provideContext(context),
        ),
      {
        seed: `corte/Film/${name}`,
        limit: longest,
        tasksPerInstant,
        onStop: () => {
          recorder.runningAtStop = recorder.shots.filter(({ outcome }) => outcome === "running")
        },
      },
    )
    // A nest timed from a guess makes the cut that laid it out guessed too, whatever it ends in.
    if (recorder.guessedInNests || recorder.lines.some(({ take }) => recorder.film.requests.has(take))) {
      parent.guessedInNests = true
    }
    const exit = yield* timelineExit(recorder, outcome).pipe(
      Effect.mapError((reason) => new LayoutError({ nest: name, reason })),
    )
    // What the program failed with is the film's to handle, as a shot's is.
    const value = yield* exit
    const timing = yield* settle(recorder).pipe(
      Effect.mapError(({ reason }) => new LayoutError({ nest: name, reason })),
    )
    registerNest(parent, {
      name,
      at,
      size,
      timing,
      drawers: recorder.drawers,
      overlayDrawers: recorder.overlayDrawers,
      transitionDrawers: recorder.transitionDrawers,
    })
    const made: Nest<A> = {
      [NestTypeId]: NestTypeId,
      name,
      size: { width: size.width, height: size.height },
      length: Moment.toDuration(timing.end),
      value,
    }
    return made
  }).pipe(Effect.withSpan("Film.nest"))

const isSide = (side: number) => Number.isSafeInteger(side) && side > 0

// What a node of a frame says about where it goes and what it does, kept when a nest's video is
// drawn as the nest's frame in its place.
const placedKeys = ["key", "id", ...Struct.keys(Scene.Geometry.fields), ...Struct.keys(Scene.Effects.fields)] as const

// A nest's frame in the box layout gave its video: a group that goes where the video went, as big
// along each axis it gave no size as layout made it, holding the nest's frame clipped to its canvas,
// scaled as the video's fit says, `contain` when it says none, and clipped to the box.
const placement = (video: Scene.Video, box: Laying.Box, size: Scene.Viewport, root: Scene.Group): Scene.Group => {
  const kept = Struct.pick(video, placedKeys)
  const fit = video.fit ?? "contain"
  const { scaleX, scaleY, x, y } = pictureFit(size, box, fit)
  // The nested picture, cut to its own frame and fitted into the box: a matrix moves what's drawn,
  // and its clip is in the picture's own pixels.
  const canvas = whole(size, {
    at: { x: 0, y: 0 },
    transform: { matrix: [scaleX, 0, 0, scaleY, x, y] },
    clip: "box",
    children: [root],
  })
  return {
    ...kept,
    _tag: "Group",
    nestedPicture: { width: size.width, height: size.height, fit },
    width: video.width ?? box.width,
    height: video.height ?? box.height,
    children: [{ _tag: "Group", clip: "box", width: "fill", height: "fill", children: [canvas] }],
  }
}

// ---------------------------------------------------------------------------
// A film as a value.
// ---------------------------------------------------------------------------

/**
 * What a film is made from: its size and frame rate, what it draws with, and its timeline, which
 * gets the film's props. A film taking input declares its `props` schema. Without one, use
 * `Film.NoProps`. Set `captions: { view: Captions.box() }` to draw subtitles.
 *
 * @category models
 */
export type Options<Props = NoProps, E = never, R = never> = Types.EqualsWith<
  Props,
  NoProps,
  FixedOptions<E, R>,
  InputOptions<Props, E, R>
>

type FixedOptions<E, R> = Settings<Record<never, never>, E, R> & { readonly props?: undefined }
type InputOptions<Props, E, R> = Settings<Props, E, R> & {
  /** The props `--input` gives as JSON, decoded with this Schema's JSON form. */
  readonly props: Schema.Codec<Props, unknown>
}

// Catch misspelled fields even in settings saved in a variable. Missing `view` means export only.
type CheckCaptions<T extends Captions.Options> = {
  readonly captions?: (T & Types.NoExcessProperties<Captions.Options, T>) | undefined
}

interface Settings<Props, E, R> {
  /**
   * Its size and frame rate, and nothing else: it lasts as long as its timeline keeps a shot on
   * screen, so a `Film.Spec`, which has a length, isn't one. Plain numbers, decoded when the
   * film is prepared: `fps: 30`, or `fps: 30000 / 1001` for NTSC's 29.97.
   */
  readonly video: typeof Format.Encoded & {
    /** A film has no length to give: the type says so where a number is written. */
    readonly durationInFrames?:
      | "A film lasts as long as its timeline keeps a shot on screen: give a shot its length instead, Film.shot(View, { length: '3 seconds' })"
      | undefined
  }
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
export function make<E = never, R = never, const T extends Captions.Options = Captions.Options>(
  options: FixedOptions<E, R> & CheckCaptions<T>,
): Film<NoProps, Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError, Needs<R>>
/**
 * A film that takes props: `--input` holds them as JSON, decoded with `props`, and its timeline gets them.
 *
 * @category constructors
 */
export function make<Props, E = never, R = never, const T extends Captions.Options = Captions.Options>(
  options: InputOptions<Props, E, R> & CheckCaptions<T>,
): Film<Props, Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError, Needs<R>>
export function make<Props, E, R>(
  options: FixedOptions<E, R> | InputOptions<Props, E, R>,
):
  | Film<NoProps, Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError, Needs<R>>
  | Film<Props, Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError, Needs<R>> {
  if (options.props === undefined) {
    const { timeline } = options
    return new Internal.FilmImpl<
      NoProps,
      Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError,
      Needs<R>
    >({ video: options.video, props: NoProps, prepare: (props) => prepare(options, timeline(props)) })
  }
  const { timeline } = options
  return new Internal.FilmImpl<
    Props,
    Exclude<E, InvalidValueError> | LayoutError | ShotBetweenFramesError | SceneTreeError,
    Needs<R>
  >({ video: options.video, props: options.props, prepare: (props) => prepare(options, timeline(props)) })
}

/**
 * A shot of a prepared film, alone, as the film draws it `at` into the shot: its view under the
 * moment, the fonts and the cut the film gives it on that frame, and the value its shot shares, with
 * no transition and no caption over it, a frame as `sceneAt` gives one. Use `at: "1 frame"`
 * for its second frame. `at` counts from the shot's start, its first frame by default,
 * as `corte frame Film.ts --shot Night --at 0.5s` does.
 * The shot is the one keyed `key`, by default the view's
 * name, as `Film.shot` keys it and `--shot` finds it, or, with no key asked and none keyed by the
 * view's name, the view's first, as `Cut.find` finds it. A nest's shots are its own: draw one from
 * the nest `Film.nestOf` gives. When the film has no such shot, or `at` is before the shot or past
 * it, a `Film.FrameError` says so.
 *
 * ```ts
 * import { Film, Video } from "corte-video"
 * import { Effect, Schema } from "effect"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ text: Schema.String }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { text } = h.props
 *     return h.label.children(`${text} ${Video.frame(h.reads.time)}`)
 *   },
 * })
 *
 * const film = Film.make({
 *   video: { width: 320, height: 80, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       yield* Film.shot(Title, Effect.as(Effect.sleep("1 second"), { text: "Day" }))
 *       yield* Film.shot(Title, Effect.as(Effect.sleep("1 second"), { text: "Night" }), { key: "night" })
 *     }),
 * })
 *
 * // "Night 15": the night half a second in, as the film draws it.
 * export const check = Effect.gen(function* () {
 *   const prepared = yield* Film.prepare(film)
 *   return yield* Film.still(prepared, Title, { key: "night", at: "0.5 seconds" })
 * })
 * ```
 *
 * @category shots
 */
export const still = <E>(
  prepared: Prepared<E>,
  view: { readonly definition: { readonly name: string } },
  options: { readonly at?: Moment.PictureSpan | undefined; readonly key?: string | undefined } = {},
): Effect.Effect<Scene.Frame, E | FrameError> =>
  Effect.suspend(() => prepared[Internal.StillId](view.definition.name, options.key, options.at ?? Duration.zero)).pipe(
    Effect.withSpan("Film.still"),
  )

/**
 * A nest the prepared film lays out, by the name `Film.nest` gave it, prepared on its own as a film
 * is: its cut at its size, in its own time, with its own shots, its sound, its captions and what its
 * layout found likely wrong on its own frames. Whatever takes a prepared film takes it: `Film.still`
 * draws one of its shots, `Movie.render` renders it alone, as `--nest` does for every command. Its
 * captions aren't drawn on it: the film draws them over its own frames. A nest's own nests are the
 * film's: ask the film for one a nest places, not that nest. When the film lays out no such nest,
 * a `Film.FrameError` lists the ones it does.
 *
 * ```ts
 * import { Film, Video } from "corte-video"
 * import { Effect } from "effect"
 *
 * const Goal = Video.view({ name: "Goal", view: (h) => h.group() })
 *
 * declare const film: Film.Film
 *
 * // The goal in the replay, half a second in, at the replay's size.
 * export const check = Effect.gen(function* () {
 *   const prepared = yield* Film.prepare(film)
 *   const replay = yield* Film.nestOf(prepared, "replay")
 *   return yield* Film.still(replay, Goal, { at: "0.5 seconds" })
 * })
 * ```
 *
 * @category shots
 */
export const nestOf = <E>(prepared: Prepared<E>, name: string): Effect.Effect<Prepared<E>, FrameError> =>
  findNest(prepared, name).pipe(Effect.withSpan("Film.nestOf"))

/**
 * A shot no frame shows: the next shot starts in the frame it starts in, at the film's frame rate,
 * and a frame shows the last shot to start in it.
 *
 * @category errors
 */
export class ShotBetweenFramesError extends Schema.TaggedError<ShotBetweenFramesError>(
  "corte/Film/ShotBetweenFramesError",
)("ShotBetweenFramesError", { key: Schema.String, length: Schema.Duration, fps: Moment.FrameRate }) {
  override get message(): string {
    return `The shot "${this.key}" lasts ${seconds(this.length)}, and the next one starts in the same frame at ${Rate.format(this.fps)}, so it's never on screen: make it last at least a frame, ${Rate.frameLength(this.fps)}, or leave it out`
  }
}

const decodeFormat = Schema.decodeUnknownEffect(
  Format.annotate({
    messageUnexpectedKey:
      "A film's video takes its width, height and fps alone: it lasts as long as its timeline keeps a shot on screen",
  }),
  { onExcessProperty: "error" },
)

// The layout with the sound of the footage it plays: decoded once laid out, as film time can't wait on
// FFmpeg, and only for the videos a clip plays heard, so a recording drawn silent is never decoded.
const withFootage = Effect.fnUntraced(function* (layout: Layout, footage: ReadonlyMap<string, Assets.DecodedVideo>) {
  // What the film hears, and what each nest does alone.
  const heard = new Set(
    [layout.timing, ...[...layout.nests.values()].map(({ timing }) => timing)].flatMap(({ sounds }) =>
      sounds.filter((placed) => !unheard(placed)).map(({ sound }) => sound),
    ),
  )
  const sounds = new Map(layout.sounds)
  for (const [name, decoded] of footage) {
    if (!heard.has(name) || decoded.sound === undefined) continue
    const { sampleRate, channels } = yield* decoded.sound
    sounds.set(name, Sound.fromSamples(name, { sampleRate, channels }))
  }
  const withSound: Layout = { ...layout, sounds }
  return withSound
})

const prepare = Effect.fnUntraced(function* <E, R>(
  options: {
    readonly video: typeof Format.Encoded
    readonly defaultFont?: Assets.FontFile | undefined
    readonly fallbackFonts?: ReadonlyArray<Assets.FontFile> | undefined
    readonly captions?: Captions.Options | undefined
  },
  timeline: Effect.Effect<void, E, R>,
) {
  const format = Object.freeze({ ...(yield* decodeFormat(options.video)) })
  const { fps } = format
  // Reject settings that would silently leave the picture without subtitles before making any takes.
  for (const field of Object.keys(options.captions ?? {})) {
    if (field !== "linger" && field !== "view") {
      return yield* fail(
        new InvalidValueError({
          what: "caption",
          detail: `Unknown caption setting "${field}". Use view to draw captions and linger to keep them on after speech`,
        }),
      )
    }
  }
  const { linger = "250 millis" } = options.captions ?? {}
  const lingerFrames =
    Span.frames(linger) ??
    Option.match(Span.parse(linger), {
      onNone: () => undefined,
      onSome: (span) => (Duration.isNegative(span) ? undefined : Math.round(Duration.toSeconds(span) * fps)),
    })
  if (lingerFrames === undefined || !Number.isSafeInteger(lingerFrames) || lingerFrames < 0) {
    return yield* fail(
      new InvalidValueError({
        what: "caption",
        detail: `Captions linger for ${String(linger)}. Give linger a finite, non-negative duration such as "0.2 seconds"`,
      }),
    )
  }
  const fallbacks = options.fallbackFonts ?? []
  const settings = {
    fonts: options.defaultFont === undefined ? fallbacks : [options.defaultFont, ...fallbacks],
    [Files.FilmDefaults]: options.defaultFont === undefined,
  }
  const assets = yield* Assets.load(settings, format)
  const defaults = assets.fonts
  const context = yield* Effect.context<Pixels.Platform | Scope.Scope>()
  const prepareAsset = assets[Sources.UseId]
  const requested = new Map<string, Files.Picture | Assets.SoundFile>()
  // Sequential reads can take one pass per file. Count a stall only when
  // the timeline keeps asking for new names without using more of what it read.
  const used = new Set<object>()
  let progress = 0
  let stalled = 0
  let passes = 0
  const read = Effect.fnUntraced(function* (provisional: boolean) {
    if (provisional || requested.size === 0) {
      requested.clear()
      progress = 0
      stalled = 0
      used.clear()
      return false
    }
    stalled = used.size > progress ? 0 : stalled + 1
    progress = Math.max(progress, used.size)
    used.clear()
    passes++
    for (const file of requested.values()) {
      if (stalled >= runs || passes > tasksPerInstant) {
        return yield* fail(
          new InvalidValueError({
            what: Assets.isSoundFile(file) ? "sound" : Assets.isVideoFile(file) ? "footage" : "shot",
            detail: `The timeline keeps requesting new files on replay, now "${file.name}". Choose file names from stable inputs, independent of which files have loaded`,
          }),
        )
      }
      yield* prepareAsset(file).pipe(
        Effect.catchTag("UndeclaredAssetError", (reason) => Effect.fail(new SceneTreeError({ reason }))),
      )
    }
    requested.clear()
    return true
  })
  const {
    layout: timed,
    drawers,
    overlayDrawers,
    transitionDrawers,
    footage,
    nests,
  } = yield* run(
    timeline.pipe(
      Effect.provideService(Assets.Assets, assets),
      Effect.provideService(Sources.Preparation, { context }),
      Effect.provideService(Files.Requested, {
        image: assets.images,
        video: assets.videos,
        sound: assets.sounds,
        used,
        files: requested,
      }),
    ),
    fps,
    read,
  ).pipe(Effect.withSpan(Measure.preparing.timeline))
  const bindSource: Sources.Use = (value) => {
    if (nests.has(value.name) && (Assets.isImageFile(value) || Assets.isVideoFile(value))) {
      return Effect.fail(
        new Assets.UndeclaredAssetError({
          kind: Assets.isImageFile(value) ? "image" : "video",
          asset: value.name,
          file: String(value.file),
          declared: "a nest",
        }),
      )
    }
    return prepareAsset(value)
  }
  const bind = Effect.provideService(Sources.Using, bindSource)
  // A nest is drawn where a picture names it, so no file the film uses may have its name.
  for (const { id } of [...assets.images.values(), ...assets.videos.values()]) {
    if (nests.has(id)) return yield* fail(new DuplicateNameError({ kind: "nest", named: id }))
  }
  const laidOut = layoutAt(yield* withFootage(timed, footage).pipe(Effect.withSpan(Measure.preparing.footage)), fps)
  // The natural sizes layout sizes pictures by: each file's as it loads, and each nest's.
  const pictures = Laying.sizesOf(assets)
  const sizes: Laying.Sizes = { get: (name) => nests.get(name)?.size ?? pictures.get(name) }
  const { timing } = laidOut
  const video: Spec = Object.freeze({ ...format, durationInFrames: framesBefore(timing.end, fps) })
  // Each line with a caption, from the frame it's heard on, while it's heard and a little after: from
  // the timeline's lines, so neither burning them in nor exporting them waits for the mix.
  const cues = captionsOf(laidOut, fps, video.durationInFrames, lingerFrames)
  // The cues already have their final frames, including placements of nests. Draw them just
  // once on the outer film, last among its overlays.
  const captionView = options.captions?.view
  const drawCue = captionView === undefined ? undefined : drawWithProps(captionView)
  const captions =
    drawCue === undefined ? [] : cues.map((cue) => ({ first: cue.startFrame, last: cue.endFrame, draw: drawCue(cue) }))
  // Every nest's cut, by name, for `Cut.nested`: in the film's cut and in each nest's; and what the
  // film and each nest heard of what they listened to.
  const laidCut = yield* Effect.sync(() => Cut.fromLayout(laidOut, fps)).pipe(
    Effect.withSpan(Measure.preparing.listening),
  )
  const nestCuts = laidCut.nests
  // A cut's picture, the film's or a nest's: its shots on the frames they're on, through their
  // transitions, and the overlays on at each frame over them, drawn at its size.
  const pictureOf = Effect.fnUntraced(function* (
    timing: Timing,
    drawers: ReadonlyMap<string, Drawer>,
    overlayDrawers: ReadonlyMap<string, Drawer>,
    transitionDrawers: ReadonlyMap<string, TransitionDrawer>,
    viewport: Scene.Viewport,
    durationInFrames: number,
    cut: Cut.Shape,
  ) {
    const ordered = cut.shots
    for (const shot of ordered) {
      if (shot.durationInFrames === 0) {
        return yield* new ShotBetweenFramesError({ key: shot.key, length: Moment.distance(shot.start, shot.end), fps })
      }
    }
    if (timing.requiredFps === undefined) {
      const problem = transitionProblem(ordered, fps)
      if (problem !== undefined) return yield* fail(problem)
    }

    // Each shot's drawing, its props or the value it shares decoded once, and the frames it's on screen.
    const shots = yield* Effect.forEach(ordered, (shot) => {
      const drawer = drawers.get(shot.key)
      // `Film.shot` makes one for each key it records.
      if (drawer === undefined) return Effect.die(`No drawing for the shot "${shot.key}"`)
      const transition = shot.transition
      const transitionDrawEffect: Effect.Effect<TransitionDraw | undefined, Schema.SchemaError> =
        transition !== undefined
          ? (() => {
              const transitionDrawer = transitionDrawers.get(transition.name)
              if (transitionDrawer === undefined) {
                return Effect.die(`No drawing for the transition "${transition.name}"`)
              }
              return transitionDrawer({ props: transition.props })
            })()
          : Effect.undefined
      return Effect.all({
        draw: drawer(shot._tag === "Props" ? { props: shot.props } : { value: shot.value }),
        transitionDraw: transitionDrawEffect,
      }).pipe(Effect.map(({ draw, transitionDraw }) => ({ shot, draw, transitionDraw })))
    })
    type Placed = (typeof shots)[number]

    // Each overlay's drawing, its props decoded once, the frames it's on, and the shot it's part of. One
    // part of a shot that's on at the shot's start or end is on for as long as the shot is drawn there,
    // through its transitions: it's drawn with it.
    const overlays = yield* Effect.forEach(timing.overlays, (overlay) => {
      const drawer = overlayDrawers.get(overlay.view)
      // `Film.overlay` makes one for each view it draws.
      if (drawer === undefined) return Effect.die(`No drawing for the overlay "${overlay.key}"`)
      const own = overlay.shot === undefined ? undefined : ordered.find(({ key }) => key === overlay.shot)
      const span = overlayFrames(overlay, { end: timing.end, fps, durationInFrames: durationInFrames })
      const seen = own !== undefined && span.first < span.last
      return Effect.map(drawer({ props: overlay.props }), (draw) => ({
        overlay,
        draw,
        ...span,
        // Only one some frame shows is drawn through its shot's transitions: one on for no time, or
        // within a frame, stays off them.
        from: seen && !Moment.isGreaterThan(overlay.start, own.start) ? -Infinity : span.first,
        until: seen && !Moment.isLessThan(overlay.end, own.end) ? Infinity : span.last,
      }))
    })
    type Over = Pick<(typeof overlays)[number], "first" | "last" | "draw">
    // The overlays of `shot`, or over the film with none, on at a frame, in the order they started.
    const onAt = (shot: string | undefined, frame: number) =>
      overlays.filter(({ overlay, from, until }) => overlay.shot === shot && from <= frame && frame < until)
    // A frame with what's drawn over it.
    const over = Effect.fnUntraced(function* (
      picture: Scene.Frame,
      on: ReadonlyArray<Over>,
      frame: number,
      inShot: boolean = false,
    ) {
      if (on.length === 0) return picture
      const drawn = yield* Effect.forEach(on, (overlay) => draw(overlay.draw, overlay, frame))
      // An overlay belonging to this shot keeps its own IDs and can see the picture's IDs.
      // Each shot keeps that scope when two pictures are assembled into a transition.
      const shareAnchors = inShot && drawn.some(({ root }) => root.anchorScope !== undefined)
      const children = shareAnchors
        ? [
            DrawnBy.carry(picture.root, { ...picture.root, anchorScope: undefined }),
            ...drawn.map(({ root }) =>
              root.anchorScope === undefined ? root : DrawnBy.carry(root, { ...root, anchorScope: "inherit" }),
            ),
          ]
        : [picture.root, ...drawn.map(({ root }) => root)]
      const group = Scene.Frame({
        width: viewport.width,
        height: viewport.height,
        root: whole(viewport, { children, ...(shareAnchors ? { anchorScope: "isolated" } : {}) }),
      })
      // Built only from checked frames.
      return Decoded.has(picture) && drawn.every(Decoded.has) ? Decoded.mark(group) : group
    })
    // A shot at a frame, with the overlays that are part of it.
    const drawShot = (placed: Placed, frame: number) =>
      Effect.flatMap(draw(placed.draw, bounds(placed.shot), frame), (picture) =>
        over(picture, onAt(placed.shot.key, frame), frame, true),
      )

    // A synchronous Text.layout can request a face before a label even exists.
    // Resolve those requests outside the view, then measure rooms and text again
    // if their set of faces grew. Parallel draws each collect their own requests.
    const withFonts = Effect.fnUntraced(function* (
      render: (fonts: Metrics.Fonts) => Effect.Effect<Scene.Frame, SceneTreeError>,
    ) {
      for (;;) {
        const before = assets.fonts
        const faces = new Set<Assets.FontFile>()
        const fonts = Metrics.requesting(defaults, before, faces)
        const drawn = yield* Effect.exit(
          render(fonts).pipe(
            Effect.provideService(PictureSizes, sizes),
            // A view may draw a fallback on a failed measurement. Its bindings
            // are speculative until the first missing face has been measured.
            Effect.provideService(Sources.Using, (value) => (Metrics.pending(fonts) ? Effect.void : bindSource(value))),
          ),
        )
        for (const face of faces) {
          yield* prepareAsset(face).pipe(Effect.mapError((reason) => new SceneTreeError({ reason })))
        }
        if (assets.fonts === before) return yield* drawn
      }
    })
    const draw = (drawView: Draw, span: { readonly first: number; readonly last: number }, frame: number) =>
      withFonts((fonts) => drawView({ now: Clock.ofFrames(frame, span, fps), fonts, cut, viewport }))

    // Two shots over a transition centred on their cut, the incoming one over the outgoing one as the
    // frame goes through it: every frame of it shows both.
    const frameLength = Moment.flicksPerSecond / fps
    const across = Effect.fnUntraced(function* (
      outgoing: Placed,
      incoming: Placed,
      transition: NonNullable<Cut.Shot["transition"]>,
      frame: number,
    ) {
      let raw: number
      if (Duration.isDuration(transition.over)) {
        const over = Duration.toSeconds(transition.over) * Moment.flicksPerSecond
        const from = Moment.fromFrameUnsafe(incoming.shot.startFrame, fps).flicks - over / 2
        const at = Moment.fromFrameUnsafe(frame, fps).flicks
        raw = Math.min(1, Math.max(0, (at - from + frameLength) / (over + frameLength)))
      } else {
        // Sample the interior of the blend. A one-frame fade gets exactly half of each picture.
        raw = (frame - transition.startFrame + 1) / (transition.durationInFrames + 1)
      }
      const [before, after] = yield* Effect.all([drawShot(outgoing, frame), drawShot(incoming, frame)], {
        concurrency: 2,
      })
      const drawTransition = incoming.transitionDraw
      if (drawTransition === undefined) return yield* Effect.die(`No drawing for the transition "${transition.name}"`)
      const progress = Easing.evaluate(transition.easing ?? Easing.linear, raw)
      const blended = yield* withFonts((fonts) =>
        drawTransition({
          now: Clock.ofFrames(frame, bounds(transition), fps),
          fonts,
          cut,
          viewport,
          progress,
          outgoing: before,
          incoming: after,
        }),
      )
      return Decoded.has(before) && Decoded.has(after) ? Decoded.mark(blended) : blended
    })

    const pictureAt = Effect.fnUntraced(function* (frame: FrameIndex) {
      if (frame >= durationInFrames) {
        return yield* new FrameError({
          reason: new FrameOutOfRangeError({ frame, durationInFrames: durationInFrames }),
        })
      }
      const index = ordered.findIndex((shot) => contains(shot, frame))
      const current = shots[index]
      // Shots cover the film from its start to its end, and frames past it fail above.
      if (current === undefined) return yield* Effect.die(`No shot covers frame ${frame}`)
      const previous = shots[index - 1]
      const entering = current.shot.transition
      if (previous !== undefined && entering !== undefined && contains(entering, frame)) {
        return yield* across(previous, current, entering, frame)
      }
      const next = shots[index + 1]
      const leaving = next?.shot.transition
      if (next !== undefined && leaving !== undefined && contains(leaving, frame)) {
        return yield* across(current, next, leaving, frame)
      }
      return yield* drawShot(current, frame)
    })

    // The shots, and the overlays over the film on at the frame over them, outside the shots' transitions.
    const withOverlays = (frame: FrameIndex, top: ReadonlyArray<Over> = []) =>
      Effect.flatMap(pictureAt(frame), (picture) => {
        const on: Array<Over> = onAt(undefined, frame)
        const above = spanAt(top, frame)
        if (above !== undefined) on.push(above)
        return over(picture, on, frame)
      })

    return { cut, shots, overlays, drawShot, withOverlays }
  })
  const film = yield* pictureOf(
    timing,
    drawers,
    overlayDrawers,
    transitionDrawers,
    { width: format.width, height: format.height },
    video.durationInFrames,
    laidCut,
  )
  const { overlays } = film

  // Each nest's picture, at its own size, from its own zero.
  type Picture = Effect.Success<ReturnType<typeof pictureOf>>
  type PictureError = Effect.Error<ReturnType<Picture["withOverlays"]>>
  const nestPictures = new Map<
    string,
    { readonly size: Scene.Viewport; readonly end: Moment.Moment; readonly frames: number; readonly picture: Picture }
  >()
  for (const [name, laid] of nests) {
    const frames = Math.max(1, framesBefore(laid.timing.end, fps))
    const nested = nestCuts[name]
    if (nested === undefined) return yield* Effect.die(`No cut for the nest "${name}"`)
    const picture = yield* pictureOf(
      laid.timing,
      laid.drawers,
      laid.overlayDrawers,
      laid.transitionDrawers,
      laid.size,
      frames,
      { ...nested, nests: nestCuts },
    )
    nestPictures.set(name, { size: laid.size, end: laid.timing.end, frames, picture })
  }
  // A frame with each placement of a nest drawn in: the nest's frame its time falls in, as a video's
  // is, held before its first and past its last, clipped to its canvas, then fitted into its box and
  // clipped to it. A nest's frame may place nests of its own, drawn in the same way.
  type NestFrame = NestInsideItselfError["through"][number]
  const withNests = (
    picture: Scene.Frame,
    ancestors: ReadonlyArray<NestFrame> = [],
  ): Effect.Effect<Scene.Frame, PictureError> => {
    if (nestPictures.size === 0) return Effect.succeed(picture)
    let checked = Decoded.has(picture)
    // Where each video goes is layout's to say: each frame laid out once, a placement's box in it is
    // the nest's, and a nest's own frame says where the nests it places go.
    const boxesOf = (frame: Scene.Frame) => Laying.lay(frame, assets.fonts, sizes).boxes
    // Only revisiting the same frame would lead back through the same references.
    const painted = <N extends Scene.Node>(
      given: N,
      around: ReadonlyArray<NestFrame>,
      boxes: Laying.Laid["boxes"],
    ): Effect.Effect<N, PictureError> => {
      const tiles = Tiles.of(given)
      if (tiles.length === 0) return Effect.succeed(given)
      return Effect.map(
        Effect.forEach(tiles, (tile) => Effect.forEach(tile.children, (child) => node(child, around, boxes))),
        (children) => DrawnBy.carry(given, Tiles.replace(given, children)),
      )
    }
    const node = (
      given: Scene.Node,
      around: ReadonlyArray<NestFrame>,
      boxes: Laying.Laid["boxes"],
    ): Effect.Effect<Scene.Node, PictureError> => {
      switch (given._tag) {
        case "Group":
          return group(given, around, boxes)
        case "Instances":
        case "Pixels": {
          const replace = (input: DrawnBy.DrawingInput) =>
            Effect.map(
              Effect.forEach(input.children, (child) => node(child, around, boxes)),
              (children) => ({ ...input, children }),
            )
          if (given.inputs === undefined) return Effect.succeed(given)
          return Effect.map(Effect.forEach(given.inputs, replace), (inputs) => DrawnBy.withInputs(given, inputs))
        }
        case "Video": {
          const nested = nestPictures.get(given.asset)
          if (nested === undefined) return Effect.succeed(given)
          const frame = FrameIndex.make(nestFrame(given.time, fps, nested.end))
          const current = { nest: given.asset, frame }
          const from = around.findIndex((entry) => entry.nest === current.nest && entry.frame === current.frame)
          if (from >= 0) {
            return Effect.fail(
              new FrameError({
                reason: new NestInsideItselfError({ through: [current, ...around.slice(from + 1), current] }),
              }),
            )
          }
          return nested.picture.withOverlays(frame).pipe(
            Effect.flatMap((drawn) => {
              checked &&= Decoded.has(drawn)
              return group(drawn.root, [...around, current], boxesOf(drawn))
            }),
            // The view that drew the video draws the nest in its place.
            Effect.map((root) =>
              DrawnBy.carry(
                given,
                placement(given, boxes.get(given) ?? { x: 0, y: 0, ...nested.size }, nested.size, root),
              ),
            ),
          )
        }
        default:
          return painted(given, around, boxes)
      }
    }
    const group = (
      given: Scene.Group,
      around: ReadonlyArray<NestFrame>,
      boxes: Laying.Laid["boxes"],
    ): Effect.Effect<Scene.Group, PictureError> =>
      Effect.map(
        Effect.all({
          style: painted(given, around, boxes),
          children: Effect.forEach(given.children, (child) => node(child, around, boxes)),
          mask:
            given.mask === undefined
              ? Effect.undefined
              : Effect.forEach(given.mask, (child) => node(child, around, boxes)),
        }),
        ({ children, mask, style }) =>
          DrawnBy.carry(given, { ...style, children, ...(mask === undefined ? {} : { mask }) }),
      )
    return Effect.map(group(picture.root, ancestors, boxesOf(picture)), (root) => {
      const drawn = Scene.Frame({ width: picture.width, height: picture.height, root })
      return checked ? Decoded.mark(drawn) : drawn
    })
  }

  // The nests that have a shot of the view `name`, keyed `key` when asked: where to look for one a
  // picture doesn't have.
  const withShot = (name: string, key: string | undefined) => {
    const holding = [...nestPictures].flatMap(([nest, { picture }]) =>
      pickShot(picture.cut.shots, name, key) === undefined ? [] : [nest],
    )
    return holding.length === 0 ? {} : { nests: holding }
  }
  // One shot of a picture alone, `at` into it, on the frame that shows it there, as that frame draws it.
  const stillOf =
    ({ cut: { shots: ordered }, shots, drawShot }: Picture) =>
    (name: string, key: string | undefined, at: Moment.PictureSpan) => {
      const picked = pickShot(ordered, name, key)
      const placed = picked === undefined ? undefined : shots[ordered.indexOf(picked)]
      if (placed === undefined) {
        return Effect.fail(
          new FrameError({
            reason: new UnknownShotError({
              asked: { _tag: "View", view: name, ...(key === undefined ? {} : { key }) },
              shots: ordered.map((shot) => ({ key: shot.key, view: shot.view })),
              ...withShot(name, key),
            }),
          }),
        )
      }
      // A span no moment holds, as an infinite one, is past every frame of the shot.
      const frame =
        Span.frames(at) ??
        Option.match(Moment.make(Span.durationOf(at, "Film.still's `at`")), {
          onNone: () => Number.MAX_SAFE_INTEGER,
          onSome: (moment) => Moment.toFrame(moment, fps),
        })
      if (frame < 0 || frame >= placed.shot.durationInFrames) {
        return Effect.fail(new FrameError({ reason: outsideShot(placed.shot, frame) }))
      }
      return Effect.flatMap(drawShot(placed, placed.shot.startFrame + frame), withNests)
    }

  const still = stillOf(film)

  // What the layout found likely wrong, at the frame it's heard: what runs past the end, on the last.
  // A problem's warning, in a cut that ends at `end`, its moments on the film's frames `frameOf` gives,
  // and what runs past its end on `last`.
  const warningOf = (
    problem: Problem,
    end: Moment.Moment,
    frameOf: (moment: Moment.Moment) => FrameIndex,
    last: FrameIndex,
  ) =>
    Match.valueTags(problem, {
      SoundBeforeStart: (problem) => ({
        frame: FrameIndex.make(0),
        message: `"${problem.sound}" starts ${seconds(Moment.distance(problem.start, Moment.zero))} before the film: what plays before the film starts isn't heard`,
      }),
      SoundPastEnd: (problem) => ({
        frame: last,
        message: `"${problem.sound}" ends ${seconds(Moment.distance(end, problem.end))} past the film's end, and what's past it isn't heard: end it sooner, or let a shot run until it's done`,
      }),
      LinePastEnd: (problem) => ({
        frame: last,
        message: `"${problem.voice}" says "${problem.text}" until ${seconds(Moment.distance(end, problem.end))} past the film's end, and what's past it isn't heard: say it sooner, or let a shot run until it's said`,
      }),
      LinesOverlap: (problem) => ({
        frame: frameOf(problem.at),
        message: `"${problem.voice}" starts "${problem.second}" while still saying "${problem.first}": one voice says one line at a time, so wait for the first, or give the second another voice`,
      }),
      OverlayNeverSeen: (problem) => ({
        frame: frameOf(problem.start),
        message: neverSeen(problem.key, problem.start),
      }),
      TempoSetInShot: (problem) => ({
        frame: frameOf(problem.at),
        message: `The shot "${problem.key}" changes the tempo inside it, at ${secondsAt(problem.at)}, but its length was worked out before, at the tempo then: set the tempo before the shot, then give it { length: yield* Tempo.bars(n) }`,
      }),
      ChangeChangesNothing: (problem) => ({
        frame: frameOf(problem.at),
        message: `${problem.change === "Fade" ? "Mix.fade" : problem.change === "Pan" ? "Mix.pan" : "Mix.insert"} on ${describeTarget(problem.target)} at ${secondsAt(problem.at)} changes nothing: ${
          problem.because === "lastsNoTime"
            ? "it lasts no time, as around an effect that takes none. Wrap it around the effect it's for, or end its Scope later"
            : problem.because === "noFilter"
              ? "it puts no filter. Give it the filters it's for, or leave it out"
              : problem.because === "nothingGoesThrough"
                ? "nothing goes through it while it lasts. Play what it's for through it while it lasts; a line or a sound in a Film.nest goes through the nest's own, so change it inside the nest"
                : "it sets the value already in force. Give it another, or leave it out"
        }`,
      }),
      ListensToUnusedStrip: ({ at, target, inNest }) => ({
        frame: frameOf(at),
        message: `Mix.listen on ${describeTarget(target)} hears nothing: ${
          inNest
            ? "it is used inside a Film.nest. Listen there, or listen to the clip returned by Footage.play"
            : target._tag === "Group"
              ? "nothing goes through it here. Route a sound or line through this group, or leave the listening out"
              : "it says no line here. Listen to a voice that speaks, or leave it out"
        }`,
      }),
      NestNeverPlaced: (problem) => ({
        frame: frameOf(problem.at),
        message: `The nest "${problem.nest}" is laid out but placed nowhere: no frame shows it and nothing of it is heard. Play it with Footage.play, or leave it out`,
      }),
      Refused: ({ _tag, ...refused }) => ({
        frame: frameOf(refused.at),
        message: `${new InvalidValueError(refused).message}. The timeline caught it and played on without it: give it a value a film keeps, or catch only what you mean to`,
      }),
    })
  // What one cut's layout found likely wrong, at its own moments, on the frames `frameOf` gives them,
  // what runs past its end on `last`; and its overlays no frame shows.
  const ownWarnings = (
    timing: Timing,
    overlays: Picture["overlays"],
    frameOf: (moment: Moment.Moment) => FrameIndex,
    last: FrameIndex,
  ) => [
    ...timing.problems.map((problem) => warningOf(problem, timing.end, frameOf, last)),
    // An overlay on for some time, but within a frame: no frame shows it.
    ...overlays
      .filter(({ overlay, first, last }) => first === last && Moment.isLessThan(overlay.start, overlay.end))
      .map(({ overlay }) => ({ frame: frameOf(overlay.start), message: neverSeen(overlay.key, overlay.start) })),
  ]
  // What a cut, the film's or a nest's, found likely wrong, on its own frames, and what each nest it
  // places at any depth found, in the nest's own time, on the frame its first placement plays it on.
  // The film's also tells what a nest it never plays found, on its first frame.
  const warningsOf = (
    cut: { readonly timing: Timing; readonly durationInFrames: number; readonly overlays: Picture["overlays"] },
    unplayed: boolean,
  ) => {
    const last = FrameIndex.make(Math.max(0, cut.durationInFrames - 1))
    const frameOf = (moment: Moment.Moment) => FrameIndex.make(Math.min(last, Math.max(0, Moment.toFrame(moment, fps))))
    const played = Nests.firstPlayed(cut.timing, nests)
    const first = FrameIndex.make(0)
    const named = unplayed ? [...nests.keys()] : [...played.keys()]
    const inNests = named.flatMap((name) => {
      const laid = nests.get(name)
      const picture = nestPictures.get(name)
      if (laid === undefined || picture === undefined) return []
      const toFilm = played.get(name)
      const inNest = (moment: Moment.Moment) => (toFilm === undefined ? first : frameOf(toFilm(moment)))
      return ownWarnings(laid.timing, picture.picture.overlays, inNest, inNest(laid.timing.end)).map((warning) => ({
        frame: warning.frame,
        message: `In the nest "${name}", in its own time: ${warning.message}`,
      }))
    })
    return [...ownWarnings(cut.timing, cut.overlays, frameOf, last), ...inNests]
  }
  const warnings = warningsOf({ timing, durationInFrames: video.durationInFrames, overlays }, true)
  // Each nest prepared on its own, at its size, in its own time, for `Film.nestOf` and the
  // command: its picture with the nests it places, its sound in its layout, its captions and what its
  // layout found likely wrong, on its own frames. Its captions aren't drawn on it: the film's are.
  const nestFilms = new Map<string, Prepared<SceneTreeError>>()
  for (const [name, laid] of laidOut.nests) {
    const nested = nestPictures.get(name)
    if (nested === undefined) continue
    const nest = Scene.AssetId.make(name)
    const nestVideo: Spec = Object.freeze({
      ...format,
      width: nested.size.width,
      height: nested.size.height,
      durationInFrames: nested.frames,
    })
    // The film's names and sounds, with the nest's timing and only the nests it places, at any depth.
    const nestLayout = {
      ...laidOut,
      timing: laid.timing,
      nests: new Map(
        Nests.reachableFrom(laid.timing, laidOut.nests).flatMap((inner) => {
          const found = laidOut.nests.get(inner)
          return found === undefined ? [] : [[inner, found] as const]
        }),
      ),
    }
    nestFilms.set(name, {
      video: nestVideo,
      assets,
      sceneAt: (frame) =>
        frame < 0 || frame >= nested.frames
          ? Effect.fail(
              new FrameError({ reason: new FrameOutOfRangeError({ frame, durationInFrames: nested.frames }) }),
            )
          : bind(
              Effect.flatMap(nested.picture.withOverlays(frame), (picture) => withNests(picture, [{ nest, frame }])),
            ),
      shots: nestLayout.timing.shots,
      layout: nestLayout,
      captions: captionsOf(nestLayout, fps, nested.frames, lingerFrames),
      warnings: warningsOf(
        { timing: laid.timing, durationInFrames: nested.frames, overlays: nested.picture.overlays },
        false,
      ),
      [Internal.StillId]: (...args) => bind(stillOf(nested.picture)(...args)),
      // A nest's own nests are the film's: `Film.nestOf` and `--nest` take them from the film.
      [Internal.NestsId]: new Map(),
      [Internal.UnnestedId]: (frame) => bind(nested.picture.withOverlays(frame)),
    })
  }

  const prepared: Prepared<SceneTreeError> = {
    video,
    assets,
    sceneAt: (frame) => bind(Effect.flatMap(film.withOverlays(frame, captions), withNests)),
    shots: timing.shots,
    layout: laidOut,
    captions: cues,
    warnings,
    [Internal.StillId]: (...args) => bind(still(...args)),
    [Internal.NestsId]: nestFilms,
    [Internal.UnnestedId]: (frame) => bind(film.withOverlays(frame)),
  }
  return prepared
})
