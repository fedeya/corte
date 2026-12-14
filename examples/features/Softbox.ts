import { Animation, Easing, Film, Space, Video } from "corte-video"
import { Effect } from "effect"

// A product shot: a black lacquered bottle with a brass cap, turning, in a dark studio lit by four
// rectangle lights and nothing else. A strip low behind it washes the wall in a glow that fades up
// and away; two strips behind it, one each side, draw a thin line down each edge of the bottle; then
// a big softbox in front comes on and slides from left to right, its highlight a soft rectangle that
// travels across the lacquer. Every highlight is the shape and size of the panel that makes it, and
// no panel is drawn.
const models = {
  bottle: Space.lathe({
    segments: 128,
    profile: [
      [0, 0],
      [0.36, 0],
      [0.42, 0.04],
      [0.44, 0.12],
      [0.44, 1.1],
      [0.4, 1.28],
      [0.24, 1.42],
      [0.15, 1.5],
      [0.15, 1.58],
      [0, 1.58],
    ],
  }),
  cap: Space.cylinder({ segments: 96 }),
  floor: Space.plane({ width: 30, height: 30 }),
  wall: Space.plane({ width: 30, height: 12 }),
}

const Studio = Space.view({
  name: "Studio",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // The wash and the rims come on in the first half second, the key in the next; the key slides
    // and the bottle turns all shot long.
    const rims = Animation.progress(now, { length: "0.6 seconds" }, { easing: Easing.easeOut })
    const key = Animation.progress(now, { start: "0.6 seconds", length: "0.6 seconds" }, { easing: Easing.easeOut })
    const slide = Animation.progress(now, {}, { easing: Easing.easeInOut })
    const x = -2.6 + 4.2 * slide
    return h.world
      .camera({
        position: [0, 1.25, 4.6 - 0.5 * slide],
        target: [0, 0.8, 0],
        projection: { kind: "perspective", fov: 32 },
      })
      .environment({
        // No sun, and a sky barely there: the panels light it all.
        light: { direction: [0, 1, 0], color: "#000000", ambient: 0.02, sky: "#2A2E36" },
        background: "#0B0C0F",
        tone: "neutral",
      })
      .children(
        h.mesh(models.floor).rotation([-90, 0, 0]).material({ color: "#1E1F23", roughness: 0.5 }),
        h.mesh(models.wall).position([0, 6, -3.2]).material({ color: "#3A3C42" }),
        h.group
          .rotation([0, -20 + 40 * slide, 0])
          .children(
            h.mesh(models.bottle).material({ color: "#121316", roughness: 0.2, coat: { roughness: 0.04 } }),
            h
              .mesh(models.cap)
              .position([0, 1.72, 0])
              .scale([0.34, 0.28, 0.34])
              .material({ color: "#C9A46A", metalness: 1, roughness: 0.3 }),
          ),
        // The key: a softbox 2 by 1.4, a little above the bottle and in front, aimed at its middle.
        h.rectAreaLight
          .position([x, 1.7, 2.2])
          .target({ world: [0, 0.9, 0] })
          .style({ width: 2, height: 1.4, color: "#FFF3E6", intensity: 0.9 * key }),
        // Two strips behind, one each side, standing up: a line down each edge of the bottle.
        [-1, 1].map((side) =>
          h.rectAreaLight
            .position([1.5 * side, 1.4, -1.4])
            .target({ world: [0, 0.9, 0] })
            .style({ width: 0.18, height: 2, color: "#E6EEFF", intensity: 0.9 * rims }),
        ),
        // The wash: a long strip on the floor behind the bottle, aimed up at the wall.
        h.rectAreaLight
          .position([0, 0.1, -2.3])
          .target({ world: [0, 2.4, -3.2] })
          .style({ width: 3, height: 0.3, color: "#FFD7B0", intensity: 1.8 * rims }),
      )
  },
})

const Shot = Video.view({ name: "Shot", view: (h) => h.space(Studio(h, {})) })
export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Shot, Effect.void, { length: "5 seconds" }),
  }),
)
