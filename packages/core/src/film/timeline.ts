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
import * as Moment from "../moment.ts"
import type * as Assets from "../assets/assets.ts"
import type * as Sound from "../sound.ts"
import type * as Speech from "../speech/voice.ts"
import type { Drawer, TransitionDrawer } from "./draw.ts"
import { Hz } from "../audio/listening.ts"
import {
  type Fade as FadeInput,
  gainRange,
  type Level,
  type PointTimes,
  panRange,
  type Resolved,
  type ResolvedFade,
  resolve,
  resolveFade,
} from "../audio/level.ts"
import { type Kept as Filter, levelsOf, resolveFilter, type Filter as WrittenFilter } from "../audio/mix-filter.ts"
import {
  type Change,
  InvalidValueError,
  type GroupStop,
  type Listened,
  type Overlay,
  type Placed,
  type PlacedNest,
  Role,
  type ShotLength,
  type Spoken,
  type Strip,
  type TempoChange,
  type Timing,
  type Transition,
  groupTarget,
  targetKey,
  voiceTarget,
} from "./timing.ts"

// Film, Sound, Tempo and Mix record events here while a timeline runs in film time.
// Each placement opens when it starts and closes when it ends, is stopped or is interrupted.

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
type Grouped<T extends Placed | Spoken> = Omit<Open<T>, "groupStop"> & { groupStop?: GroupStop }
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

// The shot whose program a part of the timeline runs in, by key: what an overlay started there is
// part of. None outside every shot, and in a nest until one of its own starts.
export const InShot = Context.Reference<string | undefined>("corte/Film/InShot", { defaultValue: () => undefined })

/** The film's moment now, on the clock a layout runs its timeline on: whole flicks, read back exactly from its nanoseconds. */
export const now: Effect.Effect<Moment.Moment> = Effect.map(Clock.currentTimeNanos, (nanos) =>
  Moment.fromFlicksUnsafe(Number((nanos * 7056n + (nanos < 0n ? -5000n : 5000n)) / 10_000n)),
)

/** Waits until `moment` on the film's clock; at or past it, it doesn't wait. */
export const until = (moment: Moment.Moment): Effect.Effect<void> =>
  Effect.flatMap(now, (here) =>
    Moment.isLessThan(here, moment) ? Effect.sleep(Moment.distance(here, moment)) : Effect.void,
  )
