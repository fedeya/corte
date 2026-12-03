import { Composition, Video, VideoUI } from "corte"
import { AssetId } from "corte/Scene"
import { assets } from "../hello-video/settings.ts"
import { soundtrack } from "./audio.ts"
import { wav } from "./score.ts"
import { cut, framesPerBeat, video, voices } from "./timeline.ts"

const ink = "#10101B"
const panel = "#1D1C32"
const cream = "#F8F4EA"
const lime = "#E1FF36"
const acid = "#A5FBFF"
const violet = "#B2A5FE"
const pink = "#FF53A6"
const muted = "#A9A4BE"

const terminal = AssetId.make("terminal")
const rupture = AssetId.make("rupture")
const city = AssetId.make("orbita")
const pilot = AssetId.make("piloto")
const poster = AssetId.make("salida")
const strip = AssetId.make("fotograma")

const clamp = (progress: number) => Math.min(1, Math.max(0, progress))
const easeOut = (progress: number) => 1 - (1 - clamp(progress)) ** 3
const pad = (value: number) => String(value).padStart(2, "0")

const commandLines = ["$ corte render \\", "examples/launch/Launch.ts \\", "--output out/launch.mp4"]

const Broadcast = Video.view({
  name: "LaunchBroadcast",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame: playhead } = h.reads.time
    const frame = playhead >= cut.end - 2 ? 0 : playhead
    const beat = Math.floor(frame / framesPerBeat)
    const pulse = 1 - easeOut((frame % framesPerBeat) / framesPerBeat)
    const size = video.width
    const rect = (x: number, y: number, width: number, height: number, fill: string, radius = 0) =>
      h.rect.geometry({ x, y, width, height, radius }).style({ fill })
    const text = (value: string, x: number, y: number, fontSize: number, fill = cream) =>
      h.label.geometry({ x, y }).style({ fontSize, fill, opacity: 1 }).children(value)
    const photo = (asset: AssetId, x: number, y: number, side: number) =>
      h.image.source(asset).geometry({ x, y, width: side, height: side })
    const background = (fill: string) => rect(0, 0, size, size, fill)
    const reticle = (x: number, y: number, fill: string) =>
      h.group(rect(x - 19, y - 1, 38, 2, fill), rect(x - 1, y - 19, 2, 38, fill))
    const interference = (intensity: number, fill: string) =>
      Array.from({ length: 12 }, (_, i) => {
        const width = intensity * (38 + (i % 4) * 46)
        const y = ((frame * (7 + i) + i * 134) % 855) + 111
        return rect(i % 2 === 0 ? 0 : size - width, y, width, 2 + (i % 4), fill)
      })

    const opening = () => {
      const zoom = 36 + frame * 1.65
      return h.group(
        photo(terminal, -zoom * 0.6, -zoom * 0.35, size + zoom),
        rect(49, 193, 244, 41, acid),
        text("ENTRADA DE SEÑAL", 63, 222, 23, ink),
        rect(39, 252, 462, 105, ink),
        rect(39, 355, 697, 118, ink),
        text("ESTO ERA", 52, 335, 90, cream),
        text("TYPESCRIPT.", 52, 446, 103, lime),
        reticle(522 + 12 * Math.sin(frame / 10), 810 - pulse * 8, cream),
        rect(53, 883, 257, 56, ink),
        text("⏎  NO TOCAR", 70, 919, 28, acid),
        ...interference(frame >= cut.command - 8 ? 1.4 : 0.35, acid),
      )
    }

    const command = () => {
      const age = frame - cut.command
      const press = easeOut((age - 38) / 9)
      const offset = 20 * (1 - easeOut(age / 7))
      return h.group(
        background(ink),
        photo(terminal, 381 - press * 270, 102 - press * 480, 731 + press * 590),
        rect(42, 168 + offset, 546, 422, acid),
        rect(47, 173 + offset, 536, 412, ink),
        rect(47, 173 + offset, 536, 61, acid),
        text("TERMINAL  /  01", 68, 212 + offset, 28, ink),
        text("●  ●  ●", 476, 208 + offset, 17, ink),
        ...commandLines.map((line, index) =>
          text(
            line.slice(0, Math.max(0, age - index * 8) * 4),
            index === 0 ? 69 : 92,
            301 + index * 57 + offset,
            30,
            index === 0 ? lime : cream,
          ),
        ),
        rect(71, 481 + offset, 454, 3, panel),
        rect(71, 481 + offset, 454 * easeOut(age / 40), 3, lime),
        text("ESPERANDO ENTER", 69, 538 + offset, 24, muted),
        rect(52, 811 + press * 7, 284, 102 - press * 7, press > 0 ? acid : lime, 8),
        text("[ ENTER ]", 80, 879 + press * 5, 54, ink),
        reticle(780, 793 - press * 41, acid),
        ...interference(0.5 + 0.7 * press, pink),
      )
    }

    const portal = () => {
      const age = frame - cut.enter
      const recoil = 1 - easeOut(age / 12)
      const zoom = 59 + recoil * 315 + age * 1.8
      const sparks = Array.from({ length: 44 }, (_, i) => {
        const angle = i * 2.399 + Math.sin(age / 20) * 0.41
        const distance = 100 + ((i * 51 + age * (10 + (i % 9))) % 660)
        const x = 642 + Math.cos(angle) * distance
        const y = 465 + Math.sin(angle) * distance * 0.85
        return rect(x, y, 4 + (i % 11) + pulse * 12, 2 + (i % 5), i % 3 === 0 ? pink : lime)
      })
      const drop = (1 - easeOut(age / 9)) * 73
      return h.group(
        photo(rupture, -zoom * 0.61, -zoom * 0.46, size + zoom),
        ...sparks,
        rect(46, 152, 296, 49, pink),
        text("INCIDENTE DE RENDER", 59, 185, 23, ink),
        rect(40, 670 - drop, 790, 123, ink),
        text("SE NOS ESCAPÓ", 51, 764 - drop, 89),
        rect(41, 790, 636, 153, ink),
        text("UN MP4.", 51 + recoil * 18, 917, 145, lime),
        ...interference(recoil * 2.1 + 0.45, acid),
      )
    }

    const filmstrip = () => {
      const age = frame - cut.overflow
      const tiles = Array.from({ length: 10 }, (_, i) => {
        const row = Math.floor(i / 5)
        const direction = row === 0 ? -1 : 1
        const x = (((((i % 5) * 239 + direction * age * 21) % 1195) + 1195) % 1195) - 82
        const y = 123 + row * 560 + direction * pulse * 12
        return h.group(
          rect(x, y, 216, 272, cream),
          photo(strip, x + 9, y + 8, 198),
          rect(x + 9, y + 211, 198, 46, ink),
          text(`FRAME  ${pad(age * 12 + i)}`, x + 19, y + 242, 22, acid),
        )
      })
      return h.group(
        background(panel),
        ...tiles,
        rect(0, 423, size, 239, age < 12 ? violet : lime),
        text("MP4 EN FUGA", 49 + 10 * pulse, 580, 139, ink),
        ...interference(1, pink),
      )
    }

    const flight = () => {
      const age = frame - cut.flight
      const approach = easeOut(age / 36)
      const exit = clamp((age - 54) / 42) ** 2
      const camera = 30 + 67 * approach
      const x = -162 + 440 * approach + 575 * exit
      const y = 59 + 95 * approach - 213 * exit + 24 * Math.sin(age * 0.13)
      const side = 340 + 413 * approach - 59 * exit
      const streaks = Array.from({ length: 26 }, (_, i) => {
        const x = ((((i * 193 - age * (18 + (i % 8))) % 1190) + 1190) % 1190) - 90
        const y = 179 + ((i * 137) % 671)
        return rect(x, y, 23 + (i % 6) * 12 + pulse * 15, 2 + (i % 3), i % 5 === 0 ? pink : acid)
      })
      return h.group(
        photo(city, -camera * 0.67, -camera * 0.31, size + camera),
        ...streaks,
        photo(pilot, x, y, side),
        rect(46, 151, 284, 52, ink),
        text("CABA  /  04:04", 62, 185, 27, acid),
        rect(48, 753, 314, 52, lime),
        text("FUGA CONFIRMADA", 64, 788, 25, ink),
        rect(45, 806, 498, 107, ink),
        text("RENDER 404", 60, 884, 71),
        text("VHS  ·  ZONA SUR", 63, 939, 23, cream),
        ...interference(age >= 85 ? 2 : 0.28, pink),
      )
    }

    const release = () => {
      const age = frame - cut.release
      const shift = 56 * (1 - easeOut(age / 10))
      const tape = easeOut((age - 82) / 13)
      return h.group(
        background(ink),
        rect(48, 145, 281, 61, lime),
        text("YA ESTÁ AFUERA", 69, 186, 28, ink),
        text("corte", 47 - shift, 362, 133, cream),
        rect(48, 402, 984, 3, violet),
        rect(598, 445, 432, 432, lime),
        photo(poster, 604, 451, 420),
        text("TU CÓDIGO", 47, 543, 80, lime),
        text("ES LA PELI.", 47, 630, 80, lime),
        rect(49, 685, 485, 87, acid),
        text("TypeScript → MP4", 69, 742, 45, ink),
        text("EFFECT UI   /   RENDER NATIVO", 50, 857, 27, muted),
        text("HECHO CON LA LIB", 50, 944, 29, cream),
        text("1080 × 1080   /   30 FPS", 738, 944, 25, acid),
        rect(size - tape * size, 258, tape * size, 18, pink),
        rect(0, 665, tape * size, 35, violet),
        rect(size - tape * size, 852, tape * size, 57, lime),
      )
    }

    const shot =
      frame < cut.command
        ? opening()
        : frame < cut.enter
          ? command()
          : frame < cut.overflow
            ? portal()
            : frame < cut.flight
              ? filmstrip()
              : frame < cut.release
                ? flight()
                : release()
    const timecode = `00:${pad(Math.floor(frame / video.fps))}:${pad(frame % video.fps)}`
    return h.group(
      shot,
      rect(0, 0, size, 103, ink),
      rect(43, 28, 102, 48, lime),
      text("404", 55, 64, 35, ink),
      text("CANAL PIRATA  /  LANZAMIENTO", 165, 62, 25),
      rect(852, 43, 14, 14, beat % 2 === 0 ? pink : "#F97B51", 7),
      text("SEÑAL VIVA", 882, 61, 24, acid),
      rect(43, 101, 995, 2, acid),
      rect(0, 978, size, 102, ink),
      text(timecode, 45, 1039, 28, acid),
      text("CORTE", 250, 1039, 25, cream),
      ...Array.from({ length: cut.end / framesPerBeat }, (_, i) =>
        rect(
          545 + i * 15.25,
          1013,
          11,
          22 + (i === beat ? 11 * pulse : 0),
          i === beat ? pink : i < beat ? lime : panel,
        ),
      ),
    )
  },
})

export default Composition.entry(
  VideoUI.composition({
    video,
    audio: soundtrack({ score: wav, voices }),
    assets: {
      fonts: assets.fonts,
      images: Object.fromEntries(
        [terminal, rupture, city, pilot, poster, strip].map((id) => [
          id,
          new URL(`./assets/${id}.png`, import.meta.url),
        ]),
      ),
    },
    component: Broadcast,
  }),
)
