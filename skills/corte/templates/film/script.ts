import { Effect } from "effect"
import { Film, Sound, Speech, Tempo } from "corte-video"
import { Foley } from "corte-video/kit"
import type { Moment } from "corte-video"

// Who says what, and every sound, shot by shot: each shot's script runs from its first frame, in
// film time, where `yield*` is "then" and `Effect.sleep` a pause. A line lasts as long as its take,
// and what comes after it waits for it, so nothing is counted by hand and everything moves when a
// line changes. Each script returns what its shot's picture keys to: the moment of a hit, where a
// line is said.
//
// A script counts no frames: a pause is in seconds, a wait in the music is in beats (`Tempo.next`,
// `Tempo.beats`), and a moment the picture and a sound share is a mark the script takes and returns,
// `yield* Film.now`. A view draws by the mark: a window that opens on it,
// `{ start: mark, length: "0.4 seconds" }`, or the seconds since it, `Video.since(now, mark)`.
//
// The words below are placeholders that say what each shot is for. Replace them with the
// script's, cast the voices (references/sound.md, Voices), and run `corte timeline` to see how
// long each line turned out once said.

/** A voice is a role: who says the lines. Its speaker names it in the captions. */
export class Narrator extends Speech.Voice<Narrator>()("film/Narrator", { speaker: "NARRATOR" }) {}

/**
 * Who plays each voice. Cast them for this film: these are only so the template runs. `Film.ts`
 * spreads it into `Film.provide([...cast])`; passed whole, a readonly list doesn't type-check.
 */
export const cast = [Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.95 }))] as const

/** Says a line, waits until it's said, and gives where it was said, from its start to its end: what a picture keys to. */
const say = (text: string, options?: Speech.Voice.SayOptions) =>
  Effect.map(Narrator.say(text, options), ({ start, end }): Moment.Range => ({ start, end }))

/**
 * The hook: the title punches in on its first frame, `punch`, with a hit 70 milliseconds later (two
 * frames at 30 fps), so the eye leads the ear.
 */
export const hook = Effect.gen(function* () {
  const punch = yield* Film.now
  yield* Sound.play(Foley.impact(), { offset: "70 millis", gain: 0.7 })
  yield* Effect.sleep("0.3 seconds")
  yield* say("This is the hook.")
  return { punch }
})

/** The turn: one thing said, then the change, each line where the picture changes. */
export const turn = Effect.gen(function* () {
  yield* Effect.sleep("0.2 seconds")
  const setup = yield* say("This shot says one thing,")
  yield* Effect.sleep("0.2 seconds")
  const change = yield* say("and then it changes.")
  return { setup, change }
})

/**
 * The button: a pause of at least half a second, then the hit on the next beat, `hit`, which the
 * picture slams in on and the sound lands 70 milliseconds after, and the payoff said once it has:
 * the picture keys to the hit, so the hit is what it returns.
 */
export const button = Effect.gen(function* () {
  yield* Effect.sleep("0.15 seconds")
  yield* say("Then a pause.")
  yield* Effect.sleep("0.5 seconds")
  yield* Tempo.next("beat")
  const hit = yield* Film.now
  yield* Sound.play(Foley.impact(), { offset: "70 millis", gain: 0.9 })
  yield* Effect.sleep("0.3 seconds")
  yield* say("And the payoff.")
  return { hit }
})
