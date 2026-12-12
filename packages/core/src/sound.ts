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
import { resample } from "./internal/dsp/resample.ts"
import { passOf } from "./internal/film-sound.ts"
import * as Files from "./internal/files.ts"
import * as Clips from "./internal/footage-clip.ts"
import * as Listening from "./internal/listening.ts"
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
 * import { Sound } from "corte-video"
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
 * import { Sound } from "corte-video"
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
 * import { Sound } from "corte-video"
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
 * import { Film, Sound, Video } from "corte-video"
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
  /**
   * Where the sound's own onsets are placed in the film, from where it's heard from on, heard or not,
   * as `at` places its points: found in the sound itself, so a stop doesn't take one away and nothing
   * else the film plays adds one. `hz` hears only those frequencies as the film plays them, at the
   * placement's `rate`, as `Mix.listen`'s `hz` does: a kick is 30 to 150 Hz. They're found before
   * its gain, fades and filters. A range out of 20 to 20,000 Hz, or whose `from` isn't below its
   * `to`, fails with `Film.InvalidValueError`. Cut on them: `yield* Film.until(onsets[0])`.
   */
  readonly onsets: (options?: {
    readonly hz?: Listening.Hz | undefined
  }) => Effect.Effect<ReadonlyArray<Moment.Moment>, Timeline.InvalidValueError>
}

/**
 * Where a sound is placed: which of its points lines up with now, `sync`, how far off, `offset`, how
 * much of its start isn't heard, `trimStart`, how fast it plays, `rate`, the role it goes out as,
 * `role`, or the group it goes `through`, and its place in the mix: `gain`, `pan`, `fadeIn`, `fadeOut` and `filters`. Its `gain` and
 * its `pan` may move, as points counted from where it's heard from, each at a Duration or at one of
 * its points by name, `"start"`, `"end"` or one it names, so a longer sound or another rate keeps
 * them on it: a car going by is `pan: [["start", -1], ["end", 1]]`.
 *
 * ```ts
 * import { Easing, Foley, Sound } from "corte-video"
 *
 * // Its peak on now, coming from the left, loudest there, gone right by its end.
 * export const by = Sound.play(Foley.whoosh({ length: "1.5 seconds" }), {
 *   sync: "peak",
 *   pan: [["start", -1], ["end", 1, Easing.easeInOut]],
 *   gain: [["start", 0.2], ["peak", 1], ["end", 0.2]],
 *   fadeOut: "0.2 seconds",
 * })
 * ```
 *
 * @category models
 */
export type PlayOptions<P extends string> = Timeline.PlacementOptions<Point<P>> & Timeline.Route & PlayPlace<P>

/** Where a sound plays and how fast: `PlayOptions` past its place in the mix. */
interface PlayPlace<P extends string> {
  /** The point that plays now: the sound's start by default, its end, or one it names. */
  readonly sync?: Point<P> | undefined
  /** From now; negative is before, as a sound that leads into a cut. */
  readonly offset?: Duration.Input | undefined
  /**
   * How much of its start isn't heard, as a song played from its chorus: it's heard from there,
   * which is its `start` now, and its other points stay where they are in it. None by default.
   */
  readonly trimStart?: Duration.Input | undefined
  /**
   * How many of its seconds it plays a film second, from 0.1 to 10: 2 twice as fast and an octave
   * higher, as a tape's. `trimStart` and its points count in its own time, its envelopes and fades
   * in the film's; an envelope's point at one of its points by name is where that point plays.
   */
  readonly rate?: number | undefined
}

// Each decoded file's sound, made once: a film finds one sound under its name however often it's
// played. Kept as naming any point, so it's the sound of whichever points its file names.
const fromFiles = new WeakMap<Assets.DecodedSound, Sound<string>>()

/** Ask for the recording between timeline passes, then use the decoded samples. */
const fileSound = Effect.fnUntraced(function* <P extends string>(file: Assets.SoundFile<P>) {
  const loaded = yield* Assets.Assets
  const decoded = loaded.sounds.get(file.name)
  const requests = yield* Files.Requested
  if (decoded === undefined) {
    if (requests !== undefined && requests.sound === loaded.sounds) {
      const key = "sound/" + file.name
      if (!requests.files.has(key)) requests.files.set(key, file)
      return yield* Effect.interruptible(Effect.never)
    }
    return yield* Timeline.refuse(
      "sound",
      `Include "${file.name}" in the sounds passed to Assets.load for standalone layout`,
    )
  }
  // Values made inside the timeline are constructed again on replay.
  const first = decoded.file
  if (
    first !== file &&
    (!Files.sameFile(first.file, file.file) ||
      first.role !== file.role ||
      first.points.size !== file.points.size ||
      [...first.points].some(([name, point]) => {
        const other = file.points.get(name)
        return other === undefined || !Duration.equals(point, other)
      }))
  ) {
    return yield* Timeline.refuse(
      "sound",
      `Two sound files use "${file.name}" with different files, roles or points: give each sound its own name`,
    )
  }
  if (requests !== undefined && requests.sound === loaded.sounds) requests.used.add(decoded)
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
 * Pass an `Assets.sound` directly. The film decodes it on first use.
 *
 * A gain, a point, a trim or a filter a film can't keep, or conflicting files with the same name,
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

/** A rate a sound plays at, when it's one, as a clip of footage's. */
const rateOf = (sound: Sound, rate: number | undefined): Effect.Effect<number, Timeline.InvalidValueError> =>
  rate === undefined
    ? Effect.succeed(1)
    : Number.isFinite(rate) && rate >= Clips.rates.minimum && rate <= Clips.rates.maximum
      ? Effect.succeed(rate)
      : Timeline.refuse(
          "sound",
          `"${sound.name}" plays at a rate of ${rate}: a rate is from ${Clips.rates.minimum} to ${Clips.rates.maximum}, 1 as it is and 2 twice as fast`,
        )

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
  const rate = yield* rateOf(sound, options.rate)
  // Its own time in the film's: played faster, each of its seconds takes less of the film.
  const inFilm = (duration: Duration.Duration) => Duration.seconds(Duration.toSeconds(duration) / rate)
  // Its points, where an envelope may name them: in the film, from where it's heard.
  const named = new Map<string, Duration.Duration | string>([
    ["start", Duration.zero],
    ["end", inFilm(Duration.subtract(length, trim))],
  ])
  for (const [point, at] of sound.points) {
    const into = Duration.min(at, length)
    named.set(
      point,
      Duration.isLessThan(into, trim)
        ? `${Duration.format(into)} into it, which its trimStart of ${Duration.format(trim)} cuts`
        : inFilm(Duration.subtract(into, trim)),
    )
  }
  const placement = yield* Timeline.placementOf(`"${sound.name}" plays`, `"${sound.name}"`, options, named)
  const route = yield* Timeline.routeOf(`"${sound.name}" plays`, options, sound.role)
  Timeline.registerSound(recorder, sound)
  const here = yield* Timeline.now
  // Where the sound's own start falls, heard or not.
  const zero = Moment.subtract(Moment.add(here, offset), inFilm(synced))
  const start = Moment.add(zero, inFilm(trim))
  const end = Moment.add(zero, inFilm(length))
  const record: Timeline.OpenSound = {
    sound: sound.name,
    ...route,
    start,
    end,
    from: trim,
    ...placement,
    loop: false,
    ...(rate === 1 ? {} : { rate }),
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
  const at = (point: Point<P>) => Moment.add(zero, inFilm(into(point)))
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
      if (record.end === undefined || Moment.isLessThan(here, record.end)) {
        record.end = Moment.max(start, here)
        const rung = Timeline.ringsTo(record, here, end)
        if (rung !== undefined) record.ringsTo = rung
      }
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
    onsets: (options = {}) => onsetsPlaced(sound, options.hz, { zero, trim, rate, inFilm }),
  }
  Timeline.registerListenable(playing, { _tag: "Sound", recorder, record })
  return playing
})

// Each sound's own onsets, in its seconds, by the range heard: a sound is analysed once however
// often it's played.
const ownOnsets = new WeakMap<Sound, Map<string, ReadonlyArray<number>>>()

const onsetsPlaced = Effect.fnUntraced(function* (
  sound: Sound,
  hz: Listening.Hz | undefined,
  placed: {
    readonly zero: Moment.Moment
    readonly trim: Duration.Duration
    readonly rate: number
    readonly inFilm: (duration: Duration.Duration) => Duration.Duration
  },
) {
  const range = hz === undefined ? Listening.audible : yield* Timeline.hzOf("sound", hz)
  const { rate } = placed
  const key = `${rate} ${range.from}-${range.to}`
  const known = ownOnsets.get(sound) ?? new Map<string, ReadonlyArray<number>>()
  ownOnsets.set(sound, known)
  let seconds = known.get(key)
  if (seconds === undefined) {
    // Heard as it plays, at its rate, so `hz` means what it does to `Mix.listen`; then in its own seconds.
    const pass = passOf(sound)
    const played = pass.rate * rate
    const atRate =
      played === Listening.sampleRate ? pass.channels : resample(pass.channels, played, Listening.sampleRate)
    seconds = Listening.onsetsOf(Listening.bandOf(atRate, range), range).map((second) => second * rate)
    known.set(key, seconds)
  }
  const from = Duration.toSeconds(placed.trim)
  return seconds
    .filter((second) => second >= from)
    .map((second) => Moment.add(placed.zero, placed.inFilm(Duration.seconds(second))))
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
 * A loop's place in the mix: `gain`, `pan`, `fadeIn`, `fadeOut`, which starts where its Scope closes
 * or it's stopped and rings past it, by the film's end at the latest, and `filters`; the role it goes
 * out as, `role`, or the group it goes `through`; and how fast it plays, `rate`. Its envelopes' points are Durations from its start,
 * or its `"start"`: its own points repeat, and its end comes when its Scope closes.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Sound, Video } from "corte-video"
 *
 * const Black = Video.view({ name: "Black", view: (h) => h.group() })
 * const hiss = Sound.synth("hiss", { length: "1 second", role: "ambience", render: (t) => Math.sin(t * 9e4) * 0.05 })
 *
 * export const tape = Film.shot(
 *   Black,
 *   Effect.gen(function* () {
 *     yield* Sound.loop(hiss, { gain: 0.6, pan: -0.3, fadeIn: "2 seconds", fadeOut: "3 seconds" })
 *     yield* Effect.sleep("8 seconds")
 *   }),
 * )
 * ```
 *
 * @category models
 */
export type LoopOptions = Timeline.PlacementOptions<"start"> &
  Timeline.Route & {
    /** How many of its seconds it plays a film second, from 0.1 to 10, as `play`'s `rate`. */
    readonly rate?: number | undefined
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
  const rate = yield* rateOf(sound, options.rate)
  // Its points may name its start; it has no end until its Scope closes, and its own points repeat.
  const placement = yield* Timeline.placementOf(
    `"${sound.name}" loops`,
    `"${sound.name}"`,
    options,
    new Map([["start", Duration.zero]]),
  )
  const route = yield* Timeline.routeOf(`"${sound.name}" loops`, options, sound.role)
  Timeline.registerSound(recorder, sound)
  const start = yield* Timeline.now
  const record: Timeline.OpenSound = {
    sound: sound.name,
    ...route,
    start,
    end: undefined,
    from: Duration.zero,
    ...placement,
    loop: true,
    ...(rate === 1 ? {} : { rate }),
  }
  recorder.sounds.push(record)
  const stop = Effect.map(Timeline.now, (stopped) => {
    if (record.end !== undefined) return
    record.end = stopped
    const rung = Timeline.ringsTo(record, stopped, undefined)
    if (rung !== undefined) record.ringsTo = rung
  })
  yield* Effect.addFinalizer(() => stop.pipe(Effect.provideService(Timeline.Timeline, recorder)))
  const looping: Looping = { start, stop }
  Timeline.registerListenable(looping, { _tag: "Sound", recorder, record })
  return looping
})
