import { Effect, Result } from "effect"
import { Animation, Assets, Film, Scene, Sound, Text, Video } from "corte-video"
import { Look, Typography } from "corte-video/kit"
import { defaultFont } from "../hello-video/settings.ts"

// An opening credit. The two lines are chosen by the available width.
const serif = Assets.font("Crimson Italic", new URL("../turbina/assets/fonts/CrimsonText-Italic.ttf", import.meta.url))
const width = 1600
const height = 900
const cream = "#FFF0CA"
const { sin, cos, PI } = Math

const ridge = (depth: number, x: number) =>
  420 +
  depth * 58 +
  (80 - 8 * depth) * sin((x - 620 + 210 * depth) / 290) +
  24 * sin(0.016 * x + depth * 8) +
  12 * cos(x * 0.039 - depth) +
  6 * sin(x / 12 + depth) +
  4 * cos(x / 4) +
  3 * sin(x / 2)

const hills = ["#EA895F", "#BB5850", "#864052", "#512C45", "#2C243C", "#17192D", "#0D1321"].map((fill, depth) => {
  let path = "M -10 1000"
  for (let x = -10; x <= 1940; x += 3) {
    const y = ridge(depth, x)
    path += ` L ${x} ${y.toFixed(1)}`
    if (depth < 3) continue
    const tree = (depth - 2) ** 2 * Animation.random(7, depth, x) * 3
    path += ` l 1 ${-tree} l 2 ${tree}`
  }
  return { path: path + " L 1940 1000 Z", fill }
})

const Dawn = Video.view({
  name: "Dawn",
  reads: { time: Video.Time, fonts: Video.Fonts },
  view: (h) => {
    const time = h.reads.time
    const t = time.age
    const title = Text.layout("Hasta que amanezca", {
      fonts: h.reads.fonts,
      font: serif,
      fontSize: 158,
      width: 710,
      lineHeight: 0.88,
    })
    if (Result.isFailure(title)) return h.group()
    const sky = Scene.Paint.Linear({
      from: { x: 0, y: 0 },
      to: { x: 0, y: 600 },
      stops: [
        { offset: 0, color: "#562C54" },
        { offset: 0.32, color: "#D65458" },
        { offset: 0.62, color: "#FF985C" },
        { offset: 1, color: "#FFDD85" },
      ],
    })
    return h.layer
      .geometry({ width, height })
      .style({ fill: sky, filters: Look.grain(time, { amount: 0.055, size: 2 }) })
      .children(
        h.ellipse
          .geometry({ at: { x: 1170, y: 434 - 22 * t }, anchor: "center", width: 420, height: 420 })
          .style({ fill: "#FFE8A0" }),
        Array.from({ length: 24 }, (_, i) =>
          h.ellipse
            .geometry({
              at: {
                x: ((Animation.random(40, i) * 2000 + t * 9) % 2000) - 200,
                y: 140 + Animation.random(27, i) * 310,
              },
              width: 40 + Animation.random(31, i) * 390,
              height: 1 + Animation.random(2, i) * 6,
            })
            .style({ fill: cream, opacity: 0.15 }),
        ),
        // Leave room for the near ridge to travel faster than the horizon.
        h.group
          .geometry({ at: { x: 0, y: 0 }, width: 1950, height: 1000 })
          .children(
            hills.map(({ path, fill }, i) =>
              h.path.source(path).style({ fill, translate: { x: -t * (1 + i * i), y: 0 } }),
            ),
          ),
        h.rect.geometry({ width, height }).style({
          fill: Scene.Paint.Linear({
            from: { x: 0, y: 0 },
            to: { x: 980, y: 0 },
            stops: [
              { offset: 0, color: "#161128", opacity: 0.74 },
              { offset: 1, color: "#161128", opacity: 0 },
            ],
          }),
        }),
        Array.from({ length: 9 }, (_, i) => {
          const x = 700 + 76 * t + 42 * i
          const y = 230 + 26 * sin(t * 0.9 + i) + 18 * Math.abs(i - 4) - 8 * t
          const wing = 7 * sin(8 * t + i * 4) - 2
          return h.path
            .source(
              `M ${x - 15} ${y + wing} q 8 -3 15 ${-wing + 3} q 5 ${wing - 6} 15 ${wing - 3} q -9 1 -15 ${-wing + 6} Z`,
            )
            .style({ fill: "#392036" })
        }),
        Typography.Rise(h, {
          layout: title.success,
          by: "line",
          time,
          start: "0.55 seconds",
          stagger: "0.72 seconds",
          length: "1.65 seconds",
          distance: 76,
          blur: 14,
        })
          .geometry({ at: { x: 128, y: 275 } })
          .style({ fill: cream }),
        Typography.Rise(h, {
          text: "UNA PELÍCULA DE LUZ SUR",
          by: "character",
          time,
          start: "2.8 seconds",
          stagger: "45 millis",
          length: "0.7 seconds",
          distance: 12,
          blur: 3,
        })
          .geometry({ at: { x: 140, y: 648 } })
          .style({ fontSize: 18, letterSpacing: 6, fill: cream }),
        h.rect
          .geometry({ width, height })
          .style({
            fill: "#110D1B",
            opacity:
              1 - Animation.progress(time, { length: "0.55 seconds" }) + Animation.progress(time, { last: "1 second" }),
          }),
      )
  },
})

const strings = Sound.synth("first light", {
  role: "music",
  length: "7 seconds",
  render: (t) => {
    const envelope = Math.min(1, t / 1.2, (7 - t) / 1.5)
    const chord = [110, 164.81, 220.4, 261.63, 329.63, 493.88]
    return (
      envelope *
      chord.reduce((sum, hz, i) => {
        const phase = 2 * PI * t * hz
        return (
          sum +
          0.055 *
            (sin(phase + 0.4 * sin(t * 3 + i)) + 0.4 * sin(phase + t * 2)) *
            Math.min(1, Math.max(0, t - i * 0.48))
        )
      }, 0)
    )
  },
})

export default Film.entry(
  Film.make({
    video: { width, height, fps: 24 },
    defaultFont,
    timeline: () =>
      Film.shot(
        Dawn,
        Effect.gen(function* () {
          const score = yield* Sound.play(strings)
          yield* Film.until(score.end)
        }),
      ),
  }),
)
