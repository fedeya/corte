import { type Duration, Effect, Schema } from "effect"
import { Film, Mix, Moment, Sound, Speech, Tempo } from "corte-video"
import { Pampa } from "./score.ts"
import * as Sounds from "./sounds.ts"
import { moo, voiceWav } from "./synth.ts"
import { drop } from "./timeline.ts"

// Who says what, and every sound that happens, shot by shot. Each shot's script runs from its first
// frame, in film time, where `yield*` is "then" and `Effect.sleep` a pause: a line lasts as long as
// its take and what follows waits for it; a sound starts and the script goes on. It counts no
// frames: a pause is in seconds, a wait in the music is in beats, and a moment the picture and a
// sound share is a mark it takes and returns, which the shot's view reads. The documentary is led
// by its voice: a shot of the pampa ends where its script does, so a longer take makes a longer
// shot and nothing after it drifts. The narrator is a British nature documentary; the fox is from
// round here; Spot says one thing, synthesized like the rest of her.

export class Narrator extends Speech.Voice<Narrator>()("turbina/Narrator", { speaker: "NARRATOR" }) {}
export class Fox extends Speech.Voice<Fox>()("turbina/Fox", { speaker: "FOX" }) {}
export class Cow extends Speech.Voice<Cow>()("turbina/Cow", { speaker: "SPOT" }) {}

/** Who plays each voice: Kokoro, Supertonic in Spanish, and Spot's own moo for whatever she says. */
export const cast = [
  Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.92 })),
  Fox.toLayer(Speech.model("supertonic-3", { voice: "M2", language: "es" })),
  // Her moo is drawn sample by sample, its swell in and its tail included: it plays whole.
  Cow.toLayer({ trim: false, speak: (lines) => Effect.succeed(lines.map(() => voiceWav(1.2, () => moo(1.2, 1.15)))) }),
] as const

/** Where a line is said, from its start to its end: what a picture keys to. */
export const Said = Schema.Struct({ start: Moment.Moment, end: Moment.Moment })

const said = ({ start, end }: typeof Said.Type) => ({ start, end })

/** A walk, from its first step to where it stops: what its picture moves over. */
export const Walk = Schema.Struct({ start: Moment.Moment, end: Moment.Moment })

/**
 * A walk's steps: `sound` on each, the first `lead` into the walk and one every `stride` after it,
 * until the walk ends. It waits for the walk to start and returns where it stops; forked, the walk
 * is walked while the script goes on.
 */
const steps = (
  walk: typeof Walk.Type,
  sound: Sound.Sound,
  gait: { readonly lead: Duration.Input; readonly stride: Duration.Input },
) =>
  Film.until(walk.start).pipe(
    Effect.andThen(Effect.sleep(gait.lead)),
    Effect.andThen(Effect.forever(Effect.andThen(Sound.play(sound), Effect.sleep(gait.stride)))),
    Effect.race(Film.until(walk.end)),
  )

/** A lapwing scolding from far off, `pan` to one side: what the pampa sounds like between lines. */
const lapwing = (seed: number, pan: number, offset: Duration.Input, gain = 0.1) =>
  Sound.play(Sounds.lapwing(seed), { offset, pan, gain, filters: [Mix.reverb({ tail: "1 second", wet: 0.4 })] })

/**
 * The narrator says a line, and the script waits until he has. Well over the score: corte listen
 * measured him buried under the acid at the first gain.
 */
const say = (text: string, options: { readonly speed?: number; readonly gain?: number } = {}) =>
  Effect.map(Narrator.say(text, { speed: options.speed, gain: options.gain ?? 2.2 }), said)

export const pampas = Effect.gen(function* () {
  yield* lapwing(115, -0.6, "2.3 seconds")
  yield* lapwing(307, 0.55, "8.7 seconds")
  yield* Effect.sleep("0.75 seconds")
  yield* say("The pampas of Argentina.")
  yield* say("Flat as a table, and about as exciting.")
  yield* Effect.sleep("0.25 seconds")
  const herd = yield* say("Fifty-four million cows live here.")
  // The herd, for as long as it takes to look at it.
  yield* Effect.sleep("2 seconds")
  return { herd }
})

export const spot = Effect.gen(function* () {
  yield* lapwing(631, -0.35, "7.9 seconds")
  yield* Effect.sleep("1 second")
  yield* say("This is Spot.")
  yield* Effect.sleep("2.25 seconds")
  const triangles = yield* say("Spot is made of five thousand, eight hundred and fifty-six triangles.")
  yield* Effect.sleep("0.5 seconds")
  const know = yield* say("She does not know this.")
  yield* Effect.sleep("0.5 seconds")
  return { triangles, know }
})

export const cubo = Effect.gen(function* () {
  yield* lapwing(815, 0.6, "1.3 seconds")
  yield* Effect.sleep("0.4 seconds")
  yield* say("Every morning, Spot eats the same grass.")
  yield* Effect.sleep("0.25 seconds")
  // The camera finds the cube, humming. Where the hum changes, so does the camera.
  const hum = yield* Sound.play(Sounds.hum)
  // She notices it from far off, turns, and walks to it for three seconds, her bell on every step.
  const start = Moment.add(hum.at("wide"), "0.8 seconds")
  const walk = { start, end: Moment.add(start, "3 seconds") }
  yield* Effect.forkScoped(steps(walk, Sounds.bell, { lead: "133 millis", stride: "467 millis" }))
  yield* Effect.sleep("0.3 seconds")
  yield* say("But this morning, somebody forgot to load a texture.")
  // The cube's view of her, coming down to it.
  yield* Film.until(Moment.add(hum.at("pov"), "0.1 seconds"))
  yield* say("Spot.", { speed: 0.85, gain: 2 })
  yield* Effect.sleep("0.1 seconds")
  const dont = yield* say("Don't.", { speed: 0.85, gain: 2 })
  // She eats it: the hum stops, and the pampa with it, until the cut.
  yield* hum.stop
  const bite = yield* Sound.play(Sounds.bite)
  yield* Mix.fadeScoped(Pampa, { to: 0 })
  yield* Effect.sleep("0.4 seconds")
  return { found: hum.start, wide: hum.at("wide"), walk, pov: hum.at("pov"), dont, bite: bite.start }
})

/**
 * The texture takes effect, to a heartbeat. Where the script ends, the beat comes in: Turbina.ts
 * sets its tempo there.
 */
export const efecto = Effect.gen(function* () {
  yield* Effect.sleep("1.5 seconds")
  yield* say("Ah.", { speed: 0.8 })
  yield* Effect.sleep("1.25 seconds")
  yield* say("Oh, no.", { speed: 0.85 })
  // Half a second of dread, and then the next heartbeat is the first beat.
  yield* Effect.sleep("0.5 seconds")
  yield* Tempo.next("beat")
  return { beat: yield* Film.now }
})

export const bit = Effect.gen(function* () {
  yield* Effect.sleep("0.75 seconds")
  yield* say("Spot is now seeing in one bit.")
})

export const manada = Effect.gen(function* () {
  yield* Effect.sleep("1.25 seconds")
  yield* say("The herd has noticed.")
})

export const tele = Effect.gen(function* () {
  // The camera goes through a screen every other bar, from the end of the first.
  for (const bar of [1, 3, 5]) yield* Sound.play(Sounds.snow, { offset: yield* Tempo.bars(bar) })
  yield* Effect.sleep("0.75 seconds")
  yield* say("Spot has found herself on television.")
})

export const fractal = Effect.gen(function* () {
  yield* Effect.sleep("1 second")
  yield* say("She has seen the inside of her own spots.")
})

export const turbina = Effect.gen(function* () {
  // The turbine says its name on the drop.
  const name = yield* Sound.play(Sounds.impact, { offset: yield* Tempo.beats(drop) })
  yield* Effect.sleep("0.15 seconds")
  yield* say("The windmill.")
  yield* say("It is a turbine now.", { speed: 1 })
  return { drop: name.start }
})

export const bajon = Effect.gen(function* () {
  yield* lapwing(91, 0.7, "3 seconds", 0.05)
  yield* Effect.sleep("4 seconds")
  // A fox comes, a step at a time for three and a half seconds, stops, and asks.
  const start = yield* Film.now
  const fox = { start, end: Moment.add(start, "3.5 seconds") }
  yield* steps(fox, Sounds.step, { lead: "67 millis", stride: "267 millis" })
  yield* Effect.sleep("0.65 seconds")
  yield* Fox.say("¿Todo bien, vaca?", { gain: 2, caption: "¿Todo bien, vaca?\nYou good, cow?" })
  yield* Effect.sleep("1.2 seconds")
  const mu = said(yield* Cow.say("Mu.", { gain: 0.45 }))
  yield* Effect.sleep("0.25 seconds")
  const returned = yield* say("Spot has returned.")
  yield* Effect.sleep("0.4 seconds")
  yield* say("Five thousand, eight hundred and fifty-six triangles.")
  const mostly = yield* say("Mostly.", { speed: 0.85 })
  return { fox, mu, returned, mostly }
})

/**
 * The fox, the bite, and nothing. Where the script ends, the title comes in on the beat that comes
 * back: Turbina.ts sets its tempo there.
 */
export const fin = Effect.gen(function* () {
  yield* Effect.sleep("0.5 seconds")
  yield* say("Fox.", { speed: 0.85 })
  yield* Effect.sleep("0.3 seconds")
  yield* say("Don't.", { speed: 0.85 })
  yield* Effect.sleep("0.15 seconds")
  // It does: a lunge, a bite, and the dusk cut short, for as long as the bite takes to sink in.
  const lunge = yield* Film.now
  const bite = yield* Sound.play(Sounds.bite, { offset: "0.45 seconds" })
  yield* Film.until(bite.start)
  yield* Mix.fadeScoped(Pampa, { to: 0 })
  yield* Effect.sleep("0.8 seconds")
  return { lunge, bite: bite.start, title: yield* Film.now }
})
