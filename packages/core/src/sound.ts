import * as Deferred from "effect/Deferred"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as MutableHashMap from "effect/MutableHashMap"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Types from "effect/Types"
import * as Timeline from "./internal/timeline.ts"
import * as Moment from "./moment.ts"
import * as Assets from "./render/assets.ts"

// Sounds as values: synthesized in TypeScript, with no files to find or license, or samples in
// hand, as a score computed whole. A film's timeline plays them.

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

// A whoosh rises to its peak faster than it falls from it, so the frame its peak is in is louder than
// the one before it: played on a cut, it's loudest on the cut's frame, or the frame after when the
// cut falls in the last seventh of its frame, never a frame early.
const whooshes = make("corte/whoosh", { args: { length: Schema.DurationFromString } }, ({ length }) => {
  const span = Duration.toSeconds(length)
  const peak = span * 0.6
  return {
    length,
    points: { peak: Duration.seconds(peak) },
    render: (age, noise) => {
      const swell = age < peak ? (age / peak) ** 6 : Math.max(0, 1 - (age - peak) / (span - peak)) ** 2
      return noise() * 0.34 * swell * (0.5 + 0.5 * sine(age * (300 + 1400 * age)))
    },
  }
})
/**
 * Air rushing past, for things that fly in: a swell of noise, `length` long, 0.45 seconds by
 * default. Its `peak`, 60% of the way in, is where it's loudest: it rises to it fast and falls
 * slower, so played with `sync: "peak"` on a cut, the cut's frame is its loudest, or the frame
 * after it when the cut falls in the last seventh of its frame; never the frame before.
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
// Playing sounds in a film's timeline: `Sound.play(thud)` places one at the film's moment now.
// ---------------------------------------------------------------------------

/**
 * How long a sound plays: its length, when it's one. One that can't be played, as samples at a rate
 * that isn't one, a length past forever or a point outside it, fails.
 */
const lengthOf = (sound: Sound): Effect.Effect<Duration.Duration, Timeline.InvalidValueError> => {
  const problem = problemOf(sound)
  return problem === undefined ? Effect.succeed(sound.length) : Timeline.refuse("sound", problem)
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

/** Where a point is inside a sound, from its start, when it has it. */
const offsetOf = (
  sound: Sound,
  length: Duration.Duration,
  point: string | undefined,
): Duration.Duration | undefined => {
  if (point === undefined || point === "start") return Duration.zero
  if (point === "end") return length
  const at = sound.points.get(point)
  return at === undefined ? undefined : Duration.min(at, length)
}

// A point the sound has, or the operation fails, naming the ones it has.
const pointOf = (
  sound: Sound,
  length: Duration.Duration,
  point: string | undefined,
): Effect.Effect<Duration.Duration, Timeline.InvalidValueError> => {
  const at = offsetOf(sound, length, point)
  return at === undefined ? Timeline.refuse("sound", noPoint(sound, point)) : Effect.succeed(at)
}

const noPoint = (sound: Sound, point: string | undefined) => {
  const named = [...sound.points.keys()].map((name) => `"${name}"`)
  return `"${sound.name}" has no point "${point}": play it on its "start" or "end"${named.length === 0 ? "" : `, or on ${named.join(", ")}`}`
}

// How much of a sound's start a play cuts: from none up to its length, not all of it.
const trimOf = (
  sound: Sound,
  length: Duration.Duration,
  trimStart: Duration.Input | undefined,
): Effect.Effect<Duration.Duration, Timeline.InvalidValueError> => {
  if (trimStart === undefined) return Effect.succeed(Duration.zero)
  const trim = Duration.fromInput(trimStart)
  if (Option.isSome(trim) && Duration.isGreaterThanOrEqualTo(trim.value, Duration.zero)) {
    if (Duration.isLessThan(trim.value, length)) return Effect.succeed(trim.value)
  }
  return Timeline.refuse(
    "sound",
    `"${sound.name}" is played with a trimStart of ${String(trimStart)}: a trim is from none up to less than its length, ${Duration.format(length)}`,
  )
}

// A span from now, when it's one: an offset past forever, or not a Duration at all, fails.
const offsetFrom = (
  sound: Sound,
  offset: Duration.Input,
): Effect.Effect<Duration.Duration, Timeline.InvalidValueError> => {
  const span = Duration.fromInput(offset)
  return Option.isSome(span) && Duration.isFinite(span.value)
    ? Effect.succeed(span.value)
    : Timeline.refuse(
        "sound",
        `"${sound.name}" is played at an offset of ${String(offset)}: an offset is a finite Duration`,
      )
}

/**
 * A sound playing in the film: where it's placed to start and end, where each of its points falls,
 * how to stop it, and waits for where it ends and for a point heard. `start`, `end` and `at` are
 * where it was placed, values a shot can return its view: `stop` doesn't change them, so a view
 * drawn from them doesn't follow a `stop` made later. What's heard is what `ended` and `heard` wait
 * for: a sound that may be stopped, by a cue forked anywhere in the timeline, is waited on with them.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Sound, Video } from "corte"
 *
 * const Black = Video.view({ name: "Black", view: (h) => h.group() })
 * const swell = Sound.synth("swell", { length: "4 seconds", points: { drop: "3 seconds" }, render: () => 0 })
 *
 * export const drop = Film.shot(
 *   Black,
 *   Effect.gen(function* () {
 *     const track = yield* Sound.play(swell, { trimStart: "1 second" })
 *     // A cue stops the swell at 2 s, before its drop: the shot ends there, not at 3 s.
 *     yield* Effect.forkScoped(Effect.andThen(Effect.sleep("2 seconds"), track.stop))
 *     yield* track.heard("drop")
 *   }),
 * )
 * ```
 *
 * @category models
 */
export interface Playing<P extends string> {
  /** Where it's placed to start. */
  readonly start: Moment.Moment
  /** Where it's placed to end: its length from `start`. `stop` doesn't move it; `ended` waits for where it ends. */
  readonly end: Moment.Moment
  /** The film's moment a point of the sound is placed at, heard or not; `heard` waits for one that is. */
  readonly at: (point: Point<P>) => Moment.Moment
  /**
   * Stops it now, if it's still playing: it ends here. Stopped again, or once it's over, it's
   * already ended, and nothing changes; stopped before it starts, it plays nothing.
   */
  readonly stop: Effect.Effect<void, never, Timeline.Timeline>
  /**
   * Waits for it to end, as `Fiber.await` waits for a fiber, and returns where: at `end`, or where
   * `stop` cuts it, from any part of the timeline; its `start` when stopped before it. Once it's
   * ended, it returns at once.
   */
  readonly ended: Effect.Effect<Moment.Moment, never, Timeline.Timeline>
  /**
   * Waits for a point to be heard and returns its moment, or `Option.none()` as soon as it won't be:
   * cut off by `trimStart`, placed before the film starts, as `sync` can place it, or stopped
   * before it, while waiting or before. A point already heard
   * returns at once.
   */
  readonly heard: (point: Point<P>) => Effect.Effect<Option.Option<Moment.Moment>, never, Timeline.Timeline>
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

/** The sound a file holds, as the film's assets decoded it. One the assets don't hold, or hold another file under its name, fails. */
const fileSound = Effect.fnUntraced(function* <P extends string>(file: Assets.SoundFile<P>) {
  const loaded = yield* Assets.Assets
  const decoded = loaded.sounds.get(file.name)
  if (decoded === undefined) {
    return yield* Timeline.refuse(
      "sound",
      `The sound file "${file.name}" isn't in the film's assets: declare it in assets.sounds`,
    )
  }
  if (decoded.file !== file) {
    return yield* Timeline.refuse(
      "sound",
      `"${file.name}" names another sound file in assets.sounds: make each file once, as a value, and declare that one`,
    )
  }
  const sound: Sound<P> = decodedSound(decoded)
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
 * A gain, a point, a trim or a filter a film can't keep, or a sound file the film doesn't declare,
 * fails it with `Film.InvalidValueError`, and nothing plays.
 *
 * @category playing
 */
export function play<P extends string, S extends Sound<P> | Assets.SoundFile<P>>(
  sound: S & (Sound<P> | Assets.SoundFile<P>),
  options?: PlayOptions<NoInfer<P>>,
): Effect.Effect<
  Playing<P>,
  Timeline.InvalidValueError,
  Timeline.Timeline | (S extends Assets.SoundFile<never> ? Assets.Assets : never)
>
export function play<P extends string>(
  sound: Sound<P> | Assets.SoundFile<P>,
  options: PlayOptions<P> = {},
): Effect.Effect<Playing<P>, Timeline.InvalidValueError, Timeline.Timeline | Assets.Assets> {
  // A sound file has its file where a sound has its source.
  return "source" in sound
    ? playSound(sound, options)
    : Effect.flatMap(fileSound(sound), (made) => playSound(made, options))
}

const playSound = Effect.fnUntraced(function* <P extends string>(sound: Sound<P>, options: PlayOptions<P>) {
  const recorder = yield* Timeline.Timeline
  const length = yield* lengthOf(sound)
  const trim = yield* trimOf(sound, length, options.trimStart)
  // Where its synced point is: its start is where it's heard from.
  const synced =
    options.sync === undefined || options.sync === "start" ? trim : yield* pointOf(sound, length, options.sync)
  if (Duration.isLessThan(synced, trim)) {
    return yield* Timeline.refuse(
      "sound",
      `"${sound.name}" plays on "${options.sync}", ${Duration.format(synced)} into it, which its trimStart of ${Duration.format(trim)} cuts`,
    )
  }
  const offset = options.offset === undefined ? Duration.zero : yield* offsetFrom(sound, options.offset)
  const gain = yield* Timeline.gainOf(
    options.gain ?? 1,
    `"${sound.name}" plays at a gain of ${options.gain}: a gain is a number from 0 up`,
  )
  const filters = yield* Timeline.filtersOf(`"${sound.name}"`, options.filters)
  Timeline.registerSound(recorder, sound)
  const here = yield* Timeline.now
  // Where the sound's own start falls, heard or not.
  const zero = Moment.subtract(Moment.add(here, offset), synced)
  const start = Moment.add(zero, trim)
  const end = Moment.add(zero, length)
  const record: Timeline.OpenSound = {
    sound: sound.name,
    role: sound.role,
    start,
    end,
    from: trim,
    gain,
    loop: false,
    filters,
  }
  recorder.sounds.push(record)
  // A point's start is where it's heard from. A point its type names that the sound lacks, as a
  // sound whose points came from a record can, makes the film invalid: the layout fails with it.
  const where = yield* Timeline.here
  const into = (point: string) => {
    if (point === "start") return trim
    const found = offsetOf(sound, length, point)
    if (found === undefined && recorder.invalid === undefined) {
      recorder.invalid = new Timeline.InvalidValueError({ what: "sound", detail: noPoint(sound, point), ...where })
    }
    return found ?? Duration.zero
  }
  const at = (point: Point<P>) => Moment.add(zero, into(point))
  // Completed by `stop`, which may come from any fiber: what waits on the sound wakes there.
  const stopped = yield* Deferred.make<void>()
  const endsAt = () => record.end ?? end
  // Waits for a moment, or for the sound to be stopped, whichever comes first.
  const untilOrStopped = (moment: Moment.Moment) => Effect.raceFirst(Timeline.until(moment), Deferred.await(stopped))
  const playing: Playing<P> = {
    start,
    end,
    at,
    stop: Effect.gen(function* () {
      const here = yield* Timeline.now
      if (record.end === undefined || Moment.isLessThan(here, record.end)) record.end = Moment.max(start, here)
      yield* Deferred.succeed(stopped, undefined)
    }),
    ended: Effect.map(untilOrStopped(end), endsAt),
    heard: (point) => {
      const moment = at(point)
      // Before its start, or before the film's, which the soundtrack begins at: never heard.
      if (Moment.isLessThan(moment, start) || moment.flicks < 0) return Effect.succeedNone
      return Effect.map(untilOrStopped(moment), () =>
        Moment.isLessThan(moment, endsAt()) ? Option.some(moment) : Option.none(),
      )
    },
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
 * loops as `play` plays one, and fails as it does, with `Film.InvalidValueError`.
 *
 * @category playing
 */
export function loop<S extends Sound | Assets.SoundFile>(
  sound: S,
  options?: LoopOptions,
): Effect.Effect<
  Looping,
  Timeline.InvalidValueError,
  Timeline.Timeline | Scope.Scope | (S extends Assets.SoundFile<never> ? Assets.Assets : never)
>
export function loop(
  sound: Sound | Assets.SoundFile,
  options: LoopOptions = {},
): Effect.Effect<Looping, Timeline.InvalidValueError, Timeline.Timeline | Scope.Scope | Assets.Assets> {
  return "source" in sound
    ? loopSound(sound, options)
    : Effect.flatMap(fileSound(sound), (made) => loopSound(made, options))
}

const loopSound = Effect.fnUntraced(function* (sound: Sound, options: LoopOptions) {
  const recorder = yield* Timeline.Timeline
  yield* lengthOf(sound)
  const gain = yield* Timeline.gainOf(
    options.gain ?? 1,
    `"${sound.name}" loops at a gain of ${options.gain}: a gain is a number from 0 up`,
  )
  const filters = yield* Timeline.filtersOf(`"${sound.name}"`, options.filters)
  Timeline.registerSound(recorder, sound)
  const start = yield* Timeline.now
  const record: Timeline.OpenSound = {
    sound: sound.name,
    role: sound.role,
    start,
    end: undefined,
    from: Duration.zero,
    gain,
    loop: true,
    filters,
  }
  recorder.sounds.push(record)
  const stop = Effect.map(Timeline.now, (stopped) => {
    if (record.end === undefined) record.end = stopped
  })
  yield* Effect.addFinalizer(() => stop.pipe(Effect.provideService(Timeline.Timeline, recorder)))
  const looping: Looping = { start, stop }
  return looping
})
