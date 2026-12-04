import { Composition, Film, Moment, Sound, Tempo, VideoUI } from "corte"
import { Duration, Effect } from "effect"
import { Cubo, Pampas, Spot, SpotMesh } from "./act1.ts"
import { Bajon, Fin } from "./act3.ts"
import { Caption } from "./captions.ts"
import { Fractal } from "./fractal.ts"
import { Avance, Turbina } from "./peak.ts"
import { score } from "./score.ts"
import * as Script from "./script.ts"
import { Fractal as Mandelbrot, Viaje } from "./shaders.ts"
import { Tele } from "./tele.ts"
import { bpm, fps, height, lengthOf, type ShotName, width } from "./timeline.ts"
import { Bit, Efecto, Manada, Muuu } from "./trip.ts"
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
  sources: [Pampa, Viaje, Mandelbrot],
}

/**
 * A shot's program: its script from the shot's first frame, held for as long as the timeline says.
 * What the script returns, where its lines were said and its sounds heard, is what the shot's view
 * is drawn with.
 */
const hold = <A, E, R>(name: ShotName, script: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const start = yield* Film.now
    const marks = yield* script
    yield* Film.until(Moment.add(start, Duration.seconds(lengthOf(name))))
    return marks
  })

const timeline = () =>
  Effect.gen(function* () {
    // Under every shot, ducking under the voices.
    yield* Sound.play(score(), { gain: 0.4 })
    const mesh = yield* SpotMesh
    yield* Film.shot(Avance, hold("Avance", Effect.void))
    yield* Film.shot(Pampas, hold("Pampas", Script.pampas))
    yield* Film.shot(
      Spot,
      hold(
        "Spot",
        Effect.map(Script.spot, (said) => ({ ...said, mesh })),
      ),
    )
    yield* Film.shot(Cubo, hold("Cubo", Script.cubo))
    yield* Film.shot(Efecto, hold("Efecto", Script.efecto))
    yield* Film.shot(Bit, hold("Bit", Script.bit))
    yield* Film.shot(Manada, hold("Manada", Script.manada))
    yield* Film.shot(Muuu, hold("Muuu", Effect.void))
    yield* Film.shot(Tele, hold("Tele", Script.tele))
    yield* Film.shot(Fractal, hold("Fractal", Script.fractal))
    yield* Film.shot(Turbina, hold("Turbina", Script.turbina))
    yield* Film.shot(Bajon, hold("Bajon", Script.bajon))
    yield* Film.shot(Fin, hold("Fin", Script.fin))
  })

export default Film.composition({
  video: { width, height, fps },
  assets,
  timeline,
  captions: { linger: "333 millis", draw: VideoUI.overlay(Caption, (caption) => ({ caption })) },
}).pipe(Composition.provide([Tempo.layer({ bpm }), ...Script.cast, SpotMesh.layer]), Composition.entry)
