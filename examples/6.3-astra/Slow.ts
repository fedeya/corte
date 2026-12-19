import { Film, Video } from "corte-video"
import { Effect } from "effect"
import { regular, size } from "./art.ts"
import { race } from "./Race.ts"

// Astra's macro shot at a sixth of the speed: the coupe's wheel throwing up water off the wet road.
//
// Sample all trajectories six times as often, including the births between
// the original frames. Continue the tracking shot past the cut to the piano.
const water = Video.view({
  name: "Water",
  reads: { time: Video.Time },
  view: (h) =>
    h.group
      .geometry({ ...size, align: "center" })
      .style({ clip: "box", transform: { scale: 1.5 } })
      .children(race(h, 736 / 60 + h.reads.time.age / 6, "macro")),
})

export default Film.entry(
  Film.make({
    video: { width: 1920, height: 1080, fps: 60 },
    defaultFont: regular,
    timeline: () => Film.shot(water, Effect.void, { length: "5 seconds" }),
  }),
)
