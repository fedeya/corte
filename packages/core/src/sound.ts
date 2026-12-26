import type { Channels } from "@corte/assets/internal/media-files"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as MutableHashMap from "effect/MutableHashMap"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Types from "effect/Types"
import type { PlayRange } from "./footage.ts"
import { resample } from "@corte/runtime/Resample"
import { passOf } from "./audio/placements.ts"
import * as Files from "./assets/files.ts"
import { sameFile } from "@corte/assets/internal/files"
import * as Analysis from "@corte/audio/Analysis"
import { sampleRate as mixRate } from "@corte/audio/Signal"
import { rangeOf, rateOf, type Range, type ExactOptions } from "./film/play-range.ts"
import * as Span from "@corte/runtime/Span"
import { InvalidValueError, type Role } from "./film/timing.ts"
import * as Playback from "./audio/playback.ts"
import * as Routing from "./audio/routing.ts"
import * as Timeline from "./film/timeline.ts"
import * as Moment from "./moment.ts"
import * as Assets from "./assets/assets.ts"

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
 * Where a sound's samples come from: its value at each age, made at 48 kHz, or samples at
 * their own rate. Reading `channels` on a generated sound fills them on first use.
 *
 * @category models
 */
export type Source =
  | { readonly _tag: "Synth"; readonly render: Play; readonly seed: number }
  | { readonly _tag: "Samples"; readonly sampleRate: number; readonly channels: Channels }

export type { Channels }

/**
 * A sound a film plays: its length, its role in the mix, points by name inside it that a placement
 * lines up, as a whoosh's `peak` or a door's `slam`, and where its samples come from.
 *
 * `Point` is the points it names. A sound that names more is one that names fewer, so `Sound.Sound`
 * alone, which names none, is any sound, and playing one lines up its `start` or its `end`.
 *
 * @also audio clip
 * @category models
 */
export interface Sound<in Point extends string = never> {
  readonly [TypeId]: { readonly _Point: Types.Contravariant<Point> }
  readonly name: string
  readonly length: Duration.Duration
  readonly role: Role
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
 * @also cue marker, sync point
 * @category type-level
 */
export type Point<P extends string> = P | "start" | "end"

/** Points by name, from a sound's start: never `start` or `end`, which every sound has. */
type Points = Readonly<Record<string, Moment.Span>> & { readonly start?: never; readonly end?: never }

/** The points a sound made with `points` names. */
type Named<P> = Extract<keyof P, string>

// Every variant of a sound family must supply the cues its callers can use.
type WithPoints<P> = [keyof P] extends [never] ? Record<never, never> : { readonly points: P }

/**
 * What a synthesized sound is made of: its length, its role, the points it names, and its value at
 * each age.
 *
 * @category models
 */
export interface SynthOptions<P extends Points> {
  readonly length: Moment.Span
  /** Its place in the mix: effects by default. */
  readonly role?: Role | undefined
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
  options: { readonly role?: Role | undefined; readonly points?: Points | undefined },
  source: Source,
): Sound<P> => ({
  [TypeId]: { _Point: identity },
  name,
  length,
  role: options.role ?? "effects",
  points: new Map(
    Object.entries(options.points ?? {}).map(([point, at]) => [point, Span.durationOf(at, "A sound point")]),
  ),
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
 * @also oscillator, procedural sfx, tone generator
 * @category constructors
 */
export const synth = <const P extends Points = Record<never, never>>(
  name: string,
  options: SynthOptions<P> & WithPoints<P>,
): Sound<Named<P>> =>
  makeSound(name, Span.durationOf(options.length, "Sound.synth length"), options, {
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
 * Return the options of `Sound.synth` or `Sound.generate` for each set of args.
 * Args the Schema rejects make a sound that fails the film when it's played, saying why.
 *
 * @category constructors
 */
export const make = <const Fields extends Args, const P extends Points = Record<never, never>>(
  name: string,
  options: { readonly args: Fields },
  sound: (
    args: Schema.Struct.Type<Fields>,
  ) => WithPoints<P> &
    (
      | (SynthOptions<P> & { readonly channels?: never; readonly sampleRate?: never })
      | (GenerateOptions<P> & { readonly seed?: never })
    ),
): ((args: Schema.Struct.Type<Fields>) => Sound<Named<P>>) => {
  const create = (key: string, args: Schema.Struct.Type<Fields>) => {
    const definition = sound(args)
    return definition.channels === undefined ? synth<P>(key, definition) : generate<P>(key, definition)
  }
  const encode = Schema.encodeResult(Schema.toCodecJson(Schema.Struct(options.args)))
  const made = MutableHashMap.empty<Schema.Struct.Type<Fields>, Sound<Named<P>>>()
  return (args) => {
    const known = MutableHashMap.get(made, args)
    if (Option.isSome(known)) return known.value
    const encoded = encode(args)
    const fresh = Result.isSuccess(encoded)
      ? create(`${name}${describe(encoded.success)}`, args)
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

/** The timing and channel layout of a sound filled on first use.
 * @category models
 */
export type GenerateOptions<P extends Points> = {
  readonly length: Moment.Span
  readonly sampleRate?: number | undefined
  readonly role?: Role | undefined
  readonly points?: P | undefined
} & (
  | { readonly channels: 1; readonly render: (channels: readonly [Float32Array], sampleRate: number) => undefined }
  | {
      readonly channels: 2
      readonly render: (channels: readonly [left: Float32Array, right: Float32Array], sampleRate: number) => undefined
    }
)

/**
 * A mono or stereo sound (effects by default), for a score or an
 * instrument that keeps state between samples. The timeline knows its length
 * without playing it. The first mix, analysis or read of its samples runs
 * `render` once per sound and keeps the result. A silent picture that reads
 * the music still needs its samples.
 *
 * Fill the zeroed channels deterministically, from -1 to 1. Start any state
 * inside the callback. Its return type is `undefined` to rule out asynchronous
 * fills. The rate defaults to
 * 48,000 samples per second. The length is rounded to the nearest sample.
 *
 * ```ts
 * import { Sound } from "corte-video"
 *
 * export const bell = Sound.generate("bell", {
 *   length: "2 seconds",
 *   channels: 2,
 *   render: ([left, right], rate) => {
 *     for (let i = 0; i < left.length; i++) {
 *       const t = i / rate
 *       left[i] = Math.exp(-3 * t) * Math.sin(440 * Math.PI * t)
 *       right[i] = Math.exp(-3 * t) * Math.sin(442 * Math.PI * t)
 *     }
 *   },
 * })
 * ```
 *
 * @also procedural audio
 * @category constructors
 */
export const generate = <const P extends Points = Record<never, never>>(
  name: string,
  options: GenerateOptions<P> & WithPoints<P>,
): Sound<Named<P>> => {
  const rate = options.sampleRate ?? mixRate
  const requested = Span.durationOf(options.length, "Sound.generate length")
  const count = Math.round(Duration.toSeconds(requested) * rate)
  const valid = isRate(rate) && Number.isSafeInteger(count) && count > 0
  const length = valid ? Duration.seconds(count / rate) : Duration.zero
  const render = () => {
    if (!valid) return [new Float32Array(0)] as const
    const left = new Float32Array(count)
    if (options.channels === 1) {
      const mono = [left] as const
      options.render(mono, rate)
      return mono
    }
    const stereo = [left, new Float32Array(count)] as const
    options.render(stereo, rate)
    return stereo
  }
  let samples: Channels | undefined
  return makeSound(name, length, options, {
    _tag: "Samples",
    sampleRate: rate,
    get channels() {
      return (samples ??= render())
    },
  })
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
 * @also pcm buffer, raw audio
 * @category constructors
 */
export const fromSamples = <const P extends Points = Record<never, never>>(
  name: string,
  options: {
    readonly sampleRate: number
    readonly channels: Channels
    readonly role?: Role | undefined
    readonly points?: P | undefined
  } & WithPoints<P>,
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
const lengthOf = (sound: Sound): Effect.Effect<Duration.Duration, InvalidValueError> => {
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

const noPoint = (sound: Sound, point: string | undefined) => {
  const named = [...sound.points.keys()].map((name) => `"${name}"`)
  return `"${sound.name}" has no point "${point}": play it on its "start" or "end"${named.length === 0 ? "" : `, or on ${named.join(", ")}`}`
}

// A span from now, when it's one: an offset past forever, or not a Duration at all, fails.
const offsetFrom = (sound: Sound, offset: Moment.Span): Effect.Effect<Duration.Duration, InvalidValueError> => {
  const span = Span.parse(offset)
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
 * A helper that stops any sound can take `Sound.Playing`. Its `at` and `heard` know only
 * `"start"` and `"end"`. Use `Sound.Playing<"drop">` when the helper needs a point called
 * `"drop"`. `Sound.play` infers the points from the sound.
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
 *     const track = yield* Sound.play(swell, { from: "1 second" })
 *     // A cue stops the swell at 2 s, before its drop: the shot ends there, not at 3 s.
 *     yield* Effect.forkScoped(Effect.andThen(Effect.sleep("2 seconds"), track.stop))
 *     yield* track.heard("drop")
 *   }),
 * )
 * ```
 *
 * @category models
 */
export interface Playing<in P extends string = never> {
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
   * outside the selected range, placed before the film starts, as `sync` can place it, or stopped
   * before it, while waiting or before. A point already heard
   * returns at once.
   */
  readonly heard: (point: Point<P>) => Effect.Effect<Option.Option<Moment.Moment>, never, Timeline.Timeline>
  /**
   * Where the sound's own onsets are placed in the film, within the selected range, including its start and excluding its end,
   * as `at` places its points: found in the sound itself, so a stop doesn't take one away and nothing
   * else the film plays adds one. `hz` hears only those frequencies as the film plays them, at the
   * placement's `rate`, as `Mix.listen`'s `hz` does: a kick is 30 to 150 Hz. They're found before
   * its gain, fades and filters. A range out of 20 to 20,000 Hz, or whose `from` isn't below its
   * `to`, fails with `Film.InvalidValueError`. Cut on them: `yield* Film.until(onsets[0])`.
   */
  readonly onsets: (options?: {
    readonly hz?: Analysis.Hz | undefined
  }) => Effect.Effect<ReadonlyArray<Moment.Moment>, InvalidValueError>
}

/**
 * Which part of a sound plays, as in `Footage.play`: `from` and `to` in the sound, or `length` in
 * the film, at `rate`. The selected part has its own `"start"` and `"end"`. Choose which point
 * lines up with now, `sync`, how far off, `offset`, and the role it goes out as,
 * `role`, or the group it goes `through`, and its place in the mix: `gain`, `pan`, `fadeIn`, `fadeOut` and `filters`. Its `gain` and
 * its `pan` may move, as points counted from where it's heard from, each at a Duration or at one of
 * its points by name, `"start"`, `"end"` or one it names, so a longer sound or another rate keeps
 * them on it: a car going by is `pan: [["start", -1], ["end", 1]]`.
 *
 * ```ts
 * import { Easing, Sound } from "corte-video"
 * import { Foley } from "corte-video/kit"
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
 * @also trim clip, in and out points
 * @category models
 */
export type PlayOptions<P extends string> = PlayRange & { readonly length?: Moment.Span } & Routing.PlacementOptions<
    Point<P>
  > &
  Routing.Route & {
    /** The point that plays now: the clip's start by default, its end, or a named point within it. */
    readonly sync?: Point<P> | undefined
    /** From now, negative for a sound that leads into a cut. */
    readonly offset?: Moment.Span | undefined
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
    (!sameFile(first.file, file.file) ||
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
 * The selected start and end can both anchor `sync` and envelope points, including a named
 * point exactly at the out point. A point there can align the next cut, though `heard` returns
 * `None` for it. No sample at the out point plays.
 *
 * Pass an `Assets.sound` directly. The film decodes it on first use.
 *
 * A gain, a point, a trim or a filter a film can't keep, or conflicting files with the same name,
 * fails it with `Film.InvalidValueError`, and nothing plays.
 *
 * @also one shot
 * @category playing
 */
export function play<
  P extends string,
  S extends Sound<P> | Assets.SoundFile<P>,
  const O extends ExactOptions<PlayOptions<NoInfer<P>>, O>,
>(
  sound: S & (Sound<P> | Assets.SoundFile<P>),
  options?: O,
): Effect.Effect<
  Playing<P>,
  InvalidValueError,
  Timeline.Timeline | (S extends Assets.SoundFile<never> ? Assets.Assets : never)
>
export function play<P extends string>(
  sound: Sound<P> | Assets.SoundFile<P>,
  options: PlayOptions<P> = {},
): Effect.Effect<Playing<P>, InvalidValueError, Timeline.Timeline | Assets.Assets> {
  // A sound file has its file where a sound has its source.
  return "source" in sound
    ? playSound(sound, options)
    : Effect.flatMap(fileSound(sound), (made) => playSound(made, options))
}

const playSound = Effect.fnUntraced(function* <P extends string>(sound: Sound<P>, options: PlayOptions<P>) {
  const recorder = yield* Timeline.Timeline
  const length = yield* lengthOf(sound)
  const range = yield* rangeOf("sound", `"${sound.name}"`, Duration.toSeconds(length), options)
  const { from, to, rate } = range
  // Sync and envelopes use the same points, relative to the selected start in film time.
  const named = range.points
  for (const [point, at] of sound.points) {
    const time = Duration.toSeconds(at)
    named.set(
      point,
      time < from || time > to
        ? `${Duration.format(at)} into it, outside the selected range from ${Duration.format(Duration.seconds(from))} to ${Duration.format(Duration.seconds(to))}`
        : range.at(time),
    )
  }
  const synced = named.get(options.sync ?? "start")
  if (synced === undefined) return yield* Timeline.refuse("sound", noPoint(sound, options.sync))
  if (typeof synced === "string") {
    return yield* Timeline.refuse("sound", `"${sound.name}" plays on "${options.sync}", ${synced}`)
  }
  const offset = options.offset === undefined ? Duration.zero : yield* offsetFrom(sound, options.offset)
  const placement = yield* Routing.placementOf(`"${sound.name}" plays`, `"${sound.name}"`, options, named)
  const route = yield* Routing.routeOf(`"${sound.name}" plays`, options, sound.role)
  Timeline.registerSound(recorder, sound)
  const here = yield* Timeline.now
  const start = Moment.subtract(Moment.add(here, offset), synced)
  const end = Moment.add(start, range.length)
  const record: Timeline.OpenSound = {
    sound: sound.name,
    ...route,
    start,
    end,
    from: Duration.seconds(from),
    ...placement,
    loop: false,
    ...(rate === 1 ? {} : { rate }),
  }
  recorder.sounds.push(record)
  // A point outside the cut still has a position. A point promised by a record may be missing.
  const where = yield* Timeline.here
  const at = (point: Point<P>) => {
    if (point === "start") return start
    if (point === "end") return end
    const found = sound.points.get(point)
    if (found === undefined) {
      recorder.invalid ??= new InvalidValueError({ what: "sound", detail: noPoint(sound, point), ...where })
      return start
    }
    return Moment.add(start, range.at(Duration.toSeconds(found)))
  }
  const { stop, ended, untilOrStopped, endsAt } = yield* Playback.start(record, start, end)
  const playing: Playing<P> = {
    start,
    end,
    at,
    stop,
    ended,
    heard: (point) => {
      const moment = at(point)
      // Outside the clip or before the film begins, the point can never be heard.
      if (Moment.isLessThan(moment, start) || moment.flicks < 0 || !Moment.isLessThan(moment, end)) {
        return Effect.succeedNone
      }
      return Effect.map(untilOrStopped(moment), () =>
        Moment.isLessThan(moment, endsAt()) ? Option.some(moment) : Option.none(),
      )
    },
    onsets: (options = {}) => onsetsPlaced(sound, options.hz, start, range),
  }
  Playback.registerListenable(playing, { _tag: "Sound", recorder, record })
  return playing
})

// Each sound's own onsets, in its seconds, by the range heard: a sound is analysed once however
// often it's played.
const ownOnsets = new WeakMap<Sound, Map<string, ReadonlyArray<number>>>()

const onsetsPlaced = Effect.fnUntraced(function* (
  sound: Sound,
  hz: Analysis.Hz | undefined,
  start: Moment.Moment,
  clip: Range,
) {
  const range = hz === undefined ? Analysis.audible : yield* Playback.hzOf("sound", hz)
  const { rate } = clip
  const key = `${rate} ${range.from}-${range.to}`
  const known = ownOnsets.get(sound) ?? new Map<string, ReadonlyArray<number>>()
  ownOnsets.set(sound, known)
  let seconds = known.get(key)
  if (seconds === undefined) {
    // Heard as it plays, at its rate, so `hz` means what it does to `Mix.listen`; then in its own seconds.
    const pass = passOf(sound)
    const played = pass.rate * rate
    const atRate = played === mixRate ? pass.channels : resample(pass.channels, played, mixRate)
    seconds = Analysis.onsetsOf(atRate, range).map((second) => second * rate)
    known.set(key, seconds)
  }
  return seconds
    .filter((second) => second >= clip.from && second < clip.to)
    .map((second) => Moment.add(start, clip.at(second)))
})

const LoopTypeId = "~corte/Sound/Looping"

/**
 * A sound looping in the film: where it started, and how to stop it before its Scope closes.
 *
 * @category models
 */
export interface Looping {
  readonly [LoopTypeId]: typeof LoopTypeId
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
export type LoopOptions = Routing.PlacementOptions<"start"> &
  Routing.Route & {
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
export function loop<S extends Sound | Assets.SoundFile, const O extends ExactOptions<LoopOptions, O>>(
  sound: S,
  options?: O,
): Effect.Effect<
  Looping,
  InvalidValueError,
  Timeline.Timeline | Scope.Scope | (S extends Assets.SoundFile<never> ? Assets.Assets : never)
>
export function loop(
  sound: Sound | Assets.SoundFile,
  options: LoopOptions = {},
): Effect.Effect<Looping, InvalidValueError, Timeline.Timeline | Scope.Scope | Assets.Assets> {
  return "source" in sound
    ? loopSound(sound, options)
    : Effect.flatMap(fileSound(sound), (made) => loopSound(made, options))
}

const loopSound = Effect.fnUntraced(function* (sound: Sound, options: LoopOptions) {
  const recorder = yield* Timeline.Timeline
  yield* lengthOf(sound)
  if ("from" in options || "to" in options || "length" in options || "trimStart" in options) {
    return yield* Timeline.refuse("sound", `"${sound.name}" loops the whole sound: use Sound.play to select a range`)
  }
  const rate = yield* rateOf("sound", `"${sound.name}"`, options.rate)
  // Its points may name its start; it has no end until its Scope closes, and its own points repeat.
  const placement = yield* Routing.placementOf(
    `"${sound.name}" loops`,
    `"${sound.name}"`,
    options,
    new Map([["start", Duration.zero]]),
  )
  const route = yield* Routing.routeOf(`"${sound.name}" loops`, options, sound.role)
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
  Playback.inGroup(recorder, record)
  const stop = Effect.map(Timeline.now, (stopped) => {
    if (record.end !== undefined) return
    record.end = stopped
    const rung = Playback.ringsTo(record, stopped, undefined)
    if (rung !== undefined) record.ringsTo = rung
  })
  yield* Effect.addFinalizer(() => stop.pipe(Effect.provideService(Timeline.Timeline, recorder)))
  const looping: Looping = { [LoopTypeId]: LoopTypeId, start, stop }
  Playback.registerListenable(looping, { _tag: "Sound", recorder, record })
  return looping
})
