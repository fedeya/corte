import type { Spec } from "corte/Composition"
import { Composition, Video, VideoUI } from "corte"
import { assets } from "../hello-video/settings.ts"

export const cut = { hop: 72, bigger: 156, boss: 240, smaller: 360, export: 420, release: 510 }

export const video = { width: 1080, height: 1080, fps: 30, durationInFrames: 600 } satisfies Spec

const paper = "#F4EEDC"
const ink = "#211C2C"
const white = "#FFF9EA"
const blue = "#25265E"
const lime = "#DDF76A"
const peach = "#FFAB91"
const pink = "#F28DBB"
const coral = "#EF615D"
const gold = "#FFD361"
const gray = "#8D8599"

const clamp = (value: number) => Math.min(1, Math.max(0, value))
const ease = (value: number) => 1 - (1 - clamp(value)) ** 3
const format = (value: number) => String(value).padStart(2, "0")

const Trailer = Video.view({
  name: "MakeItPopTrailer",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    const rect = (x: number, y: number, width: number, height: number, fill: string, radius = 0) =>
      h.rect.geometry({ x, y, width, height, radius }).style({ fill })
    const text = (value: string, x: number, y: number, fontSize: number, fill = ink) =>
      h.label.geometry({ x, y }).style({ fontSize, fill, opacity: 1 }).children(value)
    const grid = (color: string) =>
      Array.from({ length: 96 }, (_, i) => rect(90 + (i % 12) * 81, 301 + Math.floor(i / 12) * 67, 3, 3, color))

    const chrome = () =>
      h.group(
        text("corte", 48, 60, 31),
        rect(278, 40, 4, 22, ink),
        text("THE LAUNCH TRAILER", 298, 60, 24),
        text("1080 × 1080", 860, 59, 25),
        rect(48, 80, 984, 2, ink),
      )

    const arena = () => {
      const lastNote = frame >= cut.smaller
      const isSmaller = frame >= cut.smaller + 18
      const isBoss = frame >= cut.boss && !isSmaller
      const start = frame >= cut.boss ? cut.boss : frame >= cut.bigger ? cut.bigger : cut.hop
      const age = frame - start
      const pop = frame < cut.hop || isSmaller ? 0 : isBoss ? 99 : start === cut.bigger ? 8 : 1
      const flightFrames = 16 + Math.min(14, pop * 2)
      const progress = clamp((age - 6) / flightFrames)
      const rise = Math.min(228, 37 + pop * 21) * 4 * progress * (1 - progress)
      const jump = pop === 0 ? 0 : rise
      const landingAge = age - 6 - flightFrames
      const landing = pop === 0 || landingAge < 0 ? 0 : 1 - ease(landingAge / 18)
      const bossEntrance = isBoss ? ease(age / 15) : 0
      const shake = pop * 0.21 * landing * Math.sin(landingAge * 1.8)

      const titleWidth = 431 + Math.min(pop, 8) * 15 + bossEntrance * 337
      const titleHeight = 119 + Math.min(pop, 8) * 4 + bossEntrance * 92 - landing * (isBoss ? 21 : 8)
      const titleSize = 47 + Math.min(pop, 8) * 2 + 28 * bossEntrance
      const titleX = (1080 - titleWidth) / 2 + shake
      const titleY = 751 - titleHeight - jump
      const labelX = titleX + (titleWidth - titleSize * 7.65) / 2

      const note = lastNote
        ? "Perfect. Can you make it smaller?"
        : frame >= cut.bigger + 48
          ? "A little more."
          : frame >= cut.hop + 42
            ? "More."
            : "Can you make the title pop?"
      const noteNumber = lastNote ? 4 : frame >= cut.bigger + 48 ? 3 : frame >= cut.hop + 42 ? 2 : 1
      const field = isBoss ? "#57335F" : blue
      const accent = isBoss ? pink : lime

      const particles = Array.from({ length: isBoss ? 36 : pop === 8 ? 17 : 5 }, (_, i) => {
        const t = clamp(landingAge / (isBoss ? 30 : 19))
        const direction = i % 2 === 0 ? 1 : -1
        const distance = 58 + ((i * 71) % 374) * t
        const x = 540 + direction * distance
        const y = 746 - 4 * t * (1 - t) * (45 + ((i * 23) % 177))
        const side = (6 + (i % 5) * 3) * (1 - t)
        return rect(x, y, side, side, i % 3 === 0 ? peach : lime)
      })

      return h.group(
        rect(48, 106, 984, 155, ink, 16),
        rect(71, 128, 14, 14, coral, 7),
        text(`CLIENT NOTE ${format(noteNumber)}`, 100, 144, 23, peach),
        text(note, 70, 220, lastNote ? 52 : 58, white),
        rect(48, 283, 984, 543, field, 16),
        ...grid(isBoss ? "#88537C" : "#494B85"),
        rect(69, 299, isBoss ? 216 : 204, 43, accent, 6),
        text(isBoss ? "BOSS FIGHT" : "TITLE PREVIEW", 84, 328, 24),
        rect(813, 299, 194, 43, "#161427", 6),
        text(isBoss ? "TITLE HP" : `TAKE ${format(pop === 0 ? 0 : pop === 1 ? 1 : 2)}`, 825, 328, 23, white),
        ...(isBoss
          ? Array.from({ length: 8 }, (_, i) =>
              rect(925 + i * 8, 315, 6, 10, i >= Math.floor(landing * 3) ? coral : gray),
            )
          : []),
        rect(91, 751, 898, 4, "#8880A8"),
        rect(titleX + jump * 0.18, 758, titleWidth - jump * 0.36, 19, "#15142B", 10),
        ...(landingAge > 0 && pop > 0 ? particles : []),
        rect(titleX + 13, titleY + 13, titleWidth, titleHeight, "#130F25", 12),
        rect(titleX, titleY, titleWidth, titleHeight, isBoss ? coral : gold, 12),
        rect(titleX + 13, titleY + 13, titleWidth - 26, 5, isBoss ? peach : white),
        ...(isBoss && bossEntrance > 0.66
          ? [
              rect(titleX + titleWidth * 0.42, titleY + 32, 34, 23, ink),
              rect(titleX + titleWidth * 0.54, titleY + 32, 34, 23, ink),
              rect(titleX + titleWidth * 0.42 + 13, titleY + 35, 9, 9, white),
              rect(titleX + titleWidth * 0.54 + 13, titleY + 35, 9, 9, white),
            ]
          : []),
        text("HELLO, WORLD.", labelX, titleY + titleHeight * (isBoss ? 0.78 : 0.65), titleSize),
        rect(48, 850, 984, 162, ink, 16),
        text("TRAILER.TS", 73, 891, 23, "#BEB4CB"),
        text("const pop =", 70, 972, 57, white),
        rect(387, 918, 113 + (isBoss ? 23 : 0), 73, accent, 8),
        text(String(pop), 405, 972, 57),
        text(isBoss ? "OKAY, THAT POPPED." : "TITLE BOUNCE", isBoss ? 663 : 762, 967, 24, accent),
      )
    }

    const exportShot = () => {
      const age = frame - cut.export
      const done = age >= 54
      const lines = ["$ corte render \\", "examples/launch/MakeItPop.ts \\", "--output out/launch.mp4"]
      return h.group(
        rect(48, 116, 984, 607, ink, 20),
        rect(49, 119, 983, 84, lime, 16),
        text("RENDER TERMINAL", 78, 171, 29),
        text(done ? "COMPLETE" : "RUNNING", done ? 825 : 848, 170, 26),
        ...lines.map((line, i) =>
          text(
            line.slice(0, Math.max(0, age - i * 7) * 3),
            i === 0 ? 87 : 114,
            294 + i * 82,
            i === 0 ? 51 : 46,
            i === 0 ? lime : white,
          ),
        ),
        rect(88, 593, 900, 14, "#493F56", 7),
        rect(88, 593, 900 * clamp(age / 54), 14, lime, 7),
        text(done ? "Wrote out/launch.mp4" : "Encoding the picture…", 90, 664, 30, white),
        rect(48, 757, 984, 254, done ? gold : blue, 20),
        text(done ? "EXPORT COMPLETE" : "TypeScript → MP4", 88, 886, 83, done ? ink : white),
        text(
          done ? "Your title has been released into the wild." : "The footage is the demo.",
          92,
          951,
          33,
          done ? ink : white,
        ),
      )
    }

    const release = () =>
      h.group(
        rect(48, 118, 984, 895, ink, 20),
        rect(83, 158, 250, 56, lime, 6),
        text("LAUNCH BUILD", 100, 197, 26),
        text("corte", 79, 401, 123, white),
        rect(86, 454, 901, 2, "#9B8FA3"),
        text("TypeScript in.", 81, 575, 98, white),
        text("MP4 out.", 82, 686, 98, lime),
        text("Make videos with TypeScript and Effect UI.", 86, 781, 38, white),
        rect(88, 875, 898, 99, gold, 10),
        text("This trailer was made with it.", 111, 938, 41),
      )

    return h.group(
      rect(0, 0, video.width, video.height, paper),
      chrome(),
      frame < cut.export ? arena() : frame < cut.release ? exportShot() : release(),
    )
  },
})

export default Composition.entry(VideoUI.composition({ video, assets, component: Trailer }))
