import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import { invalid, isGain, now, type Role, Timeline } from "./internal/timeline.ts"

// The mix over time: a role fades to a gain from now, as a DAW's automation lane.

export { Role } from "./internal/timeline.ts"

/**
 * Fades every sound of `role` to the gain `to`, from now, over `over`: at once without it.
 *
 * @category mixing
 */
export const fade = Effect.fnUntraced(function* (
  role: Role,
  options: { readonly to: number; readonly over?: Duration.Input | undefined },
) {
  const recorder = yield* Timeline
  if (!isGain(options.to)) invalid(recorder, "fade", `A fade of ${role} to ${options.to}: a gain is a number from 0 up`)
  recorder.fades.push({
    role,
    at: yield* now,
    to: isGain(options.to) ? options.to : 0,
    over: options.over === undefined ? Duration.zero : Duration.fromInputUnsafe(options.over),
  })
})
