import { Film, Space, Video } from "corte-video"
import { defaultFont } from "../../../../examples/hello-video/settings.ts"

const h = Space.tags
const bounds = { low: [-1, -1, -1], high: [1, 1, 1] } as const
const density = Space.field.toGrid(Space.grid([1], { ...bounds, cells: [1, 1, 1] }), { ...bounds, cellSize: 1 })
const volume = { absorption: { distance: 1, color: "#4080FF" }, density }
const mesh = Space.combine([{ name: "ink", mesh: Space.box(), position: [0.5, 0, 0] }])
const Shot = Video.view({
  name: "Ink",
  view: (v) =>
    v.space(
      h.world
        .camera({ position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } })
        .children(
          h.mesh(mesh).position([-1, 0, 0]).materials({ ink: { volume } }),
          h.mesh(mesh).position([0.5, 0, 0]).material({ volume }),
          h
            .volume(density)
            .medium({ absorption: volume.absorption, scattering: { distance: 2, tint: "#00FF00", forward: 0.3 } }),
          h.volume(density).medium({}),
          h
            .volume(density)
            .medium({ absorption: volume.absorption })
            .medium({ absorption: undefined, scattering: false }),
        ),
    ),
})

export default Film.entry(
  Film.make({
    video: { width: 48, height: 48, fps: 24 },
    defaultFont,
    timeline: () => Film.shot(Shot, { length: "1 second" }),
  }),
)
