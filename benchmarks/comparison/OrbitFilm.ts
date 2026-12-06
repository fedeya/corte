import { Composition, Film, Space, Video } from "corte"
import { Effect } from "effect"
import { amber, body, orbit, pose, sky } from "./orbit.ts"

const Product = Space.source("Product", { meshes: { box: Space.box() } })
const Turn = Video.view({
  name: "Turn",
  reads: { time: Video.Time },
  view: (h) => {
    const { eye, slider } = pose(h.reads.time.frame)
    return h.pixels
      .source(
        Product.with({
          background: sky,
          camera: { position: eye, target: [0, 0, 0], projection: { kind: "perspective", fov: orbit.fov } },
          light: { direction: [3, 4, 5], ambient: 0.25 },
          things: [
            { mesh: "box", scale: [1.7, 1, 0.9], color: body },
            {
              mesh: "box",
              position: [slider, 0, 1.1],
              scale: [0.32, 0.92, 0.24],
              color: amber,
              material: { unlit: true },
            },
          ],
        }),
      )
      .geometry({ width: orbit.width, height: orbit.height })
  },
})

export default Composition.entry(
  Film.composition({
    video: { width: orbit.width, height: orbit.height, fps: orbit.fps },
    assets: { sources: [Product] },
    timeline: () => Film.shot(Turn, Effect.void, { length: "5 seconds" }),
  }),
)
