import { Animation, Easing, Film, Space, Video } from "corte-video"
import { Effect } from "effect"

// A chrome kettle and a lacquered red panel on a turntable in a dark studio, a softbox card going
// round them. Each says it reflects its surroundings, so the card shows in the chrome and in the
// lacquer wherever it is: in front, to the side, and behind the camera, out of the picture. The
// kettle and the panel show each other too. Nothing here paints a highlight by hand.
const kettle = Space.lathe({
  segments: 96,
  profile: [
    [0, 0],
    [0.42, 0],
    [0.55, 0.12],
    [0.6, 0.36],
    [0.56, 0.62],
    [0.4, 0.82],
    [0.16, 0.92],
    [0.12, 1.02],
    [0.2, 1.06],
    [0, 1.08],
  ],
})
// A panel bent round like a car's door, a few centimetres thick.
const panel = Space.sweep({
  points: Array.from({ length: 33 }, (_, i): Space.Vec3 => {
    const a = ((i / 32 - 0.5) * 100 * Math.PI) / 180
    return [Math.sin(a) * 1.6, 0.7, Math.cos(a) * 1.6 - 1.6]
  }),
  shape: [
    [-0.03, -0.6],
    [0.03, -0.6],
    [0.03, 0.6],
    [-0.03, 0.6],
  ],
})
const models = { kettle, panel, card: Space.box(), table: Space.cylinder({ segments: 96 }) }

// A softbox: a card that glows, facing what it lights.
const card = (h: Space.H, at: Space.Vec3, color: string, glow: number) =>
  h
    .mesh(models.card)
    .position(at)
    .target([0, 0.6, 0])
    .scale([2.2, 3, 0.05])
    .material({ unlit: true, emission: glow })
    .material({ color })

const Studio = Space.view({
  name: "Studio",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // The card goes round once, from in front, behind the camera and back; the camera drifts
    // round the other way on its own.
    const turn = Animation.progress(now, {}, { easing: Easing.linear }) * 2 * Math.PI
    const drift = (-20 + 30 * Animation.progress(now, {}, { easing: Easing.easeInOut })) * (Math.PI / 180)
    return h.world
      .camera({
        position: [Math.sin(drift) * 4.4, 1.7, Math.cos(drift) * 4.4],
        target: [0.15, 0.5, 0],
        projection: { kind: "perspective", fov: 30 },
      })
      .environment({
        sky: { kind: "gradient", zenith: "#1C2430", horizon: "#4A5260", ground: "#0C0E12", shown: false },
        light: { direction: [-0.3, 1, 0.4], ambient: 0.05 },
        background: "#07080B",
        tone: "neutral",
      })
      .children(
        h
          .mesh(models.table)
          .scale([2.6, 0.12, 2.6])
          .position([0, -0.06, 0])
          .material({ color: "#1E2024", roughness: 0.6 }),
        h.group
          .reflections("surroundings")
          .position([-0.55, 0, 0.35])
          .children(h.mesh(models.kettle).material({ color: "#E4E8EC", metalness: 1, roughness: 0.04 })),
        h.group
          .reflections("surroundings")
          .position([0.9, 0, -0.2])
          .rotation([0, -35, 0])
          .children(
            h
              .mesh(models.panel)
              .material({ color: "#7A0A16", metalness: 0.3, roughness: 0.35, coat: { roughness: 0.04 } }),
          ),
        card(h, [Math.sin(turn) * 6, 1.6, Math.cos(turn) * 6], "#FFF2E0", 4),
        card(h, [-5.5, 2.4, -3], "#9CC8FF", 2),
        card(h, [5.5, 1.2, -4], "#FFB070", 1.5),
      )
  },
})

const Shot = Video.view({ name: "Shot", view: (h) => h.space(Studio(h, {})) })
export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Shot, Effect.void, { length: "6 seconds" }),
  }),
)
