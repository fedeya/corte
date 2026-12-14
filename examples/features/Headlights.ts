import { Animation, Easing, Film, Space, Video } from "corte-video"
import { Effect, Schema } from "effect"

// A car stopped on a night road, its headlights out across the fog. The camera tracks past a
// barrier that crosses the beams: the barrier shadows the air behind it, and the car's own lamps
// show in the fog only because the fog scatters their light. Nothing here draws a beam.
const models = {
  block: Space.box({ radius: 0.04 }),
  lamp: Space.cylinder({ segments: 24 }),
  road: Space.plane({ width: 120, height: 120 }),
}
const night = "#070A11"

// Its lamps sit at the front, aimed a little down the road: the car's position and heading move
// them with it.
const Car = Space.view({
  name: "Car",
  props: Schema.Struct({ beam: Schema.Finite }),
  view: (h) =>
    h.group(
      h.mesh(models.block).position([0, 0.55, 0]).scale([4.2, 0.7, 1.8]).material({ color: "#2B3440", roughness: 0.4 }),
      h
        .mesh(models.block)
        .position([-0.3, 1.15, 0])
        .scale([2.2, 0.6, 1.6])
        .material({ color: "#1A2029", roughness: 0.2 }),
      [-0.62, 0.62].map((z) =>
        h.group(
          h
            .mesh(models.lamp)
            .position([2.1, 0.62, z])
            .rotation([0, 0, 90])
            .scale([0.26, 0.06, 0.26])
            .material({ color: "#FFF4DA", emission: 6 * h.props.beam }),
          h.spotLight
            .position([2.18, 0.62, z])
            .target({ local: [30, -0.4, z * 2] })
            .style({
              color: "#FFE9C2",
              intensity: 7 * h.props.beam,
              range: 45,
              angle: 26,
              softness: 0.5,
              shadow: true,
            }),
        ),
      ),
      [-0.75, 0.75].map((z) =>
        h.pointLight.position([-2.2, 0.7, z]).style({ color: "#FF3B2E", intensity: 0.6, range: 2.5, scatter: 0.4 }),
      ),
    ),
})

const Road = Space.view({
  name: "Road",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // The lamps come on in the first half second; the camera tracks past the barrier all shot long.
    const beam = Animation.progress(now, { length: "0.5 seconds" }, { easing: Easing.easeOut })
    const x = -4 + 12 * Animation.progress(now, {}, { easing: Easing.easeInOut })
    return h.world
      .camera({ position: [x, 1.7, 9], target: [x + 3, 1.1, 0], projection: { kind: "perspective", fov: 42 } })
      .environment({
        // A dim moon, its sky and the ground the night's: the fog's color is what it lights.
        light: { direction: [0.4, 1, -0.6], color: "#1B2436", ambient: 0.04, sky: "#1B2436", ground: night },
        background: night,
        fog: { color: night, near: 1, far: 38, height: { base: 1.5, falloff: 0.35 }, scatter: { forward: 0.35 } },
        tone: "agx",
      })
      .children(
        h.mesh(models.road).rotation([-90, 0, 0]).material({ color: "#3B3F45", roughness: 0.6 }),
        h.group.position([-6, 0, 0]).children(Car(h, { props: { beam } })),
        // A barrier the beams cross, its posts and rail.
        h.group
          .position([4, 0, 0.6])
          .rotation([0, 12, 0])
          .children(
            [-1.4, 0, 1.4].map((z) =>
              h.mesh(models.block).position([0, 0.6, z]).scale([0.16, 1.2, 0.16]).material({ color: "#C8CCD2" }),
            ),
            h.mesh(models.block).position([0, 1.05, 0]).scale([0.12, 0.28, 3.2]).material({ color: "#E35336" }),
          ),
        // Posts further down the road, in and out of the beams.
        Array.from({ length: 6 }, (_, i) =>
          h
            .mesh(models.block)
            .position([10 + i * 4, 1.6, -2.4 + (i % 2) * 4.8])
            .scale([0.22, 3.2, 0.22])
            .material({ color: "#6B7079" }),
        ),
      )
  },
})

const Shot = Video.view({ name: "Shot", view: (h) => h.space(Road(h, {})) })
export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Shot, Effect.void, { length: "4 seconds" }),
  }),
)
