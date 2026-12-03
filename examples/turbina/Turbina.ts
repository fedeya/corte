import { Composition, Sequence, Video, VideoUI } from "corte"
import { Effect } from "effect"
import { Cubo, loadSpot, Pampas, Spot, spotProps } from "./act1.ts"
import { Bajon, Fin } from "./act3.ts"
import { FractalShot } from "./fractal.ts"
import { Turbina } from "./peak.ts"
import { fps, height, shots, avanceFrom, width } from "./score.ts"
import { Fractal, Viaje } from "./shaders.ts"
import { Tele } from "./tele.ts"
import { Bit, Efecto, Manada, Muuu } from "./trip.ts"
import { lines } from "./voices.ts"
import { Caption } from "./captions.ts"
import { compose, level, wav } from "./music.ts"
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

const length = (name: keyof typeof shots) => shots[name].to - shots[name].from
/** A shot's length and what's said in it. */
const shot = (name: keyof typeof shots) => ({ name, durationInFrames: length(name), clips: lines[name] ?? [] })

/** A shot drawn by a function of its own frame, which it reads from the shot's moment. */
const drawn = <const Name extends string>(name: Name, draw: (h: Video.H, frame: number) => Video.Content) =>
  VideoUI.shot(Video.view({ name, reads: { time: Video.Time }, view: (h) => draw(h, h.reads.time.frame) }))

export default Composition.entry(
  Sequence.make({
    format: { width, height, fps },
    assets,
    audio: Effect.sync(() => {
      const { music, effects } = compose()
      const scale = level([music, effects])
      return {
        duckMusic: true,
        clips: [
          { source: { kind: "wav", bytes: wav(music, scale) }, role: "music", gain: 0.4 },
          { source: { kind: "wav", bytes: wav(effects, scale) }, gain: 0.6 },
        ],
      }
    }),
    captions: { lingerFrames: 10, draw: VideoUI.overlay(Caption, (caption) => ({ caption })) },
    scenes: [
      { ...shot("avance"), render: drawn("Avance", (h, frame) => Turbina(h, avanceFrom + frame)) },
      { ...shot("pampa"), render: VideoUI.shot(Pampas) },
      {
        ...shot("spot"),
        prepare: () =>
          loadSpot.pipe(
            Effect.map((mesh) => VideoUI.shot(Spot, spotProps(mesh))),
            Effect.orDie,
          ),
      },
      { ...shot("cubo"), render: VideoUI.shot(Cubo) },
      { ...shot("efecto"), render: drawn("Efecto", Efecto) },
      { ...shot("bit"), render: drawn("Bit", Bit) },
      { ...shot("manada"), render: drawn("Manada", Manada) },
      { ...shot("muuu"), render: drawn("Muuu", Muuu) },
      { ...shot("tele"), render: drawn("Tele", Tele) },
      { ...shot("fractal"), render: drawn("Fractal", FractalShot) },
      { ...shot("turbina"), render: drawn("Turbina", Turbina) },
      { ...shot("bajon"), render: drawn("Bajon", Bajon) },
      { ...shot("fin"), render: drawn("Fin", Fin) },
    ],
  }),
)
