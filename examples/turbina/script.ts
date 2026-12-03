import { Duration, Effect, Schema } from "effect"
import { Film, Mix, Moment, Sound, Speech, Tempo } from "corte"
import * as Sounds from "./sounds.ts"
import { moo, voiceWav } from "./synth.ts"
import { frames, type ShotName, shot } from "./timeline.ts"

// Who says what, and every sound that happens, shot by shot. Each shot's script runs from its first
// frame, in film time, where `yield*` is "then" and `Effect.sleep` a pause: a line lasts as long as
// its take and what follows waits for it; a sound starts and the script goes on. Each returns what
// its shot's picture keys to: where a line was said, where a sound is heard, where the beat comes
// in. The narrator is a British nature documentary; the fox is from round here; Spot says one
// thing, synthesized like the rest of her.

export class Narrator extends Speech.Voice<Narrator>()("turbina/Narrator", { speaker: "NARRATOR" }) {}
export class Fox extends Speech.Voice<Fox>()("turbina/Fox", { speaker: "FOX" }) {}
export class Cow extends Speech.Voice<Cow>()("turbina/Cow", { speaker: "SPOT" }) {}

/** Who plays each voice: Kokoro, Supertonic in Spanish, and Spot's own moo for whatever she says. */
export const cast = [
  Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.92 })),
  Fox.toLayer(Speech.model("supertonic-3", { voice: "M2", language: "es" })),
  Cow.toLayer({ speak: (lines) => Effect.succeed(lines.map(() => voiceWav(1.2, () => moo(1.2, 1.15)))) }),
] as const

/** Where a line is said, from its start to its end: what a picture keys to. */
export const Said = Schema.Struct({ start: Moment.Moment, end: Moment.Moment })

const said = ({ start, end }: typeof Said.Type) => ({ start, end })

/**
 * The narrator says a line, and the script waits until he has, unless `wait` is false. Well over
 * the score: corte listen measured him buried under the acid at the first gain.
 */
const say = (
  text: string,
  options: { readonly speed?: number; readonly gain?: number; readonly wait?: boolean } = {},
) => Effect.map(Narrator.say(text, { speed: options.speed, gain: options.gain ?? 2.2, wait: options.wait }), said)

/** Waits for where a shot's beats start, sets its tempo there, and gives that moment: its first beat. */
const beatComesIn = (name: ShotName, start: Moment.Moment) =>
  Effect.gen(function* () {
    const { seconds = 0, bpm } = shot(name)
    yield* Film.until(Moment.add(start, Duration.seconds(seconds)))
    if (bpm !== undefined) yield* Tempo.set({ bpm })
    return yield* Film.now
  })

export const pampas = Effect.gen(function* () {
  yield* Effect.sleep(frames(22))
  yield* say("The pampas of Argentina.")
  yield* say("Flat as a table, and about as exciting.")
  yield* Effect.sleep(frames(7))
  const herd = yield* say("Fifty-four million cows live here.")
  return { herd }
})

export const spot = Effect.gen(function* () {
  yield* Effect.sleep(frames(30))
  yield* say("This is Spot.")
  yield* Effect.sleep(frames(68))
  const triangles = yield* say("Spot is made of five thousand, eight hundred and fifty-six triangles.")
  yield* Effect.sleep(frames(16))
  const know = yield* say("She does not know this.")
  return { triangles, know }
})

export const cubo = Effect.gen(function* () {
  yield* Effect.sleep(frames(12))
  yield* say("Every morning, Spot eats the same grass.")
  yield* Effect.sleep(frames(7))
  // The camera finds the cube, humming. Where the hum changes, so does the camera.
  const hum = yield* Sound.play(Sounds.hum)
  yield* Effect.sleep(frames(10))
  yield* say("But this morning, somebody forgot to load a texture.")
  // She notices it, turns, and walks to it, her bell on every step.
  yield* Film.until(Moment.add(hum.at("wide"), frames(29)))
  for (let step = 0; step < 7; step++) yield* Sound.play(Sounds.bell, { offset: frames(14 * step) })
  // The cube's view of her, coming down to it.
  yield* Film.until(Moment.add(hum.at("pov"), frames(2)))
  yield* say("Spot.", { speed: 0.85, gain: 2 })
  yield* Effect.sleep(frames(3))
  const dont = yield* say("Don't.", { speed: 0.85, gain: 2 })
  // She eats it: the hum stops, and the pampa with it.
  yield* hum.stop
  const bite = yield* Sound.play(Sounds.bite)
  yield* Mix.fade("music", { to: 0 })
  return { found: hum.start, wide: hum.at("wide"), pov: hum.at("pov"), dont, bite: bite.start }
})

export const efecto = Effect.gen(function* () {
  const start = yield* Film.now
  yield* Mix.fade("music", { to: 1 })
  yield* Effect.sleep(frames(48))
  yield* say("Ah.", { speed: 0.8 })
  yield* Effect.sleep(frames(38))
  yield* say("Oh, no.", { speed: 0.85 })
  const beat = yield* beatComesIn("Efecto", start)
  return { beat }
})

export const bit = Effect.gen(function* () {
  yield* Effect.sleep(frames(24))
  yield* say("Spot is now seeing in one bit.")
})

export const manada = Effect.gen(function* () {
  yield* Effect.sleep(frames(40))
  yield* say("The herd has noticed.")
})

export const tele = Effect.gen(function* () {
  yield* beatComesIn("Tele", yield* Film.now)
  // The camera goes through a screen every other bar, from the end of the first.
  for (const bar of [1, 3, 5]) yield* Sound.play(Sounds.snow, { offset: yield* Tempo.bars(bar) })
  yield* Effect.sleep(frames(22))
  yield* say("Spot has found herself on television.")
})

export const fractal = Effect.gen(function* () {
  yield* Effect.sleep(frames(30))
  yield* say("She has seen the inside of her own spots.")
})

export const turbina = Effect.gen(function* () {
  yield* beatComesIn("Turbina", yield* Film.now)
  // The turbine says its name on the tenth beat.
  const name = yield* Sound.play(Sounds.impact, { offset: yield* Tempo.beats(10) })
  yield* Effect.sleep(frames(4))
  yield* say("The windmill.")
  yield* Effect.sleep(frames(2))
  yield* say("It is a turbine now.", { speed: 1 })
  return { drop: name.start }
})

export const bajon = Effect.gen(function* () {
  yield* Effect.sleep(frames(120))
  // A fox comes, a step at a time, and asks.
  const fox = yield* Film.now
  for (let step = 0; step < 13; step++) yield* Sound.play(Sounds.step, { offset: frames(2 + 8 * step) })
  yield* Effect.sleep(frames(124))
  yield* Fox.say("¿Todo bien, vaca?", { gain: 2, caption: "¿Todo bien, vaca?\nYou good, cow?" })
  yield* Effect.sleep(frames(35))
  const mu = said(yield* Cow.say("Mu.", { gain: 0.45 }))
  yield* Effect.sleep(frames(7))
  const returned = yield* say("Spot has returned.")
  yield* Effect.sleep(frames(11))
  yield* say("Five thousand, eight hundred and fifty-six triangles.")
  // Said over the cut, if it has to be: the shot ends on time.
  const mostly = yield* say("Mostly.", { speed: 0.85, wait: false })
  return { fox, mu, returned, mostly }
})

export const fin = Effect.gen(function* () {
  const start = yield* Film.now
  yield* Effect.sleep(frames(16))
  yield* say("Fox.", { speed: 0.85 })
  yield* Effect.sleep(frames(9))
  yield* say("Don't.", { speed: 0.85 })
  yield* Effect.sleep(frames(4))
  // It does: a lunge, a bite, and the dusk cut short.
  const lunge = yield* Film.now
  const bite = yield* Sound.play(Sounds.bite, { offset: frames(13) })
  yield* Film.until(bite.start)
  yield* Mix.fade("music", { to: 0 })
  // The title, on the beat that comes back.
  const title = yield* beatComesIn("Fin", start)
  yield* Mix.fade("music", { to: 1 })
  return { lunge, bite: bite.start, title }
})
