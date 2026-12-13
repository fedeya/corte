import { Duration, Effect } from "effect"
import { Assets, Film, Sound, Video } from "corte-video"
import { Typography } from "corte-video/kit"
import { defaultFont } from "../hello-video/settings.ts"

// A vertical lyric poster. Each line lasts one or two beats of the same clock as the band.
const display = Assets.font("Black", new URL("../cuadro/assets/fonts/InterDisplay-Black.otf", import.meta.url))
const ink = "#180F24"
const paper = "#FFF4DC"
const beat = 0.5
const verses = [
  { lines: ["DALE", "DALE", "VUELTA"], ground: "#FF623D", accent: "#FFEE38" },
  { lines: ["QUE LA", "NOCHE", "SUENA"], ground: "#9C7AF7", accent: "#D9FF54" },
  { lines: ["SUBE", "SUBE", "SUBE"], ground: "#FF8EC5", accent: "#FFFC67" },
  { lines: ["HASTA", "VER EL", "SOL"], ground: "#FFD23B", accent: "#FF4E2B" },
]
const { sin, cos, PI, exp } = Math
const width = 900
const height = 1600
const length = Duration.seconds(verses.length * 4 * beat)

const Flower = (h: Video.H, phase: number, accent: string) => {
  const pulse = exp(-6 * (phase % 1))
  const radius = 218 + 26 * pulse
  const x = 450 + 52 * sin((phase * PI) / 2)
  const y = 410 - 50 * pulse
  const petal = (angle: number, r: number) => `${x + r * cos(angle)} ${y + r * sin(angle)}`
  const petals =
    Array.from({ length: 12 }, (_, i) => {
      const a = (i * PI) / 6 + (phase * PI) / 12
      return `${i === 0 ? "M" : "L"} ${petal(a, radius * 0.78)} Q ${petal(a + PI / 12, radius * 1.78)} ${petal(a + PI / 6, radius * 0.78)}`
    }).join(" ") + " Z"
  const wink = phase % 4 > 3.4
  return h.group.geometry({ width, height: 750 }).children(
    h.path.source(petals).style({ fill: ink, translate: { x: 0, y: 18 } }),
    h.path.source(petals).style({ fill: paper, stroke: { paint: ink, width: 8 } }),
    h.ellipse
      .geometry({ at: { x, y }, anchor: "center", width: 313, height: 313 })
      .style({ fill: accent, stroke: { paint: ink, width: 8 } }),
    [-1, 1].map((side) =>
      h.ellipse
        .geometry({
          at: { x: x + side * 45 + 14 * cos((phase * PI) / 2), y: y - 31 },
          anchor: "center",
          width: 35,
          height: side === 1 && wink ? 10 : 89,
        })
        .style({ fill: ink }),
    ),
    h.path
      .source(`M ${x - 88} ${y + 25} q 88 ${132 + 32 * pulse} 176 0`)
      .style({ stroke: { paint: ink, width: 12, cap: "round" } }),
  )
}

const Poster = Video.view({
  name: "Poster",
  reads: { time: Video.Time },
  view: (h) => {
    const time = h.reads.time
    const phase = time.age / beat
    const page = Math.floor(phase / 4)
    const verse = verses[page]
    if (verse === undefined) return h.group()
    const { lines, ground, accent } = verse
    const tick = (i: number) => Duration.seconds((page * 4 + i) * beat)
    const cues = lines.map((line, i) => ({
      text: i === lines.length - 1 ? line : line + "\n",
      start: tick(i),
      end: tick(i === lines.length - 1 ? 4 : i + 1),
    }))
    return h.group
      .geometry({ width, height })
      .style({ fill: ground })
      .children(
        h.label
          .geometry({ at: { x: 56, y: 50 } })
          .style({ fontSize: 26, letterSpacing: 6, fill: ink })
          .children("PULSO"),
        h.label
          .geometry({ at: { x: 844, y: 50 }, anchor: { x: "end", y: "start" } })
          .style({ fontSize: 26, letterSpacing: 4, fill: ink })
          .children("VOL. 01"),
        Flower(h, phase, accent),
        Typography.Highlight(h, { time, fill: accent, cues })
          .geometry({ at: { x: 450, y: 1070 }, anchor: "center", width: 850 })
          .style({
            font: display,
            fontSize: 198,
            letterSpacing: -8,
            lineHeight: 0.91,
            textAlign: "center",
            fill: ink,
            transform: { rotation: -4 + 2 * sin((phase * PI) / 2), scale: 1 + 0.045 * exp(-7 * (phase % 1)) },
          }),
        Array.from({ length: 16 }, (_, i) =>
          h.rect
            .geometry({ at: { x: 52 + i * 50, y: 1500 }, width: 44, height: 32 })
            .style({ fill: i === Math.floor(phase) ? accent : ink, opacity: i <= phase ? 1 : 0.24 }),
        ),
      )
  },
})

const band = Sound.synth("pulso", {
  role: "music",
  length,
  render: (t, noise) => {
    const phase = t / beat
    const step = Math.floor(phase)
    const a = t % beat
    const h = t % (beat / 2)
    const bass = [55, 65.406, 73.416, 49][Math.floor(step / 4)] ?? 55
    const note = [4, 6, 8, 7.12][step % 4] ?? 4
    const kick = 0.43 * sin(2 * PI * (52 * a + 2.7 * (1 - exp(-36 * a)))) * exp(-11 * a)
    const clap = step % 2 === 1 ? noise() * 0.19 * exp(-19 * a) : 0
    const hat = noise() * 0.08 * exp(-85 * h)
    const pluck =
      0.16 * sin(2 * PI * bass * note * a + 1.2 * sin(2 * PI * bass * note * 2 * a) * exp(-12 * a)) * exp(-8 * a)
    const low = 0.26 * sin(2 * PI * bass * h) * sin((PI * h) / (beat / 2)) ** 2
    return (kick + clap + hat + pluck + low) * Math.min(1, (16 - phase) * 3)
  },
})

export default Film.entry(
  Film.make({
    video: { width, height, fps: 30 },
    defaultFont,
    timeline: () =>
      Film.shot(
        Poster,
        Effect.gen(function* () {
          yield* Sound.play(band)
          yield* Effect.sleep(length)
        }),
      ),
  }),
)
