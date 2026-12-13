import { Effect } from "effect"
import { Film, Sound, Video } from "corte-video"
import { Foley, Futz, Look } from "corte-video/kit"
import { defaultFont } from "../hello-video/settings.ts"

// A station ID. The card lasts as long as the jingle, even if you swap the sound.
const Station = Video.view({
  name: "Station",
  reads: { time: Video.Time },
  view: (h) =>
    h.layer
      .geometry({ width: "fill", height: "fill" })
      .style({ fill: "#162039", filters: Look.grain(h.reads.time, { amount: 0.12 }) })
      .children(h.label.geometry({ align: "center" }).style({ fontSize: 72, fill: "#FFD364" }).children("FM 91.7")),
})

export default Film.entry(
  Film.make({
    video: { width: 640, height: 360, fps: 24 },
    defaultFont,
    timeline: () =>
      Film.shot(
        Station,
        Effect.gen(function* () {
          const jingle = yield* Sound.play(Foley.chime({ notes: [60, 67, 72, 76] }), { filters: Futz.radio() })
          yield* Film.until(jingle.end)
        }),
      ),
  }),
)
