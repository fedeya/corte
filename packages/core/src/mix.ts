import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import { Filter, gainOf, now, type PlacementOptions, refuse, type Role, Timeline } from "./internal/timeline.ts"

// The mix over time: a role fades to a gain from now, as a DAW's automation lane; where a sound, a
// clip or a line is placed in it, its gain and pan moving or not; and the filters it goes through
// before it's mixed, as a channel strip's inserts. Chains of them made
// for a voice, a radio or a hall, are in `Futz`.

export { Filter, Role } from "./internal/timeline.ts"
export type { Envelope, Fade, Level, Point } from "./internal/level.ts"

/**
 * Where a sound, a clip or a line plays in the mix, said where it's placed: `gain`, from 0 up, and
 * `pan`, from -1, left, to 1, right, each a number or an `Envelope` counted from where it starts;
 * `fadeIn` and `fadeOut` at its edges, before its filters, so a reverb's tail still rings out; and the
 * `filters` it goes through. A gain moves in decibels, so a fade sounds even. Stopped before its end,
 * or a loop whose Scope closes, it fades out over `fadeOut` from there, ringing past the stop.
 *
 * ```ts
 * import { Foley, Sound } from "corte"
 *
 * // A car going by: in from the left, loudest in the middle, out to the right.
 * export const by = Sound.play(Foley.whoosh(), {
 *   pan: [["0 seconds", -1], ["2 seconds", 1, "easeInOut"]],
 *   gain: [["0 seconds", 0.3], ["1 second", 1], ["2 seconds", 0.3]],
 * })
 * ```
 *
 * @category models
 */
export type Placement = PlacementOptions

// Built unchecked: the film checks every filter a sound or a line goes through, and fails with a
// readable error naming it, where a Schema's `make` would throw.
const unchecked = { disableChecks: true }

/**
 * Cuts what is below `frequency`, in hertz, from 20 to 20,000: thinner, as through a small speaker.
 *
 * @category filters
 */
export const highpass = (frequency: number): Filter => Filter.cases.Highpass.make({ frequency }, unchecked)

/**
 * Cuts what is above `frequency`, in hertz, from 20 to 20,000: duller, as through a wall.
 *
 * ```ts
 * import { Foley, Mix, Sound } from "corte"
 *
 * export const muffled = Sound.play(Foley.impact(), { filters: [Mix.lowpass(900)] })
 * ```
 *
 * @category filters
 */
export const lowpass = (frequency: number): Filter => Filter.cases.Lowpass.make({ frequency }, unchecked)

/**
 * Breaks it up, `amount` from 0, clean, to 1, broken: a cheap speaker pushed too far.
 *
 * @category filters
 */
export const drive = (amount: number): Filter => Filter.cases.Drive.make({ amount }, unchecked)

/**
 * Repeats it `delay` later, from 10 milliseconds to 2 seconds, each repeat `decay` as loud as the
 * one before, from 0 to 1: a canyon, a slapback. A room rings with `reverb` instead.
 *
 * @category filters
 */
export const echo = (options: { readonly delay: Duration.Input; readonly decay: number }): Filter =>
  Filter.cases.Echo.make({ delay: Duration.fromInputUnsafe(options.delay), decay: options.decay }, unchecked)

/**
 * Raises or lowers by `gain` decibels, from -24 to 24, a band around `frequency`, in hertz, `width`
 * octaves wide, from 0.1 to 4, one by default: a nasal honk at 1,000 Hz, a chest at 150.
 *
 * @category filters
 */
export const eq = (options: {
  readonly frequency: number
  readonly gain: number
  readonly width?: number | undefined
}): Filter =>
  Filter.cases.Eq.make({ frequency: options.frequency, gain: options.gain, width: options.width ?? 1 }, unchecked)

/**
 * Keeps `bits` bits of each sample, from 1 to 16, and `sampleRate` samples a second, from 1,000 to 48,000,
 * 48,000 by default: the grain of a toy, a game console, a robot.
 *
 * @category filters
 */
export const crush = (options: { readonly bits: number; readonly sampleRate?: number | undefined }): Filter =>
  Filter.cases.Crush.make({ bits: options.bits, sampleRate: options.sampleRate ?? 48_000 }, unchecked)

/**
 * Evens out its loud and quiet parts, `amount` from 0, untouched, to 1, flat and close: a radio
 * host, a voice in your ear.
 *
 * @category filters
 */
export const compress = (amount: number): Filter => Filter.cases.Compress.make({ amount }, unchecked)

/**
 * Rings in a space whose sound dies away over `tail`, from 100 milliseconds, a small room, to 10
 * seconds, a cathedral, `wet` from 0, dry, to 1, all space, 0.5 by default. Its tail rings on past
 * the sound's end.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Mix, Speech } from "corte"
 *
 * class Priest extends Speech.Voice<Priest>()("film/Priest") {}
 *
 * export const sermon = Effect.asVoid(Priest.say("Let us pray.", { filters: [Mix.reverb({ tail: "4 seconds" })] }))
 * ```
 *
 * @category filters
 */
export const reverb = (options: { readonly tail: Duration.Input; readonly wet?: number | undefined }): Filter =>
  Filter.cases.Reverb.make({ tail: Duration.fromInputUnsafe(options.tail), wet: options.wet ?? 0.5 }, unchecked)

/**
 * Moves it `semitones` up or down, from -12 to 12, at its own speed: a monster at -7, a chipmunk at
 * 9.
 *
 * @category filters
 */
export const pitch = (semitones: number): Filter => Filter.cases.Pitch.make({ semitones }, unchecked)

/**
 * Swells and dips its loudness `frequency` times a second, from 0.1 to 20, `depth` from 0, steady, to 1,
 * to silence: a wobbling signal, a ghost.
 *
 * @category filters
 */
export const tremolo = (options: { readonly frequency: number; readonly depth: number }): Filter =>
  Filter.cases.Tremolo.make({ frequency: options.frequency, depth: options.depth }, unchecked)

/**
 * Fades every sound of `role` to the gain `to`, from now, over `over`: at once without it. Inside
 * `Film.nest` it fades the nest's own sounds, in the nest's time, wherever the film plays it. A gain
 * below 0 or an `over` that isn't a finite Duration fails it with `Film.InvalidValueError`.
 *
 * @category mixing
 */
export const fade = Effect.fnUntraced(function* (
  role: Role,
  options: { readonly to: number; readonly over?: Duration.Input | undefined },
) {
  const recorder = yield* Timeline
  const to = yield* gainOf(options.to, `A fade of ${role} to ${options.to}: a gain is a number from 0 up`)
  const over = options.over === undefined ? Option.some(Duration.zero) : Duration.fromInput(options.over)
  if (Option.isNone(over) || !Duration.isFinite(over.value) || Duration.isNegative(over.value)) {
    return yield* refuse(
      "fade",
      `A fade of ${role} over ${String(options.over)}: a fade takes a finite Duration, or none`,
    )
  }
  recorder.fades.push({ role, at: yield* now, to, over: over.value })
})
