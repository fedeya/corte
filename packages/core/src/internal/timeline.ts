import type * as Component from "effect/ui/Component"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Moment from "../moment.ts"
import type * as Assets from "../render/assets.ts"
import type * as Sound from "../sound.ts"
import type * as Speech from "../speech/speech.ts"
import type { Drawer } from "./film-render.ts"
import {
  type Fade as FadeInput,
  FadeSchema,
  gainRange,
  isSilent,
  GainSchema,
  type Level,
  PanSchema,
  type PointTimes,
  panRange,
  type Resolved,
  type ResolvedFade,
  resolve,
  resolveFade,
  scaled,
} from "./level.ts"

// What `Film`, `Sound`, `Tempo` and `Mix` share: the laid-out film as data, and the recording a layout
// makes while its timeline runs in film time. Every placement is written when it starts and closed
// when it stops: when its sound ends, when it's stopped or interrupted, or when the film ends.

/**
 * The shot of `view` keyed `key`, by default the view's name, as `Film.shot` keys a shot and
 * `corte frame --scene` finds one; with no key asked and no shot of the view keyed by its name, the
 * view's first. `Cut.find` and `Film.still` both pick a shot this way.
 */
export const pickShot = <S extends { readonly key: string; readonly view: string }>(
  shots: ReadonlyArray<S>,
  view: string,
  key: string | undefined,
): S | undefined =>
  shots.find((shot) => shot.view === view && shot.key === (key ?? view)) ??
  (key === undefined ? shots.find((shot) => shot.view === view) : undefined)

/**
 * Who a sound is for in the mix, as Final Cut's roles: a bus and a stem each.
 *
 * @category models
 */
export const Role = Schema.Literals(["dialogue", "music", "effects", "ambience"])
export type Role = typeof Role.Type

const Positive = Schema.Finite.check(Schema.isGreaterThan(0))
const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

const Hertz = Schema.Finite.check(Schema.isBetween({ minimum: 20, maximum: 20_000 }))
const Unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
const Delay = Schema.Duration.check(
  Schema.makeFilter(
    (delay) =>
      (Duration.isGreaterThanOrEqualTo(delay, Duration.millis(10)) &&
        Duration.isLessThanOrEqualTo(delay, Duration.seconds(2))) ||
      "an echo's delay is from 10 milliseconds to 2 seconds",
  ),
)
const Tail = Schema.Duration.check(
  Schema.makeFilter(
    (tail) =>
      (Duration.isGreaterThanOrEqualTo(tail, Duration.millis(100)) &&
        Duration.isLessThanOrEqualTo(tail, Duration.seconds(10))) ||
      "a reverb's tail is from 100 milliseconds to 10 seconds",
  ),
)
const Semitones = Schema.Finite.check(Schema.isBetween({ minimum: -12, maximum: 12 }))
const Bits = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 16 }))
const SampleRate = Schema.Finite.check(Schema.isBetween({ minimum: 1000, maximum: 48_000 }))
const Decibels = Schema.Finite.check(Schema.isBetween({ minimum: -24, maximum: 24 }))
const Octaves = Schema.Finite.check(Schema.isBetween({ minimum: 0.1, maximum: 4 }))
const Wobble = Schema.Finite.check(Schema.isBetween({ minimum: 0.1, maximum: 20 }))

/**
 * What a sound or a line goes through before it's mixed, in order, as a channel strip's inserts.
 * Make one with `Mix.highpass`, `lowpass`, `eq`, `drive`, `crush`, `compress`, `echo`, `reverb`,
 * `pitch` or `tremolo`, which the film checks when it's played; `Futz` has chains of them.
 *
 * - `Highpass` cuts what is below `frequency`, in hertz: thinner, as through a small speaker.
 * - `Lowpass` cuts what is above it: muffled, as through a wall.
 * - `Eq` raises or lowers by `gain` decibels a band `width` octaves wide around `frequency`.
 * - `Drive` overdrives it, from 0, clean, to 1, broken up.
 * - `Crush` keeps `bits` bits of each sample and `sampleRate` samples a second: a toy, a robot.
 * - `Compress` evens out its loud and quiet parts, from 0, untouched, to 1, flat and close.
 * - `Echo` repeats it `delay` apart, each repeat `decay` times as loud as the one before.
 * - `Reverb` rings in a space whose sound dies away over `tail`, `wet` from 0, dry, to 1.
 * - `Pitch` moves it `semitones` up or down, at its own speed.
 * - `Tremolo` swells and dips its loudness `frequency` times a second, `depth` from 0 to 1.
 *
 * @category models
 */
export const Filter = Schema.TaggedUnion({
  Highpass: { frequency: Hertz },
  Lowpass: { frequency: Hertz },
  Eq: { frequency: Hertz, gain: Decibels, width: Octaves },
  Drive: { amount: Unit },
  Crush: { bits: Bits, sampleRate: SampleRate },
  Compress: { amount: Unit },
  Echo: { delay: Delay, decay: Unit },
  Reverb: { tail: Tail, wet: Unit },
  Pitch: { semitones: Semitones },
  Tremolo: { frequency: Wobble, depth: Unit },
})
export type Filter = typeof Filter.Type

const isFilter = Schema.is(Filter)

/**
 * How a shot enters over the end of the one before it, centred on the cut, as in OpenTimelineIO:
 * neither shot gets shorter, and the film keeps its length.
 *
 * @category models
 */
export const Transition = Schema.Struct({
  kind: Schema.Literals(["fade", "wipe", "slide", "iris", "slice", "zoom"]),
  over: Schema.Duration,
})
export type Transition = typeof Transition.Type

const Span = { start: Moment.Moment, end: Moment.Moment }

/** A nest's placement in a cut, as a sound or a line heard through it names it. */
const NestPlaced = Schema.Struct({ name: Schema.String, ...Span })

/**
 * How long a shot was given to last: exactly some time, or at least some time and longer while its
 * program runs. A shot without one lasts as long as its program.
 *
 * @category models
 */
export const ShotLength = Schema.Union([
  Schema.TaggedStruct("Exactly", { duration: Schema.Duration }),
  Schema.TaggedStruct("AtLeast", { duration: Schema.Duration }),
])
export type ShotLength = typeof ShotLength.Type

/** A shot whose view takes props: what its program returned, encoded with the view's Schema. */
export const PropsShot = Schema.TaggedStruct("Props", {
  key: Schema.String,
  view: Schema.String,
  ...Span,
  props: Schema.Unknown,
  enter: Schema.optionalKey(Transition),
  length: Schema.optionalKey(ShotLength),
})

/** A shot that shares what its program returned under an Effect UI key, encoded with the key's Schema. */
export const SharesShot = Schema.TaggedStruct("Shares", {
  key: Schema.String,
  view: Schema.String,
  ...Span,
  shares: Schema.String,
  value: Schema.Unknown,
  enter: Schema.optionalKey(Transition),
  length: Schema.optionalKey(ShotLength),
})

/**
 * A shot of the film laid out: a view drawn with props, or a view under a value it shares.
 *
 * @category models
 */
export const Shot = Schema.Union([PropsShot, SharesShot])
export type Shot = typeof Shot.Type

/**
 * A view drawn over the film while it's on, as `Film.overlay` placed it: its key, its view's name, its
 * span, ended by the film's end, its props, encoded with the view's Schema, and the shot it was
 * started in, which draws it, if any.
 *
 * @category models
 */
export const Overlay = Schema.Struct({
  key: Schema.String,
  view: Schema.String,
  ...Span,
  props: Schema.Unknown,
  shot: Schema.optionalKey(Schema.String),
})
export type Overlay = typeof Overlay.Type

/**
 * A fade of a role: from `at`, its gain moves to `to` over `over`.
 *
 * @category models
 */
export const Fade = Schema.Struct({ role: Role, at: Moment.Moment, to: NonNegative, over: Schema.Duration })
export type Fade = typeof Fade.Type

/**
 * A fade of a nest a sound plays in, as the film's time places it: from `at`, the nest's gain for the
 * sound's role moves to `to` over `over`.
 *
 * @category models
 */
export const NestFade = Schema.Struct({ at: Moment.Moment, to: NonNegative, over: Schema.Duration })
export type NestFade = typeof NestFade.Type

/**
 * A placement's place in the mix, as the timing keeps it: its gain and pan, a number or points from
 * `origin`, where it starts unless it says; its fades, in and out, at its edges, before its filters.
 */
const Mixed = {
  gain: GainSchema,
  /** From -1, left, to 1, right: the middle when it has none. */
  pan: Schema.optionalKey(PanSchema),
  filters: Schema.Array(Filter),
  fadeIn: Schema.optionalKey(FadeSchema),
  /** Over the last of it; stopped before its end, from where it's stopped, ringing past it. */
  fadeOut: Schema.optionalKey(FadeSchema),
  /** Where its envelopes and its fade in count from, when not its start: a nest's sound heard from partway. */
  origin: Schema.optionalKey(Moment.Moment),
  /** Stopped before it would end, where its fade out rings to past the stop: no further than it would have played. */
  ringsTo: Schema.optionalKey(Moment.Moment),
  /**
   * Where its fade out ends, when not where it's heard to: a nest's sound its clip cuts before then,
   * whose fade stays where the nest has it.
   */
  fadesBy: Schema.optionalKey(Moment.Moment),
}

/**
 * A nest's clip that a sound or a line is heard through, as the film's time places it: its fades,
 * then its filters, gain and pan, after the sound's own. `start` is where its envelopes and fade in
 * count from, and `end`, or `ringsTo` when it was stopped sooner, where its fade out ends.
 *
 * @category models
 */
export const Through = Schema.Struct({ ...Span, ...Mixed })
export type Through = typeof Through.Type

/**
 * A sound placed in the film, as the mix plays it.
 *
 * @category models
 */
export const Placed = Schema.Struct({
  sound: Schema.String,
  role: Role,
  ...Span,
  /** How far into the sound it starts: a sound placed before the film began starts partway. */
  from: Schema.Duration,
  ...Mixed,
  loop: Schema.Boolean,
  /**
   * How many of its seconds it plays a film second, when it isn't 1: a clip of footage played
   * faster or slower, its pitch following, as a tape's does.
   */
  rate: Schema.optionalKey(Positive),
  /**
   * Played by `Footage.play` in this cut: the sound of the video it's named for, whose picture the
   * clip it returned draws. A sound file or a synth played with the same name isn't, nor a nest's
   * clip heard through the nest, which is in the nest's own timing.
   */
  footage: Schema.optionalKey(Schema.Literal(true)),
  /**
   * The fades of the nests it plays in, its role's, a list for each nest that fades it, as the
   * film's time places them: a nest's fades are its own sounds', and its gain is each list's times
   * its role's in the film.
   */
  nestFades: Schema.optionalKey(Schema.Array(Schema.Array(NestFade))),
  /** The clips of the nests it plays in, innermost first, each with its own place in the mix. */
  through: Schema.optionalKey(Schema.Array(Through)),
  /**
   * The placement of a nest of this cut it's heard through: the nest by name, and where
   * `Footage.play` placed it in this cut's time, however deep in the nest it's from.
   */
  nest: Schema.optionalKey(NestPlaced),
})
export type Placed = typeof Placed.Type

/**
 * A line said in the film: which voice says it, the take it plays, and when, cut where it stops.
 *
 * @category models
 */
export const Spoken = Schema.Struct({
  /** The voice's key, as its class names it: `"film/Narrator"`. */
  voice: Schema.String,
  /** Who says it, as captions name them. */
  speaker: Schema.optionalKey(Schema.String),
  text: Schema.NonEmptyString,
  /** What captions show while it's said; without one, it has none. */
  caption: Schema.optionalKey(Schema.String),
  /** The language it's said in, an ISO 639-1 code, when its voice says. */
  language: Schema.optionalKey(Schema.String),
  ...Span,
  /** The take it plays, by its key in `Film.Layout`'s `takes`. */
  take: Schema.String,
  ...Mixed,
  /**
   * How far into its take it starts, when not at its start: a nest placed from partway through the
   * line. Optional, unlike a sound's, as a line the film says itself always starts at its take's start.
   */
  from: Schema.optionalKey(Schema.Duration),
  /** How many of its take's seconds it plays a film second, when it isn't 1: a nest played slower or faster. */
  rate: Schema.optionalKey(Positive),
  /**
   * The fades of the nests it plays in, the dialogue's, a list for each nest that fades it, as the
   * film's time places them: a nest's fades are its own sounds', and its gain is each list's times
   * the dialogue's in the film.
   */
  nestFades: Schema.optionalKey(Schema.Array(Schema.Array(NestFade))),
  /** The clips of the nests it plays in, innermost first, each with its own place in the mix. */
  through: Schema.optionalKey(Schema.Array(Through)),
  /**
   * The placement of a nest of this cut it's heard through: the nest by name, and where
   * `Footage.play` placed it in this cut's time, however deep in the nest it's from.
   */
  nest: Schema.optionalKey(NestPlaced),
})
export type Spoken = typeof Spoken.Type

/**
 * A change of tempo: from `at` on, `bpm` beats a minute and `beatsPerBar` to a bar.
 *
 * @category models
 */
export const TempoChange = Schema.Struct({
  at: Moment.Moment,
  bpm: Positive,
  beatsPerBar: Schema.Int.check(Schema.isGreaterThan(0)),
})
export type TempoChange = typeof TempoChange.Type

/** What kind of value an operation refused: `InvalidValueError`'s `what`. */
const Refusable = Schema.Literals([
  "shot",
  "overlay",
  "transition",
  "gain",
  "pan",
  "fade",
  "tempo",
  "line",
  "voice",
  "sound",
  "filter",
  "caption",
  "footage",
  "nest",
])

const Problems = [
  Schema.TaggedStruct("SoundBeforeStart", { sound: Schema.String, start: Moment.Moment }),
  Schema.TaggedStruct("SoundPastEnd", { sound: Schema.String, end: Moment.Moment }),
  Schema.TaggedStruct("LinePastEnd", { voice: Schema.String, text: Schema.String, end: Moment.Moment }),
  /** A voice starts a line before its last one ends: one voice says one line at a time. */
  Schema.TaggedStruct("LinesOverlap", {
    voice: Schema.String,
    first: Schema.String,
    second: Schema.String,
    at: Moment.Moment,
  }),
  /**
   * An operation refused a value no film keeps, and the timeline caught it and played on without
   * what it refused: a sound, a line, a fade or a tempo change.
   */
  /**
   * A shot given a `length` changes the tempo inside it: its length was worked out at the tempo
   * before, so it isn't the bars the new tempo has.
   */
  Schema.TaggedStruct("TempoSetInShot", { key: Schema.String, at: Moment.Moment }),
  /**
   * A nest laid out but placed nowhere: no frame shows it, and nothing of it is heard. `at` is where
   * `Film.nest` laid it out, in the time of the cut that called it.
   */
  Schema.TaggedStruct("NestNeverPlaced", { nest: Schema.String, at: Moment.Moment }),
  /** An overlay on for no time, started past the film's end or taken off as it starts: it's never seen. */
  Schema.TaggedStruct("OverlayNeverSeen", { key: Schema.String, start: Moment.Moment }),
  Schema.TaggedStruct("Refused", {
    what: Refusable,
    detail: Schema.String,
    at: Moment.Moment,
    shot: Schema.optionalKey(Schema.String),
  }),
] as const

/**
 * What a layout reports without failing: likely wrong, still renderable. `InNest` is one found in a
 * nest, at a moment of the nest's own time, named by the nest it's in, however deep.
 *
 * @category models
 */
export const Problem = Schema.Union([
  ...Problems,
  Schema.TaggedStruct("InNest", { nest: Schema.String, problem: Schema.Union(Problems) }),
])
export type Problem = typeof Problem.Type

/**
 * The film laid out: when every shot, sound and line starts and ends, the tempo and the fades, at
 * film moments. Frames, the mix, captions and `corte timeline` read it.
 *
 * @category models
 */
export const Timing = Schema.Struct({
  /** The film's length: its picture's. Sound past it is cut. */
  end: Moment.Moment,
  shots: Schema.Array(Shot),
  /** The views drawn over the film, in the order they started: of each kind, a later one over an earlier one. */
  overlays: Schema.Array(Overlay),
  sounds: Schema.Array(Placed),
  lines: Schema.Array(Spoken),
  tempo: Schema.Array(TempoChange),
  fades: Schema.Array(Fade),
  problems: Schema.Array(Problem),
})
export type Timing = typeof Timing.Type

// ---------------------------------------------------------------------------
// The recording.
// ---------------------------------------------------------------------------

type Open<T extends { readonly end: Moment.Moment }> = Omit<T, "end" | "ringsTo" | "fadesBy"> & {
  end: Moment.Moment | undefined
  ringsTo?: Moment.Moment
}

/**
 * Where a placement stopped `at` rings to with its fade out: its fade's length past the stop, no
 * further than `planned`, where it would have ended (none for a loop). Nothing rings when it has no
 * fade out, or when it was stopped at or before its start, or at or past where it would have ended.
 */
export const ringsTo = (
  { start, fadeOut }: { readonly start: Moment.Moment; readonly fadeOut?: ResolvedFade | undefined },
  at: Moment.Moment,
  planned: Moment.Moment | undefined,
): Moment.Moment | undefined => {
  if (fadeOut === undefined || !Moment.isGreaterThan(at, start)) return undefined
  if (planned !== undefined && !Moment.isLessThan(at, planned)) return undefined
  const rung = Moment.add(at, fadeOut.over)
  return planned === undefined ? rung : Moment.min(planned, rung)
}

export interface OpenShot {
  readonly key: string
  readonly view: string
  /**
   * Whether the shot needs what its program returns: a value it shares, or props for a view whose
   * Schema has fields. A view without either draws whether its program returned or not.
   */
  readonly needsValue: boolean
  readonly start: Moment.Moment
  end: Moment.Moment | undefined
  /** Set when the program returns: what the shot gives its view, encoded. */
  value:
    | { readonly _tag: "Props"; readonly props: unknown }
    | { readonly _tag: "Shares"; readonly shares: string; readonly value: unknown }
    | undefined
  /** How its program ended: still running when the film did, returned, failed or interrupted. */
  outcome: "running" | "returned" | "failed" | "interrupted"
  /** What its program was refused, when that's how it failed. */
  refused?: InvalidValueError
  readonly enter?: Transition
  readonly length?: ShotLength
}

export type OpenOverlay = Open<Overlay>
export type OpenSound = Open<Placed>
export type OpenLine = Open<Spoken>

/** A take a voice said, and how long it lasts. */
export interface Take {
  readonly wav: Uint8Array
  readonly length: Duration.Duration
}

/** A line a run met whose take it doesn't have yet: the layout asks its voice for it before the next. */
export interface Request {
  readonly voice: string
  readonly implementation: Speech.Voice.Implementation
  readonly line: Speech.Voice.Line
}

/** What has a name in a layout: the renderer and the mix find each by it, so one name is one thing. */
export type Named = "view" | "key" | "sound" | "voice" | "footage" | "nest"

/**
 * A nest laid out: its name, the size its shots are drawn at, its own timing from its own zero, and
 * what draws its shots and overlays. A placement of it draws and plays it through a clip.
 */
export interface NestLayout {
  readonly name: string
  /** Where `Film.nest` laid it out, in the time of the cut that called it. */
  readonly at: Moment.Moment
  readonly size: { readonly width: number; readonly height: number }
  readonly timing: Timing
  readonly drawers: ReadonlyMap<string, Drawer>
  readonly overlayDrawers: ReadonlyMap<string, Drawer>
  /** Where it plays the nests it places, in its own time. */
  readonly placements: ReadonlyArray<NestPlacement>
}

/**
 * The timeline gave a value a film can't keep: a gain, a speed or a fade that isn't one, a point a
 * sound doesn't have, a trim past its length, a filter past hearing, a transition over no time, a
 * length or a count of beats that isn't one, a tempo that isn't one, a sound file or a video the
 * film doesn't declare, a clip of a video past its ends or at a rate it can't play, or captions
 * that linger for less than no time. The operation that was given it fails
 * with it, where the timeline can catch it; one it doesn't catch fails the layout, as its
 * `LayoutError`'s reason, and one it catches is in the layout's problems, as `Refused`. A voice cast
 * twice and a shot's value its Schema doesn't encode are found only across the film, and fail the
 * layout. `at` and `shot` say where in the film it was given, when it was given in one: the moment,
 * and the key of the shot running then.
 *
 * @category errors
 */
export class InvalidValueError extends Schema.TaggedError<InvalidValueError>("corte/Film/InvalidValueError")(
  "InvalidValueError",
  {
    what: Refusable,
    detail: Schema.String,
    at: Schema.optionalKey(Moment.Moment),
    shot: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    if (this.at === undefined) return this.detail
    const at = `at ${Number(Moment.toSeconds(this.at).toFixed(3))} s`
    return `${this.detail} (${this.shot === undefined ? at : `in the shot "${this.shot}", ${at}`})`
  }
}

// Where in the film the timeline is now: its moment and the shot running, innermost, when it's in one.
/** Where the timeline is now, for an error that says where: the moment, and the shot running. */
export const here = Effect.gen(function* () {
  const recorder = yield* Effect.serviceOption(Timeline)
  if (Option.isNone(recorder)) return {}
  const at = yield* now
  const shot = recorder.value.shots.filter(({ outcome }) => outcome === "running").at(-1)?.key
  return shot === undefined ? { at } : { at, shot }
})

/**
 * Fails the operation that was given a value a film can't keep, saying where; the layout keeps it,
 * in case the timeline catches it.
 */
export const refuse = (what: InvalidValueError["what"], detail: string): Effect.Effect<never, InvalidValueError> =>
  Effect.gen(function* () {
    const error = new InvalidValueError({ what, detail, ...(yield* here) })
    const recorder = yield* Effect.serviceOption(Timeline)
    if (Option.isSome(recorder)) recorder.value.refused.push(error)
    return yield* error
  })

export interface Recorder {
  readonly shots: Array<OpenShot>
  readonly overlays: Array<OpenOverlay>
  /** The shots still running when film time stopped a timeline that couldn't finish, before it interrupted them. */
  runningAtStop: ReadonlyArray<OpenShot>
  readonly sounds: Array<OpenSound>
  readonly lines: Array<OpenLine>
  /** The lines a shot's program waited on, as `say` does, by the shot: the innermost running then. */
  readonly waited: Map<OpenLine, OpenShot>
  /** The takes said before this run, by key. */
  readonly takes: ReadonlyMap<string, Take>
  /** The lines this run met without a take, by the key their take will have. */
  readonly requests: Map<string, Request>
  readonly tempo: Array<TempoChange>
  /** Where `Tempo.set` changed the tempo inside a shot, and which: the innermost running then. */
  readonly tempoInShots: Array<{ readonly key: string; readonly at: Moment.Moment }>
  /** What waits for a beat or bar line, woken when the tempo changes so it finds the line again. */
  readonly tempoWaiters: Set<() => void>
  readonly fades: Array<Fade>
  /** Views, Effect UI keys and sounds, by name. */
  readonly views: Map<string, Component.Any>
  readonly keys: Map<string, Component.SharedKey.Any>
  readonly soundsByName: Map<string, Sound.Sound>
  /** The videos whose sound a clip plays, by name: their sound is decoded once the film is laid out. */
  readonly footage: Map<string, Assets.DecodedVideo>
  /** Each voice's class, by its key. */
  readonly voices: Map<string, unknown>
  /** Who plays each voice, by its key: one for each, all film long. */
  readonly casts: Map<string, Speech.Voice.Implementation>
  /** What draws each shot, by its key, made where the view's and the key's types are known. */
  readonly drawers: Map<string, Drawer>
  /** What draws each overlay, by its key. */
  readonly overlayDrawers: Map<string, Drawer>
  /** Two different things given one name: the first, which fails the layout. */
  clash: { readonly kind: Named; readonly name: string } | undefined
  /** A value a film can't have, found across the film: the first, which fails the layout. */
  invalid: InvalidValueError | undefined
  /** Every value an operation refused, in order: one the timeline caught is a problem. */
  readonly refused: Array<InvalidValueError>
  /** The film's own Scope: what the timeline starts outside every shot stops when the film ends. */
  readonly scope: Scope.Scope
  /** The nests laid out so far, by name, at every depth: the film finds each by it, as it finds a video. */
  readonly nests: Map<string, NestLayout>
  /** What the nests laid out in this cut found likely wrong, each named by its nest. */
  readonly nestProblems: Array<Problem>
  /** Where `Footage.play` placed a nest, whose sounds and lines play there, mapped as its picture is. */
  readonly placements: Array<NestPlacement>
  /** The names of the nests placed anywhere in the film, at every depth. */
  readonly placed: Set<string>
  /**
   * Whether a nest laid out in this cut, at any depth, timed a line from a guess: what this cut then
   * refuses may be the guess's, so the layout asks for the takes and runs again.
   */
  guessedInNests: boolean
  /** The nest this recording is, by name: none for the film's own. */
  readonly nest: string | undefined
}

/**
 * A nest placed in a cut: where, from which of its seconds, how fast, and its place in the mix. A stop
 * moves `end`, and says where in `stopped`.
 */
export interface NestPlacement {
  readonly nest: string
  readonly start: Moment.Moment
  end: Moment.Moment
  stopped: Moment.Moment | undefined
  /** The nest's time at its start, in seconds. */
  readonly from: number
  readonly rate: number
  readonly gain: Resolved
  readonly pan: Resolved | undefined
  readonly filters: ReadonlyArray<Filter>
  readonly fadeIn: ResolvedFade | undefined
  readonly fadeOut: ResolvedFade | undefined
  /** Where it was placed to end, before any stop. */
  readonly ends: Moment.Moment
}

/**
 * The sounds and lines of the nests a cut placed, where each placement plays them: what of each the
 * placement shows, at its rate, then through the placement's clip, with its fades, filters, gain and
 * pan, after their own. Each keeps its own role, so a nest's dialogue is still dialogue.
 */
export const placedSounds = (recorder: Recorder) => {
  const sounds: Array<Placed> = []
  const lines: Array<Spoken> = []
  for (const placement of recorder.placements) {
    const nest = recorder.nests.get(placement.nest)
    if (nest === undefined || isSilent(placement.gain)) continue
    const seconds = (moment: Moment.Moment) => moment.flicks / Moment.flicksPerSecond
    // Stopped before its end, a clip fading out rings past the stop for as long as its fade, or as
    // long as it had left to play.
    const rung = placement.stopped === undefined ? undefined : ringsTo(placement, placement.stopped, placement.ends)
    const heardEnd = rung ?? placement.end
    const shown = (Math.max(0, heardEnd.flicks - placement.start.flicks) / Moment.flicksPerSecond) * placement.rate
    const until = placement.from + shown
    // In the film, the moment the nest's second `time` plays at, and a moment of the nest's there.
    const inFilm = (time: number) =>
      Moment.add(placement.start, Duration.seconds((time - placement.from) / placement.rate))
    const mapped = (moment: Moment.Moment) =>
      Moment.fromFlicksUnsafe(
        Math.round(
          placement.start.flicks + ((seconds(moment) - placement.from) / placement.rate) * Moment.flicksPerSecond,
        ),
      )
    // A length of the nest's, in the film: shorter when it plays faster.
    const shorter = (fade: ResolvedFade): ResolvedFade => ({
      ...fade,
      over: Duration.seconds(Duration.toSeconds(fade.over) / placement.rate),
    })
    // A fade the nest recorded, where this placement plays it in the film.
    const fadeInFilm = (fade: NestFade): NestFade => ({
      to: fade.to,
      at: mapped(fade.at),
      over: Duration.seconds(Duration.toSeconds(fade.over) / placement.rate),
    })
    // The fades a sound of `role` plays under: those of the nests inside this one, then this one's own.
    const fadesOf = (role: Role, inner: ReadonlyArray<ReadonlyArray<NestFade>> | undefined) => {
      const own = nest.timing.fades.filter((fade) => fade.role === role)
      const lists = [...(inner ?? []), ...(own.length === 0 ? [] : [own])].map((list) => list.map(fadeInFilm))
      return lists.length === 0 ? {} : { nestFades: lists }
    }
    // This placement's clip, as what's heard through it takes it.
    const clip: Through = {
      start: placement.start,
      end: placement.end,
      gain: placement.gain,
      ...(placement.pan === undefined ? {} : { pan: placement.pan }),
      filters: placement.filters,
      ...(placement.fadeIn === undefined ? {} : { fadeIn: placement.fadeIn }),
      ...(placement.fadeOut === undefined ? {} : { fadeOut: placement.fadeOut }),
      ...(rung === undefined ? {} : { ringsTo: rung }),
    }
    // A sound's or a line's own place in the mix, and the clips it was heard through in the nest, as
    // the film's time places them; then this one.
    const placeOf = (heard: {
      readonly start: Moment.Moment
      readonly gain: Resolved
      readonly pan?: Resolved
      readonly fadeIn?: ResolvedFade
      readonly fadeOut?: ResolvedFade
      readonly origin?: Moment.Moment
      readonly through?: ReadonlyArray<Through>
    }) => {
      const by = 1 / placement.rate
      const inner = (heard.through ?? []).map((outer): Through => ({
        ...outer,
        start: mapped(outer.start),
        end: mapped(outer.end),
        gain: scaled(outer.gain, by),
        ...(outer.pan === undefined ? {} : { pan: scaled(outer.pan, by) }),
        ...(outer.fadeIn === undefined ? {} : { fadeIn: shorter(outer.fadeIn) }),
        ...(outer.fadeOut === undefined ? {} : { fadeOut: shorter(outer.fadeOut) }),
        ...(outer.origin === undefined ? {} : { origin: mapped(outer.origin) }),
        ...(outer.ringsTo === undefined ? {} : { ringsTo: mapped(outer.ringsTo) }),
        // Its fade out ends where it did in this nest: by the nest's end at the latest.
        ...(outer.fadeOut === undefined
          ? {}
          : { fadesBy: mapped(Moment.min(outer.fadesBy ?? outer.ringsTo ?? outer.end, nest.timing.end)) }),
      }))
      return {
        gain: scaled(heard.gain, by),
        ...(heard.pan === undefined ? {} : { pan: scaled(heard.pan, by) }),
        ...(heard.fadeIn === undefined ? {} : { fadeIn: shorter(heard.fadeIn) }),
        ...(heard.fadeOut === undefined ? {} : { fadeOut: shorter(heard.fadeOut) }),
        origin: mapped(heard.origin ?? heard.start),
        through: [...inner, clip],
      }
    }
    const window = (start: Moment.Moment, end: Moment.Moment) => {
      const from = Math.max(seconds(start), placement.from)
      const to = Math.min(seconds(end), until)
      return to > from ? { from, to, into: from - seconds(start) } : undefined
    }
    // What of a sound or a line this placement plays, its fade's ring past a stop included, as the
    // film's time places it: cut where the nest has it end, ringing on as far as it's heard, and its
    // fade out ending where the nest has it, whether or not this clip plays that far.
    const edgesOf = (heard: {
      readonly start: Moment.Moment
      readonly end: Moment.Moment
      readonly ringsTo?: Moment.Moment
      readonly fadesBy?: Moment.Moment
      readonly fadeOut?: ResolvedFade
    }) => {
      const to = heard.ringsTo ?? heard.end
      const played = window(heard.start, to)
      if (played === undefined) return undefined
      const start = inFilm(played.from)
      const end = inFilm(Math.max(played.from, Math.min(played.to, seconds(heard.end))))
      const rings = played.to > seconds(heard.end) ? inFilm(played.to) : undefined
      // By the nest's end at the latest, as a fade out is by the film's.
      const fades = heard.fadeOut === undefined ? undefined : mapped(Moment.min(heard.fadesBy ?? to, nest.timing.end))
      const out = rings ?? end
      return {
        played,
        edges: {
          start,
          end,
          ...(rings === undefined ? {} : { ringsTo: rings }),
          ...(fades === undefined || fades.flicks === out.flicks ? {} : { fadesBy: fades }),
        },
      }
    }
    for (const sound of nest.timing.sounds) {
      const cut = edgesOf(sound)
      if (cut === undefined) continue
      const heard = cut.played
      const own = sound.rate ?? 1
      const rate = own * placement.rate
      // Its own rate composed with the placement's, which may cancel it. A clip of footage is the
      // nest's, whose frames draw it: in the film, its sound is a sound of the nest.
      const {
        rate: _rate,
        nestFades,
        footage: _footage,
        nest: _nest,
        through: _through,
        ringsTo: _ringsTo,
        fadesBy: _fadesBy,
        ...placed
      } = sound
      sounds.push({
        ...placed,
        ...placeOf(sound),
        nest: { name: placement.nest, start: placement.start, end: placement.end },
        ...fadesOf(sound.role, nestFades),
        ...cut.edges,
        from: Duration.sum(sound.from, Duration.seconds(heard.into * own)),
        ...(rate === 1 ? {} : { rate }),
      })
    }
    for (const line of nest.timing.lines) {
      const cut = edgesOf(line)
      if (cut === undefined) continue
      const heard = cut.played
      const own = line.rate ?? 1
      const rate = own * placement.rate
      const {
        rate: _rate,
        from: _from,
        nestFades,
        nest: _nest,
        through: _through,
        ringsTo: _ringsTo,
        fadesBy: _fadesBy,
        ...said
      } = line
      const from = Duration.sum(line.from ?? Duration.zero, Duration.seconds(heard.into * own))
      lines.push({
        ...said,
        ...placeOf(line),
        nest: { name: placement.nest, start: placement.start, end: placement.end },
        ...fadesOf("dialogue", nestFades),
        ...cut.edges,
        ...(Duration.isZero(from) ? {} : { from }),
        ...(rate === 1 ? {} : { rate }),
      })
    }
  }
  return { sounds, lines }
}

export const makeRecorder = (scope: Scope.Scope, takes: ReadonlyMap<string, Take> = new Map()): Recorder => ({
  shots: [],
  overlays: [],
  runningAtStop: [],
  sounds: [],
  lines: [],
  waited: new Map(),
  takes,
  requests: new Map(),
  tempo: [],
  tempoInShots: [],
  tempoWaiters: new Set(),
  fades: [],
  views: new Map(),
  keys: new Map(),
  soundsByName: new Map(),
  footage: new Map(),
  voices: new Map(),
  casts: new Map(),
  drawers: new Map(),
  overlayDrawers: new Map(),
  clash: undefined,
  invalid: undefined,
  refused: [],
  scope,
  nests: new Map(),
  nestProblems: [],
  placements: [],
  placed: new Set(),
  guessedInNests: false,
  nest: undefined,
})

/**
 * The recording of a nest inside `parent`'s: its own shots, overlays, sounds, lines, tempo and fades,
 * from its own zero, and the film's names, takes and nests, which are one film's whatever depth.
 */
export const makeNestRecorder = (
  parent: Recorder,
  name: string,
  scope: Scope.Scope,
  tempo: ReadonlyArray<TempoChange>,
): Recorder => ({
  ...makeRecorder(scope, parent.takes),
  tempo: [...tempo],
  requests: parent.requests,
  views: parent.views,
  keys: parent.keys,
  soundsByName: parent.soundsByName,
  footage: parent.footage,
  voices: parent.voices,
  casts: parent.casts,
  nests: parent.nests,
  placed: parent.placed,
  nest: name,
})

/** Notes a nest under its name, which no other nest, video or sound may have. */
export const registerNest = (recorder: Recorder, nest: NestLayout) => {
  if (
    (recorder.nests.has(nest.name) || recorder.footage.has(nest.name) || recorder.soundsByName.has(nest.name)) &&
    recorder.clash === undefined
  ) {
    recorder.clash = { kind: "nest", name: nest.name }
  }
  recorder.nests.set(nest.name, nest)
}

/** Remembers `value` under its name; another value under the same name is a clash. */
const remember = <A>(recorder: Recorder, kind: Named, names: Map<string, A>, name: string, value: A) => {
  const known = names.get(name)
  if (known === undefined) names.set(name, value)
  else if (known !== value && recorder.clash === undefined) recorder.clash = { kind, name }
}

export const registerView = (recorder: Recorder, name: string, view: Component.Any) =>
  remember(recorder, "view", recorder.views, name, view)
export const registerKey = (recorder: Recorder, key: Component.SharedKey.Any) =>
  remember(recorder, "key", recorder.keys, key.name, key)
// A sound's name is one sound's: a video whose sound a clip plays has its name among them.
const clashes = (recorder: Recorder, taken: ReadonlyMap<string, unknown>, name: string) => {
  if (recorder.clash !== undefined) return
  if (taken.has(name)) recorder.clash = { kind: "footage", name }
  else if (recorder.nests.has(name)) recorder.clash = { kind: "nest", name }
}
export const registerSound = (recorder: Recorder, sound: Sound.Sound) => {
  clashes(recorder, recorder.footage, sound.name)
  remember(recorder, "sound", recorder.soundsByName, sound.name, sound)
}
/** Notes a video whose sound a clip plays, under its name, which no other sound may have. */
export const registerFootage = (recorder: Recorder, decoded: Assets.DecodedVideo) => {
  clashes(recorder, recorder.soundsByName, decoded.id)
  remember(recorder, "sound", recorder.footage, decoded.id, decoded)
}
export const registerVoice = (recorder: Recorder, key: string, voice: unknown) =>
  remember(recorder, "voice", recorder.voices, key, voice)

/** Notes who plays a voice; another for the same voice, cast again inside the film, is invalid. */
export const registerCast = Effect.fnUntraced(function* (
  recorder: Recorder,
  key: string,
  implementation: Speech.Voice.Implementation,
) {
  const known = recorder.casts.get(key)
  if (known === undefined) recorder.casts.set(key, implementation)
  else if (known !== implementation) {
    yield* invalid(
      "voice",
      `"${key}" is cast twice in one film: cast each voice once, with Composition.provide, and give another actor a voice of its own`,
    )
  }
})

/** Notes a value a film can't have, found across the film, and where; the layout fails with the first. */
export const invalid = (what: InvalidValueError["what"], detail: string): Effect.Effect<void, never, Timeline> =>
  Effect.gen(function* () {
    const recorder = yield* Timeline
    if (recorder.invalid === undefined) recorder.invalid = new InvalidValueError({ what, detail, ...(yield* here) })
  })

/** The filters a sound or a line goes through, when each is one; one that isn't, as a frequency past hearing, fails. */
export const filtersOf = (
  who: string,
  filters: ReadonlyArray<Filter> | undefined,
): Effect.Effect<ReadonlyArray<Filter>, InvalidValueError> => {
  if (filters === undefined) return Effect.succeed([])
  const wrong = filters.find((filter) => !isFilter(filter))
  if (wrong === undefined) return Effect.succeed(filters)
  return refuse("filter", `${who} goes through ${describe(wrong)}: ${rangeOf(wrong)}`)
}

/**
 * Where a sound, a clip or a line plays in the mix, said where it's placed: `gain`, from 0 up, and
 * `pan`, from -1, left, to 1, right, each a number or an `Envelope` counted from where it starts,
 * its points at a Duration from there or at a point of what it moves by name, `At`, as a sound's
 * `"peak"` or its `"end"`, so they follow it when it's revised; `fadeIn` and `fadeOut` at its edges,
 * before its filters, so a reverb's tail still rings out; and the `filters` it goes through.
 *
 * A gain moves in decibels, so a fade sounds even. Stopped before its end, or a loop whose Scope
 * closes, it fades out over `fadeOut` from there, ringing past the stop. A fade out ends by the
 * film's end at the latest: a score that plays to the end fades over its last `fadeOut`.
 *
 * ```ts
 * import { Foley, Sound } from "corte"
 *
 * // A car going by: in from the left, loudest at its peak, out to the right by its end.
 * export const by = Sound.play(Foley.whoosh({ length: "2 seconds" }), {
 *   pan: [["start", -1], ["end", 1, "easeInOut"]],
 *   gain: [["start", 0.3], ["peak", 1], ["end", 0.3]],
 * })
 * ```
 *
 * @category models
 */
export interface PlacementOptions<At extends string = never> {
  /** How loud: 1 as it is, 0 for none. A number, or points over time, which move in decibels. */
  readonly gain?: Level<At> | undefined
  /** From -1, left, to 1, right: the middle by default. A number, or points over time. */
  readonly pan?: Level<At> | undefined
  /** How long it takes to come in from silence at its start. */
  readonly fadeIn?: FadeInput | undefined
  /**
   * How long it takes to go to silence at its end, or from where it's stopped, ringing past it; by
   * the film's end at the latest.
   */
  readonly fadeOut?: FadeInput | undefined
  /** What it goes through before it's mixed, in order: `Futz.radio()`, or filters of your own. */
  readonly filters?: ReadonlyArray<Filter> | undefined
}

/** A placement's place in the mix, as the timing keeps it. */
export interface Placement {
  readonly gain: Resolved
  readonly pan?: Resolved
  readonly filters: ReadonlyArray<Filter>
  readonly fadeIn?: ResolvedFade
  readonly fadeOut?: ResolvedFade
}

/**
 * A placement's place in the mix, checked: `says` how it plays, as `"thud" plays` or
 * `"film/Narrator" says "Hi."`, and `who` goes through its filters, as `"thud"` or `"Hi."`. A value no
 * mix keeps fails with what it is and what it may be.
 */
export const placementOf = Effect.fnUntraced(function* (
  says: string,
  who: string,
  options: PlacementOptions<string>,
  named: PointTimes = new Map(),
) {
  const gain = resolve(options.gain ?? 1, gainRange, "a gain", named)
  if (typeof gain === "string") return yield* refuse("gain", `${says} at ${gain}`)
  const pan = options.pan === undefined ? undefined : resolve(options.pan, panRange, "a pan", named)
  if (typeof pan === "string") return yield* refuse("pan", `${says} at ${pan}`)
  const fadeIn = options.fadeIn === undefined ? undefined : resolveFade(options.fadeIn, "a fade in")
  if (typeof fadeIn === "string") return yield* refuse("fade", `${says} with ${fadeIn}`)
  const fadeOut = options.fadeOut === undefined ? undefined : resolveFade(options.fadeOut, "a fade out")
  if (typeof fadeOut === "string") return yield* refuse("fade", `${says} with ${fadeOut}`)
  const filters = yield* filtersOf(who, options.filters)
  const placement: Placement = {
    gain,
    ...(pan === undefined || pan === 0 ? {} : { pan }),
    filters,
    ...(fadeIn === undefined || Duration.isZero(fadeIn.over) ? {} : { fadeIn }),
    ...(fadeOut === undefined || Duration.isZero(fadeOut.over) ? {} : { fadeOut }),
  }
  return placement
})

/** A gain, when it's one: a number from 0 up. */
export const gainOf = (gain: number, detail: string): Effect.Effect<number, InvalidValueError> =>
  isGain(gain) ? Effect.succeed(gain) : refuse("gain", detail)

const durationOf = (value: unknown) => (Duration.isDuration(value) ? Duration.format(value) : String(value))

// The values a filter of its kind takes, to say what to change in one that isn't a filter.
const rangeOf = (filter: Filter): string => {
  switch (filter._tag) {
    case "Highpass":
    case "Lowpass":
      return `a ${filter._tag.toLowerCase()}'s frequency is from 20 to 20,000 Hz`
    case "Eq":
      return "an eq's frequency is from 20 to 20,000 Hz, its gain from -24 to 24 dB and its width from 0.1 to 4 octaves"
    case "Drive":
      return "a drive's amount is from 0 to 1, as a Futz device's grit is"
    case "Crush":
      return "a crush keeps 1 to 16 bits, a whole number, at 1,000 to 48,000 samples a second"
    case "Compress":
      return "a compression's amount is from 0 to 1"
    case "Echo":
      return "an echo's delay is from 10 milliseconds to 2 seconds and its decay from 0 to 1"
    case "Reverb":
      return "a reverb's tail is from 100 milliseconds to 10 seconds and its wet from 0 to 1"
    case "Pitch":
      return "a pitch is from -12 to 12 semitones"
    case "Tremolo":
      return "a tremolo's frequency is from 0.1 to 20 Hz and its depth from 0 to 1"
    default:
      return "make each filter with one of Mix's, such as Mix.lowpass(900)"
  }
}

// What isn't a filter may not even have a known tag, or a Duration for a delay.
const describe = (filter: Filter): string => {
  switch (filter._tag) {
    case "Highpass":
      return `a highpass at ${filter.frequency} Hz`
    case "Lowpass":
      return `a lowpass at ${filter.frequency} Hz`
    case "Drive":
      return `a drive of ${filter.amount}`
    case "Eq":
      return `an eq of ${filter.gain} dB at ${filter.frequency} Hz, ${filter.width} octaves wide`
    case "Crush":
      return `a crush to ${filter.bits} bits at ${filter.sampleRate} samples a second`
    case "Compress":
      return `a compression of ${filter.amount}`
    case "Echo":
      return `an echo ${durationOf(filter.delay)} apart, decaying by ${filter.decay}`
    case "Reverb":
      return `a reverb with a ${durationOf(filter.tail)} tail, ${filter.wet} wet`
    case "Pitch":
      return `a pitch of ${filter.semitones} semitones`
    case "Tremolo":
      return `a tremolo ${filter.frequency} times a second, ${filter.depth} deep`
    default:
      return "a filter corte doesn't know"
  }
}

/** A gain the mix can play: finite and not negative. */
export const isGain = (gain: number) => Number.isFinite(gain) && gain >= 0

/** A tempo a film can keep: some beats a minute, and a whole number of beats to a bar. */
export const isTempo = (tempo: { readonly bpm: number; readonly beatsPerBar: number }) =>
  Number.isFinite(tempo.bpm) && tempo.bpm > 0 && Number.isSafeInteger(tempo.beatsPerBar) && tempo.beatsPerBar > 0

/** A tempo as an error says it. */
export const describeTempo = (tempo: { readonly bpm: number; readonly beatsPerBar: number }) =>
  `${tempo.bpm} bpm and ${tempo.beatsPerBar} beats a bar`

/**
 * What a film's timeline runs in. Only `Film.layout` provides it, as only `Effect.scoped` provides a `Scope`.
 *
 * @category services
 */
export class Timeline extends Context.Service<Timeline, Recorder>()("corte/Film/Timeline") {}

/** The film's moment now, on the clock a layout runs its timeline on: whole flicks, read back exactly from its nanoseconds. */
export const now: Effect.Effect<Moment.Moment> = Effect.map(Clock.currentTimeNanos, (nanos) =>
  Moment.fromFlicksUnsafe(Number((nanos * 7056n + (nanos < 0n ? -5000n : 5000n)) / 10_000n)),
)

/** Waits until `moment` on the film's clock; at or past it, it doesn't wait. */
export const until = (moment: Moment.Moment): Effect.Effect<void> =>
  Effect.flatMap(now, (here) =>
    Moment.isLessThan(here, moment) ? Effect.sleep(Moment.distance(here, moment)) : Effect.void,
  )
