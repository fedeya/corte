import { Duration, Effect, Schema } from "effect"
import { Film, Mix, Moment, Sound, Speech, Tempo } from "corte-video"
import * as Sounds from "./sounds.ts"
import { moo, voiceWav } from "./synth.ts"
import { type ShotName, shot } from "./timeline.ts"

// Who says what, and every sound that happens, shot by shot. Each shot's script runs from its first
// frame, in film time, where `yield*` is "then" and `Effect.sleep` a pause, in seconds: a line lasts
// as long as its take and what follows waits for it; a sound starts and the script goes on. Each
// returns what its shot's picture keys to: where a line was said, where a sound is heard, where a
// walk starts and ends, where the beat comes in. A moment the picture and the sound share is placed
// here, once, and the view reads it. The narrator is a British nature documentary; the fox is from
// round here; Spot says one thing, synthesized like the rest of her.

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

/** A walk, from its first step to where it stops: what its picture moves over. */
export const Walk = Schema.Struct({ start: Moment.Moment, end: Moment.Moment })

/**
 * A walk `length` long from `start`, with `sound` on each of its steps: the first `lead` into it,
 * then one every `stride`, for as long as it lasts. The script waits for the walk to start, and goes
 * on from there while it's walked.
 */
const walk = (
  start: Moment.Moment,
  sound: Sound.Sound,
  steps: { readonly length: Duration.Duration; readonly lead: Duration.Duration; readonly stride: Duration.Duration },
) =>
  Effect.gen(function* () {
    yield* Film.until(start)
    for (let into = steps.lead; Duration.isLessThan(into, steps.length); into = Duration.sum(into, steps.stride)) {
      yield* Sound.play(sound, { offset: into })
    }
    return { start, end: Moment.add(start, steps.length) }
  })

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
  yield* Effect.sleep("0.74 seconds")
  yield* say("The pampas of Argentina.")
  yield* say("Flat as a table, and about as exciting.")
  yield* Effect.sleep("0.23 seconds")
  const herd = yield* say("Fifty-four million cows live here.")
  return { herd }
})

export const spot = Effect.gen(function* () {
  yield* Effect.sleep("1 second")
  yield* say("This is Spot.")
  yield* Effect.sleep("2.27 seconds")
  const triangles = yield* say("Spot is made of five thousand, eight hundred and fifty-six triangles.")
  yield* Effect.sleep("0.53 seconds")
  const know = yield* say("She does not know this.")
  return { triangles, know }
})

export const cubo = Effect.gen(function* () {
  yield* Effect.sleep("0.4 seconds")
  yield* say("Every morning, Spot eats the same grass.")
  yield* Effect.sleep("0.23 seconds")
  // The camera finds the cube, humming. Where the hum changes, so does the camera.
  const hum = yield* Sound.play(Sounds.hum)
  yield* Effect.sleep("0.33 seconds")
  yield* say("But this morning, somebody forgot to load a texture.")
  // She notices it, turns, and walks to it for three seconds, her bell on every step.
  const walked = yield* walk(Moment.add(hum.at("wide"), "0.83 seconds"), Sounds.bell, {
    length: Duration.seconds(3),
    lead: Duration.millis(133),
    stride: Duration.millis(467),
  })
  // The cube's view of her, coming down to it.
  yield* Film.until(Moment.add(hum.at("pov"), "0.07 seconds"))
  yield* say("Spot.", { speed: 0.85, gain: 2 })
  yield* Effect.sleep("0.1 seconds")
  const dont = yield* say("Don't.", { speed: 0.85, gain: 2 })
  // She eats it: the hum stops, and the pampa with it, until the cut.
  yield* hum.stop
  const bite = yield* Sound.play(Sounds.bite)
  yield* Mix.fadeScoped("music", { to: 0 })
  return { found: hum.start, wide: hum.at("wide"), walk: walked, pov: hum.at("pov"), dont, bite: bite.start }
})

export const efecto = Effect.gen(function* () {
  const start = yield* Film.now
  yield* Effect.sleep("1.6 seconds")
  yield* say("Ah.", { speed: 0.8 })
  yield* Effect.sleep("1.27 seconds")
  yield* say("Oh, no.", { speed: 0.85 })
  const beat = yield* beatComesIn("Efecto", start)
  return { beat }
})

export const bit = Effect.gen(function* () {
  yield* Effect.sleep("0.8 seconds")
  yield* say("Spot is now seeing in one bit.")
})

export const manada = Effect.gen(function* () {
  yield* Effect.sleep("1.34 seconds")
  yield* say("The herd has noticed.")
})

export const tele = Effect.gen(function* () {
  yield* beatComesIn("Tele", yield* Film.now)
  // The camera goes through a screen every other bar, from the end of the first.
  for (const bar of [1, 3, 5]) yield* Sound.play(Sounds.snow, { offset: yield* Tempo.bars(bar) })
  yield* Effect.sleep("0.74 seconds")
  yield* say("Spot has found herself on television.")
})

export const fractal = Effect.gen(function* () {
  yield* Effect.sleep("1 second")
  yield* say("She has seen the inside of her own spots.")
})

export const turbina = Effect.gen(function* () {
  yield* beatComesIn("Turbina", yield* Film.now)
  // The turbine says its name on the tenth beat.
  const name = yield* Sound.play(Sounds.impact, { offset: yield* Tempo.beats(10) })
  yield* Effect.sleep("0.14 seconds")
  yield* say("The windmill.")
  yield* Effect.sleep("0.07 seconds")
  yield* say("It is a turbine now.", { speed: 1 })
  return { drop: name.start }
})

export const bajon = Effect.gen(function* () {
  yield* Effect.sleep("4 seconds")
  // A fox comes, a step at a time for three and a half seconds, and asks.
  const fox = yield* walk(yield* Film.now, Sounds.step, {
    length: Duration.seconds(3.5),
    lead: Duration.millis(67),
    stride: Duration.millis(267),
  })
  yield* Effect.sleep("4.14 seconds")
  yield* Fox.say("¿Todo bien, vaca?", { gain: 2, caption: "¿Todo bien, vaca?\nYou good, cow?" })
  yield* Effect.sleep("1.17 seconds")
  const mu = said(yield* Cow.say("Mu.", { gain: 0.45 }))
  yield* Effect.sleep("0.23 seconds")
  const returned = yield* say("Spot has returned.")
  yield* Effect.sleep("0.37 seconds")
  yield* say("Five thousand, eight hundred and fifty-six triangles.")
  // Said over the cut, if it has to be: the shot ends on time.
  const mostly = yield* say("Mostly.", { speed: 0.85, wait: false })
  return { fox, mu, returned, mostly }
})

export const fin = Effect.gen(function* () {
  const start = yield* Film.now
  yield* Effect.sleep("0.54 seconds")
  yield* say("Fox.", { speed: 0.85 })
  yield* Effect.sleep("0.3 seconds")
  yield* say("Don't.", { speed: 0.85 })
  yield* Effect.sleep("0.13 seconds")
  // It does: a lunge, a bite, and the dusk cut short.
  const lunge = yield* Film.now
  const bite = yield* Sound.play(Sounds.bite, { offset: "0.44 seconds" })
  yield* Film.until(bite.start)
  // The music out until the title, on the beat that comes back.
  const title = yield* beatComesIn("Fin", start).pipe(Mix.fade("music", { to: 0 }))
  return { lunge, bite: bite.start, title }
})
