import { Film, Video } from "corte-video"
import { regular, size } from "./art.ts"
import { drive } from "./Race.ts"

const Car = Video.view({
  name: "Turntable",
  reads: { time: Video.Time },
  view: (h) => drive(h, 330 + Math.round(60 * h.reads.time.age), "turntable", false),
})
export default Film.entry(
  Film.make({
    video: { ...size, fps: 60 },
    defaultFont: regular,
    timeline: () => Film.shot(Car, { length: "4 seconds" }),
  }),
)
