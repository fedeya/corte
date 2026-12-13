import * as Span from "@corte/runtime/Span"
import type * as Component from "effect/ui/Component"
import * as Cause from "effect/Cause"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Formatter from "effect/Formatter"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"
import type * as Scope from "effect/Scope"
import * as Easing from "../easing.ts"
import { type View, type Given, drawerOf } from "./draw.ts"
import type { ReadsOnly } from "../effect-ui/reads.ts"
import {
  InShot,
  now as filmNow,
  countAt,
  frameLength,
  invalid,
  type OpenOverlay,
  type OpenShot,
  type Recorder,
  registerKey,
  registerTransition,
  refuse,
  registerView,
  Timeline,
} from "./timeline.ts"
import { InvalidValueError, type ShotLength, type Transition } from "./timing.ts"
import * as Moment from "../moment.ts"
import { boundOf as boundTransitionOf } from "./transition-bound.ts"
import type * as TransitionModule from "../transition.ts"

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
