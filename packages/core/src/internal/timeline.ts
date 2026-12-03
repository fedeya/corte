import type * as Component from "effect/ui/Component"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Moment from "../moment.ts"
import type * as Sound from "../sound.ts"
import type { Drawer } from "./film-render.ts"

// What `Film`, `Sound`, `Tempo` and `Mix` share: the laid-out film as data, and the recording a layout
// makes while its timeline runs in film time. Every placement is written when it starts and closed
// when it stops: when its sound ends, when it's stopped or interrupted, or when the film ends.

/**
 * Who a sound is for in the mix, as Final Cut's roles: a bus and a stem each.
 *
 * @category models
 */
export const Role = Schema.Literals(["dialogue", "music", "effects", "ambience"])
export type Role = typeof Role.Type

const Positive = Schema.Finite.check(Schema.isGreaterThan(0))
const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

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

/** A shot whose view takes props: what its program returned, encoded with the view's Schema. */
export const PropsShot = Schema.TaggedStruct("Props", {
  key: Schema.String,
  view: Schema.String,
  ...Span,
  props: Schema.Unknown,
  enter: Schema.optionalKey(Transition),
})

/** A shot that shares what its program returned under an Effect UI key, encoded with the key's Schema. */
export const SharesShot = Schema.TaggedStruct("Shares", {
  key: Schema.String,
  view: Schema.String,
  ...Span,
  shares: Schema.String,
  value: Schema.Unknown,
  enter: Schema.optionalKey(Transition),
})

/**
 * A shot of the film laid out: a view drawn with props, or a view under a value it shares.
 *
 * @category models
 */
export const Shot = Schema.Union([PropsShot, SharesShot])
export type Shot = typeof Shot.Type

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
  gain: NonNegative,
  loop: Schema.Boolean,
})
export type Placed = typeof Placed.Type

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

/**
 * A fade of a role: from `at`, its gain moves to `to` over `over`.
 *
 * @category models
 */
export const Fade = Schema.Struct({ role: Role, at: Moment.Moment, to: NonNegative, over: Schema.Duration })
export type Fade = typeof Fade.Type

/**
 * What a layout reports without failing: likely wrong, still renderable.
 *
 * @category models
 */
export const Problem = Schema.Union([
  Schema.TaggedStruct("SoundBeforeStart", { sound: Schema.String, start: Moment.Moment }),
  Schema.TaggedStruct("SoundPastEnd", { sound: Schema.String, end: Moment.Moment }),
])
export type Problem = typeof Problem.Type

/**
 * The film laid out: when every shot and sound starts and ends, the tempo and the fades, at film
 * moments. Frames, the mix, captions and `corte timeline` read it.
 *
 * @category models
 */
export const Timing = Schema.Struct({
  /** The film's length: its picture's. Sound past it is cut. */
  end: Moment.Moment,
  shots: Schema.Array(Shot),
  sounds: Schema.Array(Placed),
  tempo: Schema.Array(TempoChange),
  fades: Schema.Array(Fade),
  problems: Schema.Array(Problem),
})
export type Timing = typeof Timing.Type

// ---------------------------------------------------------------------------
// The recording.
// ---------------------------------------------------------------------------

type Open<T extends { readonly end: Moment.Moment }> = Omit<T, "end"> & { end: Moment.Moment | undefined }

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
  readonly enter?: Transition
}

export type OpenSound = Open<Placed>

/** What has a name in a layout: the renderer and the mix find each by it, so one name is one thing. */
export type Named = "view" | "key" | "sound"

/** A value the timeline gave that a film can't have: the first is the layout's error. */
export interface Invalid {
  readonly what: "shot" | "transition" | "gain" | "fade" | "tempo"
  readonly detail: string
}

export interface Recorder {
  readonly shots: Array<OpenShot>
  readonly sounds: Array<OpenSound>
  readonly tempo: Array<TempoChange>
  /** What waits for a beat or bar line, woken when the tempo changes so it finds the line again. */
  readonly tempoWaiters: Set<() => void>
  readonly fades: Array<Fade>
  /** Views, Effect UI keys and sounds, by name. */
  readonly views: Map<string, Component.Any>
  readonly keys: Map<string, Component.SharedKey.Any>
  readonly soundsByName: Map<string, Sound.Sound<string>>
  /** What draws each shot, by its key, made where the view's and the key's types are known. */
  readonly drawers: Map<string, Drawer>
  /** Two different things given one name: the first, which fails the layout. */
  clash: { readonly kind: Named; readonly name: string } | undefined
  invalid: Invalid | undefined
  /** The film's own Scope: what the timeline starts outside every shot stops when the film ends. */
  readonly scope: Scope.Scope
}

export const makeRecorder = (scope: Scope.Scope): Recorder => ({
  shots: [],
  sounds: [],
  tempo: [],
  tempoWaiters: new Set(),
  fades: [],
  views: new Map(),
  keys: new Map(),
  soundsByName: new Map(),
  drawers: new Map(),
  clash: undefined,
  invalid: undefined,
  scope,
})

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
export const registerSound = (recorder: Recorder, sound: Sound.Sound<string>) =>
  remember(recorder, "sound", recorder.soundsByName, sound.name, sound)

/** Notes a value a film can't have; the layout fails with the first. */
export const invalid = (recorder: Recorder, what: Invalid["what"], detail: string) => {
  if (recorder.invalid === undefined) recorder.invalid = { what, detail }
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
