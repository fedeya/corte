import * as PlaybackId from "./playback-id.ts"
import { Role } from "@corte/assets/internal/media-files"
import type * as Component from "effect/ui/Component"
import * as Duration from "effect/Duration"
import * as Schema from "effect/Schema"
import * as Easing from "../easing.ts"
import * as Moment from "../moment.ts"
import type * as Scene from "../scene.ts"
import type * as Sound from "../sound.ts"
import { Hz } from "@corte/audio/Analysis"
import { Listening } from "../audio/listening.ts"
import { levelSchema, FadeSchema, GainSchema, PanSchema } from "../audio/level.ts"
import { sidechainKnobs, Kept as Filter } from "../audio/mix-filter.ts"

// The data a timeline produces. Cuts can read it without running the recorder.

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

export { Role }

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

const responseTime = Schema.Duration.check(
  Schema.makeFilter(
    (time) => (Duration.isFinite(time) && Duration.isPositive(time)) || "expected a finite positive response time",
  ),
)

/** A detector refers to a strip in this cut, so only a timeline insert can carry one. */
export const Sidechain = Schema.TaggedStruct("Sidechain", {
  sidechain: Schema.Union([Role, StripTarget]),
  threshold: levelSchema(sidechainKnobs.threshold.range),
  ratio: levelSchema(sidechainKnobs.ratio.range),
  knee: levelSchema(sidechainKnobs.knee.range),
  attack: responseTime,
  release: responseTime,
})
export type Sidechain = typeof Sidechain.Type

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
  Schema.TaggedStruct("Insert", { ...Lasts, filters: Schema.Array(Schema.Union([Filter, Sidechain])) }),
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
export type GroupStop = typeof GroupStop.Type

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
   * A loop's out point in the sound: past it, it goes back to `from`, as `Footage.loop` repeats a
   * part of a video. A loop without one goes round the whole sound.
   */
  to: Schema.optionalKey(Schema.Duration),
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
  /** What its voice was given to say, when a pronounced word made it other than `text`. */
  said: Schema.optionalKey(Schema.String),
  /** The words in it said as a `Speech.word` or a lexicon says: as written, and how. */
  pronounced: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        word: Schema.String,
        alias: Schema.optionalKey(Schema.String),
        ipa: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
  /** What captions show while it's said; without one, it has none. */
  caption: Schema.optionalKey(Schema.String),
  /** The language it's said in, an ISO 639-1 code, when its voice says. */
  language: Schema.optionalKey(Schema.String),
  ...Span,
  /** The take it plays, by its key in `Film.Layout`'s `takes`. */
  take: Schema.String,
  /**
   * How many times faster than its voice said it the line plays, when it had to be to be done by
   * its mark: 1.1 is a tenth faster.
   */
  fitted: Schema.optionalKey(Schema.Finite),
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
    source: PlaybackId.Id,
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
    PlaybackId.Sound,
    Schema.TaggedStruct("Nest", { name: Schema.String, placement: PlaybackId.index }),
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
