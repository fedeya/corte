import { Film, Physics, Space, Video } from "corte-video"
import { Effect } from "effect"
import { type bodies, world } from "./world.ts"

// The tests' world drawn small, for twenty seconds at 30 fps: frame 500 is 16.67 seconds in.
const crate = { width: 0.6, height: 0.6, depth: 0.6 }

const Pile = (fall: Physics.Simulation<typeof bodies>) =>
  Space.view({
    name: "Pile",
    reads: { time: Video.Time },
    view: (h) => {
      const poses = Physics.at(fall, h.reads.time)
      return h.world
        .camera({
          position: [3 * Math.sin(h.reads.time.age / 4), 2.5, 6],
          target: [0, 1.2, 0],
          projection: { kind: "perspective", fov: 45 },
        })
        .environment({ light: { direction: [-0.4, 1, 0.5], ambient: 0.25 }, background: "#101014" })
        .children(
          h.box.geometry({ width: 40, height: 0.2, depth: 40 }).placement(poses.floor).material({ color: "#555A60" }),
          ...poses.tower.map((pose, i) =>
            h.box
              .geometry(crate)
              .placement(pose)
              .material({ color: i % 2 === 0 ? "#C8843E" : "#8E5A2A" }),
          ),
          h.sphere.geometry({ radius: 0.3 }).placement(poses.ball).material({ color: "#2050C0" }),
        )
    },
  })

export default Film.make({
  video: { width: 192, height: 108, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const fall = yield* Physics.simulate(world)
      const Shot = Video.view({ name: "Shot", view: (h) => h.space(Pile(fall)(h, {})) })
      yield* Film.shot(Shot, { length: "20 seconds" })
    }),
}).pipe(Film.provide(Physics.layer), Film.entry)
