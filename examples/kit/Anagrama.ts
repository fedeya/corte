import { Duration, Effect, Result } from "effect"
import { Animation, Assets, Easing, Film, Sound, Text, Video } from "corte-video"
import { Look, Typography } from "corte-video/kit"
import { defaultFont } from "../hello-video/settings.ts"

// Four letters, one bar per word. The bass and the lettering land together.
const face = Assets.font("Shrikhand", new URL("../turbina/assets/fonts/Shrikhand-Regular.ttf", import.meta.url))
const words = ["AMOR", "MORA", "ROMA", "RAMO"]
const beat = 0.5
const length = Duration.seconds(beat * 4 * words.length)
const width = 1440
const height = 810
const center = { x: width / 2, y: height / 2 }
const paper = "#FFE9BD"
const tomato = "#F54021"
const wine = "#5C0D2C"
const { sin, cos, PI, exp } = Math

const Anagram = Video.view({
  name: "Anagram",
  reads: { time: Video.Time, fonts: Video.Fonts },
  view: (h) => {
    const time = h.reads.time
    const beats = time.age / beat
    const bar = Math.min(words.length - 2, Math.floor(beats / 4))
    const title = (word: string) =>
      Text.layout(word, { font: face, fonts: h.reads.fonts, fontSize: 357, letterSpacing: -10 })
    const from = title(words[bar] ?? "")
    const to = title(words[bar + 1] ?? "")
    if (Result.isFailure(from) || Result.isFailure(to)) return h.group()
    const progress = Animation.progress(
      time,
      { start: Duration.seconds((bar * 4 + 1.65) * beat), end: Duration.seconds((bar + 1) * 4 * beat) },
      { easing: Easing.easeInOut },
    )
    const turn = bar + progress
    const bloom = exp(-5 * (beats % 1))
    const petals = Array.from({ length: 32 }, (_, i) => {
      const a = PI * (i / 16 + turn / 8 + beats / 160)
      const edge = (angle: number, r: number) => `${center.x + r * cos(angle)} ${center.y + r * sin(angle)}`
      return `M ${edge(a, 90)} Q ${edge(a + 0.11, 550)} ${edge(a + 0.28, 960)} L ${edge(a + 0.38, 960)} Q ${edge(a + 0.21, 550)} ${edge(a, 90)} Z`
    }).join(" ")
    const stamp = (fill: string, dy: number) =>
      Typography.Rearrange(h, { from: from.success, to: to.success, progress, fill, arc: 278 })
        .geometry({ at: { x: center.x, y: center.y + dy }, anchor: "center" })
        .style({ transform: { rotation: -5, scale: 1 + 0.018 * bloom - 0.24 * sin(PI * progress) } })
    const caption = (text: string, y: number) =>
      h.label
        .geometry({ at: { x: center.x, y }, anchor: "center" })
        .style({ fontSize: 21, fill: wine, letterSpacing: 7, opacity: Math.max(0, 1 - 2 * sin(PI * progress)) })
        .children(text)
    return h.layer
      .geometry({ width, height })
      .style({ fill: paper, filters: Look.grain(time, { amount: 0.045, size: 2 }) })
      .children(
        h.path.source(petals).geometry({ width, height }).style({ fill: "#FFCC8B" }),
        h.ellipse
          .geometry({ at: center, anchor: "center", width: 1150, height: 510 })
          .style({ fill: paper, transform: { rotation: -5 } }),
        caption("CUATRO LETRAS", 72),
        caption("UN ANAGRAMA", height - 70),
        [-1, 1].flatMap((side) =>
          [-1, 1].map((vertical) => {
            const x = center.x + side * 590
            const y = center.y + vertical * 280
            return h.path
              .source(`M ${x} ${y - 56} q 3 54 52 56 q -49 2 -52 56 q -3 -54 -52 -56 q 49 -2 52 -56 Z`)
              .style({ fill: tomato, translate: { x: 0, y: vertical * (bloom * 10 + 20 * sin(PI * turn)) } })
          }),
        ),
        stamp(wine, 17),
        stamp(tomato, 0),
      )
  },
})

const marimba = Sound.synth("anagrama", {
  role: "music",
  length,
  render: (t, noise) => {
    const step = Math.floor(t / beat)
    const a = t % beat
    const h = t % (beat / 2)
    const root = [65.41, 82.41, 87.31, 65.41][Math.floor(step / 4)] ?? 65.41
    const note = [4, 0, 6, 5, 8, 6, 5, 3][Math.floor((t * 2) / beat) % 8] ?? 4
    const key = 2 * PI * root * note * h
    const wood = (sin(key) + 0.34 * sin(4.03 * key)) * exp(-15 * h)
    const bass = sin(2 * PI * root * a) * exp(-6 * a)
    const tap = noise() * exp(-62 * h) * (step % 2 === 0 ? 0.05 : 0.16)
    const drum = sin(2 * PI * (48 * a + 2 * (1 - exp(-50 * a)))) * exp(-17 * a)
    return (0.19 * wood + 0.21 * bass + tap + 0.3 * drum) * Math.min(1, (words.length * beat * 4 - t) * 3)
  },
})

export default Film.entry(
  Film.make({
    video: { width, height, fps: 30 },
    defaultFont,
    timeline: () =>
      Film.shot(
        Anagram,
        Effect.gen(function* () {
          const score = yield* Sound.play(marimba)
          yield* Film.until(score.end)
        }),
      ),
  }),
)
