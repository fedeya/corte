import type * as Component from "effect/ui/Component"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import type * as Deferred from "effect/Deferred"
import type * as Wav from "@corte/runtime/Wav"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type * as Scope from "effect/Scope"
import * as Moment from "../moment.ts"
import type * as Assets from "../assets/assets.ts"
import type * as Sound from "../sound.ts"
import type * as Speech from "../speech/voice.ts"
import type { Drawer, TransitionDrawer } from "./draw.ts"
import {
  type Change,
  InvalidValueError,
  type GroupStop,
  type Listened,
  type Overlay,
  type Placed,
  type PlacedNest,
  type ShotLength,
  type Spoken,
  type Strip,
  type TempoChange,
  type Timing,
  type Transition,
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
export type Take = NonNullable<ReturnType<typeof Wav.measure>>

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
  /**
   * The takes said before this run, by key, and those fitted from them to a line's mark, which a
   * run adds as it meets them.
   */
  readonly takes: Map<string, Take>
  /** Originals measured and versions played in this run, including takes used only for timing. */
  readonly usedTakes: Set<string>
  /** A missing explicit measurement blocks decisions in every cut until replay. */
  measuring: boolean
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
  /** First time this cut used an estimated duration, even without placing a line. */
  firstGuess: Moment.Moment | undefined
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
  firstGuess: undefined,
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
  takes: Map<string, Take> = new Map(),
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
      usedTakes: new Set(),
      measuring: false,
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
export const registerGroup = (recorder: Recorder, group: { readonly name: string }) =>
  remember(recorder, "group", recorder.groups, group.name, group)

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
