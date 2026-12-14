import { Animation, Easing, Film, Moment, Physics, Sound, Space, Video } from "corte-video"
import { Foley } from "corte-video/kit"
import { Effect, Option } from "effect"

// A wrecking ball on a chain, let go from high on the left. The chain's links are held to each
// other by hinges and the ball hangs from the last one on a ball joint. At the bottom of its swing
// it smashes a gate open; the gate turns on its hinge until its stop slams it, and the ball runs on
// into the crates stacked behind. The chain is placed hanging straight down, at rest, and the
// beam's hinge opens it `swing` degrees, carrying every link and the ball along. Every joint is
// said where it is on its own body, and the film reads back when the gate hit its stop and when
// things met, to sound them there.

const h = Space.tags
const steel = { color: "#2B2E35", roughness: 0.35, metalness: 0.9 } as const
const wood = ["#C9853F", "#B8742F", "#D69A55"] as const

// The chain hangs from `pivot`, `links` links of `link` units, let go `swing` degrees out.
const pivot = [0, 4.6, 0] as const
const links = 7
const link = 0.45
const swing = 70
const radius = 0.4
const below = (along: number) => [pivot[0], pivot[1] - along, 0] as const

const chain = Array.from({ length: links }, (_, i) =>
  h.rigidBody
    .name(`link-${i}`)
    .position(below((i + 0.5) * link))
    .density(2)
    .children(
      h.cylinder.geometry({ radius: 0.06, height: link * 0.96 }).material(steel),
      // Each link turns on a pin through its top end: the first on the beam, opened out to the
      // left where the swing starts, and the rest on the one above.
      h.joint.hinge({
        to: i === 0 ? "beam" : `link-${i - 1}`,
        anchor: [0, link / 2, 0],
        axis: [0, 0, 1],
        angle: i === 0 ? -swing : 0,
      }),
    ),
)

const gate = h.rigidBody
  .name("gate")
  .position([0.9, 0.8, 0])
  .drag(0.4)
  .children(
    h.box.geometry({ width: 0.08, height: 1.5, depth: 1.2 }).material({ color: "#7A2E22", roughness: 0.7 }),
    // Hinged on its far edge round the upright, it opens away from the ball, a quarter turn and a bit.
    h.joint.hinge({ to: "post", anchor: [0, 0, 0.6], axis: [0, 1, 0], min: -100, max: 0 }),
  )

const scene = h.group(
  h.rigidBody
    .type("fixed")
    .name("floor")
    .position([0, -0.2, 0])
    .friction(0.8)
    .children(h.box.geometry({ width: 60, height: 0.4, depth: 60 }).material({ color: "#3A3D44", roughness: 0.9 })),
  h.rigidBody
    .type("fixed")
    .name("beam")
    .position(pivot)
    .children(h.box.geometry({ width: 1.2, height: 0.16, depth: 0.16 }).material(steel)),
  h.rigidBody
    .type("fixed")
    .name("post")
    .position([0.9, 0.85, 0.67])
    .children(h.box.geometry({ width: 0.14, height: 1.7, depth: 0.14 }).material({ color: "#55392A" })),
  chain,
  h.rigidBody
    .name("ball")
    .position(below(links * link + radius))
    .density(12)
    .children(
      h.sphere.geometry({ radius }).material(steel),
      // Its anchor is its own top, where the last link ends.
      h.joint.ball({ to: `link-${links - 1}`, anchor: [0, radius, 0] }),
    ),
  gate,
  // Crates stacked behind the gate, two rows and one on top.
  (
    [
      [2.3, 0.25, -0.3],
      [2.3, 0.25, 0.3],
      [2.85, 0.25, 0],
      [2.3, 0.75, 0],
    ] as const
  ).map((position, i) =>
    h.rigidBody
      .name(`crate-${i}`)
      .position(position)
      .rotation([0, 8 * (Animation.random(3, i) - 0.5), 0])
      .friction(0.7)
      .children(
        h.box
          .geometry({ width: 0.5, height: 0.5, depth: 0.5, radius: 0.03, segments: 2 })
          .material({ color: wood[i % wood.length] ?? wood[0], roughness: 0.75 }),
      ),
  ),
)

const Yard = (run: Physics.SceneSimulation) =>
  Space.view({
    name: "Yard",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const drift = 0.5 * Animation.progress(now, {}, { easing: Easing.easeInOut })
      return h.world
        .camera({
          position: [0.8 + 5.6 * Math.sin(-0.35 + drift), 2, 5.6 * Math.cos(-0.35 + drift)],
          target: [0.9, 2.2, 0],
          projection: { kind: "perspective", fov: 56 },
        })
        .environment({
          sky: { kind: "gradient", zenith: "#5C6B80", horizon: "#A8B0B8", ground: "#2A2C30", shown: true },
          fog: { near: 10, far: 30, color: "#8E97A2" },
          light: { direction: [-0.4, 1, 0.5], color: "#FFE6C8", ambient: 0.25 },
          tone: "agx",
        })
        .children(
          Physics.at(run, now),
          h.spotLight
            .position([3, 7, 4])
            .target({ world: [1, 0.8, 0] })
            .style({ color: "#FFF1DC", intensity: 10, range: 16, angle: 45, shadow: true }),
        )
    },
  })

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const run = yield* Physics.simulate({ scene, length: "6 seconds", rate: 240 })
      const Shot = Video.view({ name: "Shot", view: (h) => h.space(Yard(run)(h, {})) })
      yield* Film.shot(
        Shot,
        Effect.gen(function* () {
          // The ball's hits boom, the crates knock, and the gate bangs when its stop holds it.
          // The chain whips against itself and the beam as it swings: only what the ball, the gate
          // and the crates hit sounds.
          const loud = run.contacts.filter(
            ({ between, speed }) =>
              speed > 1 && between.every(({ body }) => !body.startsWith("link") && body !== "beam"),
          )
          for (const hit of loud) {
            const ball = hit.between.some((part) => part.body === "ball")
            yield* Effect.forkScoped(
              Effect.andThen(
                Film.until(hit.at),
                Sound.play(ball ? Foley.impact() : Foley.clack({ rate: 0.7 }), { gain: Math.min(0.6, hit.speed / 8) }),
              ),
            )
          }
          const gate = yield* Physics.joint(run, "gate", "hinge")
          for (const stop of gate.stops.filter((each) => each.speed > 30)) {
            yield* Effect.forkScoped(
              Effect.andThen(
                Film.until(stop.at),
                Sound.play(Foley.clack({ rate: 0.5 }), { gain: Math.min(0.7, stop.speed / 300) }),
              ),
            )
          }
          // Until everything is still, or the simulation ends, and a second more.
          yield* Film.until(
            Moment.add(
              Option.getOrElse(run.settled, () => run.end),
              "1 second",
            ),
          )
        }),
      )
    }),
}).pipe(Film.provide(Physics.layer), Film.entry)
