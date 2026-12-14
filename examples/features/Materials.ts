import { Animation, Easing, Film, Space, Video } from "corte-video"
import { Effect } from "effect"

// Four things on a dark bench whose looks come from how they answer the light, under a lamp that
// goes round them and a low sun that rises: a pot lid spun on a lathe, whose highlights stretch
// out from its middle across its grooves; a soap bubble thinning as it turns, its colors moving
// with it; a velvet cushion that glows at the edges the lamp skims; and a ball of flint glass in
// front of stripes, which it turns over and splits into colors. Nothing here paints a highlight.

// A lid, its texture's u round it, caps included: a quarter turn runs its highlights out from
// the middle, across the rings a lathe leaves.
const lid = Space.lathe({
  segments: 128,
  profile: [
    [0, 0.1],
    [0.05, 0.1],
    [0.06, 0.05],
    [0.12, 0.04],
    [0.62, 0],
    [0.7, -0.03],
    [0.72, -0.06],
    [0, -0.06],
  ],
})
const cushion = Space.box({ width: 1, height: 0.42, depth: 1, radius: 0.18, segments: 6 })
const bubble = Space.sphere({ radius: 0.5, segments: 96, rings: 48 })
const ball = Space.sphere({ radius: 0.42, segments: 96, rings: 48 })

// Black and white stripes, for the glass ball to turn over and split.
const [stripesWide, stripesHigh] = [256, 8]
const stripes: Space.Texture = {
  width: stripesWide,
  height: stripesHigh,
  rgba: Uint8Array.from({ length: stripesWide * stripesHigh * 4 }, (_, at) => {
    const x = (at / 4) % stripesWide
    return at % 4 === 3 ? 255 : Math.floor(x / 16) % 2 === 0 ? 245 : 12
  }),
}

// A softbox: a card that glows, facing the bench.
const softbox = (h: Space.H, at: Space.Vec3, size: Space.Vec3, color: string, glow: number) =>
  h.box.position(at).target([0, 0.4, 0]).scale(size).material({ unlit: true, emission: glow, color })

const Bench = Space.view({
  name: "Bench",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const along = Animation.progress(now, {}, { easing: Easing.linear })
    const swing = Animation.progress(now, {}, { easing: Easing.easeInOut })
    // The lamp goes round the bench once, low; a softbox slides across above it; the camera drifts.
    const turn = along * 2 * Math.PI
    const drift = (swing - 0.5) * 0.28
    return h.world
      .camera({
        position: [Math.sin(drift) * 7, 1.7, Math.cos(drift) * 7],
        target: [0, 0.45, 0],
        projection: { kind: "perspective", fov: 30 },
      })
      .environment({
        sky: { kind: "gradient", zenith: "#2B3442", horizon: "#46505E", ground: "#0B0C10", shown: false },
        light: { direction: [-0.5, 0.8, 0.4], ambient: 0.05, color: "#FFE6CC" },
        background: "#07080B",
        tone: "agx",
      })
      .children(
        h.pointLight
          .position([Math.sin(turn) * 2.6, 0.9, Math.cos(turn) * 2.6])
          .style({ color: "#FFFFFF", intensity: 5, range: 20 }),
        h.box.scale([8, 0.2, 2.6]).position([0, -0.1, 0]).material({ color: "#1A1C21", roughness: 0.65 }),
        // Cards the shiny things reflect, and stripes for the glass ball to bend.
        softbox(h, [-3 + 6 * swing, 3.2, 1.5], [2.4, 0.05, 1.2], "#FFF3E2", 3),
        softbox(h, [-6.5, 1.8, 1.5], [0.4, 2.4, 1.6], "#A8CCFF", 2),
        softbox(h, [6.5, 1.5, 1], [0.4, 2, 1.4], "#FFB57A", 1.6),
        h.plane
          .geometry({ width: 1.9, height: 1.4 })
          .position([2.3, 0.7, -0.5])
          .material({ texture: stripes, unlit: true, color: "#FFFFFF" }),
        h.group.reflections("surroundings").children(
          h
            .mesh(lid)
            .position([-2.3, 0.12, 0.2])
            .rotation([32, 0, 0])
            .material({ color: "#CBD0D6", metalness: 1, roughness: 0.3, anisotropy: { strength: 0.85, rotation: 90 } }),
          // The film thins from 650 to 250 nanometres as the bubble turns.
          h
            .mesh(bubble)
            .position([-0.75, 0.62, 0.1])
            .rotation([0, along * 120, 0])
            .material({
              color: "#FFFFFF",
              transmission: 1,
              roughness: 0.02,
              iridescence: { thickness: 650 - 400 * swing, ior: 1.33 },
            }),
        ),
        h
          .mesh(cushion)
          .position([0.75, 0.21, 0.25])
          .rotation([0, -18, 0])
          .material({ color: "#4A0C20", matte: true, sheen: { color: "#FF9EBB", strength: 0.7, roughness: 0.5 } }),
        h
          .mesh(ball)
          .position([2.3, 0.42, 0.25])
          .material({ color: "#FFFFFF", transmission: 1, roughness: 0, ior: 1.62, thickness: 1.2, dispersion: 0.66 }),
      )
  },
})

const Shot = Video.view({ name: "Shot", view: (h) => h.space(Bench(h, {})) })
export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Shot, Effect.void, { length: "8 seconds" }),
  }),
)
