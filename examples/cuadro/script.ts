import { Duration, Effect } from "effect"
import { Film, Moment, Sound, Speech, Tempo } from "corte-video"
import { Foley, Futz } from "corte-video/kit"
import { blooms, demoscene, hearse, jammed, today } from "./score.ts"

// Who says what, and what everything sounds like, era by era. The narrator is Kokoro; the film's own
// voices are Supertonic, in French, English and Spanish, and an arcade cabinet is Kitten through a
// megaphone.
//
// Each era's script runs from its first frame, in film time, where `yield*` is "then" and
// `Effect.sleep` a pause. It counts no frames: a pause is in seconds, a wait in the music is in
// beats, and what follows a line waits for it, so everything moves when a take changes. The lines
// don't hold the picture up: each era lasts its bars, and one said without waiting goes on under
// what happens next. A moment the picture and a sound share is a mark the script takes, `Film.now`,
// and returns, and the era's part counts its frames from it. What the music does because of the
// picture, the script plays too: the tape jams where the gate catches, the strings bloom with the
// color.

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

/** Beat `beat` of the era that started at `start`, where the score has it. */
const beatOf = (start: Moment.Moment, beat: number) => Effect.map(Tempo.beats(beat), (span) => Moment.add(start, span))

/** Waits for beat `beat` of the era that started at `start`, and gives that moment. */
const onBeat = (start: Moment.Moment, beat: number) => Effect.tap(beatOf(start, beat), Film.until)

const span = ({ start, end }: Speech.Voice.Said) => ({ start, end })

/** A letter of the logo drops now, and lands a fifth of a second later with `sound`; the next comes an eighth after it. */
const letter = (sound: Sound.Sound, gain: number) =>
  Effect.gen(function* () {
    const drop = yield* Film.now
    const landing = yield* Sound.play(sound, { gain, offset: "0.2 seconds" })
    yield* Effect.sleep("0.13 seconds")
    return { drop, land: landing.start }
  })

/** What each era plays from its first frame, and the marks its picture is drawn from. */
export const script = {
  horse: Effect.gen(function* () {
    // The slate claps, and the projector starts.
    yield* Effect.sleep("0.3 seconds")
    const clap = yield* Film.now
    yield* Sound.play(Foley.clack(), { gain: 1.1 })
    yield* Effect.sleep("0.45 seconds")
    const reel = yield* Film.now
    yield* Sound.play(reels.horse, { gain: 0.5 })
    yield* Effect.sleep("0.1 seconds")
    const line = yield* Narrator.say("In 1878, it took twelve cameras to film one horse.", { wait: false })
    // Twelve cameras, tripped one after another, a tenth of a second apart, as he counts them.
    yield* Effect.sleep("1.25 seconds")
    const cameras = yield* Film.now
    for (let camera = 0; camera < 12; camera++) {
      yield* Sound.play(Foley.click(), { gain: 0.7, offset: Duration.millis(100 * camera) })
    }
    // The camera moves into the first photograph.
    yield* Effect.sleep("1.2 seconds")
    const zoom = yield* Film.now
    yield* Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { gain: 0.5 })
    // A second after the line, the other half of it.
    yield* Film.until(line.end)
    yield* Effect.sleep("1 second")
    const answer = yield* Narrator.say("Today, it takes one function.", { wait: false })
    return { clap, reel, cameras, zoom, today: span(answer) }
  }),
  jam: Effect.gen(function* () {
    const start = yield* Film.now
    yield* Sound.play(reels.jam, { gain: 0.5 })
    yield* Effect.sleep("0.15 seconds")
    yield* Narrator.say("In 1896, Georges Méliès's camera jammed.", { wait: false })
    // As he says so, on the eighth beat, the gate catches and the film slips in it. The music jams
    // with it, and stops until the film runs again.
    const caught = yield* onBeat(start, 7)
    yield* Sound.play(grind, { gain: 0.8 })
    const stopped = yield* jammed(
      7,
      Effect.gen(function* () {
        // Held in the lamp, it burns.
        yield* Effect.sleep("0.4 seconds")
        const burning = yield* Film.now
        yield* Sound.play(burn, { gain: 0.8 })
        yield* Effect.sleep("0.55 seconds")
        yield* Sound.play(Foley.powerDown(), { gain: 0.6 })
        // The gate clicks shut, a frame of white, and the film runs again on the next beat.
        yield* Effect.sleep("0.5 seconds")
        const shut = yield* Film.now
        yield* Sound.play(Foley.click())
        yield* Tempo.next("beat")
        return { burn: burning, shut }
      }),
    )
    // Played back: a funeral march, for the hearse.
    const resume = yield* Film.now
    yield* Effect.forkScoped(hearse)
    yield* Sound.play(reels.rerun, { gain: 0.5 })
    yield* Effect.sleep("0.2 seconds")
    const played = yield* Narrator.say("Played back, a bus had turned into a hearse.")
    yield* Effect.sleep("0.15 seconds")
    yield* Melies.say("Magnifique !", { caption: "Magnificent!", filters: Futz.radio() })
    yield* Effect.sleep("0.15 seconds")
    const found = yield* Narrator.say("He had found the cut.", { wait: false })
    // Three cuts, as he says the word.
    yield* Effect.sleep("0.6 seconds")
    for (let snip = 0; snip < 3; snip++) {
      yield* Sound.play(Foley.snip(), { offset: Duration.millis(250 * snip) })
    }
    return { jam: caught, ...stopped, resume, played: span(played), found: span(found) }
  }),
  moon: Effect.gen(function* () {
    const start = yield* Film.now
    yield* Sound.play(Foley.shing(), { gain: 0.8 })
    yield* Effect.sleep("0.2 seconds")
    yield* Sound.play(reels.moon, { gain: 0.35 })
    yield* Effect.sleep("0.1 seconds")
    yield* Narrator.say("In 1902, he shot a rocket into the Moon's eye.", { wait: false })
    // The rocket flies until it hits, on the beat the score has its thud.
    yield* Effect.sleep("0.4 seconds")
    yield* Sound.play(Foley.whoosh({ length: "2.6 seconds" }), { gain: 0.7 })
    const hit = yield* onBeat(start, 7)
    yield* Sound.play(Foley.impact())
    // The title rises in under a falling sweep.
    yield* Effect.sleep("0.25 seconds")
    const title = yield* Film.now
    yield* Sound.play(Foley.sweep({ from: 1500, to: 300, length: "0.6 seconds" }), { gain: 0.35 })
    return { hit, title }
  }),
  talkie: Effect.gen(function* () {
    yield* Sound.play(crackle, { gain: 0.9 })
    yield* Effect.sleep("0.2 seconds")
    const talk = yield* Narrator.say("In 1927, pictures learned to talk.")
    // And the picture answers.
    yield* Effect.sleep("0.2 seconds")
    yield* Sound.play(Foley.pop(), { gain: 0.5 })
    yield* Effect.sleep("0.15 seconds")
    const film = yield* TheFilm.say("Is this thing on?", { filters: Futz.radio() })
    return { talk: span(talk), film: span(film) }
  }),
  color: Effect.gen(function* () {
    yield* Effect.sleep("0.1 seconds")
    const color = yield* Narrator.say("In 1939, they dreamed in color.", { wait: false })
    // The color blooms as the line ends, a little before, on a chord, and the strings with it.
    yield* Film.until(Moment.subtract(color.end, "0.15 seconds"))
    const bloom = yield* Film.now
    yield* Sound.play(Foley.chime({ notes: [67, 72, 76, 79, 84, 88] }), { gain: 0.7 })
    yield* blooms
    return { bloom }
  }),
  tv: Effect.gen(function* () {
    // The tube warms up, finds snow, then the bars, then the Moon, live, as the radio is keyed.
    yield* Sound.play(Foley.zap(), { gain: 0.7 })
    yield* Effect.sleep("0.25 seconds")
    const snow = yield* Film.now
    const noSignal = yield* Sound.play(hiss)
    yield* Film.until(noSignal.end)
    const bars = yield* Film.now
    const tone = yield* Sound.play(colorBars)
    yield* Film.until(tone.end)
    const live = yield* Film.now
    yield* Sound.play(quindar.key, { gain: 0.9 })
    yield* Effect.sleep("0.1 seconds")
    yield* Narrator.say("In 1969, half a billion people watched the real Moon. On television.")
    // The camera is back in the living room when the radio lets go.
    yield* Effect.sleep("0.25 seconds")
    const release = yield* Film.now
    yield* Sound.play(quindar.release, { gain: 0.9 })
    return { snow, bars, live, release }
  }),
  pixels: Effect.gen(function* () {
    const start = yield* Film.now
    yield* Effect.sleep("0.15 seconds")
    yield* Narrator.say("Then computers learned to draw. One pixel at a time.", { wait: false })
    // The desktop gives way to a game, on the downbeat of the bar's second half.
    const game = yield* onBeat(start, 6)
    yield* Sound.play(Foley.zap(), { gain: 0.4 })
    yield* Effect.sleep("0.45 seconds")
    yield* Sound.play(Foley.kaching(), { gain: 0.6 })
    yield* Effect.sleep("0.5 seconds")
    const arcade = yield* Arcade.say("Player one. Ready!", { wait: false, filters: Futz.megaphone() })
    // Three beats into the game, it's in color.
    const color = yield* onBeat(game, 3)
    yield* Sound.play(Foley.zap(), { gain: 0.4 })
    return { game, color, arcade: span(arcade) }
  }),
  demo: Effect.gen(function* () {
    const start = yield* Film.now
    yield* Effect.sleep("0.25 seconds")
    yield* Narrator.say("Then kids in their bedrooms bent pixels with math.", { wait: false })
    // The picture drops into the tunnel where the score's drums and tune come in.
    return { tunnel: yield* beatOf(start, demoscene.drop) }
  }),
  triangles: Effect.gen(function* () {
    yield* Effect.sleep("0.25 seconds")
    yield* Narrator.say("By 1995, whole films were made of triangles.", { wait: false })
    // A bar in, the facets go smooth, with a pop.
    yield* Tempo.next("bar")
    const smooth = yield* Film.now
    yield* Sound.play(Foley.pop(), { gain: 0.8 })
    return { smooth }
  }),
  now: Effect.gen(function* () {
    const start = yield* Film.now
    yield* Effect.sleep("0.2 seconds")
    yield* Narrator.say("Every frame is a function of its number.")
    yield* Effect.sleep("1.5 seconds")
    yield* Narrator.say("Everything you just saw is TypeScript.")
    // Where the score's build lands, a riser into four slams, one a beat under its stabs: no
    // camera, no browser, no GPU, just TypeScript.
    const camera = yield* onBeat(start, today.slams)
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
    // Over a bar of nothing, the setup.
    yield* Effect.sleep("0.6 seconds")
    const spanish = yield* Narrator.say("And in Spanish, a cut is called...", { wait: false })
    return {
      wall: yield* beatOf(start, today.build),
      camera,
      browser,
      gpu,
      typescript,
      setup: yield* beatOf(start, today.setup),
      spanish: span(spanish),
    }
  }),
  corte: Effect.gen(function* () {
    const start = yield* Film.now
    yield* Director.say("¡Corte!", { wait: false, filters: Futz.hall(), gain: 1.3 })
    // The five letters drop one after another: a chop where each of the first four lands, and a slam
    // for the last.
    yield* Effect.sleep("0.05 seconds")
    const c = yield* letter(Foley.chop(), 0.6)
    const o = yield* letter(Foley.chop(), 0.6)
    const r = yield* letter(Foley.chop(), 0.6)
    const t = yield* letter(Foley.chop(), 0.6)
    const e = yield* letter(Foley.impact(), 1.2)
    // Five seconds of the logo, and how to get it clicks in.
    yield* Effect.sleep("4.9 seconds")
    const install = yield* Film.now
    yield* Sound.play(Foley.click())
    // The projector runs down, and the picture closes with it, from the last bar.
    const ending = yield* onBeat(start, 16)
    yield* Sound.play(reels.end, { gain: 0.45 })
    yield* Effect.sleep("0.75 seconds")
    yield* Sound.play(Foley.powerDown(), { gain: 0.5 })
    return { letters: [c, o, r, t, e] as const, install, ending }
  }),
}
