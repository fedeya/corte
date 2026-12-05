import { Effect, Schema } from "effect"
import { Film, Foley, Moment, Sound, Speech } from "corte"
import { frames } from "./timeline.ts"

// Who says what, and every sound, shot by shot: each shot's script runs from its first frame, in
// film time, where `yield*` is "then" and `Effect.sleep` a pause. A line lasts as long as its take,
// and what comes after it waits for it, so nothing is counted by hand and everything moves when a
// line changes. Each script returns what its shot's picture keys to: the moment of a hit, where a
// line is said.
//
// The words below are placeholders that say what each shot is for. Replace them with the
// script's, cast the voices (references/sound.md, Voices), and run `corte timeline` to see how
// long each line turned out once said.

/** A voice is a role: who says the lines. Its speaker names it in the captions. */
export class Narrator extends Speech.Voice<Narrator>()("film/Narrator", { speaker: "NARRATOR" }) {}

/**
 * Who plays each voice. Cast them for this film: these are only so the template runs. `Film.ts`
 * spreads it into `Composition.provide([..., ...cast])`; passed whole, a readonly list doesn't
 * type-check.
 */
export const cast = [Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.95 }))] as const

/** Where a line is said, from its start to its end: what a picture keys to. */
export const Said = Schema.Struct({ start: Moment.Moment, end: Moment.Moment })

/** Says a line, waits until it's said, and gives where it was said. */
const say = (text: string, options?: Speech.Voice.SayOptions) =>
  Effect.map(Narrator.say(text, options), ({ start, end }) => ({ start, end }))

/** The hook: the title punches in on its first frame, with a hit two frames later, so the eye leads the ear. */
export const hook = Effect.gen(function* () {
  const punch = yield* Film.now
  yield* Sound.play(Foley.impact(), { offset: frames(2), gain: 0.7 })
  yield* Effect.sleep(frames(10))
  yield* say("This is the hook.")
  return { punch }
})

/** The turn: one thing said, then the change, each line where the picture changes. */
export const turn = Effect.gen(function* () {
  yield* Effect.sleep(frames(6))
  const setup = yield* say("This shot says one thing,")
  yield* Effect.sleep(frames(6))
  const change = yield* say("and then it changes.")
  return { setup, change }
})

/** The button: a pause, then the payoff, and a hit as it starts. */
export const button = Effect.gen(function* () {
  yield* Effect.sleep(frames(4))
  yield* say("Then a pause.")
  yield* Effect.sleep(frames(20))
  yield* Sound.play(Foley.impact(), { offset: frames(2), gain: 0.9 })
  const payoff = yield* say("And the payoff.")
  return { payoff }
})

/** The landing says nothing: the picture calls back to the hook. */
export const landing = Effect.void
