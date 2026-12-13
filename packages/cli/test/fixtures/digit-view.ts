import { Effect } from "effect"
import { Film, Video } from "corte-video"

// A film for the CLI's tests with a view whose name starts with a digit, as a view's name may.

const Scene3D = Video.view({
  name: "3DScene",
  view: (h) => h.rect.geometry({ at: { x: 10, y: 10 }, width: 20, height: 20 }).style({ fill: "#E0B000" }),
})

const Stage = Video.view({
  name: "Stage",
  view: (h) =>
    h.group(h.rect.geometry({ at: { x: 0, y: 0 }, width: 80, height: 40 }).style({ fill: "#202020" }), Scene3D(h, {})),
})

export default Film.entry(
  Film.make({
    video: { width: 80, height: 40, fps: 10 },
    timeline: () => Film.shot(Stage, Effect.sleep("0.2 seconds")),
  }),
)
