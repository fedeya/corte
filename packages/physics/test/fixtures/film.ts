import { Film, Physics, Space, Video } from "corte-video"
import { Effect } from "effect"
import { bodies } from "./world.ts"

// The tests' world drawn small, for twenty seconds at 30 fps: frame 500 is 16.67 seconds in.
const h = Space.tags
const { floor, ball } = bodies
const box = ({ width, height, depth }: typeof floor.shape) => h.box.geometry({ width, height, depth })
const scene = h.group.children(
  h.rigidBody
    .type("fixed")
    .position(floor.position)
    .children(box(floor.shape).material({ color: "#555A60" })),
  bodies.tower.map((crate, i) =>
    h.rigidBody
      .position(crate.position)
      .rotation(crate.rotation)
      .bounce(crate.bounce)
      .children(box(crate.shape).material({ color: i % 2 === 0 ? "#C8843E" : "#8E5A2A" })),
  ),
  h.rigidBody
    .position(ball.position)
    .velocity(ball.velocity)
    .children(h.sphere.geometry({ radius: ball.shape.radius }).material({ color: "#2050C0" })),
)

const Pile = (fall: Physics.SceneSimulation) =>
  Space.view({
    name: "Pile",
    reads: { time: Video.Time },
    view: (h) => {
      return h.world
        .camera({
          position: [3 * Math.sin(h.reads.time.age / 4), 2.5, 6],
          target: [0, 1.2, 0],
          projection: { kind: "perspective", fov: 45 },
        })
        .environment({ light: { direction: [-0.4, 1, 0.5], ambient: 0.25 }, background: "#101014" })
        .children(Physics.at(fall, h.reads.time))
    },
  })

export default Film.make({
  video: { width: 192, height: 108, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const fall = yield* Physics.simulate({ scene, length: "20 seconds" })
      const Shot = Video.view({ name: "Shot", view: (h) => h.space(Pile(fall)(h, {})) })
      yield* Film.shot(Shot, { length: "20 seconds" })
    }),
}).pipe(Film.provide(Physics.layer), Film.entry)
