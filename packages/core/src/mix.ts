import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type { Level, Time } from "./internal/level.ts"
import type { Filter } from "./internal/mix-filter.ts"
import { gainOf, now, refuse, type Role, Timeline } from "./internal/timeline.ts"

// The mix over time: a role fades to a gain from now, as a DAW's automation lane; where a sound, a
// clip or a line is placed in it, its gain and pan moving or not; and the filters it goes through
// before it's mixed, as a channel strip's inserts, each knob a number or an envelope as a gain is.
// Chains of them made for a voice, a radio or a hall, are in `Futz`.

export { type PlacementOptions, Role } from "./internal/timeline.ts"
export type { Envelope, Fade, Level, Point } from "./internal/level.ts"
export type { Filter } from "./internal/mix-filter.ts"

// A filter's knobs are numbers or envelopes, `Level`, whose points may name the points of what it's
// placed on: the film checks each where it's played, and fails with a readable error naming it.

/**
 * Cuts what is below `frequency`, in hertz, from 20 to 20,000: thinner, as through a small speaker.
 *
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
 * import { Foley, Mix, Sound } from "corte"
 *
 * export const muffled = Sound.play(Foley.impact(), { filters: [Mix.lowpass(900)] })
 *
 * // Through a wall, then the door opens at its peak.
 * export const opened = Sound.play(Foley.whoosh({ length: "2 seconds" }), {
 *   filters: [Mix.lowpass([["start", 400], ["peak", 12_000, "easeIn"]])],
 * })
 * ```
 *
 * @category filters
 */
export const lowpass = <At extends string = never>(
  frequency: Level<At>,
): Extract<Filter<At>, { readonly _tag: "Lowpass" }> => ({ _tag: "Lowpass", frequency })

/**
 * Raises or lowers by `gain` decibels, from -24 to 24, a band around `frequency`, in hertz, `width`
 * octaves wide, from 0.1 to 4, one by default: a nasal honk at 1,000 Hz, a chest at 150.
 *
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
 * Evens out its loud and quiet parts, `amount` from 0, untouched, to 1, flat and close: a radio
 * host, a voice in your ear.
 *
 * @category filters
 */
export const compress = <At extends string = never>(
  amount: Level<At>,
): Extract<Filter<At>, { readonly _tag: "Compress" }> => ({ _tag: "Compress", amount })

/**
 * Silences it while it's quieter than `threshold` decibels, from -80 to 0, opening at once when it's
 * louder and closing over `release`, from 5 milliseconds to 2 seconds, a tenth of a second by default:
 * the room's hiss between a voice's words, the tail of a drum.
 *
 * @category filters
 */
export const gate = <At extends string = never>(options: {
  readonly threshold: Level<At>
  readonly release?: Time | undefined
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
 * import { Assets, Mix, Sound } from "corte"
 *
 * const Rain = Assets.sound("Rain", new URL("./rain.wav", import.meta.url), { role: "ambience" })
 *
 * export const steady = Sound.loop(Rain, { filters: [Mix.loudness(-30)] })
 * ```
 *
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
  readonly delay: Time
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
 * import { Mix, Speech } from "corte"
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
  readonly tail: Time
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
 * @category filters
 */
export const pitch = <At extends string = never>(
  semitones: Level<At>,
): Extract<Filter<At>, { readonly _tag: "Pitch" }> => ({ _tag: "Pitch", semitones })

/**
 * Swells and dips its loudness `frequency` times a second, from 0.1 to 20, `depth` from 0, steady, to 1,
 * to silence: a wobbling signal, a ghost.
 *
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
 * Fades every sound of `role` to the gain `to`, from now, over `over`: at once without it. Inside
 * `Film.nest` it fades the nest's own sounds, in the nest's time, wherever the film plays it. A gain
 * below 0 or an `over` that isn't a finite Duration fails it with `Film.InvalidValueError`.
 *
 * Its gain moves in a straight line, where a placement's `gain` points and its fades move in
 * decibels: halfway from 1 to 0 it's 0.5, about -6 dB, where a placement's is -30 dB. It turns each
 * sound after its filters, as a fader's automation comes after a channel's inserts, so a
 * `Mix.loudness`, a `Mix.gate` or a `Mix.compress` doesn't hear it: a reverb's tail fades with it.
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
