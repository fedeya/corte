import type * as Component from "effect/ui/Component"
import * as Cause from "effect/Cause"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"
import * as Scope from "effect/Scope"
import type { Elements } from "./effect-ui/elements.ts"
import type { Provided } from "./effect-ui/shared.ts"
import * as FilmTime from "./internal/film-time.ts"
import {
  now as filmNow,
  invalid,
  makeRecorder,
  type OpenShot,
  type Recorder,
  registerKey,
  registerView,
  Timeline,
  type Timing,
  type Transition,
} from "./internal/timeline.ts"
import * as Moment from "./moment.ts"
import type * as Sound from "./sound.ts"

// A film's timeline is an ordinary Effect, run in film time: `Effect.sleep` is a pause, `yield*` is
// "then", `Effect.all` with concurrency is "together", `Effect.repeat` with a Schedule is a rhythm,
// `Effect.race` cuts on whichever comes first, and a shot is a Scope. Laying it out runs it,
// synchronously, on a clock only waiting moves, and records what plays when.

export { Timing, Transition, Shot, Placed, TempoChange, Fade, Problem } from "./internal/timeline.ts"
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

/**
 * What a shot's program returns for its view: the props, or anything for a view whose Schema has no fields.
 *
 * @category type-level
 */
export type ShotValue<Props> = [keyof Props] extends [never] ? unknown : Props

/**
 * A view whose Schema has no fields: the only kind a shot that shares a value draws.
 *
 * @category type-level
 */
export type WithoutProps<Props> = [keyof Props] extends [never]
  ? unknown
  : { readonly "a shot that shares a value draws a view without props": never }

/**
 * A view that reads no key of its own: one that does needs its shot to share it.
 *
 * @category type-level
 */
export type ReadsNoKey<S> = [Exclude<S, Provided | Component.Shared<"CutProvider">>] extends [never]
  ? unknown
  : { readonly "this view reads a key: share it, Film.shot(view, program, { shares: Key })": S }

/**
 * How a shot is told apart and how it enters: its `key`, and its `enter` transition.
 *
 * @category models
 */
export interface ShotOptions {
  /** Tells two shots of one view apart, in the layout and for `Cut.find`. The view's name by default. */
  readonly key?: string
  /** How it enters over the end of the shot before it, centred on the cut. */
  readonly enter?: { readonly kind: Transition["kind"]; readonly over: Duration.Input }
}

/**
 * A shot: its view on screen while its program runs, and what the program returns its props. The
 * shot lasts as long as its program; what the program starts in its Scope stops with it. It returns
 * what its program returns, so a later shot can use a moment from an earlier one. A shot cut short,
 * by `Effect.race` or a timeout, ends there; one whose view takes props needs them by then.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Film, Moment, Video } from "corte"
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
  A extends ShotValue<Props>,
  E = never,
  R = never,
  S = never,
>(
  view: View<Name, Props, Model, Msg, Events, S> & ReadsNoKey<S>,
  program: Effect.Effect<A, E, R>,
  options?: ShotOptions,
): Effect.Effect<A, E, Exclude<R, Scope.Scope> | Timeline>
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
>(
  view: View<Name, Props, Model, Msg, Events, Component.Shared<NoInfer<Owner>>> & WithoutProps<Props>,
  program: Effect.Effect<A, E, R>,
  options: ShotOptions & { readonly shares: Component.SharedKey<Owner, A> },
): Effect.Effect<A, E, Exclude<R, Scope.Scope> | Timeline>
export function shot<Props, A, E, R>(
  view: View<string, Props, unknown, unknown, unknown, Component.Shared<string>>,
  program: Effect.Effect<A, E, R>,
  options: ShotOptions & { readonly shares?: Component.SharedKey<string, A> } = {},
): Effect.Effect<A, E, Exclude<R, Scope.Scope> | Timeline> {
  return Effect.gen(function* () {
    const recorder = yield* Timeline
    const name = view.definition.name
    registerView(recorder, name, view)
    const shares = options.shares
    if (shares !== undefined) registerKey(recorder, shares)
    const enter = options.enter
    const record: OpenShot = {
      key: options.key ?? name,
      view: name,
      needsValue: shares !== undefined || hasFields(view.props),
      start: yield* filmNow,
      end: undefined,
      value: undefined,
      outcome: "running",
      ...(enter === undefined ? {} : { enter: { kind: enter.kind, over: Duration.fromInputUnsafe(enter.over) } }),
    }
    recorder.shots.push(record)
    // However the program ends, the shot ends there: returned, failed, or cut short.
    const value = yield* Effect.scoped(program).pipe(
      Effect.onExit((exit) =>
        Effect.map(filmNow, (end) => {
          record.end = end
          record.outcome = Exit.isSuccess(exit) ? "returned" : Exit.hasInterrupts(exit) ? "interrupted" : "failed"
        }),
      ),
    )
    // Recorded encoded, with the view's or the key's own Schema, and decoded where it's drawn.
    record.value =
      shares !== undefined
        ? { _tag: "Shares", shares: shares.name, value: encode(recorder, record.key, shares.sharesSchema, value) }
        : { _tag: "Props", props: record.needsValue ? encode(recorder, record.key, view.props, value) : {} }
    return value
  })
}

// A view takes props only when its Schema has fields: one without ignores what its program returns.
const hasFields = (schema: Schema.Top) => {
  const ast = schema.ast
  return !SchemaAST.isObjects(ast) || ast.propertySignatures.length > 0 || ast.indexSignatures.length > 0
}

// Encodes what a shot returned, as JSON; what doesn't encode is noted, and fails the layout.
const encode = (
  recorder: Recorder,
  key: string,
  schema: Schema.Codec<unknown, unknown> | undefined,
  value: unknown,
) => {
  // Effect UI's keys made with `Component.sharedKey` always have one; a film records what's shared, so it needs it.
  if (schema === undefined) {
    invalid(recorder, "shot", `The shot "${key}" shares under a key without a Schema: a film records what it shares`)
    return {}
  }
  const encoded = Schema.encodeUnknownExit(Schema.toCodecJson(schema))(value)
  if (Exit.isSuccess(encoded)) return encoded.value
  invalid(
    recorder,
    "shot",
    `What the shot "${key}" returned doesn't encode with its Schema: ${Cause.pretty(encoded.cause)}`,
  )
  return {}
}

// ---------------------------------------------------------------------------
// Why a layout fails.
// ---------------------------------------------------------------------------

/**
 * The timeline waited on something outside film time, such as a file or a request, and
 * nothing in it was left to move time.
 *
 * @category errors
 */
export class WaitsOutsideError extends Schema.TaggedError<WaitsOutsideError>("corte/Film/WaitsOutsideError")(
  "WaitsOutsideError",
  { at: Moment.Moment },
) {
  override get message(): string {
    return `At ${Moment.toSeconds(this.at)} s the timeline waits on something film time can't move, such as a file or a request: load it before the film, as a service the composition provides`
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
 * Two different views, keys or sounds had one name: the film finds each by its name.
 *
 * @category errors
 */
export class DuplicateNameError extends Schema.TaggedError<DuplicateNameError>("corte/Film/DuplicateNameError")(
  "DuplicateNameError",
  { kind: Schema.Literals(["view", "key", "sound"]), named: Schema.String },
) {
  override get message(): string {
    return `Two different ${this.kind}s are named "${this.named}": the film finds each by its name, so make each once and give it a name of its own`
  }
}

/**
 * A shot that needs what its program returns, its view's props or the value it shares, was cut
 * short, by a race or a timeout, before its program returned it.
 *
 * @category errors
 */
export class ShotCutShortError extends Schema.TaggedError<ShotCutShortError>("corte/Film/ShotCutShortError")(
  "ShotCutShortError",
  { key: Schema.String },
) {
  override get message(): string {
    return `The shot "${this.key}" was cut short before its program returned what its view needs: its props, or the value it shares`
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
 * The timeline gave a value a film can't keep: a shot's value its Schema doesn't encode, a gain or
 * a fade that isn't a number from 0 up, or a tempo that isn't one.
 *
 * @category errors
 */
export class InvalidValueError extends Schema.TaggedError<InvalidValueError>("corte/Film/InvalidValueError")(
  "InvalidValueError",
  { what: Schema.Literals(["shot", "gain", "fade", "tempo"]), detail: Schema.String },
) {
  override get message(): string {
    return this.detail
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
 * A transition was longer than its shot, or the one before it, can cover: half of it falls on
 * each side of the cut.
 *
 * @category errors
 */
export class TransitionTooLongError extends Schema.TaggedError<TransitionTooLongError>(
  "corte/Film/TransitionTooLongError",
)("TransitionTooLongError", { key: Schema.String }) {
  override get message(): string {
    return `The shot "${this.key}" enters with a transition longer than it, or than the shot before it, can cover: half of it falls on each side of the cut`
  }
}

/**
 * Why a film can't be laid out.
 *
 * @category errors
 */
export class LayoutError extends Schema.TaggedError<LayoutError>("corte/Film/LayoutError")("LayoutError", {
  reason: Schema.Union([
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
    ShotFailedError,
    ShotUnfinishedError,
    InvalidValueError,
    NothingToTransitionFromError,
    TransitionTooLongError,
  ]),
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
  /** The sounds it plays, by name. */
  readonly sounds: ReadonlyMap<string, Sound.Sound<string>>
}

/** The longest a film lays out. */
const longest = Moment.makeUnsafe("6 hours")

/** How much may happen at one instant before the timeline is taken for stuck. */
const tasksPerInstant = 100_000

/**
 * Lays a film out: runs its timeline in film time, synchronously, and returns when every shot and
 * sound starts and ends. It runs on corte's own clock, scheduler and random generator, whatever the
 * caller's are: a layout depends only on the film, seeded, the same every time. What the timeline
 * needs besides is provided around it, built before film time starts.
 *
 * @category laying out
 */
export const layout = Effect.fnUntraced(function* <E, R>(timeline: Effect.Effect<void, E, R>) {
  const context = yield* Effect.context<Exclude<Exclude<R, Scope.Scope>, Timeline>>()
  const scope = yield* Scope.make()
  const recorder = makeRecorder(scope)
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
    { seed: "corte/Film", limit: longest, tasksPerInstant },
  )
  switch (outcome._tag) {
    case "Waiting":
      return yield* fail(new WaitsOutsideError({ at: outcome.at }))
    case "Forever":
      return yield* fail(new WaitsForeverError({ at: outcome.at }))
    case "TooLong":
      return yield* fail(new TooLongError({ at: outcome.at }))
    case "Stuck":
      return yield* fail(new StuckError({ at: outcome.at }))
    case "Done":
      break
  }
  // A timeline that interrupts itself ends the film, not whoever laid it out.
  if (Exit.isFailure(outcome.exit) && Cause.hasInterruptsOnly(outcome.exit.cause)) {
    return yield* fail(new InterruptedError())
  }
  yield* outcome.exit
  const timing = yield* settle(recorder)
  const laidOut: Layout = { timing, views: recorder.views, keys: recorder.keys, sounds: recorder.soundsByName }
  return laidOut
})

// The recording closed and checked: what can't render fails, what's only likely wrong is a problem.
const settle = Effect.fnUntraced(function* (recorder: Recorder) {
  if (recorder.clash !== undefined) {
    return yield* fail(new DuplicateNameError({ kind: recorder.clash.kind, named: recorder.clash.name }))
  }
  if (recorder.invalid !== undefined) return yield* fail(new InvalidValueError(recorder.invalid))
  const keys = new Set<string>()
  for (const shot of recorder.shots) {
    if (keys.has(shot.key)) return yield* fail(new DuplicateShotError({ key: shot.key }))
    keys.add(shot.key)
    if (shot.outcome === "running") return yield* fail(new ShotUnfinishedError({ key: shot.key }))
    if (shot.needsValue && shot.value === undefined) {
      return yield* fail(
        shot.outcome === "failed" ? new ShotFailedError({ key: shot.key }) : new ShotCutShortError({ key: shot.key }),
      )
    }
  }
  const shots = recorder.shots.map((shot) => ({ ...shot, end: shot.end ?? shot.start }))
  const ordered = [...shots].sort((a, b) => Moment.Order(a.start, b.start))
  let covered = Moment.zero
  for (const [index, shot] of ordered.entries()) {
    if (!Moment.isGreaterThan(shot.end, shot.start)) return yield* fail(new EmptyShotError({ key: shot.key }))
    if (Moment.isGreaterThan(shot.start, covered)) {
      return yield* fail(new NoPictureError({ from: covered, to: shot.start }))
    }
    const before = ordered[index - 1]
    if (before !== undefined && Moment.isGreaterThan(before.end, shot.start)) {
      return yield* fail(new ShotsOverlapError({ first: before.key, second: shot.key }))
    }
    if (shot.enter !== undefined) {
      if (before === undefined) return yield* fail(new NothingToTransitionFromError({ key: shot.key }))
      // Centred on the cut: half over the end of the shot before, half over the start of this one.
      const half = Duration.toSeconds(shot.enter.over) / 2
      const length = (from: Moment.Moment, to: Moment.Moment) => Moment.toSeconds(to) - Moment.toSeconds(from)
      if (half > length(before.start, before.end) || half > length(shot.start, shot.end)) {
        return yield* fail(new TransitionTooLongError({ key: shot.key }))
      }
    }
    covered = shot.end
  }
  const end = covered
  const sounds = recorder.sounds.map((sound) => ({ ...sound, end: Moment.max(sound.start, sound.end ?? end) }))
  const problems: Array<Timing["problems"][number]> = [
    ...sounds
      .filter((sound) => Moment.isLessThan(sound.start, Moment.zero))
      .map((sound) => ({ _tag: "SoundBeforeStart" as const, sound: sound.sound, start: sound.start })),
    ...sounds
      .filter(
        (sound) =>
          !sound.loop && sound.role !== "music" && sound.role !== "ambience" && Moment.isGreaterThan(sound.end, end),
      )
      .map((sound) => ({ _tag: "SoundPastEnd" as const, sound: sound.sound, end: sound.end })),
  ]
  const timing: Timing = {
    end,
    shots: shots.map(({ key, view, start, end, value, enter }) => {
      const shared = { key, view, start, end, ...(enter === undefined ? {} : { enter }) }
      return value?._tag === "Shares"
        ? { _tag: "Shares" as const, ...shared, shares: value.shares, value: value.value }
        : { _tag: "Props" as const, ...shared, props: value?._tag === "Props" ? value.props : {} }
    }),
    sounds,
    tempo: recorder.tempo,
    fades: recorder.fades,
    problems,
  }
  return timing
})
