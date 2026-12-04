import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as MutableHashMap from "effect/MutableHashMap"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Types from "effect/Types"
import type * as Audio from "./audio.ts"
import * as Timeline from "./internal/timeline.ts"
import * as Synth from "./internal/synth.ts"
import { mono16, pcm16 } from "./internal/wav.ts"
import * as Moment from "./moment.ts"
import * as Assets from "./render/assets.ts"

// Sounds as values: synthesized in TypeScript, with no files to find or license, or samples in
// hand, as a score computed whole. A film's timeline plays them; a `Sequence` places them by frame
// with `Sound.clip` until it goes.

/**
 * A sound's value at each age in seconds, with seeded noise from -1 to 1 to hand.
 *
 * @category models
 */
export type Play = (age: number, noise: () => number) => number

const TypeId = "~corte/Sound"

/**
 * Where a sound's samples come from: its value at each age, made at 48 kHz, or samples in hand, a
 * channel each, at their own rate.
 *
 * @category models
 */
export type Source =
  | { readonly _tag: "Synth"; readonly render: Play; readonly seed: number }
  | { readonly _tag: "Samples"; readonly sampleRate: number; readonly channels: Channels }

/**
 * Samples in hand: one channel, or a left and a right.
 *
 * @category models
 */
export type Channels = readonly [Float32Array] | readonly [left: Float32Array, right: Float32Array]

/**
 * A sound a film plays: its length, its role in the mix, points by name inside it that a placement
 * lines up, as a whoosh's `peak` or a door's `slam`, and where its samples come from.
 *
 * `Point` is the points it names. A sound that names more is one that names fewer, so `Sound.Sound`
 * alone, which names none, is any sound, and playing one lines up its `start` or its `end`.
 *
 * @category models
 */
export interface Sound<in Point extends string = never> {
  readonly [TypeId]: { readonly _Point: Types.Contravariant<Point> }
  readonly name: string
  readonly length: Duration.Duration
  readonly role: Timeline.Role
  readonly points: ReadonlyMap<string, Duration.Duration>
  readonly source: Source
}

/**
 * Whether a value is a `Sound`.
 *
 * @category guards
 */
export const isSound = (u: unknown): u is Sound => Predicate.hasProperty(u, TypeId)

/**
 * A point of a sound: one it names, or its `start` or `end`, which every sound has.
 *
 * @category type-level
 */
export type Point<P extends string> = P | "start" | "end"

/** Points by name, from a sound's start: never `start` or `end`, which every sound has. */
type Points = Readonly<Record<string, Duration.Input>> & { readonly start?: never; readonly end?: never }

/** The points a sound made with `points` names. */
type Named<P> = Extract<keyof P, string>

/**
 * What a synthesized sound is made of: its length, its role, the points it names, and its value at
 * each age.
 *
 * @category models
 */
export interface SynthOptions<P extends Points> {
  readonly length: Duration.Input
  /** Its place in the mix: effects by default. */
  readonly role?: Timeline.Role | undefined
  readonly points?: P | undefined
  readonly render: Play
  /** The seed of its noise: one by default. */
  readonly seed?: number | undefined
}

/** What's wrong with a sound made from args it can't take, said when it's played. */
const unplayable = new WeakMap<Sound, string>()

const makeSound = <P extends string>(
  name: string,
  length: Duration.Duration,
  options: { readonly role?: Timeline.Role | undefined; readonly points?: Points | undefined },
  source: Source,
): Sound<P> => ({
  [TypeId]: { _Point: identity },
  name,
  length,
  role: options.role ?? "effects",
  points: new Map(Object.entries(options.points ?? {}).map(([point, at]) => [point, Duration.fromInputUnsafe(at)])),
  source,
})

/**
 * A sound made in TypeScript, from its value at each age in seconds. Effects unless `role` says.
 * `start` and `end` are every sound's own points, so `points` can't name them.
 *
 * ```ts
 * import { Sound } from "corte"
 *
 * // A low thump whose hit, 20 ms in, is what a placement lines up.
 * export const thud = Sound.synth("thud", {
 *   length: "0.4 seconds",
 *   points: { hit: "20 millis" },
 *   render: (age) => Math.sin(2 * Math.PI * 60 * age) * Math.exp(-age * 12),
 * })
 * ```
 *
 * A film finds each sound by its name: make each once, as a value, and play it as often as it's
 * heard. Sounds that differ by a value, a tick at each pitch, are `Sound.make`'s, which gives the
 * same args the same sound.
 *
 * @category constructors
 */
export const synth = <const P extends Points = Record<never, never>>(
  name: string,
  options: SynthOptions<P>,
): Sound<Named<P>> =>
  makeSound(name, Duration.fromInputUnsafe(options.length), options, {
    _tag: "Synth",
    render: options.render,
    seed: options.seed ?? 1,
  })

/**
 * Sounds of one kind that differ by their args, as `Mount.make` makes mounts: a Schema of the args,
 * and the sound for each. The same args, equal as Effect compares them, give the same sound, named
 * by its kind and its args encoded: `tick (hertz: 880)`. Make the kind once, as a value, and call
 * it where a sound is played.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Sound } from "corte"
 *
 * const tick = Sound.make("tick", { args: { hertz: Schema.Finite } }, ({ hertz }) => ({
 *   length: "0.1 seconds",
 *   render: (age) => Math.sin(2 * Math.PI * hertz * age) * Math.exp(-age * 40),
 * }))
 *
 * // Two ticks at 880 Hz are one sound, played twice.
 * export const ticks = Effect.gen(function* () {
 *   yield* Sound.play(tick({ hertz: 880 }))
 *   yield* Effect.sleep("0.5 seconds")
 *   yield* Sound.play(tick({ hertz: 880 }))
 *   yield* Sound.play(tick({ hertz: 660 }))
 * })
 * ```
 *
 * Args the Schema rejects make a sound that fails the film when it's played, saying why.
 *
 * @category constructors
 */
export const make = <const Fields extends Args, const P extends Points = Record<never, never>>(
  name: string,
  options: { readonly args: Fields },
  sound: (args: Schema.Struct.Type<Fields>) => SynthOptions<P>,
): ((args: Schema.Struct.Type<Fields>) => Sound<Named<P>>) => {
  const encode = Schema.encodeResult(Schema.toCodecJson(Schema.Struct(options.args)))
  const made = MutableHashMap.empty<Schema.Struct.Type<Fields>, Sound<Named<P>>>()
  return (args) => {
    const known = MutableHashMap.get(made, args)
    if (Option.isSome(known)) return known.value
    const encoded = encode(args)
    const fresh = Result.isSuccess(encoded)
      ? synth(`${name}${describe(encoded.success)}`, sound(args))
      : makeSound<Named<P>>(
          `${name} (args it can't take)`,
          Duration.zero,
          {},
          { _tag: "Synth", render: () => 0, seed: 1 },
        )
    if (Result.isFailure(encoded)) unplayable.set(fresh, `"${name}" can't take its args: ${encoded.failure.message}`)
    MutableHashMap.set(made, args, fresh)
    return fresh
  }
}

/**
 * The Schemas of a kind of sound's args, by name: each encodes to JSON with no services, as
 * `Schema.Finite` or `Schema.DurationFromString`.
 *
 * @category models
 */
export type Args = { readonly [name: string]: Schema.Top & { readonly EncodingServices: never } }

/** Args encoded as JSON, as a sound's name shows them: ` (hertz: 880, length: "0.5 seconds")`. */
const describe = (encoded: unknown): string => {
  if (typeof encoded !== "object" || encoded === null || Array.isArray(encoded)) return ` (${JSON.stringify(encoded)})`
  const fields = Object.entries(encoded).map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
  return fields.length === 0 ? "" : ` (${fields.join(", ")})`
}

/**
 * A sound from samples in hand, a Float32Array a channel from -1 to 1, at `sampleRate`: a score
 * computed whole, as a mix of notes, with its stereo. It lasts as long as its longest channel.
 *
 * ```ts
 * import { Sound } from "corte"
 *
 * // Two seconds of a chord, wider on the right.
 * const rate = 48_000
 * const left = new Float32Array(2 * rate)
 * const right = new Float32Array(2 * rate)
 * for (let i = 0; i < left.length; i++) {
 *   const age = i / rate
 *   left[i] = 0.2 * Math.sin(2 * Math.PI * 220 * age) * Math.exp(-age)
 *   right[i] = left[i]! + 0.15 * Math.sin(2 * Math.PI * 330 * age) * Math.exp(-age)
 * }
 * export const chord = Sound.fromSamples("chord", { sampleRate: rate, channels: [left, right], role: "music" })
 * ```
 *
 * @category constructors
 */
export const fromSamples = <const P extends Points = Record<never, never>>(
  name: string,
  options: {
    readonly sampleRate: number
    readonly channels: Channels
    readonly role?: Timeline.Role | undefined
    readonly points?: P | undefined
  },
): Sound<Named<P>> => {
  const { sampleRate, channels } = options
  let samples = 0
  for (const channel of channels) samples = Math.max(samples, channel.length)
  // A rate that isn't one plays nothing; `play` says why.
  const length = isRate(sampleRate) ? Duration.seconds(samples / sampleRate) : Duration.zero
  return makeSound(name, length, options, { _tag: "Samples", sampleRate, channels })
}

const isRate = (rate: number) => Number.isSafeInteger(rate) && rate > 0

const identity = <A>(a: A) => a

// ---------------------------------------------------------------------------
// Sound effects: each one sound, made once, named under `corte/` so they're never a sound of
// yours. Those that take options are a `Sound.make` kind, a sound for each.
// ---------------------------------------------------------------------------

const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)
const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12)
const attack = (age: number, rate: number) => Math.min(1, age * rate)

const effect = (name: string, seconds: number, render: Play): Sound =>
  synth(`corte/${name}`, { length: Duration.seconds(seconds), render })

const whooshes = make("corte/whoosh", { args: { length: Schema.DurationFromString } }, ({ length }) => {
  const span = Duration.toSeconds(length)
  return {
    length,
    points: { peak: Duration.divideUnsafe(length, 2) },
    render: (age, noise) => {
      const swell = Math.sin(Math.PI * Math.min(1, age / span))
      return noise() * 0.34 * swell * swell * (0.5 + 0.5 * sine(age * (300 + 1400 * age)))
    },
  }
})
/**
 * Air rushing past, for things that fly in: a swell of noise, `length` long, 0.45 seconds by
 * default. Its `peak`, halfway, is where it's loudest: play it with `sync: "peak"` on a cut.
 *
 * @category sound effects
 */
export const whoosh = (options: { readonly length?: Duration.Input | undefined } = {}): Sound<"peak"> =>
  whooshes({ length: Duration.fromInputUnsafe(options.length ?? "450 millis") })

/**
 * A heavy hit, for things that land: a low thump with a crack on top.
 *
 * @category sound effects
 */
export const impact: Sound = effect(
  "impact",
  0.6,
  (age, noise) =>
    (sine(52 * age - 20 * age * age) * 0.9 * Math.exp(-9 * age) + noise() * 0.5 * Math.exp(-38 * age)) *
    attack(age, 2000),
)

/**
 * A short dry click: a key, a switch, a labeler.
 *
 * @category sound effects
 */
export const click: Sound = effect(
  "click",
  0.08,
  (age, noise) =>
    (noise() * 0.6 * Math.exp(-120 * age) + sine(2200 * age) * 0.3 * Math.exp(-90 * age)) * attack(age, 6000),
)

/**
 * A clapperboard closing.
 *
 * @category sound effects
 */
export const clack: Sound = effect(
  "clack",
  0.25,
  (age, noise) =>
    (noise() * 0.9 * Math.exp(-90 * age) +
      sine(1900 * age) * 0.35 * Math.exp(-60 * age) +
      sine(95 * age) * 0.6 * Math.exp(-28 * age)) *
    attack(age, 4000),
)

/**
 * A pair of scissors closing.
 *
 * @category sound effects
 */
export const snip: Sound = effect(
  "snip",
  0.1,
  (age, noise) =>
    (noise() * 0.5 + sine(5200 * age) * 0.5 + sine(3100 * age) * 0.3) * Math.exp(-60 * age) * attack(age, 8000),
)

/**
 * A blade drawn: a burst of air, then steel ringing.
 *
 * @category sound effects
 */
export const shing: Sound = effect(
  "shing",
  1.2,
  (age, noise) =>
    (noise() * 0.5 * Math.exp(-35 * age) +
      (sine(2637 * age) + 0.6 * sine(3951 * age) + 0.4 * sine(5274 * age)) * 0.16 * Math.exp(-3.5 * age)) *
    attack(age, 3000),
)

/**
 * An electric zap.
 *
 * @category sound effects
 */
export const zap: Sound = effect(
  "zap",
  0.2,
  (age, noise) => (Math.sign(sine(120 * age)) * 0.22 + noise() * 0.2) * Math.exp(-22 * age) * attack(age, 3000),
)

/**
 * The mains hum winding down as the lights go out.
 *
 * @category sound effects
 */
export const powerDown: Sound = effect(
  "powerDown",
  1.2,
  (age) =>
    (Math.sign(sine(120 * age - 45 * age * age)) * 0.12 + sine(60 * age - 22 * age * age) * 0.3) * Math.exp(-2.6 * age),
)

/**
 * A cleaver into a board.
 *
 * @category sound effects
 */
export const chop: Sound = effect(
  "chop",
  0.4,
  (age, noise) =>
    ((sine(52 * age - 20 * age * age) * 0.9 * Math.exp(-9 * age) + noise() * 0.5 * Math.exp(-38 * age)) * 0.7 +
      noise() * 0.6 * Math.exp(-70 * age) +
      sine(180 * age) * 0.4 * Math.exp(-30 * age)) *
    attack(age, 5000),
)

/**
 * A cash register: the drawer's clunk, and its bell, twice.
 *
 * @category sound effects
 */
export const kaching: Sound = effect("kaching", 1, (age, noise) => {
  const bell = (late: number) =>
    late <= 0 ? 0 : (sine(2093 * late) + 0.7 * sine(2637 * late) + 0.5 * sine(3136 * late)) * 0.13 * Math.exp(-5 * late)
  return noise() * 0.4 * Math.exp(-80 * age) + bell(age - 0.02) + bell(age - 0.14)
})

const chimes = make("corte/chime", { args: { notes: Schema.Array(Schema.Finite) } }, ({ notes }) => ({
  length: "2.2 seconds",
  render: (age) =>
    notes.reduce((sum, note, index) => {
      const late = age - index * 0.035
      if (late <= 0) return sum
      const phase = hertz(note) * late
      return sum + sine(phase + 0.6 * sine(2 * phase) * Math.exp(-4 * late)) * Math.exp(-1.8 * late)
    }, 0) * 0.1,
}))
/**
 * A bright chord, struck note by note: a reveal, a win. `notes` are MIDI numbers, C major by
 * default.
 *
 * @category sound effects
 */
export const chime = (options: { readonly notes?: ReadonlyArray<number> | undefined } = {}): Sound =>
  chimes({ notes: options.notes ?? [60, 64, 67, 72, 76] })

const sweeps = make(
  "corte/sweep",
  { args: { from: Schema.Finite, to: Schema.Finite, length: Schema.DurationFromString } },
  ({ from, to, length }) => {
    const span = Duration.toSeconds(length)
    // The phase is the integral of a frequency gliding linearly from `from` to `to`.
    return {
      length,
      render: (age) =>
        sine(from * age + ((to - from) * age * age) / (2 * span)) * 0.4 * Math.sin((Math.PI * age) / span),
    }
  },
)
/**
 * A tone gliding from one pitch to another, like a slide whistle: `from` and `to` in hertz, 1,100
 * to 0 over 0.7 seconds by default.
 *
 * @category sound effects
 */
export const sweep = (
  options: {
    readonly from?: number | undefined
    readonly to?: number | undefined
    readonly length?: Duration.Input | undefined
  } = {},
): Sound =>
  sweeps({
    from: options.from ?? 1100,
    to: options.to ?? 0,
    length: Duration.fromInputUnsafe(options.length ?? "700 millis"),
  })

const risers = make("corte/riser", { args: { length: Schema.DurationFromString } }, ({ length }) => {
  const span = Duration.toSeconds(length)
  return {
    length,
    render: (age, noise) => {
      const rise = age / span
      return (noise() * 0.25 + sine(200 * age + 600 * age * rise) * 0.2) * rise * rise
    },
  }
})
/**
 * Noise and pitch rising to a peak at its end, `length` long, 1.5 seconds by default: what builds
 * to a hit. Play it with `sync: "end"` on the hit.
 *
 * @category sound effects
 */
export const riser = (options: { readonly length?: Duration.Input | undefined } = {}): Sound =>
  risers({ length: Duration.fromInputUnsafe(options.length ?? "1500 millis") })

/**
 * A bubbly pop.
 *
 * @category sound effects
 */
export const pop: Sound = effect(
  "pop",
  0.15,
  (age) => sine(900 * age - 2000 * age * age) * 0.6 * Math.exp(-30 * age) * attack(age, 4000),
)

// ---------------------------------------------------------------------------
// Clips: a sound placed by frame in a `Sequence`'s audio. They go with `Sequence`.
// ---------------------------------------------------------------------------

/**
 * A clip of a composition's audio, its WAV made in TypeScript.
 *
 * @category clips
 */
export type Clip = typeof Audio.Clip.Encoded

/**
 * When and how loud a clip plays: at `startFrame`, or `at` or `after` a cue, `offset` or `gap`
 * frames from it, at `gain`.
 *
 * @category clips
 */
export interface Options {
  readonly startFrame?: number
  readonly gain?: number
  /** Play when a cue starts, a line's `id` or a scene's moment, `offset` frames later: it takes the place of `startFrame`. */
  readonly at?: string
  readonly offset?: number
  /** Play when a cue ends, `gap` frames later. */
  readonly after?: string
  readonly gap?: number
}

/** A sound's samples as a WAV. */
const wavOf = (sound: Sound): Uint8Array => {
  const { source } = sound
  if (source._tag === "Samples") return pcm16([...source.channels], source.sampleRate)
  return mono16(Synth.samples(Duration.toSeconds(sound.length), source.render, source.seed), Synth.sampleRate)
}

const place = (
  bytes: Uint8Array,
  options: Options,
  sound?: { readonly name: string; readonly role: Timeline.Role },
): Clip => ({
  source: { kind: "wav", bytes, ...(sound === undefined ? {} : { name: sound.name }) },
  // On the mix's buses as a film puts them: ambience ducks under the voices, as music does.
  ...(sound?.role === "music" || sound?.role === "ambience"
    ? { role: "music" }
    : sound?.role === "dialogue"
      ? { role: "voice" }
      : {}),
  ...(options.startFrame === undefined ? {} : { startFrame: options.startFrame }),
  ...(options.gain === undefined ? {} : { gain: options.gain }),
  ...(options.at === undefined
    ? {}
    : { at: { cue: options.at, ...(options.offset === undefined ? {} : { offset: options.offset }) } }),
  ...(options.after === undefined
    ? {}
    : { after: { cue: options.after, ...(options.gap === undefined ? {} : { gap: options.gap }) } }),
})

/**
 * A sound as a clip of a `Sequence`'s audio, placed by frame or by cue. A film made from its
 * timeline plays sounds with `Sound.play` instead.
 *
 * ```ts
 * import { Sound } from "corte"
 *
 * export const clips = [
 *   Sound.clip(Sound.whoosh({ length: "0.8 seconds" }), { startFrame: 12, gain: 0.6 }),
 *   Sound.clip(Sound.impact, { after: "title" }),
 * ]
 * ```
 *
 * @category clips
 */
export const clip = (sound: Sound, options: Options = {}): Clip => place(wavOf(sound), options, sound)

/**
 * Any sound, from its value at each age in seconds, as a clip of a `Sequence`'s audio: a sound
 * effect of your own.
 *
 * @category clips
 */
export const custom = (seconds: number, play: Play, options: Options & { readonly seed?: number } = {}): Clip =>
  place(mono16(Synth.samples(seconds, play, options.seed ?? 1), Synth.sampleRate), options)

// ---------------------------------------------------------------------------
// Playing sounds in a film's timeline: `Sound.play(thud)` places one at the film's moment now.
// ---------------------------------------------------------------------------

/**
 * How long a sound plays: its length, when it's one. One that can't be played, as samples at a rate
 * that isn't one, a length past forever or a point outside it, makes the film invalid and plays for
 * no time.
 */
const lengthOf = (recorder: Timeline.Recorder, sound: Sound): Duration.Duration => {
  const problem = problemOf(sound)
  if (problem === undefined) return sound.length
  Timeline.invalid(recorder, "sound", problem)
  return Duration.zero
}

const problemOf = (sound: Sound): string | undefined => {
  const { name, source, length } = sound
  const unfit = unplayable.get(sound)
  if (unfit !== undefined) return unfit
  if (source._tag === "Samples" && !isRate(source.sampleRate)) {
    return `"${name}" has samples at ${source.sampleRate} a second: a sample rate is a whole number above 0, as 48,000`
  }
  if (source._tag === "Samples" && Duration.isZero(length)) {
    return `"${name}" has no samples: give it a channel of them, or two for stereo`
  }
  if (!Duration.isFinite(length) || !Duration.isGreaterThan(length, Duration.zero)) {
    return `"${name}" lasts ${Duration.format(length)}: a sound lasts some time, and not forever`
  }
  for (const [point, at] of sound.points) {
    if (Duration.isLessThan(at, Duration.zero) || Duration.isGreaterThan(at, length)) {
      return `"${name}" has its point "${point}" at ${Duration.format(at)}, outside it: a point is from its start to its end, ${Duration.format(length)}`
    }
  }
  return undefined
}

/** Where a point is inside a sound, from its start; one it doesn't have makes the film invalid. */
const offsetOf = (
  recorder: Timeline.Recorder,
  sound: Sound,
  length: Duration.Duration,
  point: string | undefined,
): Duration.Duration => {
  if (point === undefined || point === "start") return Duration.zero
  if (point === "end") return length
  const at = sound.points.get(point)
  if (at !== undefined) return Duration.min(at, length)
  const named = [...sound.points.keys()].map((name) => `"${name}"`)
  Timeline.invalid(
    recorder,
    "sound",
    `"${sound.name}" has no point "${point}": play it on its "start" or "end"${named.length === 0 ? "" : `, or on ${named.join(", ")}`}`,
  )
  return Duration.zero
}

// How much of a sound's start a play cuts: from none up to its length, not all of it.
const trimOf = (
  recorder: Timeline.Recorder,
  sound: Sound,
  length: Duration.Duration,
  trimStart: Duration.Input | undefined,
): Duration.Duration => {
  if (trimStart === undefined) return Duration.zero
  const trim = Duration.fromInput(trimStart)
  if (Option.isSome(trim) && Duration.isGreaterThanOrEqualTo(trim.value, Duration.zero)) {
    if (Duration.isLessThan(trim.value, length) || Duration.isZero(length)) return trim.value
  }
  Timeline.invalid(
    recorder,
    "sound",
    `"${sound.name}" is played with a trimStart of ${String(trimStart)}: a trim is from none up to less than its length, ${Duration.format(length)}`,
  )
  return Duration.zero
}

/**
 * A sound playing in the film: where it starts and ends, where each of its points falls, and how to stop it.
 *
 * @category models
 */
export interface Playing<P extends string> {
  readonly start: Moment.Moment
  readonly end: Moment.Moment
  /** The film's moment a point of the sound plays at: `Film.until(track.at("drop"))`. */
  readonly at: (point: Point<P>) => Moment.Moment
  /** Stops it now, if it's still playing. */
  readonly stop: Effect.Effect<void, never, Timeline.Timeline>
}

/**
 * Where a sound is placed: which of its points lines up with now, `sync`, how far off, `offset`,
 * how much of its start isn't heard, `trimStart`, and how loud, `gain`.
 *
 * @category models
 */
export interface PlayOptions<P extends string> {
  /** The point that plays now: the sound's start by default, its end, or one it names. */
  readonly sync?: Point<P> | undefined
  /** From now; negative is before, as a sound that leads into a cut. */
  readonly offset?: Duration.Input | undefined
  /**
   * How much of its start isn't heard, as a song played from its chorus: it's heard from there,
   * which is its `start` now, and its other points stay where they are in it. None by default.
   */
  readonly trimStart?: Duration.Input | undefined
  readonly gain?: number | undefined
  /** What it goes through before it's mixed, in order: `Mix.radio`, or filters of your own. */
  readonly filters?: ReadonlyArray<Timeline.Filter> | undefined
}

// Each decoded file's sound, made once: a film finds one sound under its name however often it's
// played. Kept as naming any point, so it's the sound of whichever points its file names.
const fromFiles = new WeakMap<Assets.DecodedSound, Sound<string>>()

// What plays when a file isn't in the film's assets: nothing, under its name, one for each file, so
// playing it again isn't another sound of that name.
const unplayed = new WeakMap<Assets.SoundFile, Sound<string>>()
const silent = (file: Assets.SoundFile): Sound<string> => {
  const known = unplayed.get(file)
  if (known !== undefined) return known
  const made: Sound<string> = {
    [TypeId]: { _Point: identity },
    name: file.name,
    length: Duration.zero,
    role: file.role,
    points: file.points,
    source: { _tag: "Samples", sampleRate: 1, channels: [new Float32Array(0)] },
  }
  unplayed.set(file, made)
  return made
}

/**
 * The sound a file holds, as the film's assets decoded it. One the assets don't hold, or hold another
 * file under its name, makes the film invalid: meanwhile it plays nothing, or the file they hold.
 */
const fileSound = Effect.fnUntraced(function* <P extends string>(file: Assets.SoundFile<P>) {
  const loaded = yield* Assets.Assets
  const decoded = loaded.sounds.get(file.name)
  if (decoded === undefined || decoded.file !== file) {
    Timeline.invalid(
      yield* Timeline.Timeline,
      "sound",
      decoded === undefined
        ? `The sound file "${file.name}" isn't in the film's assets: declare it in assets.sounds`
        : `"${file.name}" names another sound file in assets.sounds: make each file once, as a value, and declare that one`,
    )
  }
  const sound: Sound<P> = decoded === undefined ? silent(file) : decodedSound(decoded)
  return sound
})

const decodedSound = (decoded: Assets.DecodedSound): Sound<string> => {
  const known = fromFiles.get(decoded)
  if (known !== undefined) return known
  const { sampleRate, channels } = decoded
  let samples = 0
  for (const channel of channels) samples = Math.max(samples, channel.length)
  const made: Sound<string> = {
    [TypeId]: { _Point: identity },
    name: decoded.file.name,
    role: decoded.file.role,
    points: decoded.file.points,
    // A rate that isn't one plays nothing; `play` says why.
    length: isRate(sampleRate) ? Duration.seconds(samples / sampleRate) : Duration.zero,
    source: { _tag: "Samples", sampleRate, channels },
  }
  fromFiles.set(decoded, made)
  return made
}

/**
 * Starts a sound and goes on at once: sounds overlap what follows. It rings out past the end of its
 * shot if it gets there. What it returns says where it is in the film, so the timeline can wait for
 * one of its points: `yield* Film.until(track.at("drop"))`.
 *
 * A sound file, `Assets.sound`, plays as the film's assets decoded it: it needs them, and the film
 * provides them.
 *
 * @category playing
 */
export function play<P extends string, S extends Sound<P> | Assets.SoundFile<P>>(
  sound: S & (Sound<P> | Assets.SoundFile<P>),
  options?: PlayOptions<NoInfer<P>>,
): Effect.Effect<Playing<P>, never, Timeline.Timeline | (S extends Assets.SoundFile<never> ? Assets.Assets : never)>
export function play<P extends string>(
  sound: Sound<P> | Assets.SoundFile<P>,
  options: PlayOptions<P> = {},
): Effect.Effect<Playing<P>, never, Timeline.Timeline | Assets.Assets> {
  // A sound file has its file where a sound has its source.
  return "source" in sound
    ? playSound(sound, options)
    : Effect.flatMap(fileSound(sound), (made) => playSound(made, options))
}

const playSound = Effect.fnUntraced(function* <P extends string>(sound: Sound<P>, options: PlayOptions<P>) {
  const recorder = yield* Timeline.Timeline
  Timeline.registerSound(recorder, sound)
  const length = lengthOf(recorder, sound)
  const trim = trimOf(recorder, sound, length, options.trimStart)
  // Where each point of it is: its start is where it's heard from.
  const into = (point: string | undefined) =>
    point === undefined || point === "start" ? trim : offsetOf(recorder, sound, length, point)
  const synced = into(options.sync)
  if (Duration.isLessThan(synced, trim)) {
    Timeline.invalid(
      recorder,
      "sound",
      `"${sound.name}" plays on "${options.sync}", ${Duration.format(synced)} into it, which its trimStart of ${Duration.format(trim)} cuts`,
    )
  }
  const here = yield* Timeline.now
  // Where the sound's own start falls, heard or not.
  const zero = Moment.subtract(options.offset === undefined ? here : Moment.add(here, options.offset), synced)
  const start = Moment.add(zero, trim)
  const end = Moment.add(zero, length)
  const gain = options.gain ?? 1
  if (!Timeline.isGain(gain)) {
    Timeline.invalid(recorder, "gain", `"${sound.name}" plays at a gain of ${gain}: a gain is a number from 0 up`)
  }
  const record: Timeline.OpenSound = {
    sound: sound.name,
    role: sound.role,
    start,
    end,
    from: trim,
    gain: Timeline.isGain(gain) ? gain : 0,
    loop: false,
    filters: Timeline.filtersOf(recorder, `"${sound.name}"`, options.filters),
  }
  recorder.sounds.push(record)
  const playing: Playing<P> = {
    start,
    end,
    at: (point) => Moment.add(zero, into(point)),
    stop: Effect.map(Timeline.now, (stopped) => {
      if (record.end === undefined || Moment.isLessThan(stopped, record.end)) record.end = Moment.max(start, stopped)
    }),
  }
  return playing
})

/**
 * A sound looping in the film: where it started, and how to stop it before its Scope closes.
 *
 * @category models
 */
export interface Looping {
  readonly start: Moment.Moment
  readonly stop: Effect.Effect<void, never, Timeline.Timeline>
}

/**
 * How loud a loop plays, `gain`, and what it goes through before it's mixed.
 *
 * @category models
 */
export interface LoopOptions {
  readonly gain?: number | undefined
  /** What it goes through before it's mixed, in order: `Mix.radio`, or filters of your own. */
  readonly filters?: ReadonlyArray<Timeline.Filter> | undefined
}

/**
 * Starts a sound that repeats, and goes on at once. It plays until the Scope it was started in
 * closes: a shot's, or the film's when it starts outside every shot, as a score does. A sound file
 * loops as `play` plays one.
 *
 * @category playing
 */
export function loop<S extends Sound | Assets.SoundFile>(
  sound: S,
  options?: LoopOptions,
): Effect.Effect<
  Looping,
  never,
  Timeline.Timeline | Scope.Scope | (S extends Assets.SoundFile<never> ? Assets.Assets : never)
>
export function loop(
  sound: Sound | Assets.SoundFile,
  options: LoopOptions = {},
): Effect.Effect<Looping, never, Timeline.Timeline | Scope.Scope | Assets.Assets> {
  return "source" in sound
    ? loopSound(sound, options)
    : Effect.flatMap(fileSound(sound), (made) => loopSound(made, options))
}

const loopSound = Effect.fnUntraced(function* (sound: Sound, options: LoopOptions) {
  const recorder = yield* Timeline.Timeline
  Timeline.registerSound(recorder, sound)
  lengthOf(recorder, sound)
  const start = yield* Timeline.now
  const gain = options.gain ?? 1
  if (!Timeline.isGain(gain)) {
    Timeline.invalid(recorder, "gain", `"${sound.name}" loops at a gain of ${gain}: a gain is a number from 0 up`)
  }
  const record: Timeline.OpenSound = {
    sound: sound.name,
    role: sound.role,
    start,
    end: undefined,
    from: Duration.zero,
    gain: Timeline.isGain(gain) ? gain : 0,
    loop: true,
    filters: Timeline.filtersOf(recorder, `"${sound.name}"`, options.filters),
  }
  recorder.sounds.push(record)
  const stop = Effect.map(Timeline.now, (stopped) => {
    if (record.end === undefined) record.end = stopped
  })
  yield* Effect.addFinalizer(() => stop.pipe(Effect.provideService(Timeline.Timeline, recorder)))
  const looping: Looping = { start, stop }
  return looping
})
