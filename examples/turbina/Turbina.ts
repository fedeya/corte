import { Captions, Composition, Film, Mix, Tempo } from "corte-video"
import { Effect, Fiber } from "effect"
import { Cubo, Pampas, Spot, SpotMesh } from "./act1.ts"
import { Bajon, Fin } from "./act3.ts"
import { Caption } from "./captions.ts"
import { Fractal } from "./fractal.ts"
import { Avance, Turbina } from "./peak.ts"
import { bed, onset, section } from "./score.ts"
import * as Script from "./script.ts"
import { Fractal as Mandelbrot, Viaje } from "./shaders.ts"
import { SpotTexture } from "./skin.ts"
import { Tele } from "./tele.ts"
import { fps, height, type ShotName, shot, shots, width } from "./timeline.ts"
import { Bit, Efecto, Manada, Muuu } from "./trip.ts"
import { Pampa } from "./world.ts"
import { fonts } from "./fonts.ts"

// TURBINA. A nature documentary about Spot, the most famous cow in computer graphics, who lives
// on the Argentine pampa, and the morning she ate a missing texture.
//
// Its trip is drawn in TypeScript, a pixel at a time, so it renders fastest in several processes:
//   corte render examples/turbina/Turbina.ts --output turbina.mp4 --processes 4

export const assets = { fonts, images: [SpotTexture], sources: [Pampa, Viaje, Mandelbrot] }

/**
 * A shot's options for its bars: the tempo it sets, when it sets one, from its start, and a length
 * of exactly its bars. A script that runs past them fails the layout, saying by how much, instead
 * of pushing every cut after it off the music.
 */
const forBars = Effect.fn("forBars")(function* (name: ShotName) {
  const { bars, ...tempo } = shot(name)
  if ("bpm" in tempo) yield* Tempo.set({ bpm: tempo.bpm })
  return { length: yield* Tempo.bars(bars) }
})

/** A shot's script with its section of the score under it, from its first beat until the shot ends. */
const scored = <A, E, R>(name: ShotName, script: Effect.Effect<A, E, R>) =>
  Effect.andThen(Effect.forkScoped(section(name)), script)

/**
 * A shot whose beat comes in where its script ends: the script, over `before` if anything plays
 * until then, and from there its tempo, its bars, and its section of the score under them.
 */
const intoBeat = <A, E, R, E2 = never, R2 = never>(
  name: ShotName,
  script: Effect.Effect<A, E, R>,
  before: Effect.Effect<unknown, E2, R2> = Effect.void,
) =>
  Effect.gen(function* () {
    const playing = yield* Effect.forkScoped(before)
    const marks = yield* script
    yield* Fiber.interrupt(playing)
    const { length } = yield* forBars(name)
    yield* Effect.forkScoped(section(name))
    yield* Effect.sleep(length)
    return marks
  })

const timeline = () =>
  Effect.gen(function* () {
    const mesh = yield* SpotMesh
    yield* Film.shot(Avance, scored("Avance", Effect.void), yield* forBars("Avance"))
    // Act one: the pampa at dawn, its bed under all three shots. The cold open's last notes are cut
    // with its picture, and the music stays out until the trip.
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Mix.fadeScoped("music", { to: 0, over: "10 millis" })
        yield* Effect.forkScoped(bed("Dawn"))
        yield* Film.shot(Pampas, Script.pampas)
        yield* Film.shot(
          Spot,
          Effect.map(Script.spot, (said) => ({ ...said, mesh })),
        )
        yield* Film.shot(Cubo, Script.cubo)
      }),
    )
    // The trip: every shot its bars.
    yield* Film.shot(Efecto, intoBeat("Efecto", Script.efecto, onset))
    yield* Film.shot(Bit, scored("Bit", Script.bit), yield* forBars("Bit"))
    yield* Film.shot(Manada, scored("Manada", Script.manada), yield* forBars("Manada"))
    yield* Film.shot(Muuu, scored("Muuu", Effect.void), yield* forBars("Muuu"))
    yield* Film.shot(Tele, scored("Tele", Script.tele), yield* forBars("Tele"))
    yield* Film.shot(Fractal, scored("Fractal", Script.fractal), yield* forBars("Fractal"))
    yield* Film.shot(Turbina, scored("Turbina", Script.turbina), yield* forBars("Turbina"))
    // Act three: dusk, its bed until the fox's bite.
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Effect.forkScoped(bed("Dusk"))
        yield* Film.shot(Bajon, Script.bajon)
        yield* Film.shot(Fin, intoBeat("Fin", Script.fin))
      }),
    )
  })

export default Film.composition({
  video: { width, height, fps },
  assets,
  timeline,
  captions: { linger: "333 millis", draw: Captions.view(Caption) },
}).pipe(Composition.provide([Tempo.layer({ bpm: shots[0].bpm }), ...Script.cast, SpotMesh.layer]), Composition.entry)
