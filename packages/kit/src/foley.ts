import * as Duration from "effect/Duration"
import * as Schema from "effect/Schema"
import * as Sound from "@corte/core/Sound"
import type * as Moment from "@corte/core/Moment"

// A catalog of sound effects, as `GoogleFonts` is of fonts: each one is made with `Sound.make`, from
// corte's public API and nothing else, so any of them can be copied out and changed. Each is a
// function of its options, and the same options give the same sound, named under `corte/` so it's
// never a sound of yours.

const readLength = Schema.decodeUnknownSync(Schema.Union([Schema.Duration, Schema.DurationFromString]))
const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)
const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12)
const attack = (age: number, rate: number) => Math.min(1, age * rate)

const Rate = Schema.Finite.check(Schema.isBetween({ minimum: 0.1, maximum: 10 }))
const Positive = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))

/**
 * How fast a struck sound is played, as a tape is and as `Footage`'s `rate` plays a video's sound:
 * `rate` 1 as it was made, 2 twice as fast, an octave up and half as long, 0.5 an octave down and
 * twice as long, from 0.1 to 10. To move a sound's pitch and keep its length, use `Mix.pitch`.
 *
 * @category models
 */
export interface Struck {
  readonly rate?: number | undefined
}

// Options left out, or given as their defaults, are left out of the args, so the sound made as it was
// is named by its kind alone: `corte/impact`, and `corte/impact (rate: 2)` an octave up.
const given = <A>(value: A | undefined, otherwise: A): A | undefined => (value === otherwise ? undefined : value)

// A struck sound, `seconds` long at rate 1, that a rate plays faster or slower.
const struck = (name: string, seconds: number, render: Sound.Play) => {
  const kind = Sound.make(`corte/${name}`, { args: { rate: Schema.optionalKey(Rate) } }, ({ rate = 1 }) => ({
    length: Duration.seconds(seconds / rate),
    render: (age, noise) => render(age * rate, noise),
  }))
  return (options: Struck = {}): Sound.Sound => {
    const rate = given(options.rate, 1)
    return kind(rate === undefined ? {} : { rate })
  }
}

// A whoosh rises to its peak faster than it falls from it, so the frame its peak is in is louder than
// the one before it: played on a cut, it's loudest on the cut's frame, or the frame after when the
// cut falls in the last seventh of its frame, never a frame early.
const whooshes = Sound.make("corte/whoosh", { args: { length: Schema.DurationFromString } }, ({ length }) => {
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
 * ```ts
 * import { Effect } from "effect"
 * import { Sound } from "corte-video"
 * import { Foley } from "corte-video/kit"
 *
 * // Loudest on the frame the next shot cuts in.
 * export const swish = Effect.gen(function* () {
 *   yield* Effect.sleep("2 seconds")
 *   yield* Sound.play(Foley.whoosh({ length: "0.6 seconds" }), { sync: "peak" })
 * })
 * ```
 *
 * @also swoosh, swish, transition sfx
 * @category air
 */
export const whoosh = (options: { readonly length?: Moment.Span | undefined } = {}): Sound.Sound<"peak"> =>
  whooshes({ length: readLength(options.length ?? "450 millis") })

const risers = Sound.make("corte/riser", { args: { length: Schema.DurationFromString } }, ({ length }) => {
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
 * @category air
 */
export const riser = (options: { readonly length?: Moment.Span | undefined } = {}): Sound.Sound =>
  risers({ length: readLength(options.length ?? "1500 millis") })

/**
 * A heavy hit, for things that land: a low thump with a crack on top. Its hit is its start.
 *
 * ```ts
 * import { Sound } from "corte-video"
 * import { Foley } from "corte-video/kit"
 *
 * // A lighter one, a fifth up.
 * export const land = Sound.play(Foley.impact({ rate: 1.5 }))
 * ```
 *
 * @also thud, boom
 * @category hits
 */
export const impact = struck(
  "impact",
  0.6,
  (age, noise) =>
    (sine(52 * age - 20 * age * age) * 0.9 * Math.exp(-9 * age) + noise() * 0.5 * Math.exp(-38 * age)) *
    attack(age, 2000),
)

/**
 * A cleaver into a board.
 *
 * @category hits
 */
export const chop = struck(
  "chop",
  0.4,
  (age, noise) =>
    ((sine(52 * age - 20 * age * age) * 0.9 * Math.exp(-9 * age) + noise() * 0.5 * Math.exp(-38 * age)) * 0.7 +
      noise() * 0.6 * Math.exp(-70 * age) +
      sine(180 * age) * 0.4 * Math.exp(-30 * age)) *
    attack(age, 5000),
)

/**
 * A clapperboard closing.
 *
 * @also slate
 * @category hits
 */
export const clack = struck(
  "clack",
  0.25,
  (age, noise) =>
    (noise() * 0.9 * Math.exp(-90 * age) +
      sine(1900 * age) * 0.35 * Math.exp(-60 * age) +
      sine(95 * age) * 0.6 * Math.exp(-28 * age)) *
    attack(age, 4000),
)

/**
 * A short dry click: a key, a switch, a labeler.
 *
 * @also button tap, keyboard, mouse click
 * @category clicks
 */
export const click = struck(
  "click",
  0.08,
  (age, noise) =>
    (noise() * 0.6 * Math.exp(-120 * age) + sine(2200 * age) * 0.3 * Math.exp(-90 * age)) * attack(age, 6000),
)

/**
 * A pair of scissors closing.
 *
 * @category clicks
 */
export const snip = struck(
  "snip",
  0.1,
  (age, noise) =>
    (noise() * 0.5 + sine(5200 * age) * 0.5 + sine(3100 * age) * 0.3) * Math.exp(-60 * age) * attack(age, 8000),
)

/**
 * A bubbly pop.
 *
 * @category clicks
 */
export const pop = struck(
  "pop",
  0.15,
  (age) => sine(900 * age - 2000 * age * age) * 0.6 * Math.exp(-30 * age) * attack(age, 4000),
)

/**
 * A blade drawn: a burst of air, then steel ringing.
 *
 * @also sword, knife unsheathe, metallic swish
 * @category metal
 */
export const shing = struck(
  "shing",
  1.2,
  (age, noise) =>
    (noise() * 0.5 * Math.exp(-35 * age) +
      (sine(2637 * age) + 0.6 * sine(3951 * age) + 0.4 * sine(5274 * age)) * 0.16 * Math.exp(-3.5 * age)) *
    attack(age, 3000),
)

const registers = Sound.make(
  "corte/kaching",
  { args: { rate: Schema.optionalKey(Rate), strikes: Schema.optionalKey(Positive) } },
  ({ rate = 1, strikes = 2 }) => {
    const bell = (late: number) =>
      late <= 0
        ? 0
        : (sine(2093 * late) + 0.7 * sine(2637 * late) + 0.5 * sine(3136 * late)) * 0.13 * Math.exp(-5 * late)
    return {
      length: Duration.seconds((0.76 + 0.12 * strikes) / rate),
      render: (age, noise) => {
        const at = age * rate
        let rung = noise() * 0.4 * Math.exp(-80 * at)
        for (let strike = 0; strike < strikes; strike++) rung += bell(at - 0.02 - 0.12 * strike)
        return rung
      },
    }
  },
)

/**
 * A cash register: the drawer's clunk, and its bell, `strikes` times, twice by default.
 *
 * ```ts
 * import { Sound } from "corte-video"
 * import { Foley } from "corte-video/kit"
 *
 * // Higher, and struck once.
 * export const sold = Sound.play(Foley.kaching({ rate: 1.5, strikes: 1 }))
 * ```
 *
 * @also cha-ching, money sound
 * @category metal
 */
export const kaching = (options: Struck & { readonly strikes?: number | undefined } = {}): Sound.Sound => {
  const rate = given(options.rate, 1)
  const strikes = given(options.strikes, 2)
  return registers({ ...(rate === undefined ? {} : { rate }), ...(strikes === undefined ? {} : { strikes }) })
}

const chimes = Sound.make("corte/chime", { args: { notes: Schema.Array(Schema.Finite) } }, ({ notes }) => ({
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
 * @also ding, success sound
 * @category tones
 */
export const chime = (options: { readonly notes?: ReadonlyArray<number> | undefined } = {}): Sound.Sound =>
  chimes({ notes: options.notes ?? [60, 64, 67, 72, 76] })

const sweeps = Sound.make(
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
 * @also glissando
 * @category tones
 */
export const sweep = (
  options: {
    readonly from?: number | undefined
    readonly to?: number | undefined
    readonly length?: Moment.Span | undefined
  } = {},
): Sound.Sound =>
  sweeps({ from: options.from ?? 1100, to: options.to ?? 0, length: readLength(options.length ?? "700 millis") })

/**
 * An electric zap.
 *
 * @category electric
 */
export const zap = struck(
  "zap",
  0.2,
  (age, noise) => (Math.sign(sine(120 * age)) * 0.22 + noise() * 0.2) * Math.exp(-22 * age) * attack(age, 3000),
)

/**
 * The mains hum winding down as the lights go out.
 *
 * @category electric
 */
export const powerDown = struck(
  "powerDown",
  1.2,
  (age) =>
    (Math.sign(sine(120 * age - 45 * age * age)) * 0.12 + sine(60 * age - 22 * age * age) * 0.3) * Math.exp(-2.6 * age),
)
