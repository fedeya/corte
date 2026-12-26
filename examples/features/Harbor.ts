import { Animation, Film, Space, Video } from "corte-video"
import { Effect, Schema } from "effect"

// Harbor: two lighthouses at dusk, their lamps turning, the beams showing only where the haze over
// the sea scatters them.
//
// Both lamps share their geometry. Each moves with its own tower and illuminates the same water.
const models = {
  block: Space.box({ radius: 0.045 }),
  drum: Space.cylinder({ segments: 48 }),
  roof: Space.lathe({
    profile: [
      [0, 0],
      [0.62, 0],
      [0.62, 0],
      [0.1, 0.34],
      [0, 0.34],
    ],
  }),
  bulb: Space.sphere({ radius: 0.2 }),
  sea: Space.plane({ width: 100, height: 100 }),
}
const brass = "#F5B451"
const ink = "#142239"
const white = "#FFEDC6"
const drum = (y: number, width: number, height: number, color: string) =>
  Space.tags.mesh(models.drum).position([0, y, 0]).scale([width, height, width]).material({ color })

const Swivel = Space.view({
  name: "Swivel",
  props: Schema.Struct({ phase: Schema.Finite }),
  slots: ["lamp"],
  reads: { time: Video.Time },
  view: (h) =>
    h.group
      .position([0, 3.42, 0])
      .rotation([0, h.props.phase + h.reads.time.age * 90, 0])
      .children(h.slots.lamp),
})

const Lighthouse = Space.view({
  name: "Lighthouse",
  props: Schema.Struct({ stripe: Schema.String, phase: Schema.Finite }),
  view: (h) =>
    h.group(
      drum(0, 2.8, 0.5, ink),
      drum(0.26, 2.56, 0.09, brass),
      drum(0.4, 2.38, 0.22, ink),
      Array.from({ length: 5 }, (_, i) =>
        drum(0.73 + i * 0.49, 1.34 - 0.1 * i, 0.5, i % 2 === 0 ? white : h.props.stripe),
      ),
      drum(2.99, 1.51, 0.14, ink),
      drum(3.1, 1.34, 0.1, brass),
      Array.from({ length: 6 }, (_, i) =>
        h.group
          .rotation([0, i * 60, 0])
          .children(
            h.mesh(models.block).scale([0.038, 0.64, 0.038]).position([0, 3.43, 0.47]).material({ color: ink }),
          ),
      ),
      h.mesh(models.roof).position([0, 3.74, 0]).material({ color: h.props.stripe }),
      drum(4.19, 0.08, 0.3, brass),
      Swivel(h, {
        props: { phase: h.props.phase },
        slots: {
          lamp: h.group(
            h.mesh(models.bulb).position([0, 0, 0.26]).material({ color: brass, emission: 7 }),
            h.mesh(models.drum).rotation([90, 0, 0]).scale([0.52, 0.36, 0.52]).material({ color: ink }),
            h.spotLight
              .position([0, 0, 0.58])
              .target({ local: [0, -3.5, 2.8] })
              .style({ color: "#FFD27C", angle: 33, range: 10, intensity: 9, shadow: true }),
          ),
        },
      }),
    ),
})

const Harbor = Space.view({
  name: "Harbor",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const angle = 0.27 * Math.sin((t * Math.PI) / 2)
    return h.world
      .camera({
        position: [11 * Math.sin(angle), 7.2, 11 * Math.cos(angle)],
        target: [0, 1.25, 0],
        projection: { kind: "perspective", fov: 33 },
      })
      .environment({
        background: "#1C3D57",
        // The dusk's own haze is the fog's color, so the sun stays out of it: only the beams show.
        light: { direction: [-0.5, 1, 0.3], color: "#BADBFF", ambient: 0.26, shadow: { softness: 0.08 }, scatter: 0 },
        bloom: { threshold: 1, strength: 0.58, radius: 22 },
        tone: "neutral",
        fog: { near: 4, far: 29, color: "#254B69", scatter: { strength: 2 } },
      })
      .children(
        h.mesh(models.sea).rotation([-90, 0, 0]).material({ color: "#286980", roughness: 0.52 }),
        h.group
          .position([-2.35, 0, 0.65])
          .children(Lighthouse(h, { key: "west", props: { stripe: "#EF4B39", phase: 25 } })),
        h.group
          .position([2.35, 0, -0.65])
          .children(Lighthouse(h, { key: "east", props: { stripe: "#249699", phase: -25 } })),
        h.instances
          .placements(
            Array.from({ length: 240 }, (_, i): Space.Instance => {
              const x = 18 * (Animation.random(32, i, 0) - 0.5)
              const z = 15 * Animation.random(32, i, 1) - 10
              const wave = Math.sin(2 * z + Math.PI * t)
              return {
                position: [x, 0.018 + 0.012 * wave, z],
                scale: [0.12 + 0.55 * Animation.random(32, i, 2), 0.02, 0.055],
                tint: i % 5 === 0 ? "#80BBC2" : "#347D94",
              }
            }),
          )
          .children(h.mesh(models.block).shadow(false)),
      )
  },
})
const Beacons = Video.view({ name: "Beacons", view: (h) => h.space(Harbor(h, {})).shutter({ samples: 3, open: 0.5 }) })
export default Film.entry(
  Film.make({
    video: { width: 960, height: 540, fps: 30 },
    timeline: () => Film.shot(Beacons, Effect.void, { length: "4 seconds" }),
  }),
)
