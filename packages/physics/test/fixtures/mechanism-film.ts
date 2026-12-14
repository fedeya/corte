import { Film, Physics, Space, Video } from "corte-video"
import { Effect } from "effect"
import { mechanism, sizes } from "./mechanism.ts"

// The tests' mechanism drawn small for four seconds at 30 fps, seen from the front.
const Engine = (run: Physics.SceneSimulation) =>
  Space.view({
    name: "Engine",
    reads: { time: Video.Time },
    view: (h) =>
      h.world
        .camera({ position: [1, 0, 6], target: [1, 0, 0], projection: { kind: "orthographic", height: 3 } })
        .environment({ light: { direction: [-0.3, 1, 0.6], ambient: 0.3 }, background: "#101014" })
        .children(Physics.at(run, h.reads.time)),
  })

export default Film.make({
  video: { width: 160, height: 90, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const run = yield* Physics.simulate({ scene: mechanism(sizes), length: "4 seconds", gravity: [0, 0, 0] })
      const Shot = Video.view({ name: "Shot", view: (h) => h.space(Engine(run)(h, {})) })
      yield* Film.shot(Shot, { length: "4 seconds" })
    }),
}).pipe(Film.provide(Physics.layer), Film.entry)
