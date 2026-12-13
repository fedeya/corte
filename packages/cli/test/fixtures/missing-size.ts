import { Effect } from "effect"
import { Film, Video } from "corte-video"

const Stage = Video.view({
  name: "Stage",
  view: (h) => h.group.children(h.group.geometry({ width: 64 }).style({ fill: "#FF0000" })),
})

export default Film.entry(
  Film.make({
    video: { width: 192, height: 108, fps: 10 },
    timeline: () => Film.shot(Stage, Effect.sleep("200 millis")),
  }),
)
