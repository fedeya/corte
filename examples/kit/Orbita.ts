import { Duration, Effect, Schema } from "effect"
import { Animation, Assets, Film, Moment, Scene, Sound, Video } from "corte-video"
import { Foley, Typography } from "corte-video/kit"

// A message arrives by radio. Every keystroke follows the sound that made it.
const mono = Assets.font("Terminal", new URL("../cuadro/assets/fonts/VT323-Regular.ttf", import.meta.url))
const width = 1600
const height = 900
const mint = "#99FFD2"
const light = "#DDFFE6"
const orange = "#FF7C37"
const { sin, cos, PI } = Math
const message = "¿Hay alguien ahí?\n\nEstamos en órbita.\nLa Tierra se ve\nazul, todavía."
const keys = Array.from(new Intl.Segmenter("es").segment(message), ({ segment }) => segment)

// Rotate the meridians into view, then tilt the polar axis.
const globe = (t: number) => {
  const spin = t * 0.34
  const tilt = 0.36
  let grid = ""
  for (let i = 0; i < 18; i++) {
    let visible = false
    for (let j = 0; j <= 64; j++) {
      const latitude = PI * (j / 64 - 0.5)
      const angle = spin + (i * PI) / 9
      const x = cos(latitude) * sin(angle)
      const y = sin(latitude) * cos(tilt) - cos(latitude) * cos(angle) * sin(tilt)
      const z = sin(latitude) * sin(tilt) + cos(latitude) * cos(angle) * cos(tilt)
      if (z > 0) grid += `${visible ? "L" : "M"}${(360 + x * 254).toFixed(1)} ${(360 + y * 254).toFixed(1)}`
      visible = z > 0
    }
  }
  for (let i = -7; i <= 7; i++) {
    let visible = false
    const lat = (i * PI) / 16
    for (let j = 0; j <= 100; j++) {
      const angle = (j / 50 - 1) * PI
      const x = cos(lat) * sin(angle)
      const y = sin(lat) * cos(tilt) - cos(lat) * cos(angle) * sin(tilt)
      const z = sin(lat) * sin(tilt) + cos(lat) * cos(angle) * cos(tilt)
      if (z > 0) grid += `${visible ? "L" : "M"}${(360 + x * 254).toFixed(1)} ${(360 + y * 254).toFixed(1)}`
      visible = z > 0
    }
  }
  return grid
}

const Stroke = Schema.Struct({ text: Schema.String, start: Moment.Moment })

const Transmission = Video.view({
  name: "Transmission",
  props: Schema.Struct({ strokes: Schema.Array(Stroke), done: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const time = h.reads.time
    const t = time.age
    const cx = 1170
    const cy = 440
    const stamp = (text: string, x: number, y: number, fill = mint) =>
      h.label.geometry({ at: { x, y } }).style({ fontSize: 34, letterSpacing: 2, fill }).children(text)
    const angle = t * 1.5
    const grid = globe(t)
    const signal = h.props.strokes.some(({ start }) => Video.within(time, { start, length: "64 millis" }))
    return h.group
      .geometry({ width, height })
      .style({
        fill: Scene.Paint.Radial({
          center: { x: cx, y: cy },
          radius: 950,
          stops: [
            { offset: 0, color: "#10443D" },
            { offset: 1, color: "#031614" },
          ],
        }),
      })
      .children(
        Array.from({ length: 32 }, (_, i) =>
          h.rect.geometry({ at: { x: i * 50, y: 0 }, width: 1, height }).style({ fill: mint, opacity: 0.055 }),
        ),
        Array.from({ length: 18 }, (_, i) =>
          h.rect.geometry({ at: { x: 0, y: i * 50 }, width, height: 1 }).style({ fill: mint, opacity: 0.055 }),
        ),
        h.path.source("M 80 130 H 1520 M 80 760 H 1520").style({ stroke: { paint: mint, width: 2 }, opacity: 0.65 }),
        h.ellipse
          .geometry({ at: { x: 94, y: 79 }, anchor: "center", width: 21, height: 21 })
          .style({ fill: orange, opacity: signal ? 1 : 0.45 }),
        stamp("ÓRBITA   /   RX–07", 126, 58, light),
        stamp("FM  145.80 MHz", 1240, 58),
        Typography.Rise(h, { text: "MENSAJE ENTRANTE", time, stagger: "150 millis", distance: 12, blur: 3 })
          .geometry({ at: { x: 85, y: 203 } })
          .style({ fontSize: 36, letterSpacing: 5, fill: orange }),
        Typography.Typewriter(h, { time, cues: h.props.strokes })
          .geometry({ at: { x: 80, y: 293 }, width: 770 })
          .style({ fontSize: 78, lineHeight: 0.98, fill: light }),
        h.group
          .geometry({ at: { x: cx, y: cy }, anchor: "center", width: 720, height: 720 })
          .style({ transform: { rotation: -19 } })
          .children(
            h.path.source(grid).style({ stroke: { paint: mint, width: 2 }, opacity: 0.72 }),
            [508, 554].map((d) =>
              h.ellipse
                .geometry({ at: { x: 360, y: 360 }, anchor: "center", width: d, height: d })
                .style({ stroke: { paint: mint, width: 2 }, opacity: d === 508 ? 1 : 0.32 }),
            ),
            h.ellipse
              .geometry({ at: { x: 360, y: 360 }, anchor: "center", width: 713, height: 196 })
              .style({ stroke: { paint: orange, width: 3 } }),
            [60, 22].map((d) =>
              h.ellipse
                .geometry({
                  at: { x: 360 + 356.5 * cos(angle), y: 360 + 98 * sin(angle) },
                  anchor: "center",
                  width: d,
                  height: d,
                })
                .style({ fill: orange, opacity: d === 60 ? 0.18 : 1 }),
            ),
          ),
        stamp("CANAL  03", 80, 800),
        Array.from({ length: 83 }, (_, i) => {
          const size = 4 + (signal ? 56 : 16) * Animation.random(13, i, Math.floor(t * 18)) * sin(i * 0.29 + t) ** 2
          return h.rect
            .geometry({ at: { x: 365 + i * 9, y: 823 - size / 2 }, width: 5, height: size })
            .style({ fill: mint })
        }),
        stamp(Video.within(time, { start: h.props.done }) ? "FIN DE MENSAJE" : "RECIBIENDO...", 1240, 800, orange),
        h.path
          .source(Array.from({ length: 225 }, (_, i) => `M 0 ${4 * i} H 1600`).join(" "))
          .style({ stroke: { paint: "#000000", width: 1 }, opacity: 0.29 }),
      )
  },
})

const hum = Sound.synth("receiver", {
  length: "8 seconds",
  render: (t, noise) =>
    Math.min(1, t * 5, (8 - t) * 5) *
    (0.014 * noise() +
      0.05 * sin(2 * PI * 55 * t) +
      0.022 * sin(2 * PI * 110.3 * t) +
      0.03 * sin(2 * PI * 660 * t) * Math.exp(-6 * (t % 2))),
})

export default Film.entry(
  Film.make({
    video: { width, height, fps: 30 },
    defaultFont: mono,
    timeline: () =>
      Film.shot(
        Transmission,
        Effect.gen(function* () {
          const radio = yield* Sound.play(hum)
          yield* Effect.sleep("650 millis")
          const strokes: Array<typeof Stroke.Type> = []
          for (const [i, key] of keys.entries()) {
            strokes.push({ text: key, start: yield* Film.now })
            if (key.trim() !== "") {
              yield* Sound.play(Foley.click({ rate: 0.85 + Animation.random(1, i) * 0.5 }), { gain: 0.34 })
            }
            yield* Effect.sleep(Duration.millis(key === "\n" ? 225 : 55 + Math.round(26 * Animation.random(12, i))))
          }
          const done = yield* Film.now
          yield* Sound.play(Foley.chime({ notes: [76, 83] }), { gain: 0.45 })
          yield* Film.until(radio.end)
          return { strokes, done }
        }),
      ),
  }),
)
