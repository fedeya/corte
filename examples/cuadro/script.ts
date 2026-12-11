import { Duration, Effect } from "effect"
import { Film, Foley, Futz, Moment, Sound, Speech, Tempo } from "corte-video"
import { jam } from "./timeline.ts"

// Who says what, and what everything sounds like, era by era. The narrator is Kokoro; the film's own
// voices are Supertonic, in French, English and Spanish, and an arcade cabinet is Kitten through a
// megaphone.
//
// Each era's script runs from its first frame, in film time, and counts no frames: a moment is so
// many seconds into the era, or on one of its beats where the music has it. The lines don't hold the
// picture up: each era lasts its bars. A moment the picture and a sound share is placed here, once:
// the script takes it as a mark and returns it, and the era's part counts its frames from it.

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

const colorBars = tone("color bars", 0.67, 1000)
/** The beeps that keyed a radio from the Moon: a quarter second at 2,525 hertz, and 2,475 to let go. */
const quindar = { key: tone("quindar", 0.25, 2525), release: tone("quindar release", 0.25, 2475) }

/** Waits until `span` into the era that started at `start`, and gives that moment: a mark. */
const at = (start: Moment.Moment, span: Duration.Input) => {
  const moment = Moment.add(start, span)
  return Effect.as(Film.until(moment), moment)
}

const span = ({ start, end }: Speech.Voice.Said) => ({ start, end })

/** What each era plays from `start`, its first frame, and the marks its picture is drawn from. */
export const script = {
  horse: Effect.fnUntraced(function* (start: Moment.Moment) {
    // The slate claps, and the projector starts.
    const clap = yield* at(start, "0.3 seconds")
    yield* Sound.play(Foley.clack(), { gain: 1.1 })
    const reel = yield* at(start, "0.74 seconds")
    yield* Sound.play(reels.horse, { gain: 0.5 })
    yield* at(start, "0.87 seconds")
    yield* Narrator.say("In 1878, it took twelve cameras to film one horse.", { wait: false })
    // Twelve cameras, tripped one after another, a tenth of a second apart.
    const cameras = yield* at(start, "2.14 seconds")
    for (let camera = 0; camera < 12; camera++) {
      yield* Sound.play(Foley.click(), { gain: 0.7, offset: Duration.millis(100 * camera) })
    }
    // The camera moves into the first photograph.
    const zoom = yield* at(start, "3.34 seconds")
    yield* Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { gain: 0.5 })
    yield* at(start, "5.6 seconds")
    yield* Narrator.say("Today, it takes one function.", { wait: false })
    return { clap, reel, cameras, zoom }
  }),
  jam: Effect.fnUntraced(function* (start: Moment.Moment) {
    yield* Sound.play(reels.jam, { gain: 0.5 })
    yield* at(start, "0.14 seconds")
    yield* Narrator.say("In 1896, Georges Méliès's camera jammed.", { wait: false })
    // The gate catches on the beat the music stops on, and the film slips in it.
    const caught = yield* at(start, yield* Tempo.beats(jam.catches))
    yield* Sound.play(grind, { gain: 0.8 })
    // Held in the lamp, it burns.
    const burning = yield* at(start, "3.9 seconds")
    yield* Sound.play(burn, { gain: 0.8 })
    yield* at(start, "4.47 seconds")
    yield* Sound.play(Foley.powerDown(), { gain: 0.6 })
    // The gate clicks shut, a frame of white, and the film runs again on the beat the march comes in on.
    const shut = yield* at(start, "4.97 seconds")
    yield* Sound.play(Foley.click())
    const resume = yield* at(start, yield* Tempo.beats(jam.resumes))
    yield* Sound.play(reels.rerun, { gain: 0.5 })
    yield* at(start, "5.2 seconds")
    yield* Narrator.say("Played back, a bus had turned into a hearse.", { wait: false })
    yield* at(start, "7.67 seconds")
    yield* Melies.say("Magnifique !", { wait: false, caption: "Magnificent!", filters: Futz.radio() })
    yield* at(start, "8.54 seconds")
    yield* Narrator.say("He had found the cut.", { wait: false })
    for (const snip of ["9.14 seconds", "9.4 seconds", "9.67 seconds"] as const) {
      yield* at(start, snip)
      yield* Sound.play(Foley.snip())
    }
    return { jam: caught, burn: burning, shut, resume }
  }),
  moon: Effect.fnUntraced(function* (start: Moment.Moment) {
    yield* Sound.play(Foley.shing(), { gain: 0.8 })
    yield* at(start, "0.2 seconds")
    yield* Sound.play(reels.moon, { gain: 0.35 })
    yield* at(start, "0.27 seconds")
    yield* Narrator.say("In 1902, he shot a rocket into the Moon's eye.", { wait: false })
    // The rocket flies until it hits, on a beat.
    yield* at(start, "0.67 seconds")
    yield* Sound.play(Foley.whoosh({ length: "2.6 seconds" }), { gain: 0.7 })
    const hit = yield* at(start, yield* Tempo.beats(7))
    yield* Sound.play(Foley.impact())
    // The title rises in under a falling sweep.
    const title = yield* at(start, "3.74 seconds")
    yield* Sound.play(Foley.sweep({ from: 1500, to: 300, length: "0.6 seconds" }), { gain: 0.35 })
    return { hit, title }
  }),
  talkie: Effect.fnUntraced(function* (start: Moment.Moment) {
    yield* Sound.play(crackle, { gain: 0.9 })
    yield* at(start, "0.2 seconds")
    const talk = yield* Narrator.say("In 1927, pictures learned to talk.", { wait: false })
    yield* at(start, "3.2 seconds")
    yield* Sound.play(Foley.pop(), { gain: 0.5 })
    yield* at(start, "3.34 seconds")
    const film = yield* TheFilm.say("Is this thing on?", { wait: false, filters: Futz.radio() })
    return { talk: span(talk), film: span(film) }
  }),
  color: Effect.fnUntraced(function* (start: Moment.Moment) {
    yield* at(start, "0.07 seconds")
    const color = yield* Narrator.say("In 1939, they dreamed in color.", { wait: false })
    // The color blooms as the line ends, a little before, on a chord.
    yield* Film.until(Moment.subtract(color.end, "0.13 seconds"))
    const bloom = yield* Film.now
    yield* Sound.play(Foley.chime({ notes: [67, 72, 76, 79, 84, 88] }), { gain: 0.7 })
    return { bloom }
  }),
  tv: Effect.fnUntraced(function* (start: Moment.Moment) {
    // The tube warms up, finds snow, then the bars, then the Moon, live, as the radio is keyed.
    yield* Sound.play(Foley.zap(), { gain: 0.7 })
    const snow = yield* at(start, "0.27 seconds")
    yield* Sound.play(hiss)
    const bars = yield* at(start, "0.74 seconds")
    yield* Sound.play(colorBars)
    const live = yield* at(start, "1.4 seconds")
    yield* Sound.play(quindar.key, { gain: 0.9 })
    yield* at(start, "1.47 seconds")
    yield* Narrator.say("In 1969, half a billion people watched the real Moon. On television.", { wait: false })
    // The camera is back in the living room when the radio lets go.
    const release = yield* at(start, "6.67 seconds")
    yield* Sound.play(quindar.release, { gain: 0.9 })
    return { snow, bars, live, release }
  }),
  pixels: Effect.fnUntraced(function* (start: Moment.Moment) {
    yield* at(start, "0.14 seconds")
    yield* Narrator.say("Then computers learned to draw. One pixel at a time.", { wait: false })
    // The desktop gives way to a game, on a beat.
    const game = yield* at(start, yield* Tempo.beats(6))
    yield* Sound.play(Foley.zap(), { gain: 0.4 })
    yield* at(start, "3.47 seconds")
    yield* Sound.play(Foley.kaching(), { gain: 0.6 })
    yield* at(start, "3.94 seconds")
    const arcade = yield* Arcade.say("Player one. Ready!", { wait: false, filters: Futz.megaphone() })
    // Three beats into the game, it's in color.
    const color = yield* at(start, yield* Tempo.beats(9))
    yield* Sound.play(Foley.zap(), { gain: 0.4 })
    return { game, color, arcade: span(arcade) }
  }),
  demo: Effect.fnUntraced(function* (start: Moment.Moment) {
    yield* at(start, "0.27 seconds")
    yield* Narrator.say("Then kids in their bedrooms bent pixels with math.", { wait: false })
  }),
  triangles: Effect.fnUntraced(function* (start: Moment.Moment) {
    yield* at(start, "0.27 seconds")
    yield* Narrator.say("By 1995, whole films were made of triangles.", { wait: false })
    // A bar in, the facets go smooth, with a pop.
    const smooth = yield* at(start, yield* Tempo.bars(1))
    yield* Sound.play(Foley.pop(), { gain: 0.8 })
    return { smooth }
  }),
  now: Effect.fnUntraced(function* (start: Moment.Moment) {
    yield* at(start, "0.2 seconds")
    yield* Narrator.say("Every frame is a function of its number.", { wait: false })
    yield* at(start, "3.87 seconds")
    yield* Narrator.say("Everything you just saw is TypeScript.", { wait: false })
    // A riser into four slams, one a beat from the fourth bar: no camera, no browser, no GPU, just
    // TypeScript.
    const camera = yield* at(start, yield* Tempo.bars(3))
    yield* Sound.play(Foley.riser({ length: "2 seconds" }), { gain: 0.6, sync: "end" })
    yield* Sound.play(Foley.impact(), { gain: 0.9 })
    yield* Tempo.next("beat")
    const browser = yield* Film.now
    yield* Sound.play(Foley.chop(), { gain: 0.9 })
    yield* Tempo.next("beat")
    const gpu = yield* Film.now
    yield* Sound.play(Foley.impact(), { gain: 0.9 })
    yield* Tempo.next("beat")
    const typescript = yield* Film.now
    yield* Sound.play(Foley.impact(), { gain: 1.1 })
    yield* at(start, "8.1 seconds")
    yield* Narrator.say("And in Spanish, a cut is called...", { wait: false })
    return { camera, browser, gpu, typescript }
  }),
  corte: Effect.fnUntraced(function* (start: Moment.Moment) {
    yield* Director.say("¡Corte!", { wait: false, filters: Futz.hall(), gain: 1.3 })
    // The five letters drop one after another, and each lands a fifth of a second later: a chop for
    // the first four, and a slam for the last.
    const c = yield* at(start, "0.04 seconds")
    yield* Sound.play(Foley.chop(), { gain: 0.6, offset: "0.2 seconds" })
    const o = yield* at(start, "0.17 seconds")
    yield* Sound.play(Foley.chop(), { gain: 0.6, offset: "0.2 seconds" })
    const r = yield* at(start, "0.3 seconds")
    yield* Sound.play(Foley.chop(), { gain: 0.6, offset: "0.2 seconds" })
    const t = yield* at(start, "0.44 seconds")
    yield* Sound.play(Foley.chop(), { gain: 0.6, offset: "0.2 seconds" })
    const e = yield* at(start, "0.57 seconds")
    yield* Sound.play(Foley.impact(), { gain: 1.2, offset: "0.2 seconds" })
    // How to get it clicks in.
    const install = yield* at(start, "5.6 seconds")
    yield* Sound.play(Foley.click())
    // The projector runs down, and the picture closes with it, from the last bar.
    const ending = yield* at(start, yield* Tempo.bars(4))
    yield* Sound.play(reels.end, { gain: 0.45 })
    yield* at(start, "8.74 seconds")
    yield* Sound.play(Foley.powerDown(), { gain: 0.5 })
    return { drops: [c, o, r, t, e] as const, install, ending }
  }),
}
