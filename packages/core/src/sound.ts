import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Types from "effect/Types"
import type * as Audio from "./audio.ts"
import * as Timeline from "./internal/timeline.ts"
import { mono16 } from "./internal/wav.ts"
import * as Moment from "./moment.ts"

// Sound effects synthesized in TypeScript: no files to find or license, and every render sounds
// the same. Each is a clip, placed by frame like any other.

/**
 * What every sound effect is: a clip for a composition's audio, its WAV made in TypeScript.
 *
 * @category models
 */
export type Clip = typeof Audio.Clip.Encoded

/**
 * When and how loud a sound effect plays: at `startFrame`, or `at` or `after` a cue, `offset` or
 * `gap` frames from it, at `gain`.
 *
 * @category models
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

const sampleRate = 48_000
const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)
const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12)
const attack = (age: number, rate: number) => Math.min(1, age * rate)

/**
 * A sound's value at each age in seconds, with seeded noise from -1 to 1 to hand.
 *
 * @category models
 */
export type Play = (age: number, noise: () => number) => number

/** `seconds` of a sound, from its value at each age in seconds, with seeded noise to hand. */
const synthesize = (seconds: number, play: Play, seed = 1): Uint8Array => {
  let state = seed >>> 0
  const noise = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 0x80_00_00_00 - 1
  }
  const samples = new Float32Array(Math.round(seconds * sampleRate))
  for (let index = 0; index < samples.length; index++) samples[index] = Math.tanh(play(index / sampleRate, noise))
  return mono16(samples, sampleRate)
}

const clip = (bytes: Uint8Array, options: Options): Clip => ({
  source: { kind: "wav", bytes },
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
 * Any sound, from its value at each age in seconds: the clip of a sound effect of your own.
 *
 * @category effects
 */
export const custom = (seconds: number, play: Play, options: Options & { readonly seed?: number } = {}): Clip =>
  clip(synthesize(seconds, play, options.seed), options)

/**
 * Air rushing past, for things that fly in: a swell of noise, `seconds` long.
 *
 * @category effects
 */
export const whoosh = (options: Options & { readonly seconds?: number } = {}): Clip => {
  const seconds = options.seconds ?? 0.45
  return clip(
    synthesize(seconds, (age, noise) => {
      const swell = Math.sin(Math.PI * Math.min(1, age / seconds))
      return noise() * 0.34 * swell * swell * (0.5 + 0.5 * sine(age * (300 + 1400 * age)))
    }),
    options,
  )
}

/**
 * A heavy hit, for things that land: a low thump with a crack on top.
 *
 * @category effects
 */
export const impact = (options: Options = {}): Clip =>
  clip(
    synthesize(
      0.6,
      (age, noise) =>
        (sine(52 * age - 20 * age * age) * 0.9 * Math.exp(-9 * age) + noise() * 0.5 * Math.exp(-38 * age)) *
        attack(age, 2000),
    ),
    options,
  )

/**
 * A short dry click: a key, a switch, a labeler.
 *
 * @category effects
 */
export const click = (options: Options = {}): Clip =>
  clip(
    synthesize(
      0.08,
      (age, noise) =>
        (noise() * 0.6 * Math.exp(-120 * age) + sine(2200 * age) * 0.3 * Math.exp(-90 * age)) * attack(age, 6000),
    ),
    options,
  )

/**
 * A clapperboard closing.
 *
 * @category effects
 */
export const clack = (options: Options = {}): Clip =>
  clip(
    synthesize(
      0.25,
      (age, noise) =>
        (noise() * 0.9 * Math.exp(-90 * age) +
          sine(1900 * age) * 0.35 * Math.exp(-60 * age) +
          sine(95 * age) * 0.6 * Math.exp(-28 * age)) *
        attack(age, 4000),
    ),
    options,
  )

/**
 * A pair of scissors closing.
 *
 * @category effects
 */
export const snip = (options: Options = {}): Clip =>
  clip(
    synthesize(
      0.1,
      (age, noise) =>
        (noise() * 0.5 + sine(5200 * age) * 0.5 + sine(3100 * age) * 0.3) * Math.exp(-60 * age) * attack(age, 8000),
    ),
    options,
  )

/**
 * A blade drawn: a burst of air, then steel ringing.
 *
 * @category effects
 */
export const shing = (options: Options = {}): Clip =>
  clip(
    synthesize(
      1.2,
      (age, noise) =>
        (noise() * 0.5 * Math.exp(-35 * age) +
          (sine(2637 * age) + 0.6 * sine(3951 * age) + 0.4 * sine(5274 * age)) * 0.16 * Math.exp(-3.5 * age)) *
        attack(age, 3000),
    ),
    options,
  )

/**
 * An electric zap.
 *
 * @category effects
 */
export const zap = (options: Options = {}): Clip =>
  clip(
    synthesize(
      0.2,
      (age, noise) => (Math.sign(sine(120 * age)) * 0.22 + noise() * 0.2) * Math.exp(-22 * age) * attack(age, 3000),
    ),
    options,
  )

/**
 * The mains hum winding down as the lights go out.
 *
 * @category effects
 */
export const powerDown = (options: Options = {}): Clip =>
  clip(
    synthesize(
      1.2,
      (age) =>
        (Math.sign(sine(120 * age - 45 * age * age)) * 0.12 + sine(60 * age - 22 * age * age) * 0.3) *
        Math.exp(-2.6 * age),
    ),
    options,
  )

/**
 * A cleaver into a board.
 *
 * @category effects
 */
export const chop = (options: Options = {}): Clip =>
  clip(
    synthesize(
      0.4,
      (age, noise) =>
        ((sine(52 * age - 20 * age * age) * 0.9 * Math.exp(-9 * age) + noise() * 0.5 * Math.exp(-38 * age)) * 0.7 +
          noise() * 0.6 * Math.exp(-70 * age) +
          sine(180 * age) * 0.4 * Math.exp(-30 * age)) *
        attack(age, 5000),
    ),
    options,
  )

/**
 * A cash register: the drawer's clunk, and its bell, twice.
 *
 * @category effects
 */
export const kaching = (options: Options = {}): Clip =>
  clip(
    synthesize(1, (age, noise) => {
      const bell = (late: number) =>
        late <= 0
          ? 0
          : (sine(2093 * late) + 0.7 * sine(2637 * late) + 0.5 * sine(3136 * late)) * 0.13 * Math.exp(-5 * late)
      return noise() * 0.4 * Math.exp(-80 * age) + bell(age - 0.02) + bell(age - 0.14)
    }),
    options,
  )

/**
 * A bright chord, struck note by note: a reveal, a win. `notes` are MIDI numbers, C major by
 * default.
 *
 * @category effects
 */
export const chime = (options: Options & { readonly notes?: ReadonlyArray<number> } = {}): Clip => {
  const notes = options.notes ?? [60, 64, 67, 72, 76]
  return clip(
    synthesize(
      2.2,
      (age) =>
        notes.reduce((sum, note, index) => {
          const late = age - index * 0.035
          if (late <= 0) return sum
          const phase = hertz(note) * late
          return sum + sine(phase + 0.6 * sine(2 * phase) * Math.exp(-4 * late)) * Math.exp(-1.8 * late)
        }, 0) * 0.1,
    ),
    options,
  )
}

/**
 * A tone gliding from one pitch to another, like a slide whistle: `from` and `to` in hertz.
 *
 * @category effects
 */
export const sweep = (
  options: Options & { readonly from?: number; readonly to?: number; readonly seconds?: number } = {},
): Clip => {
  const seconds = options.seconds ?? 0.7
  const from = options.from ?? 1100
  const to = options.to ?? 0
  // The phase is the integral of a frequency gliding linearly from `from` to `to`.
  return clip(
    synthesize(
      seconds,
      (age) => sine(from * age + ((to - from) * age * age) / (2 * seconds)) * 0.4 * Math.sin((Math.PI * age) / seconds),
    ),
    options,
  )
}

/**
 * Noise and pitch rising to a peak at its end, `seconds` long: what builds to a hit.
 *
 * @category effects
 */
export const riser = (options: Options & { readonly seconds?: number } = {}): Clip => {
  const seconds = options.seconds ?? 1.5
  return clip(
    synthesize(seconds, (age, noise) => {
      const rise = age / seconds
      return (noise() * 0.25 + sine(200 * age + 600 * age * rise) * 0.2) * rise * rise
    }),
    options,
  )
}

/**
 * A bubbly pop.
 *
 * @category effects
 */
export const pop = (options: Options = {}): Clip =>
  clip(
    synthesize(0.15, (age) => sine(900 * age - 2000 * age * age) * 0.6 * Math.exp(-30 * age) * attack(age, 4000)),
    options,
  )

// ---------------------------------------------------------------------------
// Sounds as values, for a film's timeline: `Sound.play(thud)` places one at the film's moment now.
// The sound effects above stay clips placed by frame until `Sequence` goes.
// ---------------------------------------------------------------------------

/**
 * The key every `Sound` carries its type parameters under.
 *
 * @category symbols
 */
export const TypeId = "~corte/Sound" as const

/**
 * A sound a film plays: its length, its role in the mix, and points by name inside it that a
 * placement lines up, as a whoosh's `peak` or a door's `slam`. Its samples come from `render`, its
 * value at each age in seconds, with seeded noise to hand.
 *
 * @category models
 */
export interface Sound<out Point extends string = never> {
  readonly [TypeId]: { readonly _Point: Types.Covariant<Point> }
  readonly name: string
  readonly length: Duration.Duration
  readonly role: Timeline.Role
  readonly points: ReadonlyMap<string, Duration.Duration>
  readonly render: Play
  readonly seed: number
}

/**
 * A point of a sound: one it names, or its `start` or `end`, which every sound has.
 *
 * @category type-level
 */
export type Point<P extends string> = P | "start" | "end"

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
 * A film finds each sound by its name: make each once, as a value, and play it as often as it's heard.
 * A function that makes a new one on every call makes two sounds of one name, and the layout fails
 * with a `DuplicateNameError`; give each its own name, `tick-${pitch}`, when they differ.
 *
 * @category constructors
 */
export const synth = <
  const Points extends Readonly<Record<string, Duration.Input>> & { readonly start?: never; readonly end?: never } =
    Record<never, never>,
>(
  name: string,
  options: {
    readonly length: Duration.Input
    readonly role?: Timeline.Role
    readonly points?: Points
    readonly render: Play
    readonly seed?: number
  },
): Sound<Extract<keyof Points, string>> => ({
  [TypeId]: { _Point: identity },
  name,
  length: Duration.fromInputUnsafe(options.length),
  role: options.role ?? "effects",
  points: new Map(Object.entries(options.points ?? {}).map(([point, at]) => [point, Duration.fromInputUnsafe(at)])),
  render: options.render,
  seed: options.seed ?? 1,
})

const identity = <A>(a: A) => a

/** Where a point is inside a sound, from its start. */
const offsetOf = <P extends string>(sound: Sound<P>, point: Point<P> | undefined): Duration.Duration =>
  point === undefined || point === "start"
    ? Duration.zero
    : point === "end"
      ? sound.length
      : (sound.points.get(point) ?? Duration.zero)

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
 * Where a sound is placed: which of its points lines up with now, `sync`, how far off,
 * `offset`, and how loud, `gain`.
 *
 * @category models
 */
export interface PlayOptions<P extends string> {
  /** The point that plays now: the sound's start by default, its end, or one it names. */
  readonly sync?: Point<P>
  /** From now; negative is before, as a sound that leads into a cut. */
  readonly offset?: Duration.Input
  readonly gain?: number
}

/**
 * Starts a sound and goes on at once: sounds overlap what follows. It rings out past the end of its
 * shot if it gets there. What it returns says where it is in the film, so the timeline can wait for
 * one of its points: `yield* Film.until(track.at("drop"))`.
 *
 * @category playing
 */
export const play = Effect.fnUntraced(function* <P extends string>(
  sound: Sound<P>,
  options: PlayOptions<NoInfer<P>> = {},
) {
  const recorder = yield* Timeline.Timeline
  Timeline.registerSound(recorder, sound)
  const here = yield* Timeline.now
  const start = Moment.subtract(
    options.offset === undefined ? here : Moment.add(here, options.offset),
    offsetOf(sound, options.sync),
  )
  const end = Moment.add(start, sound.length)
  const gain = options.gain ?? 1
  if (!Timeline.isGain(gain)) {
    Timeline.invalid(recorder, "gain", `"${sound.name}" plays at a gain of ${gain}: a gain is a number from 0 up`)
  }
  const record: Timeline.OpenSound = {
    sound: sound.name,
    role: sound.role,
    start,
    end,
    from: Duration.zero,
    gain: Timeline.isGain(gain) ? gain : 0,
    loop: false,
  }
  recorder.sounds.push(record)
  const playing: Playing<P> = {
    start,
    end,
    at: (point) => Moment.add(start, offsetOf(sound, point)),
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
 * Starts a sound that repeats, and goes on at once. It plays until the Scope it was started in
 * closes: a shot's, or the film's when it starts outside every shot, as a score does.
 *
 * @category playing
 */
export const loop = Effect.fnUntraced(function* (sound: Sound<string>, options: { readonly gain?: number } = {}) {
  const recorder = yield* Timeline.Timeline
  Timeline.registerSound(recorder, sound)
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
  }
  recorder.sounds.push(record)
  const stop = Effect.map(Timeline.now, (stopped) => {
    if (record.end === undefined) record.end = stopped
  })
  yield* Effect.addFinalizer(() => stop.pipe(Effect.provideService(Timeline.Timeline, recorder)))
  const looping: Looping = { start, stop }
  return looping
})
