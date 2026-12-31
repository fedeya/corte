import { Animation, Film, Scene, Space, Video } from "corte-video"
import { Effect, Record, Schema } from "effect"

// A swarm of butterflies, one mesh drawn as many copies on the GPU, each with its own flight and
// wingbeat.

const { sin, cos, PI } = Math
const { random } = Animation
const models = {
  wing: Space.extrude({
    shape: [
      [0, 0.14],
      [0.22, 0.43],
      [0.57, 0.66],
      [0.96, 0.77],
      [1, 0.65],
      [0.9, 0.28],
      [0.71, 0.1],
      [0.44, -0.02],
      [0.73, -0.06],
      [0.78, -0.24],
      [0.68, -0.43],
      [0.49, -0.52],
      [0.37, -0.7],
      [0.32, -0.51],
      [0.19, -0.47],
      [0, -0.15],
    ],
    depth: 0.025,
  }),
  bead: Space.sphere({ segments: 10, rings: 6 }),
}

// Each flight has its own wingbeat. The two wings and body share one pose across the flight.
const Butterfly = Space.view({
  name: "Butterfly",
  props: Schema.Struct({ phase: Schema.Finite }),
  reads: { time: Video.Time },
  view: (h) => {
    const flap = 22 + 49 * sin(h.props.phase + 11 * h.reads.time.age)
    return h.group(
      ...[-1, 1].map((side) =>
        h.group
          .scale([side, 1, 1])
          .rotation([0, -flap * side, 0])
          .children(
            h.mesh(models.wing).material({ color: "#432954", roughness: 0.85 }),
            h
              .mesh(models.wing)
              .position([0, 0, 0.026])
              .scale([0.9, 0.88, 1])
              .material({ color: "#fff4d5", emission: 0.46 }),
            h.mesh(models.bead).position([0.63, 0.39, 0.051]).scale([0.18, 0.19, 0.024]).material({ color: "#41204f" }),
            h.mesh(models.bead).position([0.62, 0.39, 0.064]).scale([0.092, 0.092, 0.023]).material({ emission: 3 }),
            h.mesh(models.bead).position([0.48, -0.26, 0.055]).scale([0.14, 0.14, 0.025]).material({ emission: 2.2 }),
          ),
      ),
      ...[-1, 1].map((side) =>
        h
          .mesh(models.bead)
          .position([0.07 * side, 0.41, 0.02])
          .scale([0.017, 0.35, 0.017])
          .rotation([0, 0, -24 * side])
          .material({ color: "#41204f" }),
      ),
      h.mesh(models.bead).scale([0.105, 0.74, 0.12]).material({ color: "#422545" }),
    )
  },
})

const Flight = Space.view({
  name: "Flight",
  reads: { time: Video.Time },
  view: (h) => {
    const time = h.reads.time.age
    const dust = Animation.emit(h.reads.time, { during: {}, perSecond: 210, lifetime: "3 seconds" }).map(
      ({ id, life }): Space.Instance => ({
        position: [
          18 * random(52, id) - 9 + 0.4 * life.age,
          10 * random(53, id) - 5 + 0.5 * life.age,
          10 * random(54, id) - 7,
        ],
        scale: 0.012 + 0.04 * random(55, id) ** 3,
        opacity: sin(PI * Animation.progress(life)),
      }),
    )
    const beat = (i: number) => Butterfly(h, { props: { phase: (i * PI) / 3 } })
    const wings = { a: beat(0), b: beat(1), c: beat(2), d: beat(3), e: beat(4), f: beat(5) }
    const flock = Record.keys(wings).flatMap((variant, wave) =>
      Array.from({ length: 31 }, (_, i): Space.Instance<keyof typeof wings> => {
        const id = i * 6 + wave
        const hero = id === 0
        const x = hero ? 1.47 * (time - 2.5) : ((random(1, id) * 24 + time * (0.8 + random(2, id))) % 24) - 12
        const z = hero ? 3.9 : -9 + 11 * random(3, id)
        const arc = 0.52 * x - 0.95 * time + 2.4
        const y =
          1.22 * sin(arc) +
          0.18 * x +
          0.32 * sin(time * 3 + id) +
          (hero ? 0 : (random(4, id) + random(5, id) - 1) * 5.4)
        return {
          variant,
          position: [x, y, z],
          rotation: [15 * cos(id + time * 2), 32 * sin(id + time * 1.7), -52 + 32 * cos(arc) + 20 * sin(id + time * 2)],
          scale: hero ? 0.88 : 0.09 + 0.32 * random(6, id) ** 2,
          tint: hero
            ? "#ffbc4c"
            : id % 5 === 0
              ? "#83fff6"
              : id % 3 === 0
                ? "#ff5779"
                : id % 2 === 0
                  ? "#ff9551"
                  : "#fff2a0",
        }
      }),
    )
    return h.world
      .camera({ position: [0, 0, 13], projection: { kind: "perspective", fov: 34 } })
      .environment({
        fog: { near: 10, far: 25, color: "#105165" },
        light: { direction: [-0.5, 1, 0.8], color: "#ffebcf", ambient: 0.42 },
        tone: "neutral",
      })
      .children(
        h.instances.placements(dust).children(h.mesh(models.bead).material({ color: "#ffd571", emission: 4 })),
        h.instances.variants(wings).placements(flock),
      )
  },
})
const sky = Scene.Paint.Radial({
  center: { x: "44%", y: "70%" },
  radius: 610,
  stops: [
    { offset: 0, color: "#106277" },
    { offset: 0.54, color: "#102d47" },
    { offset: 1, color: "#060923" },
  ],
})
const Swarm = Video.view({ name: "Swarm", view: (h) => h.group.style({ fill: sky }).children(h.space(Flight(h, {}))) })
export default Film.entry(
  Film.make({
    video: { width: 960, height: 540, fps: 30 },
    timeline: () => Film.shot(Swarm, Effect.void, { length: "5 seconds" }),
  }),
)
