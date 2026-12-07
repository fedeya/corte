import { Duration, Effect } from "effect"
import { Film, Foley, Futz, Moment, Sound, Speech } from "corte-video"
import { burnAt, hitAt, jamAt, resumeAt } from "./silent.ts"
import { type Era, frames } from "./timeline.ts"

// Who says what, and what everything sounds like, era by era, on the frames each era draws. The
// narrator is Kokoro; the film's own voices are Supertonic, in French, English and Spanish, and
// an arcade cabinet is Kitten through a megaphone.

export class Narrator extends Speech.Voice<Narrator>()("cuadro/Narrator") {}
export class Melies extends Speech.Voice<Melies>()("cuadro/Melies", { speaker: "MÉLIÈS" }) {}
export class TheFilm extends Speech.Voice<TheFilm>()("cuadro/TheFilm", { speaker: "THE FILM" }) {}
export class Arcade extends Speech.Voice<Arcade>()("cuadro/Arcade", { speaker: "ARCADE" }) {}
export class Director extends Speech.Voice<Director>()("cuadro/Director") {}

/** Who plays each voice. */
export const cast = [
  Narrator.toLayer(Speech.model("kokoro", { voice: "af_heart", speed: 1.05 })),
  Melies.toLayer(Speech.model("supertonic-3", { voice: "M2", language: "fr" })),
  TheFilm.toLayer(Speech.model("supertonic-3", { voice: "M3" })),
  Arcade.toLayer(Speech.model("kitten-nano", { voice: "Kiki" })),
  Director.toLayer(Speech.model("supertonic-3", { voice: "M1", language: "es" })),
] as const

const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)

/** A projector running: the shutter's clatter, eighteen times a second, over the motor's hum. */
const projector = (seconds: number) =>
  Sound.synth(`projector (${seconds} s)`, {
    length: Duration.seconds(seconds),
    seed: 5,
    render: (age, noise) => {
      const shutter = (age * 18) % 1
      const clatter = noise() * 0.5 * Math.exp(-shutter * 40) + noise() * 0.06
      return (clatter + sine(age * 50) * 0.05) * Math.min(1, age * 8) * Math.min(1, (seconds - age) * 8)
    },
  })

const reels = {
  horse: projector(9.2),
  jam: projector(3.4),
  rerun: projector(5),
  moon: projector(5.6),
  end: projector(2),
}

/** A jammed gate: the film stutters, grinds and screeches as it tears. */
const grind = Sound.synth("grind", {
  length: "1.4 seconds",
  seed: 9,
  render: (age, noise) => {
    const stutter = Math.sign(sine(age * (22 - 10 * age))) * 0.5 + 0.5
    return (noise() * 0.45 * stutter + sine(age * (900 - 500 * age)) * 0.12 * stutter) * Math.min(1, (1.4 - age) * 3)
  },
})

/** Film burning: a hiss that swells and crackles. */
const burn = Sound.synth("burn", {
  length: "1.1 seconds",
  seed: 13,
  render: (age, noise) => {
    const crackle = noise() > 0.97 ? noise() * 0.8 : 0
    return (noise() * 0.18 * Math.min(1, age * 3) + crackle) * Math.min(1, (1.1 - age) * 4)
  },
})

/** A record's surface: hiss with dust popping in it. */
const crackle = Sound.synth("crackle", {
  length: "6 seconds",
  seed: 17,
  render: (_age, noise) => noise() * 0.025 + (noise() > 0.996 ? noise() * 0.5 : 0),
})

/** No signal: white noise, loud. */
const hiss = Sound.synth("no signal", {
  length: "0.47 seconds",
  seed: 21,
  render: (age, noise) => noise() * 0.28 * Math.min(1, (0.47 - age) * 20),
})

/** A pure tone, as under the color bars. */
const tone = (name: string, seconds: number, hertz: number) =>
  Sound.synth(name, {
    length: Duration.seconds(seconds),
    render: (age) => sine(age * hertz) * 0.16 * Math.min(1, age * 200, (seconds - age) * 200),
  })

const bars = tone("color bars", 0.67, 1000)
/** The beeps that keyed a radio from the Moon: a quarter second at 2,525 hertz, and 2,475 to let go. */
const quindar = { key: tone("quindar", 0.25, 2525), release: tone("quindar release", 0.25, 2475) }

/** The lines an era's picture follows, by name: when each is said. */
export type Lines = Readonly<Record<string, { readonly start: Moment.Moment; readonly end: Moment.Moment }>>

/** What an era plays from `start`, its first frame, and the lines its picture follows. */
type Script = (
  start: Moment.Moment,
) => Effect.Effect<Lines, Film.InvalidValueError, Film.Timeline | Narrator | Melies | TheFilm | Arcade | Director>

/** Waits until `frame` of the era that started at `start`. */
const until = (start: Moment.Moment, frame: number) => Film.until(Moment.add(start, frames(frame)))

const span = ({ start, end }: Speech.Voice.Said) => ({ start, end })

export const script: Readonly<Record<Era, Script>> = {
  horse: Effect.fnUntraced(function* (start) {
    yield* until(start, 9)
    yield* Sound.play(Foley.clack(), { gain: 1.1 })
    yield* until(start, 22)
    yield* Sound.play(reels.horse, { gain: 0.5 })
    yield* until(start, 26)
    yield* Narrator.say("In 1878, it took twelve cameras to film one horse.", { wait: false })
    // Twelve cameras, tripped one after another.
    for (let camera = 0; camera < 12; camera++) {
      yield* until(start, 64 + camera * 3)
      yield* Sound.play(Foley.click(), { gain: 0.7 })
    }
    yield* until(start, 100)
    yield* Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { gain: 0.5 })
    yield* until(start, 168)
    yield* Narrator.say("Today, it takes one function.", { wait: false })
    return {}
  }),
  jam: Effect.fnUntraced(function* (start) {
    yield* Sound.play(reels.jam, { gain: 0.5 })
    yield* until(start, 4)
    yield* Narrator.say("In 1896, Georges Méliès's camera jammed.", { wait: false })
    yield* until(start, jamAt)
    yield* Sound.play(grind, { gain: 0.8 })
    yield* until(start, burnAt)
    yield* Sound.play(burn, { gain: 0.8 })
    yield* until(start, 134)
    yield* Sound.play(Foley.powerDown(), { gain: 0.6 })
    // The gate clicks shut a frame before the film runs again.
    yield* until(start, resumeAt - 1)
    yield* Sound.play(Foley.click())
    yield* until(start, resumeAt)
    yield* Sound.play(reels.rerun, { gain: 0.5 })
    yield* until(start, 156)
    yield* Narrator.say("Played back, a bus had turned into a hearse.", { wait: false })
    yield* until(start, 230)
    yield* Melies.say("Magnifique !", { wait: false, caption: "Magnificent!", filters: Futz.radio() })
    yield* until(start, 256)
    yield* Narrator.say("He had found the cut.", { wait: false })
    for (const frame of [274, 282, 290]) {
      yield* until(start, frame)
      yield* Sound.play(Foley.snip())
    }
    return {}
  }),
  moon: Effect.fnUntraced(function* (start) {
    yield* Sound.play(Foley.shing(), { gain: 0.8 })
    yield* until(start, 6)
    yield* Sound.play(reels.moon, { gain: 0.35 })
    yield* until(start, 8)
    yield* Narrator.say("In 1902, he shot a rocket into the Moon's eye.", { wait: false })
    // The rocket flies until it hits.
    yield* until(start, 20)
    yield* Sound.play(Foley.whoosh({ length: "2.6 seconds" }), { gain: 0.7 })
    yield* until(start, hitAt)
    yield* Sound.play(Foley.impact())
    yield* until(start, 112)
    yield* Sound.play(Foley.sweep({ from: 1500, to: 300, length: "0.6 seconds" }), { gain: 0.35 })
    return {}
  }),
  talkie: Effect.fnUntraced(function* (start) {
    yield* Sound.play(crackle, { gain: 0.9 })
    yield* until(start, 6)
    const talk = yield* Narrator.say("In 1927, pictures learned to talk.", { wait: false })
    yield* until(start, 96)
    yield* Sound.play(Foley.pop(), { gain: 0.5 })
    yield* until(start, 100)
    const film = yield* TheFilm.say("Is this thing on?", { wait: false, filters: Futz.radio() })
    return { talk: span(talk), film: span(film) }
  }),
  color: Effect.fnUntraced(function* (start) {
    yield* until(start, 2)
    const color = yield* Narrator.say("In 1939, they dreamed in color.", { wait: false })
    // The chord lands as the line ends, a little before.
    yield* Film.until(Moment.subtract(color.end, frames(4)))
    yield* Sound.play(Foley.chime({ notes: [67, 72, 76, 79, 84, 88] }), { gain: 0.7 })
    return { color: span(color) }
  }),
  tv: Effect.fnUntraced(function* (start) {
    yield* Sound.play(Foley.zap(), { gain: 0.7 })
    yield* until(start, 8)
    yield* Sound.play(hiss)
    yield* until(start, 22)
    yield* Sound.play(bars)
    yield* until(start, 42)
    yield* Sound.play(quindar.key, { gain: 0.9 })
    yield* until(start, 44)
    yield* Narrator.say("In 1969, half a billion people watched the real Moon. On television.", { wait: false })
    yield* until(start, 200)
    yield* Sound.play(quindar.release, { gain: 0.9 })
    return {}
  }),
  pixels: Effect.fnUntraced(function* (start) {
    yield* until(start, 4)
    yield* Narrator.say("Then computers learned to draw. One pixel at a time.", { wait: false })
    yield* until(start, 90)
    yield* Sound.play(Foley.zap(), { gain: 0.4 })
    yield* until(start, 104)
    yield* Sound.play(Foley.kaching(), { gain: 0.6 })
    yield* until(start, 118)
    const arcade = yield* Arcade.say("Player one. Ready!", { wait: false, filters: Futz.megaphone() })
    yield* until(start, 135)
    yield* Sound.play(Foley.zap(), { gain: 0.4 })
    return { arcade: span(arcade) }
  }),
  demo: Effect.fnUntraced(function* (start) {
    yield* until(start, 8)
    yield* Narrator.say("Then kids in their bedrooms bent pixels with math.", { wait: false })
    return {}
  }),
  triangles: Effect.fnUntraced(function* (start) {
    yield* until(start, 8)
    yield* Narrator.say("By 1995, whole films were made of triangles.", { wait: false })
    yield* until(start, 60)
    yield* Sound.play(Foley.pop(), { gain: 0.8 })
    return {}
  }),
  now: Effect.fnUntraced(function* (start) {
    yield* until(start, 6)
    yield* Narrator.say("Every frame is a function of its number.", { wait: false })
    yield* until(start, 116)
    yield* Narrator.say("Everything you just saw is TypeScript.", { wait: false })
    // A riser into four slams: no camera, no browser, no GPU, just TypeScript.
    yield* until(start, 180)
    yield* Sound.play(Foley.riser({ length: "2 seconds" }), { gain: 0.6, sync: "end" })
    yield* Sound.play(Foley.impact(), { gain: 0.9 })
    yield* until(start, 195)
    yield* Sound.play(Foley.chop(), { gain: 0.9 })
    yield* until(start, 210)
    yield* Sound.play(Foley.impact(), { gain: 0.9 })
    yield* until(start, 225)
    yield* Sound.play(Foley.impact(), { gain: 1.1 })
    yield* until(start, 243)
    yield* Narrator.say("And in Spanish, a cut is called...", { wait: false })
    return {}
  }),
  corte: Effect.fnUntraced(function* (start) {
    yield* Director.say("¡Corte!", { wait: false, filters: Futz.hall(), gain: 1.3 })
    for (const chop of [0, 1, 2, 3]) {
      yield* until(start, 7 + chop * 4)
      yield* Sound.play(Foley.chop(), { gain: 0.6 })
    }
    yield* until(start, 23)
    yield* Sound.play(Foley.impact(), { gain: 1.2 })
    yield* until(start, 168)
    yield* Sound.play(Foley.click())
    yield* until(start, 240)
    yield* Sound.play(reels.end, { gain: 0.45 })
    yield* until(start, 262)
    yield* Sound.play(Foley.powerDown(), { gain: 0.5 })
    return {}
  }),
}
