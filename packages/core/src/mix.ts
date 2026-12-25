import * as Span from "@corte/runtime/Span"
import * as Option from "effect/Option"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Easing from "./easing.ts"
import type * as Footage from "./footage.ts"
import { type Fade, type Level, resolve, resolveFade } from "./audio/level.ts"
import { Hz } from "@corte/audio/Analysis"
import * as Listening_ from "./audio/listening.ts"
import { type Filter, resolveFilter, sidechainKnobs } from "./audio/mix-filter.ts"
import { hzOf, isPlayed, listenableOf, stopGroup } from "./audio/playback.ts"
import { gainOf, type Group, type StripOptions, StripTypeId, stripTarget, type VoiceStrip } from "./audio/routing.ts"
import { now, type OpenChange, refuse, Timeline } from "./film/timeline.ts"
import {
  describeTarget,
  type InvalidValueError,
  type Listened,
  type Role,
  Target as TimelineTarget,
  type Sidechain as RecordedSidechain,
  targetKey,
} from "./film/timing.ts"
import type * as Moment from "./moment.ts"
import type * as Sound from "./sound.ts"

// The mix: where a sound, a clip or a line is placed in it, its gain and pan moving or not; the
// filters it goes through before it's mixed, as a channel strip's inserts, each knob a number or an
// envelope as a gain is; the groups what's placed may go through; and the changes the timeline makes
// to a strip, a group, a voice, a role or the master, lasting as long as an effect runs or a Scope is
// open, as a DAW's automation does. Chains of filters made for a voice, a radio or a hall, are in
// `Futz`.

export type { Group, PlacementOptions, Route, StripOptions, VoiceStrip } from "./audio/routing.ts"
export { Role } from "./film/timing.ts"
export type { Envelope, Fade, Level, Point } from "./audio/level.ts"
export type { Filter } from "./audio/mix-filter.ts"

// A filter's knobs are numbers or envelopes, `Level`, whose points may name the points of what it's
// placed on: the film checks each where it's played, and fails with a readable error naming it.

/**
 * Cuts what is below `frequency`, in hertz, from 20 to 20,000: thinner, as through a small speaker.
 *
 * @also low cut, hpf
 * @category filters
 */
export const highpass = <At extends string = never>(
  frequency: Level<At>,
): Extract<Filter<At>, { readonly _tag: "Highpass" }> => ({ _tag: "Highpass", frequency })

/**
 * Cuts what is above `frequency`, in hertz, from 20 to 20,000: duller, as through a wall. Moving, it
 * opens up or closes in: a frequency moves by octaves, so a sweep climbs evenly.
 *
 * ```ts
 * import { Easing, Mix, Sound } from "corte-video"
 * import { Foley } from "corte-video/kit"
 *
 * export const muffled = Sound.play(Foley.impact(), { filters: [Mix.lowpass(900)] })
 *
 * // Through a wall, then the door opens at its peak.
 * export const opened = Sound.play(Foley.whoosh({ length: "2 seconds" }), {
 *   filters: [Mix.lowpass([["start", 400], ["peak", 12_000, Easing.easeIn]])],
 * })
 * ```
 *
 * @also high cut, lpf
 * @category filters
 */
export const lowpass = <At extends string = never>(
  frequency: Level<At>,
): Extract<Filter<At>, { readonly _tag: "Lowpass" }> => ({ _tag: "Lowpass", frequency })

/**
 * Raises or lowers by `gain` decibels, from -24 to 24, a band around `frequency`, in hertz, `width`
 * octaves wide, from 0.1 to 4, one by default: a nasal honk at 1,000 Hz, a chest at 150.
 *
 * @also equalizer
 * @category filters
 */
export const eq = <At extends string = never>(options: {
  readonly frequency: Level<At>
  readonly gain: Level<At>
  readonly width?: Level<At> | undefined
}): Extract<Filter<At>, { readonly _tag: "Eq" }> => ({
  _tag: "Eq",
  frequency: options.frequency,
  gain: options.gain,
  width: options.width ?? 1,
})

/**
 * Raises or lowers by `gain` decibels, from -24 to 24, everything below `frequency`, in hertz: more
 * body at +6 dB under 200 Hz, a thin phone at -12.
 *
 * @also bass boost, bass cut
 * @category filters
 */
export const lowShelf = <At extends string = never>(options: {
  readonly frequency: Level<At>
  readonly gain: Level<At>
}): Extract<Filter<At>, { readonly _tag: "LowShelf" }> => ({
  _tag: "LowShelf",
  frequency: options.frequency,
  gain: options.gain,
})

/**
 * Raises or lowers by `gain` decibels, from -24 to 24, everything above `frequency`, in hertz: air at
 * +4 dB over 8,000 Hz, a blanket at -12 over 3,000.
 *
 * @also treble
 * @category filters
 */
export const highShelf = <At extends string = never>(options: {
  readonly frequency: Level<At>
  readonly gain: Level<At>
}): Extract<Filter<At>, { readonly _tag: "HighShelf" }> => ({
  _tag: "HighShelf",
  frequency: options.frequency,
  gain: options.gain,
})

/**
 * Breaks it up, `amount` from 0, clean, to 1, broken: a cheap speaker pushed too far.
 *
 * @also distortion, overdrive
 * @category filters
 */
export const drive = <At extends string = never>(
  amount: Level<At>,
): Extract<Filter<At>, { readonly _tag: "Drive" }> => ({ _tag: "Drive", amount })

/**
 * Keeps `bits` bits of each sample, from 1 to 16, and `sampleRate` samples a second, from 1,000 to 48,000,
 * 48,000 by default: the grain of a toy, a game console, a robot. Moving, its bits step from one whole
 * number to the next.
 *
 * @also bitcrusher, downsample
 * @category filters
 */
export const crush = <At extends string = never>(options: {
  readonly bits: Level<At>
  readonly sampleRate?: Level<At> | undefined
}): Extract<Filter<At>, { readonly _tag: "Crush" }> => ({
  _tag: "Crush",
  bits: options.bits,
  sampleRate: options.sampleRate ?? 48_000,
})

/**
 * A compressor on a mix strip triggered by another strip. Use with `Mix.insert` or
 * `Mix.insertScoped`. Its levels can move from the start of the insert.
 *
 * @also ducking
 * @category models
 */
export interface Sidechain {
  readonly _tag: "Sidechain"
  readonly amount?: never
  /** The role, group or voice to listen to in this cut. */
  readonly sidechain: Exclude<Target, "master">
  /** The level where compression begins, -100 to 0 dB. Default -22.5. */
  readonly threshold?: Level<"start"> | undefined
  /** The input change per dB of output above threshold, 1 to 100. Default 3. */
  readonly ratio?: Level<"start"> | undefined
  /** Width of the soft knee in dB, 0 to 100. Default 9. */
  readonly knee?: Level<"start"> | undefined
  /** How fast the level drops, a positive duration. Default 8 milliseconds. */
  readonly attack?: Moment.Span | undefined
  /** How fast it returns, a positive duration. Default 150 milliseconds. */
  readonly release?: Moment.Span | undefined
}

/**
 * Even out a sound with an amount from 0 to 1, or turn a mix strip down in response to another
 * strip with `sidechain`. The detector hears its source after ordinary filters, gain and pan,
 * bypassing sidechains in this cut. Both channels follow the same RMS detector. It adds no sound or makeup gain. A silent source leaves the
 * target alone. Insert it around the time to process, including the release you want to hear.
 *
 * ```ts
 * import { Mix } from "corte-video"
 *
 * const Kick = Mix.group("Kick", { role: "music" })
 * const Bass = Mix.group("Bass", { role: "music" })
 * export const pump = Mix.insert(Bass, Mix.compress({ sidechain: Kick, ratio: 5, release: "250 millis" }))
 * export const narration = Mix.insert("music", Mix.compress({ sidechain: "dialogue" }))
 * ```
 *
 * @also compressor
 * @category filters
 */
export function compress(options: Omit<Sidechain, "_tag">): Sidechain
export function compress<At extends string = never>(
  amount: Level<At>,
): Extract<Filter<At>, { readonly _tag: "Compress" }>
export function compress<At extends string = never>(
  input: Level<At> | Omit<Sidechain, "_tag">,
): Sidechain | Extract<Filter<At>, { readonly _tag: "Compress" }> {
  return typeof input === "object" && "sidechain" in input
    ? { ...input, _tag: "Sidechain" }
    : { _tag: "Compress", amount: input }
}

/**
 * Silences it while it's quieter than `threshold` decibels, from -80 to 0, opening at once when it's
 * louder and closing over `release`, from 5 milliseconds to 2 seconds, a tenth of a second by default:
 * the room's hiss between a voice's words, the tail of a drum.
 *
 * @category filters
 */
export const gate = <At extends string = never>(options: {
  readonly threshold: Level<At>
  readonly release?: Moment.Span | undefined
}): Extract<Filter<At>, { readonly _tag: "Gate" }> => ({
  _tag: "Gate",
  threshold: options.threshold,
  release: options.release ?? "100 millis",
})

/**
 * Holds its peaks, between samples too, under `ceiling` decibels, from -24 to 0, turning it down just
 * before they come and back up after: a hit that mustn't jump out. The film's whole mix is held under
 * -1.5 dB either way.
 *
 * @also limiter, brickwall, prevent clipping
 * @category filters
 */
export const limit = <At extends string = never>(
  ceiling: Level<At>,
): Extract<Filter<At>, { readonly _tag: "Limit" }> => ({ _tag: "Limit", ceiling })

/**
 * Brings it, measured whole as ITU-R BS.1770 measures a programme, to `lufs`, from -60 to 0: a sound
 * from a library as loud as the rest, whatever it was recorded at. It's measured where it is in the
 * chain, so filters before it count, and turned up or down by one gain; silence stays silent.
 *
 * ```ts
 * import { Assets, Mix, Sound } from "corte-video"
 *
 * const Rain = Assets.sound("Rain", new URL("./rain.wav", import.meta.url), { role: "ambience" })
 *
 * export const steady = Sound.loop(Rain, { filters: [Mix.loudness(-30)] })
 * ```
 *
 * @also normalize, lufs target, level match
 * @category filters
 */
export const loudness = (lufs: number): Extract<Filter, { readonly _tag: "Loudness" }> => ({ _tag: "Loudness", lufs })

/**
 * Doubles it with copies a little late, their lateness swaying `frequency` times a second, from 0.05
 * to 10, 0.8 by default, by up to `depth`, from 0 to 1, as a choir's voices drift: shimmer on a pad,
 * a dreamy voice. One copy goes left and one right, so one channel comes out as two. `wet`, from 0,
 * dry, to 1, all copies, 0.5 by default, is how much of what's heard is the copies, at equal power,
 * as a reverb's is.
 *
 * @category filters
 */
export const chorus = <At extends string = never>(options: {
  readonly depth: Level<At>
  readonly frequency?: Level<At> | undefined
  readonly wet?: Level<At> | undefined
}): Extract<Filter<At>, { readonly _tag: "Chorus" }> => ({
  _tag: "Chorus",
  depth: options.depth,
  frequency: options.frequency ?? 0.8,
  wet: options.wet ?? 0.5,
})

/**
 * Sweeps notches up and down through it `frequency` times a second, from 0.05 to 10, 0.5 by default, over
 * as many octaves as `depth`, from 0 to 1, takes: a jet passing, a seventies guitar.
 *
 * @category filters
 */
export const phaser = <At extends string = never>(options: {
  readonly depth: Level<At>
  readonly frequency?: Level<At> | undefined
}): Extract<Filter<At>, { readonly _tag: "Phaser" }> => ({
  _tag: "Phaser",
  depth: options.depth,
  frequency: options.frequency ?? 0.5,
})

/**
 * Narrows or widens two channels, `amount` from 0, one channel in both ears, through 1, as it is, to
 * 2, twice as wide. One channel has no width to change: a chorus or a reverb gives it some.
 *
 * @also stereo widener, stereo image
 * @category filters
 */
export const width = <At extends string = never>(
  amount: Level<At>,
): Extract<Filter<At>, { readonly _tag: "Width" }> => ({ _tag: "Width", amount })

/**
 * Repeats it `delay` later, from 10 milliseconds to 2 seconds, each repeat `decay` as loud as the
 * one before, from 0 to 1, the first too: a canyon, a slapback. `spread`, from 0 to 1, none by
 * default, throws the repeats left and right in turn, the first to the left, so one channel comes out
 * as two. A room rings with `reverb` instead.
 *
 * @category filters
 */
export const echo = <At extends string = never>(options: {
  readonly delay: Moment.Span
  readonly decay: Level<At>
  readonly spread?: Level<At> | undefined
}): Extract<Filter<At>, { readonly _tag: "Echo" }> => ({
  _tag: "Echo",
  delay: options.delay,
  decay: options.decay,
  spread: options.spread ?? 0,
})

/**
 * Rings in a space whose sound dies away over `tail`, from 100 milliseconds, a small room, to 10
 * seconds, a cathedral, `wet` from 0, dry, to 1, all space, 0.5 by default. Its tail rings on past
 * the sound's end.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Mix, Speech } from "corte-video"
 *
 * class Priest extends Speech.Voice<Priest>()("film/Priest") {}
 *
 * export const sermon = Effect.asVoid(Priest.say("Let us pray.", { filters: [Mix.reverb({ tail: "4 seconds" })] }))
 *
 * // Further into the cave as the line goes on.
 * export const deeper = Effect.asVoid(
 *   Priest.say("Is anyone there?", { filters: [Mix.reverb({ tail: "3 seconds", wet: [["start", 0.1], ["end", 0.8]] })] }),
 * )
 * ```
 *
 * @category filters
 */
export const reverb = <At extends string = never>(options: {
  readonly tail: Moment.Span
  readonly wet?: Level<At> | undefined
}): Extract<Filter<At>, { readonly _tag: "Reverb" }> => ({
  _tag: "Reverb",
  tail: options.tail,
  wet: options.wet ?? 0.5,
})

/**
 * Moves it `semitones` up or down, from -12 to 12, at its own speed: a monster at -7, a chipmunk at
 * 9. Moving, it slides, as a tape slowing down: `[["start", 0], ["end", -12]]`.
 *
 * @also transpose, detune
 * @category filters
 */
export const pitch = <At extends string = never>(
  semitones: Level<At>,
): Extract<Filter<At>, { readonly _tag: "Pitch" }> => ({ _tag: "Pitch", semitones })

/**
 * Swells and dips its loudness `frequency` times a second, from 0.1 to 20, `depth` from 0, steady, to 1,
 * to silence: a wobbling signal, a ghost.
 *
 * @also amplitude modulation
 * @category filters
 */
export const tremolo = <At extends string = never>(options: {
  readonly frequency: Level<At>
  readonly depth: Level<At>
}): Extract<Filter<At>, { readonly _tag: "Tremolo" }> => ({
  _tag: "Tremolo",
  frequency: options.frequency,
  depth: options.depth,
})

/**
 * Makes a group: a strip that what goes `through` it is summed on, then through its `filters`, `gain`
 * and `pan`, and out as its `role`, whatever its own: one church's reverb on the choir and the organ,
 * so they sound in one room. A sound, a clip, a voice or a line goes through it with `through`, and
 * the changes act on it as on a role: `Mix.fade(Church, { to: 0.5 })`. Its own gain, pan and filters
 * are numbers, which changes move from; one it can't keep fails what goes through it with
 * `Film.InvalidValueError`. The film finds it by `name`: two groups of one name fail the layout with
 * `Film.DuplicateNameError`, so make each once, as a value.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Mix, Sound, Video } from "corte-video"
 * import { Foley } from "corte-video/kit"
 *
 * const Black = Video.view({ name: "Black", view: (h) => h.group() })
 *
 * // One hall for both: the bell and the steps ring in the same room.
 * const Hall = Mix.group("Hall", { role: "effects", filters: [Mix.reverb({ tail: "2.5 seconds", wet: 0.4 })] })
 *
 * export const nave = Film.shot(
 *   Black,
 *   Effect.gen(function* () {
 *     yield* Sound.play(Foley.chime(), { through: Hall })
 *     yield* Effect.sleep("1 second")
 *     yield* Sound.play(Foley.clack(), { through: Hall, gain: 0.5 })
 *     yield* Effect.sleep("3 seconds")
 *   }),
 * )
 * ```
 *
 * @also bus, submix
 * @category constructors
 */
export const group = <const R extends Role>(name: string, options: { readonly role: R } & StripOptions): Group<R> => ({
  [StripTypeId]: "group",
  name,
  role: options.role,
  gain: options.gain ?? 1,
  pan: options.pan ?? 0,
  filters: options.filters ?? [],
})

/**
 * Stops what's playing through `group` now in this cut, including loops, fade-outs and echoes
 * up to the group's output. A line ends here with the usual caption linger. A video's audio stops and its
 * `ended` wakes, leaving its picture placement alone. The role and master keep their own tails.
 *
 * Already placed sounds that start later still play, as does a new play after the stop at the
 * very same moment. The group's gain, pan and inserts keep their scopes. A score that keeps
 * scheduling notes can play again, so interrupt it too when ending a section.
 *
 * @category playing
 */
export const stop: (group: Group) => Effect.Effect<void, InvalidValueError, Timeline> = Effect.fn("Mix.stop")(
  function* (group: unknown) {
    if (!isStrip(group) || group[StripTypeId] !== "group") {
      return yield* refuse("group", "Mix.stop takes a group made with Mix.group")
    }
    yield* stripTarget(group)
    stopGroup(yield* Timeline, group.name, yield* now)
  },
)

/**
 * A role such as `"music"`, the `"master"` output, a group or a voice's class. Each can be
 * changed or listened to. Master changes apply before limiting and `Mix.listen("master")`
 * hears the result after limiting. Inside `Film.nest`, each belongs to the nest's own mix.
 *
 * @category models
 */
export type Target = Role | "master" | Group | VoiceStrip

const isRecordedTarget = Schema.is(TimelineTarget)

const isStrip = (value: unknown): value is Group | VoiceStrip =>
  Predicate.hasProperty(value, StripTypeId) && (value[StripTypeId] === "group" || value[StripTypeId] === "voice")

/** Resolve the same targets for changes and listening, checking each strip in this cut. */
const targetOf = (
  target: unknown,
  what: "fade" | "pan" | "filter" | "listening",
): Effect.Effect<TimelineTarget, InvalidValueError, Timeline> => {
  if (typeof target === "string" && isRecordedTarget(target)) return Effect.succeed(target)
  if (isStrip(target)) return stripTarget(target)
  const choices = '"master", a role, a group or a voice class'
  return refuse(
    what,
    what === "listening"
      ? `Mix.listen hears ${choices}, or what Sound.play, Sound.loop or Footage.play returned: ${described(target)} isn't one`
      : `A mix change acts on ${choices}: ${described(target)} isn't one`,
  )
}

/**
 * What a fade or a pan sets, `to`, and how it gets there and back: `over` a length of time, eased by
 * `easing`, from what's heard where it starts; and back to what's in force when it ends over
 * `release`, a length of time, or `{ over, easing }` to ease it too. At once without them.
 *
 * @category models
 */
export interface ChangeOptions {
  readonly to: number
  readonly over?: Moment.Span | undefined
  readonly easing?: Easing.Easing | undefined
  readonly release?: Fade | undefined
}

/**
 * A change lasting until the Scope it was made in closes, or until its `stop`: where it started, and
 * how to end it sooner. Stopped again, or once over, nothing changes.
 *
 * @category models
 */
export interface Lasting {
  readonly start: Moment.Moment
  readonly stop: Effect.Effect<void, never, Timeline>
}

/** What yielding a change that wraps an effect says, in a type error and if it's run anyway. */
type Wraps =
  'Mix.fade, Mix.pan and Mix.insert wrap the effect they last for: pipe it into them, as Narrator.say("…").pipe(Mix.fade("music", { to: 0.3 })); or yield* their Scoped form, Mix.fadeScoped, which lasts until its Scope closes or you yield its stop'

const wraps: Wraps =
  'Mix.fade, Mix.pan and Mix.insert wrap the effect they last for: pipe it into them, as Narrator.say("…").pipe(Mix.fade("music", { to: 0.3 })); or yield* their Scoped form, Mix.fadeScoped, which lasts until its Scope closes or you yield its stop'

/**
 * A change that lasts while the effect it's given runs, as `Effect.updateService`'s does: pipe the
 * effect into it. What it sets is a value, not a function of what's in force, as a fader's
 * automation writes one. It isn't an effect itself, and yielding it says so.
 *
 * @category models
 */
export interface During {
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E | InvalidValueError, R | Timeline>
  [Symbol.iterator](): Iterator<Wraps, never>
}

/**
 * A change in its two forms, as `Function.dual` makes a function: given `target` and what it's
 * `given`, a `During` to pipe an effect into; given the effect first, made around it.
 *
 * @category models
 */
export interface Changing<Given> {
  (target: Target, given: Given): During
  <A, E, R>(
    self: Effect.Effect<A, E, R>,
    target: Target,
    given: Given,
  ): Effect.Effect<A, E | InvalidValueError, R | Timeline>
}

/** A change's ramps, checked: lengths of time from 0 up, and an easing by its name. */
const rampsOf = Effect.fnUntraced(function* (
  kind: "fade" | "pan",
  what: string,
  { over, easing, release }: ChangeOptions,
) {
  const to = resolveFade({ over: over ?? Duration.zero, easing }, what)
  if (typeof to === "string") return yield* refuse(kind, to)
  const back = resolveFade(release ?? Duration.zero, `${what} released`)
  if (typeof back === "string") return yield* refuse(kind, back)
  return { over: to.over, ...(to.easing === undefined ? {} : { easing: to.easing }), release: back }
})

/** Records a change from now, open until it's stopped: the stop ends it where it's yielded, once. */
const begin = Effect.fnUntraced(function* (made: (start: Moment.Moment) => OpenChange) {
  const recorder = yield* Timeline
  const start = yield* now
  const change = made(start)
  recorder.changes.push(change)
  const stop = Effect.map(now, (stopped) => {
    if (change.end === undefined) change.end = stopped
  })
  const lasting: Lasting = { start, stop }
  return lasting
})

/** A change, made until the Scope closes or it's stopped. */
const scoped = (made: Effect.Effect<Lasting, InvalidValueError, Timeline>) =>
  Effect.gen(function* () {
    const recorder = yield* Timeline
    const lasting = yield* made
    yield* Effect.addFinalizer(() => lasting.stop.pipe(Effect.provideService(Timeline, recorder)))
    return lasting
  })

/** A change wrapped around an effect: made as it starts, ended as it ends, however it ends. */
const around = <A, E, R>(self: Effect.Effect<A, E, R>, made: Effect.Effect<Lasting, InvalidValueError, Timeline>) =>
  Effect.acquireUseRelease(
    made,
    () => self,
    (lasting) => lasting.stop,
  )

/** A change that waits for the effect it wraps: a function of it, which yielding refuses. */
const during = (made: Effect.Effect<Lasting, InvalidValueError, Timeline>): During =>
  Object.assign(<A, E, R>(self: Effect.Effect<A, E, R>) => around(self, made), {
    [Symbol.iterator](): Iterator<Wraps, never> {
      throw new Error(wraps)
    },
  })

/** A change in both its forms, from how it's made. */
const changing = <Given>(
  made: (target: Target, given: Given) => Effect.Effect<Lasting, InvalidValueError, Timeline>,
) => {
  function change(target: Target, given: Given): During
  function change<A, E, R>(
    self: Effect.Effect<A, E, R>,
    target: Target,
    given: Given,
  ): Effect.Effect<A, E | InvalidValueError, R | Timeline>
  function change(
    ...args: [Target, Given] | [Effect.Effect<unknown, unknown, unknown>, Target, Given]
  ): During | Effect.Effect<unknown, unknown, unknown> {
    return args.length === 3 ? around(args[0], made(args[1], args[2])) : during(made(args[0], args[1]))
  }
  const changes: Changing<Given> = change
  return changes
}

const fadeOf = (given: Target, options: ChangeOptions) =>
  Effect.gen(function* () {
    const target = yield* targetOf(given, "fade")
    const what = `A fade of ${describeTarget(target)}`
    const to = yield* gainOf(options.to, `${what} to ${options.to}: a gain is a number from 0 up`)
    const ramps = yield* rampsOf("fade", what, options)
    return yield* begin((start) => ({ _tag: "Fade", target, start, end: undefined, to, ...ramps }))
  })

const panOf = (given: Target, options: ChangeOptions) =>
  Effect.gen(function* () {
    const target = yield* targetOf(given, "pan")
    const what = `A pan of ${describeTarget(target)}`
    if (!(Number.isFinite(options.to) && options.to >= -1 && options.to <= 1)) {
      return yield* refuse("pan", `${what} to ${options.to}: a pan is from -1, left, to 1, right`)
    }
    const ramps = yield* rampsOf("pan", what, options)
    return yield* begin((start) => ({ _tag: "Pan", target, start, end: undefined, to: options.to, ...ramps }))
  })

type InsertFilter = Filter<"start"> | Sidechain
type InsertInput = InsertFilter | ReadonlyArray<InsertFilter>

const responseTime = (time: Moment.Span, field: string) => {
  const parsed = Span.parse(time)
  return Option.isSome(parsed) && Duration.isFinite(parsed.value) && Duration.isPositive(parsed.value)
    ? Effect.succeed(parsed.value)
    : refuse("filter", `A sidechain's ${field} must be a positive duration, such as "10 millis"`)
}

const insertOf = (given: Target, filters: InsertInput) =>
  Effect.gen(function* () {
    const target = yield* targetOf(given, "filter")
    const list: ReadonlyArray<InsertFilter> = "_tag" in filters ? [filters] : filters
    const named = new Map([["start", Duration.zero]])
    const who = describeTarget(target)
    const resolved = yield* Effect.forEach(list, (filter) =>
      Effect.gen(function* () {
        if (filter._tag !== "Sidechain") {
          const done = resolveFilter(filter, who, named)
          if (typeof done === "string") return yield* refuse("filter", done)
          return done
        }
        const sidechain = yield* targetOf(filter.sidechain, "filter")
        if (sidechain === "master") return yield* refuse("filter", "A sidechain listens to a role, group or voice")
        const level = (field: keyof typeof sidechainKnobs, fallback: number) => {
          const value = resolve(
            filter[field] ?? fallback,
            sidechainKnobs[field].range,
            `Sidechain on ${who}, ${field}`,
            named,
          )
          return typeof value === "string" ? refuse("filter", value) : Effect.succeed(value)
        }
        return {
          _tag: "Sidechain",
          sidechain,
          threshold: yield* level("threshold", -22.5),
          ratio: yield* level("ratio", 3),
          knee: yield* level("knee", 9),
          attack: yield* responseTime(filter.attack ?? "8 millis", "attack"),
          release: yield* responseTime(filter.release ?? "150 millis", "release"),
        } satisfies RecordedSidechain
      }),
    )
    return yield* begin((start) => ({ _tag: "Insert", target, start, end: undefined, filters: resolved }))
  })

/**
 * Sets the gain of `target` to `to`, from 0 up, while the effect piped into it runs, as a fader's
 * automation does: the effects down under a line. It gets there `over` a length of time, eased by
 * `easing`, from what's heard as it starts, and back to what's in force when it ends over `release`;
 * at once without them. The latest change still lasting wins, so a fade inside a shot's fade is
 * heard while it lasts, then the shot's again; one that ends as another starts hands over to it.
 *
 * It turns the sum of what goes out as `target`, after each sound's filters and after the filters
 * `Mix.insert` puts on it, and moves in decibels, so a fade sounds even. Everything on the target
 * hears it, whichever fiber plays it. A gain below 0, or a length that isn't one, fails it with
 * `Film.InvalidValueError`; one that changes nothing, around an effect that takes no time or to the
 * gain in force, is a problem `corte timeline` warns of. Its form `fadeScoped` lasts until its Scope
 * closes instead.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Mix, Speech, Video } from "corte-video"
 *
 * class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
 * const Title = Video.view({ name: "Title", view: (h) => h.group() })
 *
 * export const dip = Film.shot(
 *   Title,
 *   Narrator.say("A ball, on the beat.").pipe(
 *     Mix.fade("effects", { to: 0.4, over: "0.2 seconds", release: "0.3 seconds" }),
 *   ),
 * )
 * ```
 *
 * @also volume automation
 * @category changes
 */
export const fade: Changing<ChangeOptions> = changing(fadeOf)

/**
 * Sets the gain of `target` to `to` from now until the Scope it's made in closes, or until its
 * `stop`, as `fade` sets it while an effect runs: the music out for the rest of a shot. A change made
 * in a shot ends at its cut; one meant to end in a later shot is made in a Scope that shot closes.
 *
 * ```ts
 * import { Effect, Exit, Scope } from "effect"
 * import { Film, Mix, Video } from "corte-video"
 *
 * const Black = Video.view({ name: "Black", view: (h) => h.group() })
 *
 * // The music drops out halfway through the first shot, and comes back a second into the second.
 * export const dropOut = Effect.gen(function* () {
 *   const silence = yield* Scope.fork(yield* Effect.scope)
 *   yield* Film.shot(
 *     Black,
 *     Effect.gen(function* () {
 *       yield* Effect.sleep("2 seconds")
 *       yield* Mix.fadeScoped("music", { to: 0, over: "1 second", release: "2 seconds" }).pipe(Scope.provide(silence))
 *       yield* Effect.sleep("2 seconds")
 *     }),
 *   )
 *   yield* Film.shot(
 *     Black,
 *     Effect.gen(function* () {
 *       yield* Effect.sleep("1 second")
 *       yield* Scope.close(silence, Exit.void)
 *       yield* Effect.sleep("2 seconds")
 *     }),
 *   )
 * })
 * ```
 *
 * @category changes
 */
export const fadeScoped = (
  target: Target,
  options: ChangeOptions,
): Effect.Effect<Lasting, InvalidValueError, Timeline | Scope.Scope> => scoped(fadeOf(target, options))

/**
 * Sets `target` left to right, `to` from -1, left, to 1, right, while the effect piped into it runs,
 * as `fade` sets its gain: the music to one side while a door opens on the other. Two channels go by
 * the W3C's stereo pan, as a placement's pan does.
 *
 * @also stereo position
 * @category changes
 */
export const pan: Changing<ChangeOptions> = changing(panOf)

/**
 * Sets `target` left to right from now until the Scope it's made in closes, or until its `stop`, as
 * `pan` does while an effect runs.
 *
 * @category changes
 */
export const panScoped = (
  target: Target,
  options: ChangeOptions,
): Effect.Effect<Lasting, InvalidValueError, Timeline | Scope.Scope> => scoped(panOf(target, options))

/**
 * Puts a filter or a chain of them on `target` while the effect piped into it runs: the whole music
 * through a wall while a door is shut. What goes out as `target` then goes through them, after the
 * filters inserted before them, and rings on past their end, as a reverb's tail does; their knobs'
 * points count from where they start, at a length of time or at `"start"`. Inserts don't replace
 * each other: each comes off when it ends. A filter no mix keeps fails it with
 * `Film.InvalidValueError`.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Easing, Film, Mix, Video } from "corte-video"
 *
 * const Black = Video.view({ name: "Black", view: (h) => h.group() })
 *
 * // The music opens up from a muffle over eight seconds.
 * export const sweep = Film.shot(
 *   Black,
 *   Effect.sleep("8 seconds").pipe(Mix.insert("music", Mix.lowpass([["start", 300], ["8 seconds", 16_000, Easing.easeIn]]))),
 * )
 * ```
 *
 * @also fx chain
 * @category changes
 */
export const insert: Changing<InsertInput> = changing(insertOf)

/**
 * Puts a filter or a chain on `target` from now until the Scope it's made in closes, or until its
 * `stop`, as `insert` does while an effect runs: the master a little warmer for the whole film.
 *
 * @category changes
 */
export const insertScoped = (
  target: Target,
  filters: InsertInput,
): Effect.Effect<Lasting, InvalidValueError, Timeline | Scope.Scope> => scoped(insertOf(target, filters))

/**
 * A range of frequencies, in hertz, from 20 to 20,000, `from` below `to`: what `Mix.listen` and a
 * sound's `onsets` hear of a sound, as a kick is `{ from: 30, to: 150 }`.
 *
 * @category listening
 */
export const Band = Hz
export type Band = Hz

/**
 * What the film listens to, as `Mix.listen` gave it, for a view to read with `Cut.level`,
 * `Cut.spectrum`, `Cut.waveform` and `Cut.onset`: a Schema, for the props of the view that reads it,
 * as a `Footage.Clip` is. Its text says what it hears, as `corte listen` lists it.
 *
 * @category listening
 */
export const Listening = Listening_.Listening
export type Listening = typeof Listening.Type

/**
 * Any target a mix change acts on, or a single placement returned by `Sound.play`,
 * `Sound.loop` or `Footage.play`.
 *
 * @category listening
 */
export type Listenable = Target | Sound.Playing | Sound.Looping | Footage.Playing

// A value as a refusal names it: a string as it's written, an object by its fields.
const described = (value: unknown) =>
  typeof value === "string"
    ? `"${value}"`
    : Predicate.isObject(value)
      ? `an object with ${Object.keys(value).join(", ") || "no fields"}, which no play returned`
      : String(value)

// What a listening hears, and the text its id is.
const listenedOf = Effect.fnUntraced(function* (of: unknown, recorder: Timeline["Service"]) {
  const played = isPlayed(of) ? listenableOf(of) : undefined
  if (played === undefined) {
    const target = yield* targetOf(of, "listening")
    return { of: target, says: targetKey(target) }
  }
  if (played.recorder !== recorder) {
    return yield* refuse(
      "listening",
      "Mix.listen heard a sound played in another cut: listen to it in the film or the nest that played it",
    )
  }
  switch (played._tag) {
    case "Silent":
      return yield* refuse("listening", `"${played.name}" has no sound to listen to`)
    case "Nest": {
      const { nest: name } = played.placement
      const placement = recorder.placements.indexOf(played.placement)
      return { of: { _tag: "Nest" as const, name, placement }, says: `${name} #${placement}` }
    }
    case "Sound": {
      const index = recorder.sounds.indexOf(played.record)
      return { of: { _tag: "Sound" as const, index }, says: `${played.record.sound} #${index}` }
    }
  }
})

/**
 * Listens to what the film plays, for a view to read with `Cut.level`, `Cut.spectrum`,
 * `Cut.waveform` and `Cut.onset`: return what it gives in the shot's props, as a `Footage.Clip` is.
 *
 * - `"master"` hears the whole mix, sample for sample as the soundtrack has it: the master's changes
 *   made, the sum held under its ceiling, before a render's
 *   `loudness` turns it.
 * - A group hears everything routed through it. A role like `"music"` hears all its groups
 *   and ungrouped sounds. A voice class hears its lines.
 * - A placement returned by `Sound.play`, `Sound.loop` or `Footage.play` hears just that sound
 *   or clip. Listen to a nest's groups and voices inside the nest. The parent can hear the
 *   placed clip, each role or the master.
 * - Each selection other than the master plays as if alone, through its own gain, fades,
 *   filters and pan, its voice and group processing and its role's changes, before master processing. A sidechain
 *   still hears its source from the full cut without adding that source to the selection.
 * - `hz` hears only those frequencies, four poles at each edge: a kick is `{ from: 30, to: 150 }`.
 *
 * The film analyses what it listens to once, when it's prepared, and only that: a film that listens
 * to nothing pays nothing. Inside `Film.nest` it hears the nest's own sound, in the nest's time, and
 * the nest's views read it from the nest's cut, its text led by the nest's name (`intro: music`): what
 * the film listens to reads nothing in the nest's cut, nor the nest's in the film's. A clip with no sound, a value no play returned, one a
 * nest played heard from outside it, or a range that isn't one fails with `Film.InvalidValueError`.
 *
 * ```ts
 * import { Effect, Option, Schema } from "effect"
 * import { Assets, Cut, Film, Mix, Sound, Video } from "corte-video"
 *
 * const Track = Assets.sound("Track", new URL("./track.mp3", import.meta.url), { role: "music" })
 *
 * // A ring that swells with the track's lows.
 * export const Ring = Video.view({
 *   name: "Ring",
 *   props: Schema.Struct({ bass: Mix.Listening }),
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h) => {
 *     const { bass } = h.props
 *     // 0 where the lows are quiet, 1 where they're loud, however loud the track is in the mix.
 *     const swell = Option.getOrElse(Cut.level(h.reads.cut, bass, h.reads.time.at, { relative: true }), () => 0)
 *     const r = 160 + 120 * swell
 *     return h.ellipse.geometry({ width: 2 * r, height: 2 * r, align: "center" }).style({ fill: "#FFFFFF" })
 *   },
 * })
 *
 * export const timeline = Effect.gen(function* () {
 *   const track = yield* Sound.play(Track)
 *   const bass = yield* Mix.listen(track, { hz: { from: 30, to: 150 } })
 *   yield* Film.shot(Ring, Effect.as(Film.until(track.end), { bass }))
 * })
 * ```
 *
 * @also audio reactive, audio amplitude
 * @category listening
 */
export const listen: (
  of: Listenable,
  options?: { readonly hz?: Band | undefined },
) => Effect.Effect<Listening, InvalidValueError, Timeline> = Effect.fnUntraced(function* (
  of: unknown,
  options: { readonly hz?: Band | undefined } = {},
) {
  const recorder = yield* Timeline
  const heard = yield* listenedOf(of, recorder)
  const hz = options.hz === undefined ? undefined : yield* hzOf("listening", options.hz)
  // The same thing over the same range is one listening; another that reads alike gets its own id.
  const what = JSON.stringify({ of: heard.of, hz })
  for (const known of recorder.listenings.values()) {
    if (JSON.stringify({ of: known.of, hz: known.hz }) === what) return known.id
  }
  const ranged = hz === undefined ? heard.says : `${heard.says} ${hz.from}–${hz.to} Hz`
  // A nest's listenings carry its name, one in the film, so a cut never reads another's as its own.
  const says = recorder.nest === undefined ? ranged : `${recorder.nest}: ${ranged}`
  let id = says
  for (let other = 2; recorder.listenings.has(id); other++) id = `${says} (${other})`
  const listened: Listened = { id: Listening.make(id), of: heard.of, ...(hz === undefined ? {} : { hz }) }
  recorder.listenings.set(id, listened)
  return listened.id
})
