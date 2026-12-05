import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import { Filter, gainOf, now, refuse, type Role, Timeline } from "./internal/timeline.ts"

// The mix over time: a role fades to a gain from now, as a DAW's automation lane, and the filters a
// sound or a line goes through before it's mixed, as a channel strip's inserts.

export { Filter, Role } from "./internal/timeline.ts"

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
 * import { Mix, Sound } from "corte"
 *
 * export const muffled = Sound.play(Sound.impact, { filters: [Mix.lowpass(900)] })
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
 * one before, from 0 to 1: a room, a canyon.
 *
 * @category filters
 */
export const echo = (options: { readonly delay: Duration.Input; readonly decay: number }): Filter =>
  Filter.cases.Echo.make({ delay: Duration.fromInputUnsafe(options.delay), decay: options.decay }, unchecked)

/**
 * A voice through a megaphone: thin, loud and a little broken.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Mix, Speech } from "corte"
 *
 * class Arcade extends Speech.Voice<Arcade>()("film/Arcade") {}
 *
 * export const ready = Effect.asVoid(Arcade.say("Player one. Ready!", { filters: Mix.megaphone }))
 * ```
 *
 * @category filters
 */
export const megaphone: ReadonlyArray<Filter> = [highpass(550), lowpass(3400), drive(0.6)]

/**
 * A voice on the radio.
 *
 * @category filters
 */
export const radio: ReadonlyArray<Filter> = [highpass(250), lowpass(5000), drive(0.2)]

/**
 * A voice on the phone.
 *
 * @category filters
 */
export const telephone: ReadonlyArray<Filter> = [highpass(400), lowpass(3200)]

/**
 * A voice in a big empty hall.
 *
 * @category filters
 */
export const hall: ReadonlyArray<Filter> = [echo({ delay: "90 millis", decay: 0.4 })]

/**
 * Fades every sound of `role` to the gain `to`, from now, over `over`: at once without it. A gain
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
