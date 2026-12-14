import { Animation, Easing, Film, Moment, Physics, Sound, Space, Video } from "corte-video"
import { Foley } from "corte-video/kit"
import { Effect, Option } from "effect"

// A pyramid of crates on a studio floor. A heavy ball rolls in and knocks it over; a second later
// three more crates drop on the wreck. Every crate falls, hits and comes to rest by itself: the film
// says where things start and how they move at first, and reads back where they are. Each hard hit
// sounds where it lands, and the shot ends a second after the last crate stops.

const crate = { width: 0.5, height: 0.5, depth: 0.5 }
const ball = { radius: 0.45 }
const floor = { width: 80, height: 0.4, depth: 80 }

// Four, three, two and one crates high, each row on the gaps of the one under it, turned a little.
const pyramid = [4, 3, 2, 1].flatMap((count, row) =>
  Array.from({ length: count }, (_, i): Physics.Dynamic => ({
    kind: "dynamic",
    shape: { kind: "box", ...crate },
    position: [(i - (count - 1) / 2) * 0.52, 0.25 + row * 0.5, 0],
    rotation: [0, 6 * (Animation.random(7, row, i) - 0.5), 0],
    friction: 0.7,
  })),
)

const bodies = {
  floor: { kind: "fixed", shape: { kind: "box", ...floor }, position: [0, -0.2, 0], friction: 0.8 },
  pyramid,
  // Three crates high above, so they land on the wreck about a second after the ball hits it.
  rain: Array.from({ length: 3 }, (_, i): Physics.Dynamic => ({
    kind: "dynamic",
    shape: { kind: "box", ...crate },
    position: [-0.4 + 0.45 * i, 15 + 2.5 * i, 0.3 * (i - 1)],
    rotation: [20 * i, 35 * i, 10],
    spin: [40, 90 * (i - 1), 0],
    friction: 0.7,
  })),
  ball: {
    kind: "dynamic",
    shape: { kind: "sphere", ...ball },
    position: [-6, ball.radius, 0.2],
    velocity: [10, 0, 0],
    density: 30,
    // It rolls on through the wreck and slows to a stop on the floor.
    drag: 0.7,
  },
} satisfies Physics.Bodies

const wood = ["#C9853F", "#B8742F", "#D69A55", "#A9682A"] as const

const Pile = (fall: Physics.Simulation<typeof bodies>) =>
  Space.view({
    name: "Pile",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const poses = Physics.at(fall, now)
      const box = (pose: Physics.Pose, id: number) =>
        h.box
          .geometry({ ...crate, radius: 0.03, segments: 2 })
          .placement(pose)
          .material({ color: wood[id % wood.length] ?? wood[0], roughness: 0.75 })
      // The camera drifts round to the side the ball comes from as the crates settle.
      const turn = 0.35 * Animation.progress(now, {}, { easing: Easing.easeInOut })
      const orbit = 5.6
      return h.world
        .camera({
          position: [orbit * Math.sin(-0.35 + turn), 2.1, orbit * Math.cos(-0.35 + turn)],
          target: [0, 0.8, 0],
          projection: { kind: "perspective", fov: 42 },
        })
        .environment({
          sky: { kind: "gradient", zenith: "#2A2F3A", horizon: "#4A4F58", ground: "#15161A", shown: false },
          fog: { near: 9, far: 22, color: "#0E0F12" },
          light: { direction: [-0.5, 1, 0.4], color: "#FFE6C8", ambient: 0.18 },
          background: "#0E0F12",
          tone: "agx",
        })
        .children(
          h.box.geometry(floor).placement(poses.floor).material({ color: "#3A3D44", roughness: 0.9 }),
          ...poses.pyramid.map((pose, i) => box(pose, i)),
          ...poses.rain.map((pose, i) => box(pose, i + 2)),
          h.sphere.geometry(ball).placement(poses.ball).material({ color: "#1C1D22", roughness: 0.25, metalness: 0.9 }),
          h.spotLight
            .position([2.5, 6, 3.5])
            .target({ world: [0, 0.5, 0] })
            .style({ color: "#FFF1DC", intensity: 9, range: 14, angle: 40, shadow: true }),
        )
    },
  })

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const fall = yield* Physics.simulate({ length: "10 seconds", bodies })
      const Shot = Video.view({ name: "Shot", view: (h) => h.space(Pile(fall)(h, {})) })
      yield* Film.shot(
        Shot,
        Effect.gen(function* () {
          // A knock for every hit hard enough to hear, louder the harder it was.
          for (const hit of fall.contacts.filter((contact) => contact.speed > 1.2)) {
            const heavy = hit.between.some((part) => part.body === "ball")
            yield* Effect.forkScoped(
              Effect.andThen(
                Film.until(hit.at),
                Sound.play(heavy ? Foley.impact() : Foley.clack({ rate: 0.6 }), {
                  gain: Math.min(0.6, hit.speed / 10),
                }),
              ),
            )
          }
          // The shot lasts until everything is still, and a second more.
          yield* Film.until(
            Moment.add(
              Option.getOrElse(fall.settled, () => fall.end),
              "1 second",
            ),
          )
        }),
      )
    }),
}).pipe(Film.provide(Physics.layer), Film.entry)
