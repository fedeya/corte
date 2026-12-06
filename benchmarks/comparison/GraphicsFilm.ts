import { Composition, Film, Video } from "corte"
import { Effect } from "effect"
import { rectangles, video } from "./graphics.ts"

const Graphics = Video.view({
  name: "Signal",
  reads: { time: Video.Time },
  view: (h) =>
    h.group.children(
      rectangles(h.reads.time.frame, "#EF8354").map(([x, y, width, height, fill]) =>
        h.rect.geometry({ at: { x, y }, width, height }).style({ fill }),
      ),
    ),
})

export default Composition.entry(
  Film.composition({
    video: { width: video.width, height: video.height, fps: video.fps },
    timeline: () => Film.shot(Graphics, Effect.void, { length: "12 seconds" }),
  }),
)
