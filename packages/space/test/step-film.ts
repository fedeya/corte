import { Effect } from "effect"
import { Film, Space, Video } from "corte-video"
import { Inter } from "../../../tests/support.ts"

export const draw = (recording: Effect.Effect<Space.Simulation<{ position: 3 }>>) =>
  Film.make({
    video: { width: 32, height: 32, fps: 24 },
    defaultFont: Inter,
    timeline: () =>
      Effect.gen(function* () {
        const run = yield* recording
        const Dots = Space.view({
          name: "Dots",
          reads: { time: Video.Time },
          view: (h) =>
            h.world
              .camera({ position: [0, 0, 10], projection: { kind: "orthographic", height: 4 } })
              .environment({ background: "black" })
              .children(
                h.points
                  .geometry({ positions: Space.sample(run, h.reads.time).position, diameter: 0.5 })
                  .material({ unlit: true }),
              ),
        })
        yield* Film.shot(Video.view({ name: "Shot", view: (h) => h.space(Dots(h, {})) }), { length: "1 second" })
      }),
  })
