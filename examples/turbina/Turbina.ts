import { Composition, Film, Moment, Sound, Video, VideoUI } from "corte"
import { Effect } from "effect"
import { Cubo, Pampas, Spot, SpotMesh } from "./act1.ts"
import { Bajon, Fin } from "./act3.ts"
import { FractalShot } from "./fractal.ts"
import { Turbina } from "./peak.ts"
import { avanceFrom, fps, frames, height, type ShotName, shots, width } from "./score.ts"
import { Fractal, Viaje } from "./shaders.ts"
import { Tele } from "./tele.ts"
import { Bit, Efecto, Manada, Muuu } from "./trip.ts"
import { cast, script } from "./voices.ts"
import { Caption } from "./captions.ts"
import { soundtrack } from "./music.ts"
import { Pampa } from "./world.ts"

// TURBINA. A nature documentary about Spot, the most famous cow in computer graphics, who lives
// on the Argentine pampa, and the morning she ate a missing texture.
//
// Its trip is drawn in TypeScript, a pixel at a time, so it renders fastest in several processes:
//   corte render examples/turbina/Turbina.ts --output turbina.mp4 --backend skia-cpu --processes 4

const font = (file: string) => new URL(`./assets/fonts/${file}`, import.meta.url)

export const assets = {
  fonts: {
    Inter: font("Inter-SemiBold.otf"),
    Bungee: font("Bungee-Regular.ttf"),
    Monoton: font("Monoton-Regular.ttf"),
    Shrikhand: font("Shrikhand-Regular.ttf"),
    Mono: font("SpaceMono-Regular.ttf"),
    CrimsonItalic: font("CrimsonText-Italic.ttf"),
    CrimsonBold: font("CrimsonText-SemiBold.ttf"),
  },
  defaultFont: "Inter",
  images: { spot: new URL("./assets/spot/spot_texture.png", import.meta.url) },
  sources: [Pampa, Viaje, Fractal],
}

/** A shot drawn by a function of its own frame, which it reads from the film's time. */
const drawn = <const Name extends string>(name: Name, draw: (h: Video.H, frame: number) => Video.Content) =>
  Video.view({ name, reads: { time: Video.Time }, view: (h) => draw(h, h.reads.time.frame) })

const Avance = drawn("Avance", (h, frame) => Turbina(h, avanceFrom + frame))
const Efectos = drawn("Efecto", Efecto)
const Bits = drawn("Bit", Bit)
const Manadas = drawn("Manada", Manada)
const Muuus = drawn("Muuu", Muuu)
const Teles = drawn("Tele", Tele)
const Fractales = drawn("Fractal", FractalShot)
const Turbinas = drawn("Turbina", Turbina)
const Bajones = drawn("Bajon", Bajon)
const Fines = drawn("Fin", Fin)

/** A shot's program: what's said in it, on its own frames, for as many frames as it lasts. */
const program = (name: ShotName) =>
  Effect.gen(function* () {
    const start = yield* Film.now
    yield* script[name](start)
    yield* Film.until(Moment.add(start, frames(shots[name].to - shots[name].from)))
  })

const timeline = () =>
  Effect.gen(function* () {
    const { music, effects } = soundtrack()
    yield* Sound.play(music, { gain: 0.4 })
    yield* Sound.play(effects, { gain: 0.6 })
    const mesh = yield* SpotMesh
    yield* Film.shot(Avance, program("avance"))
    yield* Film.shot(Pampas, program("pampa"))
    yield* Film.shot(Spot, Effect.as(program("spot"), { mesh }))
    yield* Film.shot(Cubo, program("cubo"))
    yield* Film.shot(Efectos, program("efecto"))
    yield* Film.shot(Bits, program("bit"))
    yield* Film.shot(Manadas, program("manada"))
    yield* Film.shot(Muuus, program("muuu"))
    yield* Film.shot(Teles, program("tele"))
    yield* Film.shot(Fractales, program("fractal"))
    yield* Film.shot(Turbinas, program("turbina"))
    yield* Film.shot(Bajones, program("bajon"))
    yield* Film.shot(Fines, program("fin"))
  })

export default Film.composition({
  video: { width, height, fps },
  assets,
  timeline,
  captions: { linger: "333 millis", draw: VideoUI.overlay(Caption, (caption) => ({ caption })) },
}).pipe(Composition.provide([...cast, SpotMesh.layer]), Composition.entry)
