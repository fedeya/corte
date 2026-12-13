// A galaxy of 300,000 points turning in one buffer, and a fountain whose drops are drawn twice
// from the same samples: as a changing point cloud and, on the right, as streaked sprites.
import { Animation, Film, Space, Video } from "corte-video"

const { sin, cos, PI } = Math
const random = (i: number, k: number) => Animation.random(2207, i, k)

// Made once: every frame reuses its buffer.
const count = 300_000
const positions = new Float32Array(count * 3)
const colors = new Float32Array(count * 3)
const diameters = new Float32Array(count)
for (let i = 0; i < count; i++) {
  const arm = i % 4
  const r = 0.25 + 5.5 * random(i, 0) ** 1.7
  const a = (arm * PI) / 2 + r * 0.9 + (random(i, 1) - 0.5) * (2.2 / (0.8 + r)) ** 1.5
  const thickness = 0.5 * Math.exp(-r / 1.5)
  positions.set([cos(a) * r, (random(i, 2) - 0.5) * thickness, sin(a) * r], i * 3)
  const core = Math.exp(-r / 1.4)
  const dim = 0.25 + 0.75 * random(i, 4) ** 3
  colors.set([dim * (0.35 + 0.65 * core), dim * (0.32 + 0.4 * core), dim * (0.6 - 0.3 * core)], i * 3)
  diameters[i] = 0.006 + 0.022 * random(i, 3) ** 6
}

const h = Space.tags
const galaxy = h.points.geometry({ positions, colors, diameters }).material({ unlit: true })
const fountain = Space.particles({
  seed: 17,
  from: { box: [0.3, 0, 0.3] },
  velocity: [0, 3.2, 0],
  spread: 14,
  acceleration: [0, -3.6, 0],
  collision: { point: [0, 0, 0], normal: [0, 1, 0], response: "bounce", restitution: 0.35 },
})

const Sky = Space.view({
  name: "Galaxy",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const t = now.age
    const drops = fountain(Animation.emit(now, { during: {}, perSecond: 900, lifetime: "2.2 seconds" }))
    // The same flights as a buffer of points, made new each frame, faded as they age.
    const spray = new Float32Array(drops.length * 3)
    const fade = new Float32Array(drops.length)
    for (const [i, drop] of drops.entries()) {
      spray.set(drop.position, i * 3)
      fade[i] = 1 - Animation.progress(drop.life) ** 2
    }
    const orbit = 0.18 * t
    return h.world
      .camera({
        position: [10 * sin(orbit), 3.6 + 0.6 * cos(t * 0.4), 10 * cos(orbit)],
        target: [0, 0.4, 0],
        projection: { kind: "perspective", fov: 42 },
      })
      .environment({
        background: "#02030A",
        tone: "agx",
        exposure: 0.4,
        bloom: { radius: 14, threshold: 1, strength: 0.35 },
      })
      .children(
        galaxy.rotation([0, -8 * t, 0]).position([0, -0.4, 0]),
        h.group(
          h.points
            .geometry({ positions: spray, opacities: fade, diameter: 0.025 })
            .position([-0.9, 0, 0])
            .material({ color: "#7FE3FF", unlit: true }),
          h.instances
            .placements(drops.map(Space.streak("30 millis")))
            .position([0.9, 0, 0])
            .children(
              h.sprite.geometry({ shape: "circle", diameter: 0.025 }).material({ color: "#FFB46B", unlit: true }),
            ),
        ),
      )
  },
})

const Shot = Video.view({ name: "Points", view: (h) => h.space(Sky(h, {})) })

export default Film.make({
  video: { width: 1920, height: 1080, fps: 30 },
  timeline: () => Film.shot(Shot, { length: "6 seconds" }),
}).pipe(Film.entry)
