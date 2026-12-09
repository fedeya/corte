import type * as Component from "effect/ui/Component"
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Formatter from "effect/Formatter"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"
import * as Scope from "effect/Scope"
import * as Struct from "effect/Struct"
import * as Animation from "./animation.ts"
import { Easing } from "./animation.ts"
import * as Captions from "./captions.ts"
import * as Composition from "./composition.ts"
import * as Cut from "./cut.ts"
import { type Drawn, type Elements, type H, transitionView } from "./effect-ui/elements.ts"
import type { SceneTreeError } from "./effect-ui/renderer.ts"
import type { Provided } from "./effect-ui/shared.ts"
import type { ViewReads } from "./effect-ui/vocabulary.ts"
import * as Internal from "./internal/composition.ts"
import * as Decoded from "./internal/decoded.ts"
import * as DrawnBy from "./internal/drawn-by.ts"
import * as Measure from "./internal/measure.ts"
import { type Nest, NestTypeId } from "./internal/nest.ts"
import * as Nests from "./internal/nests.ts"
import {
  type Draw,
  type Drawer,
  drawerOf,
  type TransitionDraw,
  type TransitionDrawer,
  transitionDrawerOf,
} from "./internal/film-render.ts"
import { nestFrame } from "./internal/footage-clip.ts"
import { findNest, outsideScene, overlayFrames } from "./internal/scenes.ts"
import { captionsOf, placedCaptionsOf, unheard } from "./internal/film-sound.ts"
import * as FilmTime from "./internal/film-time.ts"
import { framesBefore, onLine } from "./internal/frames.ts"
import * as Rate from "./internal/rate.ts"
import type { ReadsOnly } from "./internal/reads.ts"
import { blend } from "./internal/transition.ts"
import { idleChanges } from "./internal/changes.ts"
import { whole } from "./internal/whole.ts"
import {
  BuiltInTransitionKind,
  type Change,
  Edge,
  now as filmNow,
  describeTarget,
  describeTempo,
  groupTarget,
  InShot,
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
  transitionName,
} from "./internal/timeline.ts"
import * as Wav from "./internal/wav.ts"
import * as Moment from "./moment.ts"
import type * as Pixels from "./pixels.ts"
import * as Assets from "./render/assets.ts"
import * as Laying from "./render/layout.ts"
import * as Scene from "./scene.ts"
import * as Sound from "./sound.ts"
import * as Speech from "./speech/speech.ts"
import { Tempo } from "./tempo.ts"

// A film's timeline is an ordinary Effect, run in film time: `Effect.sleep` is a pause, `yield*` is
// "then", `Effect.all` with concurrency is "together", `Effect.repeat` with a Schedule is a rhythm,
// `Effect.race` cuts on whichever comes first, and a shot is a Scope. Laying it out runs it,
// synchronously, on a clock only waiting moves, and records what plays when.

export {
  Timing,
  Transition,
  BuiltInTransition,
  CustomTransition,
  Edge,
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
  Provided | Component.Shared<"CutProvider"> | S,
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

// What every shot's view is given.
type Given = Provided | Component.Shared<"CutProvider">

const TransitionSpecId: unique symbol = Symbol.for("corte/Film/TransitionSpec")

interface BoundTransition {
  readonly name: string
  readonly easing?: Animation.EasingName | undefined
  readonly definition: object
  readonly encodeProps: (props: unknown, explicit: boolean) => Result.Result<unknown, string>
  readonly props: unknown
  readonly explicit: boolean
  readonly drawer: TransitionDrawer
}

// Keeps transition internals off the public `CustomTransitionSpec` value so specs can't be forged.
const boundTransitions = new WeakMap<object, BoundTransition>()

/**
 * What a custom transition's view receives: the outgoing shot's picture, the incoming shot's
 * picture, and how far across the cut the frame is.
 *
 * `outgoing` and `incoming` are full-frame drawings (sized to `Video.Size`). Wrap them in
 * `h.group` or `h.layer` to clip, transform, mask, fade or filter them, place them inside
 * `h.texture` for WGSL shaders in `h.pixels`, or place them more than once (for split or echo
 * effects). They are passed on `cut` rather than single-use slots so a transition can place each
 * shot zero, one or many times.
 *
 * @category transitions
 */
export interface TransitionCut {
  /** The outgoing shot's picture, sized to the frame, with its shot overlays (and its captions when `captions.over` is `"shot"`). */
  readonly outgoing: Drawn<never>
  /** The incoming shot's picture, sized to the frame, with its shot overlays (and its captions when `captions.over` is `"shot"`). */
  readonly incoming: Drawn<never>
  /**
   * Progress across the transition after easing: 0 to 1 for monotonic easings; overshooting
   * easings (`backIn`, `backOut`, `elasticOut`) can move below 0 or past 1, so clamp values passed
   * to non-negative properties such as `clip` width or `color.brightness`.
   */
  readonly progress: number
}

/**
 * A custom transition bound with its props, ready to pass to `Film.shot(..., { enter: { transition, over } })`.
 * A transition made with `Film.transition` that has no required props is already one on its own.
 *
 * @category transitions
 */
export interface CustomTransitionSpec {
  readonly [TransitionSpecId]: typeof TransitionSpecId
  readonly name: string
}

/**
 * A custom transition that needs props before a shot enters with it: call `.with(props)` to bind
 * them, as `Pixels.shader` and `Pixels.filter` do.
 *
 * @category transitions
 */
export interface TransitionDefinition<Props> {
  readonly name: string
  /** Binds `props` to this transition for `Film.shot(..., { enter: { transition, over } })`. */
  readonly with: (props: Props) => CustomTransitionSpec
}

/**
 * What `Film.transition` returns when given a `props` Schema: a `CustomTransitionSpec` directly
 * when all props are optional or defaulted (with `.with(...)` still available to override them),
 * or a `TransitionDefinition` whose `.with(props)` binds its required props.
 *
 * @category transitions
 */
export type DefinedTransition<Props> =
  FieldlessProps<Props> extends true
    ? CustomTransitionSpec & { readonly with: (props?: Props) => CustomTransitionSpec }
    : Record<never, never> extends Props
      ? CustomTransitionSpec & { readonly with: (props?: Props) => CustomTransitionSpec }
      : TransitionDefinition<Props>

const unchecked = { disableChecks: true } as const

/**
 * Defines a programmable transition between two shots as a pure Effect UI view, the twin of
 * `Video.view`. Its `view` receives `cut` (`{ outgoing, incoming, progress }`) and its decoded
 * `props` (when `props` is given) and returns any `Video` tree: clipped or transformed groups,
 * masked layers, filters, graphics drawn across the seam, or a WGSL shader via `h.pixels` and
 * `h.texture`. `progress` sits on `cut` alongside the two pictures because it is specific to each
 * cut, while film-wide state (`Video.Time`, `Video.Fonts`, `Video.Size` and `Cut.Cut`) is read
 * through `reads` as in any view.
 *
 * `progress` is linear by default so multi-phase choreography and springs don't double-ease; pass
 * `easing` here as a default or override it per shot on `enter`. Props with constructor defaults
 * (`Schema.withConstructorDefault`) may be omitted when calling `.with(...)`, as in `Pixels.shader`.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Film, Scene, Video } from "corte-video"
 *
 * const BandWipe = Film.transition({
 *   name: "BandWipe",
 *   props: Schema.Struct({ color: Scene.Color }),
 *   reads: { size: Video.Size },
 *   easing: "easeInOut",
 *   view: (h, { outgoing, incoming, progress }, { color }) => {
 *     const { width, height } = h.reads.size
 *     const x = Math.max(0, Math.min(1, progress)) * width
 *     return h.group.geometry({ width: "fill", height: "fill" }).children(
 *       outgoing,
 *       h.group.style({ clip: { x: 0, y: 0, width: x, height } }).children(incoming),
 *       h.rect.geometry({ at: { x, y: 0 }, anchor: { x: "center", y: "start" }, width: 40, height }).style({ fill: color }),
 *     )
 *   },
 * })
 *
 * const A = Video.view({ name: "A", view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#111" }) })
 * const B = Video.view({ name: "B", view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#EEE" }) })
 *
 * export const timeline = Effect.gen(function* () {
 *   yield* Film.shot(A, { length: "2 seconds" })
 *   yield* Film.shot(B, { length: "2 seconds", enter: { transition: BandWipe.with({ color: "#E63946" }), over: "0.6 seconds" } })
 * })
 * ```
 *
 * @category transitions
 */
export function transition<const Name extends string, const SR extends ViewReads = Record<never, never>, R = never>(
  options: {
    readonly name: Name
    readonly props?: undefined
    /** The shared values it reads: `Video.Time`, `Video.Fonts`, `Video.Size` and `Cut.Cut`. */
    readonly reads?: SR | undefined
    /** Default easing applied to `progress` when `enter.easing` is omitted (`"linear"` by default). */
    readonly easing?: Animation.EasingName | undefined
    readonly view: (h: H & Component.SharedHelpers<SR>, cut: TransitionCut) => Drawn<never, R>
  } & ReadsOnly<
    Exclude<R | Component.SharedRequirements<SR>, Given>,
    "a transition's view reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut",
    "a transition's view needs no service and no atom: give it what it needs as props"
  >,
): CustomTransitionSpec
export function transition<
  const Name extends string,
  S extends Schema.Codec<unknown, unknown>,
  const SR extends ViewReads = Record<never, never>,
  R = never,
>(
  options: {
    readonly name: Name
    /** The props a shot passes with `.with(props)`. Constructor defaults may be omitted. */
    readonly props: S
    /** The shared values it reads: `Video.Time`, `Video.Fonts`, `Video.Size` and `Cut.Cut`. */
    readonly reads?: SR | undefined
    /** Default easing applied to `progress` when `enter.easing` is omitted (`"linear"` by default). */
    readonly easing?: Animation.EasingName | undefined
    readonly view: (h: H & Component.SharedHelpers<SR>, cut: TransitionCut, props: S["Type"]) => Drawn<never, R>
  } & ReadsOnly<
    Exclude<R | Component.SharedRequirements<SR>, Given>,
    "a transition's view reads only Video.Time, Video.Fonts, Video.Size and Cut.Cut",
    "a transition's view needs no service and no atom: give it what it needs as props"
  >,
): DefinedTransition<S["~type.make.in"]>
// The overloads check what the view reads and its props' type; past them, it reads only what every
// transition has above it, and its props travel through its Schema.
export function transition<Props, const SR extends ViewReads = Record<never, never>>(
  options:
    | {
        readonly name: string
        readonly props?: undefined
        readonly reads?: SR | undefined
        readonly easing?: Animation.EasingName | undefined
        readonly view: (h: H & Component.SharedHelpers<SR>, cut: TransitionCut) => Drawn<never, unknown>
      }
    | {
        readonly name: string
        readonly props: Schema.Codec<Props, unknown>
        readonly reads?: SR | undefined
        readonly easing?: Animation.EasingName | undefined
        readonly view: (h: H & Component.SharedHelpers<SR>, cut: TransitionCut, props: Props) => Drawn<never, unknown>
      },
): CustomTransitionSpec & { readonly with: (props?: unknown) => CustomTransitionSpec } {
  const { name, easing } = options
  let drawer: TransitionDrawer
  if (options.props !== undefined) {
    const { props: schema, view: draw } = options
    drawer = transitionDrawerOf(
      transitionView({
        name,
        props: schema,
        ...(options.reads === undefined ? {} : { reads: options.reads }),
        view: (h, cut, props) => draw(h, cut, props),
      }),
      schema,
    )
  } else {
    const { view: draw } = options
    drawer = transitionDrawerOf(
      transitionView({
        name,
        props: Schema.Struct({}),
        ...(options.reads === undefined ? {} : { reads: options.reads }),
        view: (h, cut) => draw(h, cut),
      }),
      Schema.Struct({}),
    )
  }
  const propsSchema = options.props
  const needsProps = propsSchema !== undefined && hasFields(propsSchema)
  const definition = {}
  const encodeProps = (value: unknown, explicit: boolean): Result.Result<unknown, string> => {
    if (!needsProps || propsSchema === undefined) return Result.succeed({})
    const input = explicit ? value : value === undefined ? {} : value
    let made: unknown
    try {
      made = propsSchema.make(input, unchecked)
    } catch {
      made = input
    }
    const encoded = Schema.encodeUnknownExit(Schema.toCodecJson(propsSchema))(made)
    return Exit.isSuccess(encoded)
      ? Result.succeed(encoded.value)
      : Result.fail(
          `The props given the transition "${name}" don't encode with its Schema: ${Cause.pretty(encoded.cause)}`,
        )
  }
  const makeBound = (props: unknown, explicit: boolean): CustomTransitionSpec => {
    const spec: CustomTransitionSpec = { [TransitionSpecId]: TransitionSpecId, name }
    boundTransitions.set(spec, {
      name,
      ...(easing === undefined ? {} : { easing }),
      definition,
      encodeProps,
      props,
      explicit,
      drawer,
    })
    return spec
  }
  const canOmit = !needsProps || Result.isSuccess(encodeProps(undefined, false))
  const handle: CustomTransitionSpec & { readonly with: (props?: unknown) => CustomTransitionSpec } = {
    [TransitionSpecId]: TransitionSpecId,
    name,
    with: (props?: unknown) => makeBound(props, true),
  }
  // Only register the bare definition as a bound spec when its props can all be omitted; otherwise
  // passing it without `.with(props)` at runtime fails with the `.with(props)` hint.
  if (canOmit) {
    boundTransitions.set(handle, {
      name,
      ...(easing === undefined ? {} : { easing }),
      definition,
      encodeProps,
      props: undefined,
      explicit: false,
      drawer,
    })
  }
  return handle
}

const boundTransitionOf = (value: unknown): BoundTransition | undefined =>
  Predicate.isObject(value) ? boundTransitions.get(value) : undefined

/**
 * How a shot enters over the end of the one before it, centred on the cut: `over` some time, more
 * than none, and an optional `easing`. Either one of corte's six built-in transitions (`fade`,
 * `wipe`, `slide`, `iris`, `slice`, `zoom`), each with its own options, or a custom transition made
 * with `Film.transition`.
 *
 * @category transitions
 */
export type Enter =
  | {
      readonly kind: "fade"
      readonly over: Duration.Input
      readonly easing?: Animation.EasingName | undefined
      readonly transition?: undefined
    }
  | {
      readonly kind: "wipe"
      /** Which edge the incoming shot reveals from: `"left"` by default. */
      readonly from?: Edge | undefined
      readonly over: Duration.Input
      readonly easing?: Animation.EasingName | undefined
      readonly transition?: undefined
    }
  | {
      readonly kind: "slide"
      /** Which edge the incoming shot slides in from, pushing the outgoing one away: `"right"` by default. */
      readonly from?: Edge | undefined
      readonly over: Duration.Input
      readonly easing?: Animation.EasingName | undefined
      readonly transition?: undefined
    }
  | {
      readonly kind: "iris"
      /** Where the circle opens from, in frame pixels or percentages: the centre by default. */
      readonly at?: typeof Scene.Position.Encoded | undefined
      readonly over: Duration.Input
      readonly easing?: Animation.EasingName | undefined
      readonly transition?: undefined
    }
  | {
      readonly kind: "slice"
      /** Angle of the cut line in degrees (0 horizontal, 90 vertical): bottom-left to top-right diagonal by default. */
      readonly angle?: number | undefined
      readonly over: Duration.Input
      readonly easing?: Animation.EasingName | undefined
      readonly transition?: undefined
    }
  | {
      readonly kind: "zoom"
      /** Starting scale of the incoming shot before it settles to 1: 1.12 by default. */
      readonly scale?: number | undefined
      readonly over: Duration.Input
      readonly easing?: Animation.EasingName | undefined
      readonly transition?: undefined
    }
  | {
      readonly transition: CustomTransitionSpec
      readonly over: Duration.Input
      readonly easing?: Animation.EasingName | undefined
      readonly kind?: undefined
    }

/**
 * How a shot is told apart, how it enters and how long it lasts: its `key`, its `enter` transition
 * and its `length`.
 *
 * @category models
 */
export interface ShotOptions {
  /** Tells two shots of one view apart, in the layout and for `Cut.find`. The view's name by default. */
  readonly key?: string | undefined
  /**
   * How it enters over the end of the shot before it, centred on the cut: `over` some time, more
   * than none. Without it, the shot cuts in.
   */
  readonly enter?: Enter | undefined
  /**
   * How long it lasts, from its start, as a sound's `length` is how long it plays. Without it, as
   * long as its program.
   *
   * - A Duration: exactly that long. A program that returns sooner is held to it. One that runs past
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
  readonly length?:
    | Duration.Input
    | ({ readonly atLeast: Duration.Input } & { readonly [K in keyof Duration.DurationObject]?: never })
    | undefined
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
    const enter = options.enter === undefined ? undefined : yield* entrance(recorder, key, options.enter)
    const start = yield* filmNow
    const planned = options.length === undefined ? undefined : yield* lengthOf(key, start, options.length)
    const record: OpenShot = {
      key,
      view: name,
      needsValue: shares !== undefined || needsProps,
      start,
      end: undefined,
      value: undefined,
      outcome: "running",
      ...(enter === undefined ? {} : { enter }),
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

// `InShot` lives in `./internal/timeline.ts` so both overlays and voice lines read it.

/**
 * Draws `view` over the film from now until the Scope it was started in closes, and goes on at once,
 * as `Sound.loop` plays. `stop` takes it off sooner.
 *
 * - **Started in a shot's program,** it's part of that shot: on until the shot's cut, over the
 *   shot's own picture, and blended with it through the shot's transitions, as a name over an
 *   interview is. `Film.still` draws the shot with it.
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
 * import { Film, Video } from "corte-video"
 *
 * const Logo = Video.view({
 *   name: "Logo",
 *   view: (h) => h.group.overlap({ padding: 40, align: { x: "end", y: "start" } }).children(h.label.children("corte")),
 * })
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ name: Schema.String }),
 *   view: (h, { name }) =>
 *     h.group.overlap({ padding: { x: 120, y: 80 }, align: { x: "start", y: "end" } }).children(h.label.children(name)),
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
 *       { key: name, enter: { kind: "fade", over: "1 second" } },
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
const isAtLeast = (length: NonNullable<ShotOptions["length"]>): length is { readonly atLeast: Duration.Input } =>
  typeof length === "object" && "atLeast" in length

// What a span that isn't a Duration should have been. A film rendered without its types checked can
// give one in frames, which corte doesn't take: a film's timing holds at any frame rate.
const unreadSpan = (input: unknown) =>
  `${Formatter.format(input)}, which isn't a span of time: give seconds or milliseconds ("2 seconds", "500 millis"), a Duration, or a span from Tempo, as yield* Tempo.beats(4)${
    Predicate.isString(input) && /\bframes?\b/.test(input)
      ? ". Spans are time, not frames, so a film keeps its timing at another frame rate"
      : ""
  }`

// A shot's length, some time and finite. Another fails the shot.
const lengthOf = (
  key: string,
  start: Moment.Moment,
  length: NonNullable<ShotOptions["length"]>,
): Effect.Effect<{ readonly length: ShotLength; readonly due: Moment.Moment }, InvalidValueError> => {
  const input = isAtLeast(length) ? length.atLeast : length
  const span = Duration.fromInput(input)
  if (Option.isNone(span)) return refuse("shot", `The shot "${key}" lasts ${unreadSpan(input)}`)
  if (Duration.isFinite(span.value) && Duration.toMillis(span.value) > 0) {
    const due = Option.flatMap(Moment.make(span.value), (offset) => Moment.fromFlicks(start.flicks + offset.flicks))
    if (Option.isNone(due)) {
      return refuse("shot", `The shot "${key}" lasts ${String(input)}: its end is too far into the film`)
    }
    return Effect.succeed({
      length: { _tag: isAtLeast(length) ? "AtLeast" : "Exactly", duration: span.value },
      due: due.value,
    })
  }
  return refuse(
    "shot",
    `The shot "${key}" lasts ${String(input)}: a shot's length is some time, finite and more than none. Leave length out for a shot as long as its program`,
  )
}

const isTransitionKind = Schema.is(BuiltInTransitionKind)
const isEdge = Schema.is(Edge)
const isEasingName = Schema.is(Animation.EasingNames)
const decodePosition = Schema.decodeUnknownExit(Scene.Position)

// A shot's entrance: a built-in transition (with its options) or a custom `Film.transition`, over
// a finite positive span and an optional easing. Another fails the shot.
const entrance = (
  recorder: Recorder,
  key: string,
  enter: NonNullable<ShotOptions["enter"]>,
): Effect.Effect<Transition, InvalidValueError> => {
  const over = Duration.fromInput(enter.over)
  if (Option.isNone(over)) return refuse("transition", `The shot "${key}" enters over ${unreadSpan(enter.over)}`)
  if (!Duration.isFinite(over.value) || Duration.toMillis(over.value) <= 0) {
    return refuse(
      "transition",
      `The shot "${key}" enters over ${String(enter.over)}: a transition takes some time, finite and more than none. Leave enter out for a cut`,
    )
  }
  const givenEasing: unknown = enter.easing
  if (givenEasing !== undefined && !isEasingName(givenEasing)) {
    const names = Animation.EasingNames.literals
    return refuse(
      "transition",
      `The shot "${key}" eases its transition with ${JSON.stringify(givenEasing)}: easing is one of ${names.map((name) => `"${name}"`).join(", ")}`,
    )
  }
  if ("transition" in enter && enter.transition !== undefined) {
    const custom = boundTransitionOf(enter.transition)
    if (custom === undefined) {
      return refuse(
        "transition",
        `The shot "${key}" enters with a transition that wasn't made with Film.transition (if it takes props, pass transition.with(props))`,
      )
    }
    if (custom.name.length === 0) {
      return refuse(
        "transition",
        `The shot "${key}" enters with an unnamed transition: give Film.transition a non-empty name`,
      )
    }
    if (isTransitionKind(custom.name)) {
      return refuse(
        "transition",
        `The custom transition "${custom.name}" has the name of a built-in transition: give it a name of its own`,
      )
    }
    const easing = givenEasing ?? custom.easing
    if (easing !== undefined && !isEasingName(easing)) {
      const names = Animation.EasingNames.literals
      return refuse(
        "transition",
        `The transition "${custom.name}" eases with ${JSON.stringify(easing)}: easing is one of ${names.map((name) => `"${name}"`).join(", ")}`,
      )
    }
    const encoded = custom.encodeProps(custom.props, custom.explicit)
    if (Result.isFailure(encoded)) return refuse("transition", encoded.failure)
    registerTransition(recorder, custom.name, custom.definition)
    if (!recorder.transitionDrawers.has(custom.name)) {
      recorder.transitionDrawers.set(custom.name, custom.drawer)
    }
    return Effect.succeed({
      kind: "custom",
      transition: custom.name,
      props: encoded.success,
      over: over.value,
      ...(easing === undefined ? {} : { easing }),
    })
  }
  const kind: unknown = enter.kind
  if (!isTransitionKind(kind)) {
    const kinds = BuiltInTransitionKind.literals
    return refuse(
      "transition",
      `The shot "${key}" enters with ${JSON.stringify(kind)}: a transition is ${kinds
        .slice(0, -1)
        .map((name) => `"${name}"`)
        .join(", ")} or "${kinds.at(-1)}", or a custom Film.transition. Leave enter out for a cut`,
    )
  }
  const timing = { over: over.value, ...(givenEasing === undefined ? {} : { easing: givenEasing }) }
  switch (kind) {
    case "fade":
      return Effect.succeed({ kind, ...timing })
    case "wipe":
    case "slide": {
      const from: unknown = "from" in enter ? enter.from : undefined
      if (from !== undefined && !isEdge(from)) {
        return refuse(
          "transition",
          `The shot "${key}" enters with ${kind} from ${JSON.stringify(from)}: \`from\` is "left", "right", "top" or "bottom"`,
        )
      }
      return Effect.succeed({ kind, ...(from === undefined ? {} : { from }), ...timing })
    }
    case "iris": {
      const at: unknown = "at" in enter ? enter.at : undefined
      if (at === undefined) return Effect.succeed({ kind, ...timing })
      const decoded = decodePosition(at)
      if (Exit.isFailure(decoded)) {
        return refuse(
          "transition",
          `The shot "${key}" opens an iris at ${Formatter.format(at)}: \`at\` is a position { x, y } in pixels or percentages`,
        )
      }
      return Effect.succeed({ kind, at: decoded.value, ...timing })
    }
    case "slice": {
      const angle: unknown = "angle" in enter ? enter.angle : undefined
      if (angle !== undefined && (typeof angle !== "number" || !Number.isFinite(angle))) {
        return refuse(
          "transition",
          `The shot "${key}" slices at angle ${Formatter.format(angle)}: \`angle\` is a finite number of degrees`,
        )
      }
      return Effect.succeed({ kind, ...(angle === undefined ? {} : { angle }), ...timing })
    }
    case "zoom": {
      const scale: unknown = "scale" in enter ? enter.scale : undefined
      if (scale !== undefined && (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0)) {
        return refuse(
          "transition",
          `The shot "${key}" zooms from scale ${Formatter.format(scale)}: \`scale\` is a positive finite number`,
        )
      }
      return Effect.succeed({ kind, ...(scale === undefined ? {} : { scale }), ...timing })
    }
  }
}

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
 * outside is prepared before it: in a Layer given with `Composition.provide`, built once, whose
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
    return `${when.charAt(0).toUpperCase()}${when.slice(1)} the timeline waits on something film time can't move: something outside the film, such as a file, a request or a promise, or something in it that never happens, such as a Deferred nothing completes or Effect.never. Prepare what it reads from outside before the film: build it in a Layer given with Composition.provide, which runs once, before film time starts, and read its service in the timeline`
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

/**
 * A shot is too short for its transitions: half of its own entrance falls after its start, half of
 * the next shot's before its end, and together they take more than it lasts. `key` is that shot,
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
  /** Half its own entrance: zero when it cuts in. */
  entering: Schema.Duration,
  /** Half the next shot's entrance: zero when the next one cuts in, or there is none. */
  leaving: Schema.Duration,
  next: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    const parts = [
      ...(Duration.isZero(this.entering) ? [] : [`half of its own entrance, ${seconds(this.entering)}`]),
      ...(Duration.isZero(this.leaving)
        ? []
        : [`half of "${this.next ?? "the next shot"}"'s, ${seconds(this.leaving)}`]),
    ]
    return `The shot "${this.key}" lasts ${seconds(this.length)}, and its transitions take ${seconds(Duration.sum(this.entering, this.leaving))} of it: ${parts.join(", and ")}. A transition is centred on its cut; make the shot longer, or a transition shorter`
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
 * Why a film can't be laid out.
 *
 * @category errors
 */
export class LayoutError extends Schema.TaggedError<LayoutError>("corte/Film/LayoutError")("LayoutError", {
  reason: LayoutReason,
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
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
   * by `Film.composition`: a layout of its own has the placements, not those sounds.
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
 * - The timeline may run more than once, up to eight times, while its voices say lines it met
 *   without a take: each run lays out with what the last one learned, and the last is the layout.
 *   What it places, shots, sounds and lines, is kept from the last run only; anything else it does,
 *   a counter, a log, a write, happens once a run.
 * - So what the timeline needs from outside is prepared before it, in a Layer around it (with
 *   `Composition.provide` in a film), built once, and read in the timeline as a service.
 *
 * @category laying out
 */
export const layout = <E, R>(
  timeline: Effect.Effect<void, E, R>,
): Effect.Effect<Layout, LayoutError | Exclude<E, InvalidValueError>, Exclude<Exclude<R, Scope.Scope>, Timeline>> =>
  Effect.map(run(timeline), ({ layout }) => layout)

// Lays a film out, and keeps what draws each of its shots, for `Film.composition`. A line lasts as
// long as its take, which its voice says between runs: a run that meets lines without takes guesses
// how long they last, and the layout asks for them and runs the timeline again, until one meets none.
const run = Effect.fnUntraced(function* <E, R>(timeline: Effect.Effect<void, E, R>) {
  const context = yield* Effect.context<Exclude<Exclude<R, Scope.Scope>, Timeline>>()
  const takes = new Map<string, Take>()
  for (let round = 1; ; round++) {
    const { recorder, outcome } = yield* once(timeline, context, takes)
    // A run that met every take is the layout; so is one that can't be a film whatever its takes, so
    // a voice isn't asked for takes for nothing. What a run refused after a line it met without its
    // take may be the guess's, timed from it: say the takes and run again.
    const { requests } = recorder.film
    if (requests.size === 0 || final(recorder, outcome)) return yield* finish(recorder, outcome, context)
    if (round === runs) {
      return yield* fail(
        new TakesKeepChangingError({ runs, lines: [...requests.values()].map(({ line }) => line.text) }),
      )
    }
    yield* sayRequested(requests, takes)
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
) {
  const scope = yield* Scope.make()
  const recorder = makeRecorder(scope, takes)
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

// A run that met every line's take: how it ended, checked, and what it recorded, settled.
const finish = Effect.fnUntraced(function* <E, R>(
  recorder: Recorder,
  outcome: FilmTime.Outcome<void, E>,
  context: Context.Context<Exclude<Exclude<R, Scope.Scope>, Timeline>>,
) {
  switch (outcome._tag) {
    case "Waiting": {
      const shot = waitedIn(recorder)
      return yield* fail(new WaitsOutsideError({ at: outcome.at, ...(shot === undefined ? {} : { shot }) }))
    }
    case "Forever":
      return yield* fail(neverEnds(recorder, outcome.at) ?? new WaitsForeverError({ at: outcome.at }))
    case "TooLong":
      return yield* fail(neverEnds(recorder, outcome.at) ?? new TooLongError({ at: outcome.at }))
    case "Stuck":
      return yield* fail(new StuckError({ at: outcome.at }))
    case "Done":
      break
  }
  // A timeline that interrupts itself ends the film, not whoever laid it out.
  if (Exit.isFailure(outcome.exit) && Cause.hasInterruptsOnly(outcome.exit.cause)) {
    return yield* fail(new InterruptedError())
  }
  yield* surface(outcome.exit)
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
  // Half a shot's entrance: a transition is centred on its cut, half over each shot.
  const half = (shot: { readonly enter?: Transition } | undefined) =>
    shot?.enter === undefined ? Duration.zero : Duration.divideUnsafe(shot.enter.over, 2)
  for (const [index, shot] of ordered.entries()) {
    if (!Moment.isGreaterThan(shot.end, shot.start)) return yield* fail(new EmptyShotError({ key: shot.key }))
    if (Moment.isGreaterThan(shot.start, covered)) {
      return yield* fail(new NoPictureError({ from: covered, to: shot.start }))
    }
    const before = ordered[index - 1]
    if (before !== undefined && Moment.isGreaterThan(before.end, shot.start)) {
      return yield* fail(new ShotsOverlapError({ first: before.key, second: shot.key }))
    }
    if (shot.enter !== undefined && before === undefined) {
      return yield* fail(new NothingToTransitionFromError({ key: shot.key }))
    }
    // A shot covers the second half of its own entrance and the first half of the next one's.
    const next = ordered[index + 1]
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
    ...silentListenings(recorder),
    ...recorder.refused.flatMap(({ what, detail, at, shot }) =>
      at === undefined ? [] : [{ _tag: "Refused" as const, what, detail, at, ...(shot === undefined ? {} : { shot }) }],
    ),
  ]
  // The strips its sounds and lines go through and its changes act on.
  const used = new Set<string>()
  for (const placed of [...sounds, ...lines]) {
    if ("voice" in placed) used.add(targetKey(voiceTarget(placed.voice)))
    if (placed.group !== undefined) used.add(targetKey(groupTarget(placed.group)))
  }
  for (const change of changes) used.add(targetKey(change.target))
  const strips = [...recorder.strips].flatMap(([key, strip]) => (used.has(key) ? [strip] : []))
  const timing: Timing = {
    end,
    shots: shots.map(({ key, view, start, end, value, enter, length }) => {
      const shared = {
        key,
        view,
        start,
        end,
        ...(enter === undefined ? {} : { enter }),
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
  return timing
})

/**
 * The changes to a group or a voice that nothing of their own timing goes through while they last,
 * their release included: a sound or a line said in a nest goes through the nest's strips, not the
 * film's. A change that already lasts no time is left to that warning. What rings on, through a
 * reverb or an echo of its own, of its voice's, of its group's or inserted on either, may still be
 * heard after it ends, so it goes through every change from its start on.
 */
// What a cut listens to of a voice none of its own lines say, and whether a nest it places, at any
// depth, says them.
const silentListenings = (recorder: Recorder) => {
  const said = new Set(recorder.lines.map(({ voice }) => voice))
  const inNests = new Set<string>()
  const met = new Set<string>()
  const walk = (names: ReadonlyArray<string>) => {
    for (const name of names) {
      if (met.has(name)) continue
      met.add(name)
      const nest = recorder.film.nests.get(name)
      if (nest === undefined) continue
      for (const line of nest.timing.lines) inNests.add(line.voice)
      walk(nest.timing.nests.map((placed) => placed.nest))
    }
  }
  walk(recorder.placements.map((placed) => placed.nest))
  return [...recorder.listenings.values()].flatMap((listened) =>
    listened.of._tag === "Voice" && !said.has(listened.of.voice)
      ? [
          {
            _tag: "ListensToNoLine" as const,
            id: listened.id,
            voice: listened.of.voice,
            inNest: inNests.has(listened.of.voice),
            at: Moment.zero,
          },
        ]
      : [],
  )
}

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

/**
 * A nest that can't be laid out as a cut: why, as a film that can't is, with the nest's name. Its
 * moments are the nest's own, from its zero.
 *
 * @category errors
 */
export class NestError extends Schema.TaggedError<NestError>("corte/Film/NestError")("NestError", {
  nest: Schema.String,
  reason: LayoutReason,
}) {
  override readonly cause = this.reason

  override get message(): string {
    const why = this.reason.message
    return this.reason._tag === "WaitsOutsideError"
      ? `The nest "${this.nest}" can't be laid out: ${why}. A nest is laid out whole where Film.nest is called, before the film goes on, so it can't wait on the film's timeline either: pass it what it needs as a value`
      : `The nest "${this.nest}" can't be laid out: ${why}`
  }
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
 * seeded by its name. It's laid out whole there, so it can't wait on the film's timeline.
 *
 * - **Its name** is required: tools print it and errors name it, never code, which passes the value.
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
 *   view: (h, { left, right }) =>
 *     h.group
 *       .row()
 *       .children(
 *         h.video.clip(left, h.reads.time).geometry({ width: "fill", height: "fill" }),
 *         h.video.clip(right, h.reads.time).geometry({ width: "fill", height: "fill" }),
 *       ),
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
): Effect.Effect<Nest<A>, E | InvalidValueError | NestError, Exclude<Exclude<R, Scope.Scope>, Timeline> | Timeline> =>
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
    const refused = (reason: LayoutError["reason"]) => Effect.fail(new NestError({ nest: name, reason }))
    switch (outcome._tag) {
      case "Waiting": {
        const shot = waitedIn(recorder)
        return yield* refused(new WaitsOutsideError({ at: outcome.at, ...(shot === undefined ? {} : { shot }) }))
      }
      case "Forever":
        return yield* refused(neverEnds(recorder, outcome.at) ?? new WaitsForeverError({ at: outcome.at }))
      case "TooLong":
        return yield* refused(neverEnds(recorder, outcome.at) ?? new TooLongError({ at: outcome.at }))
      case "Stuck":
        return yield* refused(new StuckError({ at: outcome.at }))
      case "Done":
        break
    }
    if (Exit.isFailure(outcome.exit) && Cause.hasInterruptsOnly(outcome.exit.cause)) {
      return yield* refused(new InterruptedError())
    }
    // What the program failed with is the film's to handle, as a shot's is.
    const value = yield* outcome.exit
    const timing = yield* settle(recorder).pipe(Effect.mapError(({ reason }) => new NestError({ nest: name, reason })))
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
const placedKeys = ["key", ...Struct.keys(Scene.Geometry.fields), ...Struct.keys(Scene.Effects.fields)] as const

// A nest's frame in the box layout gave its video: a group that goes where the video went, as big
// along each axis it gave no size as layout made it, holding the nest's frame clipped to its canvas,
// scaled as the video's fit says, `contain` when it says none, and clipped to the box.
const placement = (video: Scene.Video, box: Laying.Box, size: Scene.Viewport, root: Scene.Group): Scene.Group => {
  const kept = Struct.pick(video, placedKeys)
  const across = box.width / size.width
  const down = box.height / size.height
  const fit = video.fit ?? "contain"
  const scale = fit === "cover" ? Math.max(across, down) : Math.min(across, down)
  const scaleX = fit === "fill" ? across : scale
  const scaleY = fit === "fill" ? down : scale
  // The nested picture, cut to its own frame and fitted into the box: a matrix moves what's drawn,
  // and its clip is in the picture's own pixels.
  const canvas = whole(size, {
    at: { x: 0, y: 0 },
    transform: {
      matrix: [scaleX, 0, 0, scaleY, (box.width - size.width * scaleX) / 2, (box.height - size.height * scaleY) / 2],
    },
    clip: "box",
    children: [root],
  })
  return {
    ...kept,
    _tag: "Group",
    width: video.width ?? box.width,
    height: video.height ?? box.height,
    children: [{ _tag: "Group", clip: "box", width: "fill", height: "fill", children: [canvas] }],
  }
}

// ---------------------------------------------------------------------------
// A film as a composition.
// ---------------------------------------------------------------------------

/**
 * What a film is made from: its size and frame rate, what it draws with, and its timeline, which
 * gets the film's props.
 *
 * @category models
 */
export interface Options<Props, E, R, Sources extends Pixels.Any, C = never> {
  /**
   * Its size and frame rate, and nothing else: it lasts as long as its timeline keeps a shot on
   * screen, so a `Composition.Spec`, which has a length, isn't one. Plain numbers, decoded when the
   * film is prepared: `fps: 30`, or `fps: 30000 / 1001` for NTSC's 29.97.
   */
  readonly video: typeof Composition.Format.Encoded & { readonly durationInFrames?: never }
  /**
   * The props `--input` gives, as JSON, decoded with this Schema's JSON form. A film without them
   * takes no `--input`.
   */
  readonly props?: Schema.Codec<Props, unknown> | undefined
  /**
   * What it draws with: fonts, images, videos, sounds and sources. Left out, it declares none. A
   * source whose own `prepare` fails puts its errors in `E`.
   */
  readonly assets?: Assets.Options<Sources> | undefined
  /** The film's timeline, laid out once a preparation, with the film's props. */
  readonly timeline: (props: Props) => Effect.Effect<void, E, R>
  /**
   * Its captions, from the lines said with a caption: how long each stays after its line ends, and
   * how it's burned in over the picture, such as `Captions.view(Caption)`. Without `draw`,
   * captions are only exported, by `corte captions`. What drawing one fails with is in `C`.
   */
  readonly captions?: Captions.Options<C> | undefined
}

/**
 * What a film's timeline needs that the film doesn't provide itself: all but its timeline, its
 * Scope and its assets.
 *
 * @category type-level
 */
export type Needs<R> = Exclude<Exclude<Exclude<R, Assets.Assets>, Scope.Scope>, Timeline>

/**
 * A film made from its timeline: it lays the timeline out when it's prepared, lasts as long as its
 * picture, draws each frame from the shot on screen then, blending two over a transition centred on
 * their cut, and plays what the timeline plays. A shot is on screen from the frame its start falls
 * in, so what starts with it is heard on its first frame. Every shot's view reads the moment, the fonts and
 * the cut (`Cut.Cut`). What the timeline needs, such as a `Tempo`, goes in `R`, for
 * `Composition.provide`. The timeline runs in film time, and may run more than once while its lines
 * are said, as `Film.layout` says: what it reads from outside, a file or a request, is prepared in a
 * Layer the composition provides, built once.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Animation, Composition, Film, Moment, Sound, Tempo, Video } from "corte-video"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ text: Schema.String }),
 *   reads: { time: Video.Time },
 *   view: (h, { text }) =>
 *     h.label
 *       .geometry({ align: "center" })
 *       .style({ fontSize: 96, fill: "#FFFFFF", opacity: Animation.progress(h.reads.time.frame, 0, 12) })
 *       .children(text),
 * })
 *
 * const Ball = Video.view({
 *   name: "Ball",
 *   props: Schema.Struct({ drop: Moment.Moment, land: Moment.Moment }),
 *   reads: { time: Video.Time },
 *   view: (h, { drop, land }) => {
 *     const fall = Moment.progress(h.reads.time.at, { from: drop, to: land })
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
 * export default Film.composition({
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
 *         { enter: { kind: "fade", over: "0.4 seconds" } },
 *       )
 *     }),
 * }).pipe(Composition.provide(Tempo.layer({ bpm: 96 })), Composition.entry)
 * ```
 *
 * @category constructors
 */
export function composition<E = never, R = never, Sources extends Pixels.Any = never, C = never>(
  options: Options<Record<never, never>, E, R, Sources, C> & { readonly props?: undefined },
): Composition.Composition<
  Exclude<E, InvalidValueError> | C | LayoutError | ShotBetweenFramesError | SceneTreeError | Pixels.Error<Sources>,
  Needs<R> | Pixels.Services<Sources>,
  Composition.NoProps
>
/**
 * A film that takes props: `--input` holds them as JSON, decoded with `props`, and its timeline gets them.
 *
 * @category constructors
 */
export function composition<Props, E = never, R = never, Sources extends Pixels.Any = never, C = never>(
  options: Options<Props, E, R, Sources, C> & { readonly props: Schema.Codec<Props, unknown> },
): Composition.Composition<
  Exclude<E, InvalidValueError> | C | LayoutError | ShotBetweenFramesError | SceneTreeError | Pixels.Error<Sources>,
  Needs<R> | Pixels.Services<Sources>,
  Props
>
export function composition<Props, E, R, Sources extends Pixels.Any, C>(
  options:
    | (Options<Record<never, never>, E, R, Sources, C> & { readonly props?: undefined })
    | (Options<Props, E, R, Sources, C> & { readonly props: Schema.Codec<Props, unknown> }),
):
  | Composition.Composition<
      Exclude<E, InvalidValueError> | C | LayoutError | ShotBetweenFramesError | SceneTreeError | Pixels.Error<Sources>,
      Needs<R> | Pixels.Services<Sources>,
      Composition.NoProps
    >
  | Composition.Composition<
      Exclude<E, InvalidValueError> | C | LayoutError | ShotBetweenFramesError | SceneTreeError | Pixels.Error<Sources>,
      Needs<R> | Pixels.Services<Sources>,
      Props
    > {
  if (options.props === undefined) {
    const { timeline } = options
    return new Internal.CompositionImpl<
      Exclude<E, InvalidValueError> | C | LayoutError | ShotBetweenFramesError | SceneTreeError | Pixels.Error<Sources>,
      Needs<R> | Pixels.Services<Sources>,
      Composition.NoProps
    >(options.video, Composition.NoProps, (props) => prepare(options, timeline(props)))
  }
  const { timeline } = options
  return new Internal.CompositionImpl<
    Exclude<E, InvalidValueError> | C | LayoutError | ShotBetweenFramesError | SceneTreeError | Pixels.Error<Sources>,
    Needs<R> | Pixels.Services<Sources>,
    Props
  >(options.video, options.props, (props) => prepare(options, timeline(props)))
}

/**
 * A shot of a prepared film, alone, as the film draws it `at` into the shot: its view under the
 * moment, the fonts and the cut the film gives it on that frame, and the value its shot shares, with
 * no transition and no caption over it, a frame as `sceneAt` gives one. `at` counts from the shot's
 * start, its first frame by default, as `corte frame Film.ts --scene Night --at 0.5s` does; a number
 * is milliseconds, as for any `Duration`. The shot is the one keyed `key`, by default the view's
 * name, as `Film.shot` keys it and `--scene` finds it, or, with no key asked and none keyed by the
 * view's name, the view's first, as `Cut.find` finds it. A nest's shots are its own: draw one from
 * the nest `Film.nestOf` gives. When the film has no such shot, or `at` is before the shot or past
 * it, a `Composition.FrameError` says so; a composition that isn't a film has no shots.
 *
 * ```ts
 * import { Composition, Film, Video } from "corte-video"
 * import { Effect, Schema } from "effect"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ text: Schema.String }),
 *   reads: { time: Video.Time },
 *   view: (h, { text }) =>
 *     h.label.children(`${text} ${h.reads.time.frame}`),
 * })
 *
 * const film = Film.composition({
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
 *   const prepared = yield* Composition.prepare(film)
 *   return yield* Film.still(prepared, Title, { key: "night", at: "0.5 seconds" })
 * })
 * ```
 *
 * @category shots
 */
export const still = <E>(
  prepared: Composition.Prepared<E>,
  view: { readonly definition: { readonly name: string } },
  options: { readonly at?: Duration.Input | undefined; readonly key?: string | undefined } = {},
): Effect.Effect<Scene.Frame, E | Composition.FrameError> => {
  const draw = prepared[Internal.StillId]
  const name = view.definition.name
  const drawn =
    draw === undefined
      ? Effect.fail(
          new Composition.FrameError({
            reason: new Composition.UnknownShotError({
              view: name,
              ...(options.key === undefined ? {} : { key: options.key }),
              shots: [],
            }),
          }),
        )
      : Effect.suspend(() => draw(name, options.key, options.at ?? Duration.zero))
  return drawn.pipe(Effect.withSpan("Film.still"))
}

/**
 * A nest the prepared film lays out, by the name `Film.nest` gave it, as a composition of its own:
 * at its size, in its own time, its shots as its scenes, with its sound, its captions and what its
 * layout found likely wrong on its own frames. Whatever takes a prepared film takes it: `Film.still`
 * draws one of its shots, `Movie.render` renders it alone, as `--nest` does for every command. Its
 * captions aren't drawn on it: the film draws them over its own frames. When the film lays out no
 * such nest, a `Composition.FrameError` lists the ones it does.
 *
 * ```ts
 * import { Composition, Film, Video } from "corte-video"
 * import { Effect } from "effect"
 *
 * const Goal = Video.view({ name: "Goal", view: (h) => h.group() })
 *
 * declare const film: Composition.Composition<never, never, void>
 *
 * // The goal in the replay, half a second in, at the replay's size.
 * export const check = Effect.gen(function* () {
 *   const prepared = yield* Composition.prepare(film)
 *   const replay = yield* Film.nestOf(prepared, "replay")
 *   return yield* Film.still(replay, Goal, { at: "0.5 seconds" })
 * })
 * ```
 *
 * @category shots
 */
export const nestOf = <E>(
  prepared: Composition.Prepared<E>,
  name: string,
): Effect.Effect<Composition.Prepared<E>, Composition.FrameError> =>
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
  Composition.Format.annotate({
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

const prepare = Effect.fnUntraced(function* <E, R, Sources extends Pixels.Any, C>(
  options: {
    readonly video: typeof Composition.Format.Encoded
    readonly assets?: Assets.Options<Sources> | undefined
    readonly captions?: Captions.Options<C> | undefined
  },
  timeline: Effect.Effect<void, E, R>,
) {
  const format = Object.freeze({ ...(yield* decodeFormat(options.video)) })
  const { fps } = format
  const assets = yield* Assets.load(options.assets ?? {}, format)
  const {
    layout: timed,
    drawers,
    overlayDrawers,
    transitionDrawers,
    footage,
    nests,
  } = yield* run(timeline.pipe(Effect.provideService(Assets.Assets, assets))).pipe(
    Effect.withSpan(Measure.preparing.timeline),
  )
  // A nest is drawn where a picture names it, so no video the film declares may have its name.
  for (const { id } of assets.videos.values()) {
    if (nests.has(id)) return yield* fail(new DuplicateNameError({ kind: "nest", named: id }))
  }
  const laidOut = yield* withFootage(timed, footage).pipe(Effect.withSpan(Measure.preparing.footage))
  const { timing } = laidOut
  const video: Composition.Spec = Object.freeze({ ...format, durationInFrames: framesBefore(timing.end, fps) })
  // Each line with a caption, from the frame it's heard on, while it's heard and a little after: from
  // the timeline's lines, so neither burning them in nor exporting them waits for the mix.
  const linger = options.captions?.linger
  const lingering = linger === undefined ? Option.some(Duration.millis(250)) : Duration.fromInput(linger)
  if (Option.isNone(lingering) || !Duration.isFinite(lingering.value) || Duration.isNegative(lingering.value)) {
    return yield* fail(
      new InvalidValueError({
        what: "caption",
        detail: `Captions linger for ${String(linger)}: a caption lingers for some time, finite, or for none`,
      }),
    )
  }
  const CaptionOver = Schema.Literals(["film", "shot"])
  const isCaptionOver = Schema.is(CaptionOver)
  const captionOver: unknown = options.captions?.over ?? "film"
  if (!isCaptionOver(captionOver)) {
    return yield* fail(
      new InvalidValueError({
        what: "caption",
        detail: `Captions over ${JSON.stringify(captionOver)}: captions draw over "film" or "shot"`,
      }),
    )
  }
  const lingerFrames = Math.round(Duration.toSeconds(lingering.value) * fps)
  const placedCues = placedCaptionsOf(laidOut, fps, video.durationInFrames, lingerFrames)
  const cues = placedCues.map(({ cue }) => cue)
  const shotCues = new Map<string, Array<Captions.Cue>>()
  if (captionOver === "shot") {
    for (const { cue, shot } of placedCues) {
      if (shot === undefined) continue
      const list = shotCues.get(shot)
      if (list === undefined) shotCues.set(shot, [cue])
      else list.push(cue)
    }
  }
  const drawCaption = options.captions?.draw
  const renderCaption = Effect.fnUntraced(function* (
    caption: Captions.Active,
    frame: Composition.FrameIndex,
    captionCut: Cut.Shape,
  ) {
    if (drawCaption === undefined) return undefined
    const drawn = yield* drawCaption(caption, { frame, video, fonts: assets.fonts, cut: captionCut })
    return Decoded.has(drawn)
      ? drawn
      : yield* Scene.decode(drawn).pipe(
          Effect.mapError(
            (cause) => new Composition.FrameError({ reason: new Composition.InvalidSceneError({ frame, cause }) }),
          ),
        )
  })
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
    heard: Cut.Shape["heard"],
    shotCaptions?: ReadonlyMap<string, ReadonlyArray<Captions.Cue>>,
  ) {
    const cut: Cut.Shape = {
      ...Cut.fromTiming(timing, fps),
      nests: nestCuts,
      ...(heard === undefined || Object.keys(heard).length === 0 ? {} : { heard }),
    }
    const ordered = [...timing.shots].sort((a, b) => Moment.Order(a.start, b.start))
    // A shot is on screen from the frame its start falls in, so a cut shows on the frame it happens in,
    // and what starts with the shot is heard in that frame; the last shot runs to the film's last frame.
    const frames = ordered.map((shot, index) => ({
      first: Moment.toFrame(shot.start, fps),
      last: index === ordered.length - 1 ? durationInFrames : Moment.toFrame(shot.end, fps),
    }))
    for (const [index, shot] of ordered.entries()) {
      const span = frames[index]
      if (span !== undefined && span.first >= span.last) {
        return yield* new ShotBetweenFramesError({ key: shot.key, length: Moment.distance(shot.start, shot.end), fps })
      }
    }

    // A scene's transition is the frames that blend: centred on its cut, the start of its first frame.
    const blended = (cutAt: Moment.Moment, enter: Transition) => {
      const half = Duration.divideUnsafe(enter.over, 2)
      const from = framesBefore(Moment.subtract(cutAt, half), fps)
      return { from, frames: framesBefore(Moment.add(cutAt, half), fps) - from }
    }
    // Each shot's entrance, on the frames it blends.
    const entrances = ordered.map((shot, index) => {
      const span = frames[index]
      return shot.enter === undefined || span === undefined
        ? undefined
        : blended(Moment.fromFrameUnsafe(span.first, fps), shot.enter)
    })
    // Cut on frames, a shot can be shorter than it was laid out, by less than a frame: its own entrance
    // and the next one's have to fit in the frames it's on, one after the other, or a frame would show
    // two transitions, and one of them would lose it.
    for (const [index, shot] of ordered.entries()) {
      const span = frames[index]
      if (span === undefined) continue
      const entered = entrances[index]
      const leaving = entrances[index + 1]
      const next = ordered[index + 1]
      const enteredUntil = entered === undefined ? span.first : entered.from + entered.frames
      const leavingFrom = leaving === undefined ? span.last : leaving.from
      if (enteredUntil > leavingFrom) {
        return yield* new LayoutError({
          reason: new TransitionTooLongError({
            key: shot.key,
            length: Duration.seconds((span.last - span.first) / fps),
            entering: shot.enter === undefined ? Duration.zero : Duration.divideUnsafe(shot.enter.over, 2),
            leaving: next?.enter === undefined ? Duration.zero : Duration.divideUnsafe(next.enter.over, 2),
            ...(next?.enter === undefined ? {} : { next: next.key }),
          }),
        })
      }
    }

    // Each shot's drawing, its props or the value it shares decoded once, and the frames it's on screen.
    const shots = yield* Effect.forEach(ordered, (shot, index) => {
      const drawer = drawers.get(shot.key)
      const span = frames[index]
      // `Film.shot` makes one for each key it records, and every shot has its frames.
      if (drawer === undefined || span === undefined) return Effect.die(`No drawing for the shot "${shot.key}"`)
      const enter = shot.enter
      const transitionDrawEffect: Effect.Effect<TransitionDraw | undefined, Schema.SchemaError> =
        enter !== undefined && enter.kind === "custom"
          ? (() => {
              const transitionDrawer = transitionDrawers.get(enter.transition)
              if (transitionDrawer === undefined) {
                return Effect.die(`No drawing for the transition "${enter.transition}"`)
              }
              return transitionDrawer({ props: enter.props })
            })()
          : Effect.undefined
      return Effect.all({
        draw: drawer(shot._tag === "Props" ? { props: shot.props } : { value: shot.value }),
        transitionDraw: transitionDrawEffect,
      }).pipe(
        Effect.map(({ draw, transitionDraw }) => ({
          shot,
          draw,
          transitionDraw,
          ...span,
          // Where its cut is drawn: the start of the frame it shows on. A transition is centred there.
          cut: Moment.fromFrameUnsafe(span.first, fps).flicks,
        })),
      )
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
    type Over = (typeof overlays)[number]
    // The overlays of `shot`, or over the film with none, on at a frame, in the order they started.
    const onAt = (shot: string | undefined, frame: number) =>
      overlays.filter(({ overlay, from, until }) => overlay.shot === shot && from <= frame && frame < until)
    // A frame with what's drawn over it.
    const over = Effect.fnUntraced(function* (picture: Scene.Frame, on: ReadonlyArray<Over>, frame: number) {
      if (on.length === 0) return picture
      const drawn = yield* Effect.forEach(on, (overlay) => draw(overlay, frame))
      const group = Scene.Frame({
        width: viewport.width,
        height: viewport.height,
        root: whole(viewport, { children: [picture.root, ...drawn.map(({ root }) => root)] }),
      })
      // Built only from checked frames.
      return Decoded.has(picture) && drawn.every(Decoded.has) ? Decoded.mark(group) : group
    })
    // A shot at a frame, with the overlays that are part of it (no captions: used by `Film.still`).
    const drawShot = (placed: Placed, frame: number) =>
      Effect.flatMap(draw(placed, frame), (picture) => over(picture, onAt(placed.shot.key, frame), frame))
    // A shot at a frame, with its overlays and (when `captions.over` is `"shot"`) its active caption.
    const drawShotForFrame = Effect.fnUntraced(function* (placed: Placed, frame: number) {
      const picture = yield* drawShot(placed, frame)
      if (shotCaptions === undefined || drawCaption === undefined) return picture
      const list = shotCaptions.get(placed.shot.key)
      const caption = list === undefined ? undefined : Captions.at(list, frame)
      if (caption === undefined) return picture
      const overlay = yield* renderCaption(caption, Composition.FrameIndex.make(frame), cut)
      if (overlay === undefined) return picture
      const combined = Scene.Frame({
        width: viewport.width,
        height: viewport.height,
        root: whole(viewport, { children: [picture.root, overlay.root] }),
      })
      return Decoded.has(picture) && Decoded.has(overlay) ? Decoded.mark(combined) : combined
    })

    const draw = (placed: { readonly draw: Draw; readonly first: number; readonly last: number }, frame: number) =>
      placed.draw({
        now: {
          frame: frame - placed.first,
          durationInFrames: placed.last - placed.first,
          fps,
          at: Moment.fromFrameUnsafe(frame, fps),
        },
        fonts: assets.fonts,
        cut,
        viewport,
      })

    // Two shots over a transition centred on their cut, the incoming one over the outgoing one as the
    // frame goes through it: every frame of it shows both.
    const frameLength = Moment.flicksPerSecond / fps
    const across = Effect.fnUntraced(function* (
      outgoing: Placed,
      incoming: Placed,
      enter: Transition,
      span: { readonly from: number; readonly frames: number } | undefined,
      frame: number,
    ) {
      const over = Duration.toSeconds(enter.over) * Moment.flicksPerSecond
      const from = incoming.cut - over / 2
      const at = Moment.fromFrameUnsafe(frame, fps).flicks
      const raw = Math.min(1, Math.max(0, (at - from + frameLength) / (over + frameLength)))
      const [before, after] = yield* Effect.all(
        [drawShotForFrame(outgoing, frame), drawShotForFrame(incoming, frame)],
        { concurrency: 2 },
      )
      if (enter.kind !== "custom") {
        const easing = enter.easing === undefined ? Easing.easeInOut : Easing[enter.easing]
        const progress = easing(raw)
        const blended = blend(enter, progress, before, after)
        // Built only from checked frames and an eased progress in [0, 1].
        return Decoded.has(before) && Decoded.has(after) ? Decoded.mark(blended) : blended
      }
      const drawTransition = incoming.transitionDraw
      if (drawTransition === undefined) return yield* Effect.die(`No drawing for the transition "${enter.transition}"`)
      const easing = enter.easing === undefined ? Easing.linear : Easing[enter.easing]
      const progress = easing(raw)
      const blended = yield* drawTransition({
        now: {
          frame: span === undefined ? 0 : frame - span.from,
          durationInFrames: span === undefined ? 1 : span.frames,
          fps,
          at: Moment.fromFrameUnsafe(frame, fps),
        },
        fonts: assets.fonts,
        cut,
        viewport,
        progress,
        outgoing: before,
        incoming: after,
      })
      return Decoded.has(before) && Decoded.has(after) ? Decoded.mark(blended) : blended
    })

    const pictureAt = Effect.fnUntraced(function* (frame: Composition.FrameIndex) {
      if (frame >= durationInFrames) {
        return yield* new Composition.FrameError({
          reason: new Composition.FrameOutOfRangeError({ frame, durationInFrames: durationInFrames }),
        })
      }
      const at = Moment.fromFrameUnsafe(frame, fps).flicks
      const index = shots.findIndex(({ first, last }) => first <= frame && frame < last)
      const current = shots[index]
      // Shots cover the film from its start to its end, and frames past it fail above.
      if (current === undefined) return yield* Effect.die(`No shot covers frame ${frame}`)
      const half = (enter: Transition) => (Duration.toSeconds(enter.over) * Moment.flicksPerSecond) / 2
      const previous = shots[index - 1]
      const entering = current.shot.enter
      if (previous !== undefined && entering !== undefined && at < current.cut + half(entering)) {
        return yield* across(previous, current, entering, entrances[index], frame)
      }
      const next = shots[index + 1]
      const leaving = next?.shot.enter
      if (next !== undefined && leaving !== undefined && at >= next.cut - half(leaving)) {
        return yield* across(current, next, leaving, entrances[index + 1], frame)
      }
      return yield* drawShotForFrame(current, frame)
    })

    // The frames on which each shot is drawn (its own span plus its entering and leaving transitions).
    const drawnSpans = new Map<string, { readonly from: number; readonly until: number }>(
      shots.map(({ shot, first, last }, index) => {
        const entered = entrances[index]
        const leaving = entrances[index + 1]
        return [
          shot.key,
          {
            from: entered === undefined ? first : Math.min(first, entered.from),
            until: leaving === undefined ? last : Math.max(last, leaving.from + leaving.frames),
          },
        ] as const
      }),
    )

    // The shots, and the overlays over the film on at the frame over them, outside the shots' transitions.
    const withOverlays = (frame: Composition.FrameIndex) =>
      Effect.flatMap(pictureAt(frame), (picture) => over(picture, onAt(undefined, frame), frame))

    return { cut, ordered, shots, entrances, drawnSpans, overlays, drawShot, withOverlays }
  })
  const film = yield* pictureOf(
    timing,
    drawers,
    overlayDrawers,
    transitionDrawers,
    { width: format.width, height: format.height },
    video.durationInFrames,
    laidCut.heard,
    captionOver === "shot" && drawCaption !== undefined ? shotCues : undefined,
  )
  const { cut, overlays } = film

  // Each nest's picture, at its own size, from its own zero.
  type Picture = Effect.Success<ReturnType<typeof pictureOf>>
  type PictureError = Effect.Error<ReturnType<Picture["withOverlays"]>>
  const nestPictures = new Map<
    string,
    { readonly size: Scene.Viewport; readonly end: Moment.Moment; readonly frames: number; readonly picture: Picture }
  >()
  for (const [name, laid] of nests) {
    const frames = Math.max(1, framesBefore(laid.timing.end, fps))
    const picture = yield* pictureOf(
      laid.timing,
      laid.drawers,
      laid.overlayDrawers,
      laid.transitionDrawers,
      laid.size,
      frames,
      nestCuts[name]?.heard,
    )
    nestPictures.set(name, { size: laid.size, end: laid.timing.end, frames, picture })
  }
  // A frame with each placement of a nest drawn in: the nest's frame its time falls in, as a video's
  // is, held before its first and past its last, clipped to its canvas, then fitted into its box and
  // clipped to it. A nest's frame may place nests of its own, drawn in the same way.
  // The natural sizes layout sizes pictures by: the declared images' and videos', and each nest's.
  const sizes: Laying.Sizes = new Map([
    ...Laying.sizesOf(assets),
    ...[...nests].map(([name, laid]) => [name, laid.size] as const),
  ])
  const withNests = (picture: Scene.Frame): Effect.Effect<Scene.Frame, PictureError> => {
    if (nestPictures.size === 0) return Effect.succeed(picture)
    let checked = Decoded.has(picture)
    // Where each video goes is layout's to say: each frame laid out once, a placement's box in it is
    // the nest's, and a nest's own frame says where the nests it places go.
    const boxesOf = (frame: Scene.Frame) => Laying.lay(frame, assets.fonts, sizes).boxes
    const node = (
      given: Scene.Node,
      depth: number,
      boxes: Laying.Laid["boxes"],
    ): Effect.Effect<Scene.Node, PictureError> => {
      switch (given._tag) {
        case "Group":
          return group(given, depth, boxes)
        case "Pixels":
          return given.inputs === undefined
            ? Effect.succeed(given)
            : Effect.map(
                Effect.forEach(given.inputs, (input) =>
                  Effect.map(
                    Effect.forEach(input.children, (child) => node(child, depth, boxes)),
                    (children) => ({ ...input, children }),
                  ),
                ),
                (inputs) => DrawnBy.carry(given, { ...given, inputs }),
              )
        case "Video": {
          const nested = nestPictures.get(given.asset)
          if (nested === undefined) return Effect.succeed(given)
          if (depth >= Nests.maxNesting) return Effect.die(`The nest "${given.asset}" is drawn inside itself`)
          const index = nestFrame(given.time, fps, nested.end)
          return nested.picture.withOverlays(Composition.FrameIndex.make(index)).pipe(
            Effect.flatMap((drawn) => {
              checked &&= Decoded.has(drawn)
              return group(drawn.root, depth + 1, boxesOf(drawn))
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
          return Effect.succeed(given)
      }
    }
    const group = (
      given: Scene.Group,
      depth: number,
      boxes: Laying.Laid["boxes"],
    ): Effect.Effect<Scene.Group, PictureError> =>
      Effect.map(
        Effect.all({
          children: Effect.forEach(given.children, (child) => node(child, depth, boxes)),
          mask:
            given.mask === undefined
              ? Effect.undefined
              : Effect.forEach(given.mask, (child) => node(child, depth, boxes)),
        }),
        ({ children, mask }) => DrawnBy.carry(given, { ...given, children, ...(mask === undefined ? {} : { mask }) }),
      )
    return Effect.map(group(picture.root, 0, boxesOf(picture)), (root) => {
      const drawn = Scene.Frame({ width: picture.width, height: picture.height, root })
      return checked ? Decoded.mark(drawn) : drawn
    })
  }

  // The nests that have a shot of the view `name`, keyed `key` when asked: where to look for one a
  // picture doesn't have.
  const withShot = (name: string, key: string | undefined) => {
    const holding = [...nestPictures].flatMap(([nest, { picture }]) =>
      pickShot(picture.ordered, name, key) === undefined ? [] : [nest],
    )
    return holding.length === 0 ? {} : { nests: holding }
  }
  // One shot of a picture alone, `at` into it, on the frame that shows it there, as that frame draws it.
  const stillOf =
    ({ ordered, shots, drawShot }: Picture) =>
    (name: string, key: string | undefined, at: Duration.Input) => {
      const picked = pickShot(ordered, name, key)
      const placed = picked === undefined ? undefined : shots[ordered.indexOf(picked)]
      if (placed === undefined) {
        return Effect.fail(
          new Composition.FrameError({
            reason: new Composition.UnknownShotError({
              view: name,
              ...(key === undefined ? {} : { key }),
              shots: ordered.map((shot) => ({ key: shot.key, view: shot.view })),
              ...withShot(name, key),
            }),
          }),
        )
      }
      // A span no moment holds, as an infinite one, is past every frame of the shot.
      const frame = Option.match(Moment.make(at), {
        onNone: () => Number.MAX_SAFE_INTEGER,
        onSome: (moment) => Moment.toFrame(moment, fps),
      })
      const durationInFrames = placed.last - placed.first
      if (frame < 0 || frame >= durationInFrames) {
        return Effect.fail(
          new Composition.FrameError({
            reason: outsideScene({ name: placed.shot.key, startFrame: placed.first, durationInFrames }, frame),
          }),
        )
      }
      return Effect.flatMap(drawShot(placed, placed.first + frame), withNests)
    }

  // A picture's shots as named scenes, with the frames each one's entrance blends.
  const scenesOf = ({ shots, entrances }: Picture): ReadonlyArray<Composition.SceneSpan> =>
    shots.map(({ shot, first, last }, index) => {
      const blend = entrances[index]
      return {
        name: shot.key,
        startFrame: Composition.FrameIndex.make(first),
        durationInFrames: last - first,
        ...(shot.enter === undefined || blend === undefined || blend.frames === 0
          ? {}
          : {
              transition: {
                kind: transitionName(shot.enter),
                startFrame: Composition.FrameIndex.make(blend.from),
                durationInFrames: blend.frames,
              },
            }),
      }
    })
  const still = stillOf(film)
  const scenes = scenesOf(film)

  // What the layout found likely wrong, at the frame it's heard: what runs past the end, on the last.
  // A problem's warning, in a cut that ends at `end`, its moments on the film's frames `frameOf` gives,
  // and what runs past its end on `last`.
  const warningOf = (
    problem: Problem,
    end: Moment.Moment,
    frameOf: (moment: Moment.Moment) => Composition.FrameIndex,
    last: Composition.FrameIndex,
  ) =>
    Match.valueTags(problem, {
      SoundBeforeStart: (problem) => ({
        frame: Composition.FrameIndex.make(0),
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
      ListensToNoLine: (problem) => ({
        frame: frameOf(problem.at),
        message: `Mix.listen of the voice ${problem.voice} hears nothing: ${
          problem.inNest
            ? 'its lines are said in a Film.nest, whose mix the film hears as the clip Footage.play gave. Listen to that clip, or to "dialogue", or listen to the voice inside the nest'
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
    frameOf: (moment: Moment.Moment) => Composition.FrameIndex,
    last: Composition.FrameIndex,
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
    const last = Composition.FrameIndex.make(Math.max(0, cut.durationInFrames - 1))
    const frameOf = (moment: Moment.Moment) =>
      Composition.FrameIndex.make(Math.min(last, Math.max(0, Moment.toFrame(moment, fps))))
    const played = Nests.firstPlayed(cut.timing, nests)
    const first = Composition.FrameIndex.make(0)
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
  const filmCaptionAt = (frame: number): Captions.Active | undefined => {
    if (captionOver === "film") return Captions.at(cues, frame)
    // Draw a cue on the film layer if it belongs to no top-level shot, or if its shot is no longer
    // on screen (linger past a hard cut, or a `{ wait: false }` L-cut continuing into the next shot).
    const active = placedCues.find(({ cue }) => frame >= cue.startFrame && frame < cue.endFrame)
    if (active === undefined) return undefined
    if (active.shot !== undefined) {
      const span = film.drawnSpans.get(active.shot)
      if (span !== undefined && span.from <= frame && frame < span.until) return undefined
    }
    return {
      text: active.cue.text,
      age: frame - active.cue.startFrame,
      remaining: active.cue.endFrame - frame,
      ...(active.cue.speaker === undefined ? {} : { speaker: active.cue.speaker }),
    }
  }
  const sceneAt = Effect.fnUntraced(function* (frame: Composition.FrameIndex) {
    const picture = yield* Effect.flatMap(film.withOverlays(frame), withNests)
    const caption = drawCaption === undefined ? undefined : filmCaptionAt(frame)
    if (drawCaption === undefined || caption === undefined) return picture
    const overlay = yield* renderCaption(caption, frame, cut)
    if (overlay === undefined) return picture
    return Decoded.mark(
      Scene.Frame({
        width: video.width,
        height: video.height,
        root: whole(video, { children: [picture.root, overlay.root] }),
      }),
    )
  })
  // Each nest as a composition of its own, at its size, in its own time, for `Film.nestOf` and the
  // command: its picture with the nests it places, its sound in its layout, its captions and what its
  // layout found likely wrong, on its own frames. Its captions aren't drawn on it: the film's are.
  const nestCompositions = new Map<string, Composition.Prepared<SceneTreeError | C>>()
  for (const [name, laid] of nests) {
    const nested = nestPictures.get(name)
    if (nested === undefined) continue
    const nestVideo: Composition.Spec = Object.freeze({
      ...format,
      width: nested.size.width,
      height: nested.size.height,
      durationInFrames: nested.frames,
    })
    // The film's names and sounds, with the nest's timing and only the nests it places, at any depth.
    const nestLayout: Layout = {
      ...laidOut,
      timing: laid.timing,
      nests: new Map(
        Nests.reachableFrom(laid.timing, laidOut.nests).flatMap((inner) => {
          const found = laidOut.nests.get(inner)
          return found === undefined ? [] : [[inner, found] as const]
        }),
      ),
    }
    nestCompositions.set(name, {
      video: nestVideo,
      assets,
      sceneAt: (frame) =>
        frame < 0 || frame >= nested.frames
          ? Effect.fail(
              new Composition.FrameError({
                reason: new Composition.FrameOutOfRangeError({ frame, durationInFrames: nested.frames }),
              }),
            )
          : Effect.flatMap(nested.picture.withOverlays(frame), withNests),
      scenes: scenesOf(nested.picture),
      layout: nestLayout,
      captions: captionsOf(nestLayout, fps, nested.frames, lingerFrames),
      warnings: warningsOf(
        { timing: laid.timing, durationInFrames: nested.frames, overlays: nested.picture.overlays },
        false,
      ),
      [Internal.StillId]: stillOf(nested.picture),
      [Internal.UnnestedId]: nested.picture.withOverlays,
    })
  }

  const prepared: Composition.Prepared<SceneTreeError | C> = {
    video,
    assets,
    sceneAt,
    scenes,
    layout: laidOut,
    captions: cues,
    warnings,
    [Internal.StillId]: still,
    [Internal.NestsId]: nestCompositions,
    [Internal.UnnestedId]: film.withOverlays,
  }
  return prepared
})
