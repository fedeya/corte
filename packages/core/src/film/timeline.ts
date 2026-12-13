import type * as Component from "effect/ui/Component"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Deferred from "effect/Deferred"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Easing from "../easing.ts"
import * as Moment from "../moment.ts"
import type * as Assets from "../assets/assets.ts"
import type * as Sound from "../sound.ts"
import type * as Speech from "../speech/voice.ts"
import type { Drawer, TransitionDrawer } from "./draw.ts"
import { Hz, Listening } from "../audio/listening.ts"
import {
  type Fade as FadeInput,
  FadeSchema,
  gainRange,
  GainSchema,
  type Level,
  PanSchema,
  type PointTimes,
  panRange,
  type Resolved,
  type ResolvedFade,
  resolve,
  resolveFade,
} from "../audio/level.ts"
import { Kept as Filter, levelsOf, resolveFilter, type Filter as WrittenFilter } from "../audio/mix-filter.ts"

// What `Film`, `Sound`, `Tempo` and `Mix` share: the laid-out film as data, and the recording a layout
// makes while its timeline runs in film time. Every placement is written when it starts and closed
// when it stops: when its sound ends, when it's stopped or interrupted, or when the film ends.

/**
 * The shot of `view` keyed `key`, by default the view's name, as `Film.shot` keys a shot and
 * `corte frame --shot` finds one; with no key asked and no shot of the view keyed by its name, the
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

export { Kept as Filter, type Filter as WrittenFilter } from "../audio/mix-filter.ts"

/**
 * How a shot transitions in over the end of the one before it, centred on the cut, as in
 * OpenTimelineIO: neither shot gets shorter, and the film keeps its length. Recorded as data:
 * its transition's name, its encoded props, how long it lasts and how its progress is eased.
 *
 * @category models
 */
export const Transition = Schema.Struct({
  name: Schema.NonEmptyString,
  props: Schema.Unknown,
  over: Schema.Union([Schema.Duration, Schema.Struct({ frames: Schema.Int.check(Schema.isGreaterThan(0)) })]),
  easing: Schema.optionalKey(Easing.Easing),
})
export type Transition = typeof Transition.Type

const Span = { start: Moment.Moment, end: Moment.Moment }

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
  transition: Schema.optionalKey(Transition),
  length: Schema.optionalKey(ShotLength),
})

/** A shot that shares what its program returned under an Effect UI key, encoded with the key's Schema. */
export const SharesShot = Schema.TaggedStruct("Shares", {
  key: Schema.String,
  view: Schema.String,
  ...Span,
  shares: Schema.String,
  value: Schema.Unknown,
  transition: Schema.optionalKey(Transition),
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

const StripTarget = Schema.Union([
  Schema.TaggedStruct("Group", { name: Schema.String }),
  Schema.TaggedStruct("Voice", { voice: Schema.String }),
])

/**
 * What a change acts on or a cut listens to: a role, the sum of what goes out as it; `"master"`, the sum of every role,
 * which the film's limiter holds; a group, by its name, the sum of what goes through it; or a voice, by
 * its class's key, the sum of its lines. Inside a nest, the nest's own.
 *
 * @category models
 */
export const Target = Schema.Union([Role, Schema.Literal("master"), StripTarget])
export type Target = typeof Target.Type

/** A group's target, by its name. */
export const groupTarget = (name: string): Target => ({ _tag: "Group", name })

/** A voice's target, by its key. */
export const voiceTarget = (voice: string): Target => ({ _tag: "Voice", voice })

/** A target as one string, which tells it from every other: `"music"`, `"group Church"`, `"voice film/Narrator"`. */
export const targetKey = (target: Target): string =>
  typeof target === "string" ? target : target._tag === "Group" ? `group ${target.name}` : `voice ${target.voice}`

/** A target as a message says it: `the music`, `the group "Church"`, `the voice "film/Narrator"`. */
export const describeTarget = (target: Target): string =>
  typeof target === "string"
    ? `the ${target}`
    : target._tag === "Group"
      ? `the group "${target.name}"`
      : `the voice "${target.voice}"`

const PanNumber = Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 1 }))

const Lasts = {
  target: Target,
  /** Where it was made, and where it ended: its Scope closed, it was stopped, or the timing ended. */
  ...Span,
}
const Ramps = {
  /** How long it takes to get to `to` from what's heard where it starts. */
  over: Schema.Duration,
  easing: Schema.optionalKey(Easing.Easing),
  /** How long it takes, once it ends, to get back to what's in force then, and how it's eased. */
  release: FadeSchema,
}

/**
 * A change of the mix made from the timeline, lasting from `start` to `end`: a `Fade` sets its
 * target's gain, a `Pan` its pan, the latest lasting winning; an `Insert` puts filters on it, after
 * those before it, their points counted from its start.
 *
 * @category models
 */
export const Change = Schema.Union([
  Schema.TaggedStruct("Fade", { ...Lasts, to: NonNegative, ...Ramps }),
  Schema.TaggedStruct("Pan", { ...Lasts, to: PanNumber, ...Ramps }),
  Schema.TaggedStruct("Insert", { ...Lasts, filters: Schema.Array(Filter) }),
])
export type Change = typeof Change.Type

const Own = {
  gain: NonNegative,
  /** From -1, left, to 1, right. */
  pan: PanNumber,
  /** Played in order on what's summed on it, before the inserts changes put on it. */
  filters: Schema.Array(Filter),
}

/**
 * A strip a timing's sounds and lines go through, with its own place in the mix, said where it's
 * made: a `Group`, which goes out as its role, or a `Voice`, the sum of a voice's lines, which goes
 * out through its group or as dialogue. Changes made to it move its gain and its pan from these, and
 * put their inserts after its filters.
 *
 * @category models
 */
export const Strip = Schema.Union([
  Schema.TaggedStruct("Group", { name: Schema.String, role: Role, ...Own }),
  Schema.TaggedStruct("Voice", { voice: Schema.String, ...Own }),
])
export type Strip = typeof Strip.Type

/**
 * A placement's place in the mix, as the timing keeps it: its gain and pan, a number or points from
 * its start; its fades, in and out, at its edges, before its filters.
 */
const Mixed = {
  gain: GainSchema,
  /** From -1, left, to 1, right: the middle when it has none. */
  pan: Schema.optionalKey(PanSchema),
  filters: Schema.Array(Filter),
  fadeIn: Schema.optionalKey(FadeSchema),
  /** Over the last of it; stopped before its end, from where it's stopped, ringing past it. */
  fadeOut: Schema.optionalKey(FadeSchema),
  /** Stopped before it would end, where its fade out rings to past the stop: no further than it would have played. */
  ringsTo: Schema.optionalKey(Moment.Moment),
}

// A group stop also cuts processing tails. Preserve the original fade edge so cutting a
// sound never moves its fade back in time. A running loop has no such edge yet.
const GroupStop = Schema.Struct({ at: Moment.Moment, fadesBy: Schema.optionalKey(Moment.Moment) })

/**
 * A sound placed in a cut, as the mix plays it: the film's own, or a nest's in the nest's timing.
 *
 * @category models
 */
export const Placed = Schema.Struct({
  sound: Schema.String,
  role: Role,
  /** Where the group cuts this placement and its effects, even if only a tail remains. */
  groupStop: Schema.optionalKey(GroupStop),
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
   * clip it returned draws. A sound file or a synth played with the same name isn't.
   */
  footage: Schema.optionalKey(Schema.Literal(true)),
  /** The group it goes through, by name, in the cut it was placed in. Its `role` is the group's. */
  group: Schema.optionalKey(Schema.String),
})
export type Placed = typeof Placed.Type

/**
 * A nest placed in a cut, as `Footage.play` placed it: the nest by its name, where it plays, from
 * which of its seconds and how fast, and its place in the mix. Its picture is the nest's frames,
 * drawn where a view draws the clip; its sound is the nest's own mix, made once in the nest's time,
 * a stem for each role, played as a video's sound is, so its dialogue is still dialogue.
 *
 * @category models
 */
export const PlacedNest = Schema.Struct({
  nest: Schema.String,
  ...Span,
  /** The nest's time where the clip starts. */
  from: Schema.Duration,
  /** How many of the nest's seconds play a second of the cut, when it isn't 1: its pitch follows, as a tape's does. */
  rate: Schema.optionalKey(Positive),
  ...Mixed,
})
export type PlacedNest = typeof PlacedNest.Type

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
  /** Where the group cuts this placement and its effects, even if only a tail remains. */
  groupStop: Schema.optionalKey(GroupStop),
  /**
   * The group its voice's strip goes through for it, by name, in the cut it was said in: the line's
   * own, or its voice's.
   */
  group: Schema.optionalKey(Schema.String),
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
  "group",
  "sound",
  "filter",
  "caption",
  "footage",
  "nest",
  "listening",
])

const index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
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
  /**
   * A change that changes nothing: one around an effect that took no time, one to the value in force
   * where it starts, an insert of no filter, or one on a group or a voice nothing in its timing goes
   * through while it lasts.
   */
  Schema.TaggedStruct("ChangeChangesNothing", {
    target: Target,
    change: Schema.Literals(["Fade", "Pan", "Insert"]),
    at: Moment.Moment,
    because: Schema.Literals(["lastsNoTime", "setsWhatIsInForce", "noFilter", "nothingGoesThrough"]),
  }),
  /** A zero gain lifts abruptly at `at`. The source is indexed in this cut and may resume until `until`. */
  Schema.TaggedStruct("MuteReleased", {
    target: Target,
    /** Where the mute began. */
    start: Moment.Moment,
    at: Moment.Moment,
    source: Schema.Union([
      Schema.TaggedStruct("Sound", { index }),
      Schema.TaggedStruct("Line", { index }),
      Schema.TaggedStruct("Nest", { index }),
    ]),
    until: Moment.Moment,
  }),
  /** A group or voice with no sources in this cut, even if a nested cut plays some. */
  Schema.TaggedStruct("ListensToUnusedStrip", {
    id: Listening,
    target: StripTarget,
    inNest: Schema.Boolean,
    at: Moment.Moment,
  }),
  Schema.TaggedStruct("Refused", {
    what: Refusable,
    detail: Schema.String,
    at: Moment.Moment,
    shot: Schema.optionalKey(Schema.String),
  }),
] as const

/**
 * What a layout reports without failing: likely wrong, still renderable. A cut's are its own, at
 * its own moments: a nest's are in the nest's timing, in the nest's time.
 *
 * @category models
 */
export const Problem = Schema.Union(Problems)
export type Problem = typeof Problem.Type

/**
 * What a cut listens to, as `Mix.listen` recorded it: its id, the one its `Mix.Listening` carries;
 * what it hears, a mix target, an index in the cut's sounds, or a nest's name and the clip's
 * index in the cut's `nests`;
 * and the frequencies it hears, all of them when none are given.
 *
 * @category models
 */
export const Listened = Schema.Struct({
  id: Listening,
  of: Schema.Union([
    Target,
    Schema.TaggedStruct("Sound", { index }),
    Schema.TaggedStruct("Nest", { name: Schema.String, placement: index }),
  ]),
  hz: Schema.optionalKey(Hz),
})
export type Listened = typeof Listened.Type

/**
 * A cut laid out, the film's or a nest's: when every shot, sound, line and nest it places starts and
 * ends, the tempo and the changes to the mix, at moments of its own time. A cut holds only what it
 * places itself: what a nest it places holds is in the nest's own timing. Frames, the mix, captions
 * and `corte timeline` read it.
 *
 * @category models
 */
export const Timing = Schema.Struct({
  /** Present when the timeline counted frames. Changing this rate requires a fresh layout. */
  requiredFps: Schema.optionalKey(Moment.FrameRate),
  /** The cut's length: its picture's. Sound past it is cut. */
  end: Moment.Moment,
  shots: Schema.Array(Shot),
  /** The views drawn over the cut, in the order they started: of each kind, a later one over an earlier one. */
  overlays: Schema.Array(Overlay),
  sounds: Schema.Array(Placed),
  lines: Schema.Array(Spoken),
  /** The nests it places, in the order `Footage.play` placed them. */
  nests: Schema.Array(PlacedNest),
  tempo: Schema.Array(TempoChange),
  /** The changes made to the mix, in the order they were made. */
  changes: Schema.Array(Change),
  problems: Schema.Array(Problem),
  /**
   * The groups and voices its sounds and lines go through and its changes act on, each with its own
   * place in the mix, in the order the cut first met them. None without one.
   */
  strips: Schema.optionalKey(Schema.Array(Strip)),
  /** What `Mix.listen` listened to, in the order it first did: what the film analyses for its pictures. */
  listenings: Schema.Array(Listened),
})
export type Timing = typeof Timing.Type

// ---------------------------------------------------------------------------
// The recording.
// ---------------------------------------------------------------------------

type Open<T extends { readonly end: Moment.Moment }> = Omit<T, "end" | "ringsTo" | "fadesBy"> & {
  end: Moment.Moment | undefined
  ringsTo?: Moment.Moment
}

/** A change still lasting: it ends when its Scope closes or it's stopped, or when the timing does. */
export type OpenChange = Change extends infer C extends Change
  ? C extends Change
    ? Omit<C, "end"> & { end: Moment.Moment | undefined }
    : never
  : never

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
  readonly transition?: Transition
  readonly length?: ShotLength
}

export type OpenOverlay = Open<Overlay>
type Grouped<T extends Placed | Spoken> = Omit<Open<T>, "groupStop"> & { groupStop?: typeof GroupStop.Type }
export type OpenSound = Grouped<Placed>
export type OpenLine = Grouped<Spoken>

/** A take a voice said, and how long it lasts. */
export interface Take {
  readonly wav: Uint8Array
  readonly length: Duration.Duration
}

/** A line a run met whose take it doesn't have yet: the layout asks its voice for it before the next. */
export interface Request {
  readonly voice: string
  readonly implementation: Speech.Voice.Implementation<Speech.Voice.Acting, unknown>
  readonly line: Speech.Voice.Line<Speech.Voice.Acting>
}

/** What has a name in a layout: the renderer and the mix find each by it, so one name is one thing. */
export type Named = "view" | "key" | "sound" | "voice" | "group" | "footage" | "nest" | "transition"

/**
 * A nest laid out: its name, the size its shots are drawn at, its own timing from its own zero, the
 * nests it places among them, and what draws its shots, overlays and transitions. A placement of it
 * draws and plays it through a clip.
 */
export interface NestLayout {
  readonly name: string
  /** Where `Film.nest` laid it out, in the time of the cut that called it. */
  readonly at: Moment.Moment
  readonly size: { readonly width: number; readonly height: number }
  readonly timing: Timing
  readonly drawers: ReadonlyMap<string, Drawer>
  readonly overlayDrawers: ReadonlyMap<string, Drawer>
  readonly transitionDrawers: ReadonlyMap<string, TransitionDrawer>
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

const decodeHz = Schema.decodeUnknownEffect(Hz)

/** A range of frequencies a film hears, checked, or refused with what's wrong with it. */
export const hzOf = (what: InvalidValueError["what"], hz: unknown): Effect.Effect<Hz, InvalidValueError> =>
  Effect.catch(decodeHz(hz), (issue) =>
    refuse(
      what,
      `${JSON.stringify(hz)} isn't a range a film hears: from and to in hertz, 20 to 20,000, from below to (${issue.message})`,
    ),
  )

/**
 * What a film has once, whatever cut records it: the names its code gives views, Effect UI keys,
 * sounds and videos, its voices and who plays each, the takes they said, and the nests it lays out
 * and places. A nest's recording shares its film's; all else a recording holds is its own cut's.
 */
export interface FilmRecords {
  requiredFps: Moment.FrameRate | undefined
  readonly fps: Moment.FrameRate | undefined
  readonly views: Map<string, Component.Any>
  readonly transitions: Map<string, unknown>
  readonly keys: Map<string, Component.SharedKey.Any>
  readonly soundsByName: Map<string, Sound.Sound>
  /** The videos whose sound a clip plays, by name: their sound is decoded once the film is laid out. */
  readonly footage: Map<string, Assets.DecodedVideo>
  /** Each voice's class, by its key. */
  readonly voices: Map<string, unknown>
  /** Who plays each voice, by its key: one for each, all film long. */
  readonly casts: Map<string, Speech.Voice.Implementation<Speech.Voice.Acting, unknown>>
  /** The takes said before this run, by key. */
  readonly takes: ReadonlyMap<string, Take>
  /** The lines this run met without a take, by the key their take will have. */
  readonly requests: Map<string, Request>
  /** The nests laid out so far, by name, in any cut: one name is one nest, as one is one video. */
  readonly nests: Map<string, NestLayout>
  /** The names of the nests placed in any cut. */
  readonly placed: Set<string>
}

/**
 * The recording of one cut, the film's or a nest's, while its timeline runs: its own shots, sounds,
 * lines, nests placed, tempo, changes, strips and listenings, from its own zero, and what it shares
 * with every cut of its film, in `film`.
 */
export interface Recorder {
  readonly film: FilmRecords
  readonly shots: Array<OpenShot>
  readonly overlays: Array<OpenOverlay>
  /** The shots still running when film time stopped a timeline that couldn't finish, before it interrupted them. */
  runningAtStop: ReadonlyArray<OpenShot>
  readonly sounds: Array<OpenSound>
  readonly lines: Array<OpenLine>
  /** The lines a shot's program waited on, as `say` does, by the shot: the innermost running then. */
  readonly waited: Map<OpenLine, OpenShot>
  readonly tempo: Array<TempoChange>
  /** Where `Tempo.set` changed the tempo inside a shot, and which: the innermost running then. */
  readonly tempoInShots: Array<{ readonly key: string; readonly at: Moment.Moment }>
  /** What waits for a beat or bar line, woken when the tempo changes so it finds the line again. */
  readonly tempoWaiters: Set<() => void>
  /** The changes made to the mix, in the order they were made. */
  readonly changes: Array<OpenChange>
  /** Each group it plays through, by its name. */
  readonly groups: Map<string, unknown>
  /** Placements since each group's last stop. A finished placement can still feed an echo. */
  readonly grouped: Map<string, Array<{ record: OpenSound | OpenLine; stopped?: Deferred.Deferred<void> }>>
  /** The groups and voices it met so far, each with its own place in its mix, by `targetKey`. */
  readonly strips: Map<string, Strip>
  /** What draws each shot, by its key, made where the view's and the key's types are known. */
  readonly drawers: Map<string, Drawer>
  /** What draws each overlay, by its key. */
  readonly overlayDrawers: Map<string, Drawer>
  /** What draws each transition, by its name. */
  readonly transitionDrawers: Map<string, TransitionDrawer>
  /** Two different things given one name: the first, which fails the layout. */
  clash: { readonly kind: Named; readonly name: string } | undefined
  /** A value a film can't have, found across the film: the first, which fails the layout. */
  invalid: InvalidValueError | undefined
  /** Every value an operation refused, in order: one the timeline caught is a problem. */
  readonly refused: Array<InvalidValueError>
  /** The cut's own Scope: what the timeline starts outside every shot stops when the cut ends. */
  readonly scope: Scope.Closeable
  /** Where `Footage.play` placed a nest in this cut, in the order it did. */
  readonly placements: Array<OpenNest>
  /**
   * Whether a nest laid out in this cut, at any depth, timed a line from a guess: what this cut then
   * refuses may be the guess's, so the layout asks for the takes and runs again.
   */
  guessedInNests: boolean
  /** The nest this recording is, by name: none for the film's own. */
  readonly nest: string | undefined
  /** What `Mix.listen` listened to, by id. */
  readonly listenings: Map<string, Listened>
}

/**
 * A nest placed in a cut while the cut is recorded: a stop moves `end`, and where its fade out rings
 * to past it, `ringsTo`.
 */
export type OpenNest = Omit<PlacedNest, "end" | "ringsTo"> & { end: Moment.Moment; ringsTo?: Moment.Moment }

/** Register playback only in the cut that owns it, including placements scheduled for later. */
export const inGroup = (recorder: Recorder, record: OpenSound | OpenLine, stopped?: Deferred.Deferred<void>) => {
  if (record.group === undefined) return
  const group = recorder.grouped.get(record.group) ?? []
  group.push({ record, ...(stopped === undefined ? {} : { stopped }) })
  recorder.grouped.set(record.group, group)
}

/** Close a group's current inputs together, then wake waiters. New starts belong to the next sum. */
export const stopGroup = (recorder: Recorder, name: string, at: Moment.Moment) => {
  const group = recorder.grouped.get(name)
  if (group === undefined) return
  const pending = group.filter(({ record }) => Moment.isGreaterThan(record.start, at))
  recorder.grouped.set(name, pending)
  for (const { record, stopped } of group) {
    if (Moment.isGreaterThan(record.start, at)) continue
    const edge = record.ringsTo ?? record.end
    record.groupStop = { at, ...(record.fadeOut === undefined || edge === undefined ? {} : { fadesBy: edge }) }
    if (record.ringsTo !== undefined && Moment.isGreaterThan(record.ringsTo, at)) record.ringsTo = at
    if (record.end === undefined || Moment.isGreaterThan(record.end, at)) {
      record.end = at
      if (stopped !== undefined) Deferred.doneUnsafe(stopped, Effect.void)
    }
  }
}

/** A sound, line or clip waits on the same end whether stopped by its handle or by its group. */
export const playback = Effect.fnUntraced(function* (
  record: OpenSound | OpenLine | OpenNest | undefined,
  start: Moment.Moment,
  end: Moment.Moment,
) {
  const recorder = yield* Timeline
  const stopped = yield* Deferred.make<void>()
  if (record !== undefined && !("nest" in record)) inGroup(recorder, record, stopped)
  let silentEnd = end
  const endsAt = () => record?.end ?? silentEnd
  const stop = Effect.gen(function* () {
    const at = yield* now
    if (Moment.isLessThan(at, endsAt())) {
      const cut = Moment.max(start, at)
      if (record === undefined) silentEnd = cut
      else {
        record.end = cut
        const rung = ringsTo(record, at, end)
        if (rung !== undefined) record.ringsTo = rung
      }
    }
    yield* Deferred.succeed(stopped, undefined)
  })
  const untilOrStopped = (moment: Moment.Moment) => Effect.raceFirst(until(moment), Deferred.await(stopped))
  return { stop, ended: Effect.map(untilOrStopped(end), endsAt), untilOrStopped, endsAt }
})

/** The recording of a cut, its own and empty, in `film`, from its own zero, with the tempo it starts with. */
const makeCut = (
  film: FilmRecords,
  scope: Scope.Closeable,
  nest: string | undefined,
  tempo: ReadonlyArray<TempoChange>,
): Recorder => ({
  film,
  shots: [],
  overlays: [],
  runningAtStop: [],
  sounds: [],
  lines: [],
  waited: new Map(),
  tempo: [...tempo],
  tempoInShots: [],
  tempoWaiters: new Set(),
  changes: [],
  groups: new Map(),
  grouped: new Map(),
  strips: new Map(),
  drawers: new Map(),
  overlayDrawers: new Map(),
  transitionDrawers: new Map(),
  clash: undefined,
  invalid: undefined,
  refused: [],
  scope,
  placements: [],
  guessedInNests: false,
  nest,
  listenings: new Map(),
})

/** A frame count binds the edit to this rate, including any nested cuts. */
export const countAt = (recorder: Recorder, what: InvalidValueError["what"], name: string) => {
  const fps = recorder.film.fps
  if (fps === undefined) {
    return refuse(
      what,
      `${name} counts frames. Give Film.layout the film's rate, as in Film.layout(timeline, { fps: 24 }), or use Film.make`,
    )
  }
  recorder.film.requiredFps = fps
  return Effect.succeed(fps)
}

/** An edit owns the frame its start falls in, even when the first frame is partly spent. */
export const frameLength = Effect.fnUntraced(function* (
  recorder: Recorder,
  what: "shot" | "footage",
  name: string,
  start: Moment.Moment,
  count: number,
) {
  const fps = yield* countAt(recorder, what, name)
  const end = Moment.fromFrame(Moment.toFrame(start, fps) + count, fps)
  if (count <= 0 || Option.isNone(end) || !Moment.isGreaterThan(end.value, start)) {
    return yield* refuse(what, `${name} lasts ${count} frames. Give a positive frame count within the film`)
  }
  return Moment.distance(start, end.value)
})

/** The recording of a film's own cut, with the takes said before this run. */
export const makeRecorder = (
  scope: Scope.Closeable,
  takes: ReadonlyMap<string, Take> = new Map(),
  fps?: Moment.FrameRate,
): Recorder =>
  makeCut(
    {
      fps,
      requiredFps: undefined,
      views: new Map(),
      transitions: new Map(),
      keys: new Map(),
      soundsByName: new Map(),
      footage: new Map(),
      voices: new Map(),
      casts: new Map(),
      takes,
      requests: new Map(),
      nests: new Map(),
      placed: new Set(),
    },
    scope,
    undefined,
    [],
  )

/** The recording of a nest laid out inside `parent`'s: a cut of its own, in the film `parent` is in. */
export const makeNestRecorder = (
  parent: Recorder,
  name: string,
  scope: Scope.Closeable,
  tempo: ReadonlyArray<TempoChange>,
): Recorder => makeCut(parent.film, scope, name, tempo)

// What `Mix.listen` hears of what a play returned: a sound's placement or a nest's clip, in the
// recording it was played in. Kept by the value returned, so the value is all a listener needs.
type Listenable =
  | { readonly _tag: "Sound"; readonly recorder: Recorder; readonly record: OpenSound }
  | { readonly _tag: "Nest"; readonly recorder: Recorder; readonly placement: OpenNest }
  | { readonly _tag: "Silent"; readonly recorder: Recorder; readonly name: string }
const listenables = new WeakMap<Played, Listenable>()

/** A value a play returned, `Sound.play`'s or `Footage.play`'s: something placed, that can be stopped. */
export interface Played {
  readonly stop: Effect.Effect<void, never, Timeline>
}

/** Whether `value` may be what a play returned: an object with a `stop`, which `listenableOf` then checks. */
export const isPlayed = (value: unknown): value is Played =>
  Predicate.hasProperty(value, "stop") && Effect.isEffect(value.stop)

/** Notes what `Mix.listen` hears of `played`, a value a play returned. */
export const registerListenable = (played: Played, listenable: Listenable) => {
  listenables.set(played, listenable)
}

/** What `Mix.listen` hears of a value a play returned; none for any other value. */
export const listenableOf = (played: Played): Listenable | undefined => listenables.get(played)

/**
 * Notes a nest under its name, which no other nest, nor a video a clip plays, nor a sound may have:
 * a picture draws a nest or a video by its name, and tools name what's heard by it.
 */
export const registerNest = (recorder: Recorder, nest: NestLayout) => {
  const { film } = recorder
  if (
    (film.nests.has(nest.name) || film.footage.has(nest.name) || film.soundsByName.has(nest.name)) &&
    recorder.clash === undefined
  ) {
    recorder.clash = { kind: "nest", name: nest.name }
  }
  film.nests.set(nest.name, nest)
}

/** Remembers `value` under its name; another value under the same name is a clash. */
const remember = <A>(recorder: Recorder, kind: Named, names: Map<string, A>, name: string, value: A) => {
  const known = names.get(name)
  if (known === undefined) names.set(name, value)
  else if (known !== value && recorder.clash === undefined) recorder.clash = { kind, name }
}

export const registerView = (recorder: Recorder, name: string, view: Component.Any) =>
  remember(recorder, "view", recorder.film.views, name, view)
export const registerTransition = (recorder: Recorder, name: string, transition: unknown) =>
  remember(recorder, "transition", recorder.film.transitions, name, transition)
export const registerKey = (recorder: Recorder, key: Component.SharedKey.Any) =>
  remember(recorder, "key", recorder.film.keys, key.name, key)
// A sound's name is one sound's: a video whose sound a clip plays has its name among them.
const clashes = (recorder: Recorder, taken: ReadonlyMap<string, unknown>, name: string) => {
  if (recorder.clash !== undefined) return
  if (taken.has(name)) recorder.clash = { kind: "footage", name }
  else if (recorder.film.nests.has(name)) recorder.clash = { kind: "nest", name }
}
export const registerSound = (recorder: Recorder, sound: Sound.Sound) => {
  clashes(recorder, recorder.film.footage, sound.name)
  remember(recorder, "sound", recorder.film.soundsByName, sound.name, sound)
}
/** Notes a video whose sound a clip plays, under its name, which no other sound nor a nest may have. */
export const registerFootage = (recorder: Recorder, decoded: Assets.DecodedVideo) => {
  clashes(recorder, recorder.film.soundsByName, decoded.id)
  remember(recorder, "sound", recorder.film.footage, decoded.id, decoded)
}
export const registerVoice = (recorder: Recorder, key: string, voice: unknown) =>
  remember(recorder, "voice", recorder.film.voices, key, voice)

/**
 * What a strip is, on a value that is one: `Mix.group` makes a group, `Speech.Voice` a voice's
 * class.
 */
export const StripTypeId = "~corte/Mix/Strip" as const

/**
 * A strip's own place in the mix, said where it's made, a group's or a voice's: numbers, which
 * changes move from and return to.
 *
 * @category models
 */
export interface StripOptions {
  /** How loud: 1 as it is, 0 for none. */
  readonly gain?: number | undefined
  /** From -1, left, to 1, right: the middle by default. */
  readonly pan?: number | undefined
  /** Played in order on what's summed on it, before what `Mix.insert` puts on it. Their knobs are numbers. */
  readonly filters?: ReadonlyArray<WrittenFilter> | undefined
}

/**
 * A group: a strip what goes through it is summed on, through its filters, gain and pan, and out as
 * its role: a church's reverb on the choir and the organ, a record's crackle on the band.
 *
 * @category models
 */
export interface Group<R extends Role = Role> {
  readonly [StripTypeId]: "group"
  /** What finds it in the film: one group a name. */
  readonly name: string
  /** What it goes out as: what goes through it goes out as this, whatever its own. */
  readonly role: R
  readonly gain: number
  readonly pan: number
  readonly filters: ReadonlyArray<WrittenFilter>
}

/**
 * A voice's class as a strip: the sum of its lines, through its filters, gain and pan, and out
 * through its group or as dialogue. `Speech.Voice` makes one.
 *
 * @category models
 */
export interface VoiceStrip {
  readonly [StripTypeId]: "voice"
  /** The voice's key, which names it in the film. */
  readonly key: string
  readonly gain: number
  readonly pan: number
  readonly filters: ReadonlyArray<WrittenFilter>
  /** The group its lines go through, unless a line says another. */
  readonly through: Group<"dialogue"> | undefined
}

/**
 * A strip's own place in the mix, checked: a gain and a pan a mix keeps, and filters whose knobs keep
 * still, as a strip's own are; changes move them.
 */
const ownOf = Effect.fnUntraced(function* (who: string, strip: Group | VoiceStrip) {
  if (!isGain(strip.gain)) {
    return yield* refuse("gain", `${who} at a gain of ${strip.gain}: a gain is a number from 0 up`)
  }
  if (!(Number.isFinite(strip.pan) && strip.pan >= -1 && strip.pan <= 1)) {
    return yield* refuse("pan", `${who} at a pan of ${strip.pan}: a pan is from -1, left, to 1, right`)
  }
  if (levelsOf(strip.filters).some((level) => typeof level !== "number")) {
    return yield* refuse(
      "filter",
      `${who} has a filter whose knob moves: a strip's own filters keep still. Move it with Mix.insert, whose points count from where it starts`,
    )
  }
  const filters = yield* filtersOf(who, strip.filters)
  return { gain: strip.gain, pan: strip.pan, filters }
})

/**
 * The voice's class `Speech.Voice` made, which a class extending it inherits from: one voice, however
 * it's named in the film's code.
 */
const made = (strip: VoiceStrip): VoiceStrip => {
  if (Object.hasOwn(strip, StripTypeId)) return strip
  const up: unknown = Object.getPrototypeOf(strip)
  return isVoiceStrip(up) ? made(up) : strip
}

const isVoiceStrip = (value: unknown): value is VoiceStrip =>
  typeof value === "function" && StripTypeId in value && value[StripTypeId] === "voice"

/**
 * A group or a voice as the timing keeps what a change acts on, and what it plays through, checked
 * and noted under its name: another group of one name is a clash, and a gain, a pan or a filter a
 * mix doesn't keep fails, naming it.
 */
export const stripTarget = Effect.fnUntraced(function* (strip: Group | VoiceStrip) {
  const recorder = yield* Timeline
  if (strip[StripTypeId] === "group") {
    remember(recorder, "group", recorder.groups, strip.name, strip)
    const target = groupTarget(strip.name)
    const own = yield* ownOf(`The group "${strip.name}"`, strip)
    if (!Role.literals.includes(strip.role)) {
      return yield* refuse(
        "group",
        `The group "${strip.name}" goes out as "${String(strip.role)}": a role is ${Role.literals.join(", ")}`,
      )
    }
    recorder.strips.set(targetKey(target), { _tag: "Group", name: strip.name, role: strip.role, ...own })
    return target
  }
  registerVoice(recorder, strip.key, made(strip))
  const target = voiceTarget(strip.key)
  const own = yield* ownOf(`The voice "${strip.key}"`, strip)
  recorder.strips.set(targetKey(target), { _tag: "Voice", voice: strip.key, ...own })
  return target
})

/**
 * Where a sound or a clip goes out: as `role`, instead of its own, or `through` a group, as the
 * group's role; one or the other.
 *
 * @category models
 */
export type Route =
  | {
      /** The role it goes out as, instead of its own: a chime that is music in this shot. */
      readonly role?: Role | undefined
      readonly through?:
        | Says<"a role or a group to go through, not both: the group goes out as its own role">
        | undefined
    }
  | {
      /** The group it goes through, summed with what else does, and out as the group's role. */
      readonly through: Group | undefined
      readonly role?: undefined
    }

/** What a key that can't be given says, in the type error that giving it makes. */
export type Says<Text extends string> = Text & { readonly "~corte/Says": never }

/**
 * Where a sound goes out: through `through`, checked, as its role, or as `role`, its own unless it
 * says. Both said, it's refused: a group goes out as its own role.
 */
export const routeOf = Effect.fnUntraced(function* (says: string, options: Route, own: Role) {
  const { role, through } = options
  if (through === undefined) return { role: role ?? own }
  if (typeof through === "string" || role !== undefined) {
    return yield* refuse(
      "group",
      `${says} as ${String(role)} and through a group: it goes out as the group's role, so give one or the other`,
    )
  }
  yield* stripTarget(through)
  return { role: through.role, group: through.name }
})

/** Notes who plays a voice; another for the same voice, cast again inside the film, is invalid. */
export const registerCast = Effect.fnUntraced(function* (
  recorder: Recorder,
  key: string,
  implementation: Speech.Voice.Implementation<Speech.Voice.Acting, unknown>,
) {
  const known = recorder.film.casts.get(key)
  if (known === undefined) recorder.film.casts.set(key, implementation)
  else if (known !== implementation) {
    yield* invalid(
      "voice",
      `"${key}" is cast twice in one film: cast each voice once, with Film.provide, and give another actor a voice of its own`,
    )
  }
})

/** Notes a value a film can't have, found across the film, and where; the layout fails with the first. */
export const invalid = (what: InvalidValueError["what"], detail: string): Effect.Effect<void, never, Timeline> =>
  Effect.gen(function* () {
    const recorder = yield* Timeline
    if (recorder.invalid === undefined) recorder.invalid = new InvalidValueError({ what, detail, ...(yield* here) })
  })

/**
 * The filters a sound or a line goes through, as the timing keeps them, their knobs' points at the
 * times of `named` where they name one; one that isn't a filter, as a frequency past hearing, fails.
 */
export const filtersOf = (
  who: string,
  filters: ReadonlyArray<WrittenFilter<string>> | undefined,
  named: PointTimes = new Map(),
): Effect.Effect<ReadonlyArray<Filter>, InvalidValueError> => {
  if (filters === undefined) return Effect.succeed([])
  const resolved: Array<Filter> = []
  for (const filter of filters) {
    const done = resolveFilter(filter, who, named)
    if (typeof done === "string") return refuse("filter", done)
    resolved.push(done)
  }
  return Effect.succeed(resolved)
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
 * import { Easing, Sound } from "corte-video"
 * import { Foley } from "corte-video/kit"
 *
 * // A car going by: in from the left, loudest at its peak, out to the right by its end.
 * export const by = Sound.play(Foley.whoosh({ length: "2 seconds" }), {
 *   pan: [["start", -1], ["end", 1, Easing.easeInOut]],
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
  /**
   * What it goes through before it's mixed, in order: `Futz.radio()`, or filters of your own, whose
   * knobs may move as its gain does, their points at the same names.
   */
  readonly filters?: ReadonlyArray<WrittenFilter<At>> | undefined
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
  const filters = yield* filtersOf(who, options.filters, named)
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
