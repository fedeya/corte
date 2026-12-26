import { Duration, Effect } from "effect"
import { Film, Video, Sound } from "corte-video"
import { defaultFont } from "../../examples/hello-video/settings.ts"

const flash = 62
const click = Sound.synth("click", {
  length: "9 millis",
  render: (t) => 0.65 * Math.sin(Math.PI * 2 * 3200 * t) * (1 - t / 0.009),
})
const Dial = Video.view({
  name: "Dial",
  reads: { time: Video.Time },
  view: (h) => {
    const frame = Video.frame(h.reads.time)
    const lit = frame === flash
    const ink = lit ? "#101C23" : "#F4F0DD"
    const angle = (frame / 120) * 2 * Math.PI
    return h.group.style({ fill: lit ? "#FFC85A" : "#17272E" }).children(
      ...Array.from({ length: 60 }, (_, i) => {
        const theta = (i * Math.PI) / 30
        const size = i % 5 === 0 ? 6 : 2
        return h.ellipse
          .key("t" + i)
          .geometry({
            at: { x: 132 + Math.sin(theta) * 94, y: 120 - Math.cos(theta) * 94 },
            anchor: "center",
            width: size,
            height: size,
          })
          .style({ fill: ink })
      }),
      h.ellipse
        .geometry({
          at: { x: 132 + Math.sin(angle) * 75, y: 120 - Math.cos(angle) * 75 },
          anchor: "center",
          width: 26,
          height: 26,
        })
        .style({ fill: lit ? ink : "#FFB45A" }),
      h.label
        .geometry({ at: { x: 132, y: 120 }, anchor: "center" })
        .style({ fontSize: 24, fill: ink })
        .children(lit ? "CLIC" : "120"),
      h.label
        .geometry({ at: { x: 274, y: 65 }, anchor: { y: "baseline" } })
        .style({ fontSize: 17, fill: ink })
        .children("CUADRO FUENTE"),
      h.label
        .geometry({ at: { x: 268, y: 158 }, anchor: { y: "baseline" } })
        .style({ fontSize: 90, fill: ink })
        .children(String(frame).padStart(3, "0")),
      ...Array.from({ length: 7 }, (_, i) =>
        h.rect
          .key("b" + i)
          .geometry({ at: { x: 274 + i * 24, y: 184 }, width: 18, height: 15 })
          .style({ fill: frame & (64 >> i) ? "#FFFFFF" : "#081115" }),
      ),
    )
  },
})
export default Film.make({
  video: { width: 480, height: 240, fps: 120 },
  defaultFont,
  timeline: () =>
    Film.shot(
      Dial,
      Effect.gen(function* () {
        yield* Effect.sleep(Duration.seconds(flash / 120))
        yield* Sound.play(click)
        yield* Effect.sleep(Duration.seconds(1 - flash / 120))
        return {}
      }),
    ),
}).pipe(Film.entry)
