import { Film, Sound, Transition, Video } from "corte-video"
import { Foley } from "corte-video/kit"
import { Effect } from "effect"

const shot = (name: string, sky: string, sun: string, direction: number) =>
  Video.view({
    name,
    reads: { time: Video.Time },
    view: (h) => {
      const t = direction < 0 ? h.reads.time.remaining : h.reads.time.age
      const x = 480 + direction * 280 * Math.sin((Math.PI * t) / 4)
      const disk = (cx: number, r: number, fill: string) =>
        h.ellipse.geometry({ at: { x: cx - r, y: 270 - r }, width: 2 * r, height: 2 * r }).style({ fill })
      return h.group(
        h.rect.geometry({ width: 960, height: 540 }).style({ fill: sky }),
        ...Array.from({ length: 80 }, (_, i) =>
          h.rect
            .geometry({ at: { x: (i * 571) % 960, y: (i * i * 83) % 534 }, width: 3, height: 3 })
            .style({ fill: "#fff4b8" }),
        ),
        disk(480, 202, sun),
        disk(480, 182, "#fff4b8"),
        disk(x, 175, "#071627"),
      )
    },
  })

const Dusk = shot("Dusk", "#102637", "#ff973e", -1)
const Dawn = shot("Dawn", "#542147", "#ff4c56", 1)
const sweep = Foley.whoosh({ length: "800 millis" })

export default Film.entry(
  Film.make({
    video: { width: 960, height: 540, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(Dusk, { length: "2 seconds" })
        yield* Sound.play(sweep, { sync: "peak" })
        yield* Film.shot(Dawn, { length: "2 seconds", transition: Transition.fade("12 frames") })
      }),
  }),
)
