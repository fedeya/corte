import { Film, Video } from "corte-video"
import { regular, size } from "./art.ts"
import { drive } from "./Race.ts"

// Astra's coupe on a turntable: four seconds of the car turning under the turntable's lights, to
// see a change of paint on every side of it.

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
