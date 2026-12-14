import { Animation, Space, Video } from "corte-video"
import { Duration, Schema } from "effect"
import { seededRandom, smoothStep } from "./art.ts"

// Fade the water at the lens of each view, including the wet road's reflection.
const waterDrop = Space.shader("WaterDrop", {
  params: Schema.Struct({}),
  composite: {
    alpha: "blend",
    wgsl: `
      let p = input.uv * 2.0 - 1.0;
      pixel.a = pow(max(0.0, 1.0 - dot(p, p)), 2.6) * smoothstep(0.46, 1.4, input.depth);`,
  },
})
const sprite = Space.tags.sprite.material({ unlit: true }).material(waterDrop.with({}))
const ground = { point: [0, 0, 0], normal: [0, 1, 0], response: "kill" } as const
const rain = Space.particles({
  seed: 139,
  from: { box: [16, 0, 28] },
  placement: () => ({ position: [0, 6.1, 16] }),
  velocity: [1.8, -10, -39.6],
  collision: ground,
})

export function spray(
  f: number,
  inside: boolean,
  cockpit: boolean,
  steeringAt: (frame: number) => number,
  rivalAt: (frame: number) => number,
) {
  const time = Video.makeNow({ age: f / 60, fps: 60, length: "80 seconds" })
  const rows: Array<Space.Instance> = []
  const drop = (p: Space.Particle, scale: number, millis: number, opacity: number, tint: string) => {
    if (opacity >= 0.002) rows.push({ ...Space.streak(p, Duration.millis(millis)), scale, opacity, tint })
  }
  const stream = Animation.emit(time, { during: {}, perSecond: 4400, lifetime: "0.44 seconds" })
  const sheet = Animation.emit(time, { during: {}, perSecond: 19_600, lifetime: "0.11 seconds" })
  function wheels(other: boolean, dense: boolean) {
    const offset = other ? (dense ? 11_271 : 79_273) : 0
    const axle = (n: number) => (n % 4 < 2 ? -1.475 : 1.474) + (dense ? -0.09 + 0.16 * seededRandom(n, 33) : -0.085)
    const side = (n: number) => (n % 2 ? 1 : -1)
    const water = Space.particles(dense ? sheet : stream, {
      seed: 139,
      from: [0, 0, 0],
      placement: ({ id, born }) => {
        const n = id + offset
        const x = side(n) * (dense ? 1.006 + 0.083 * seededRandom(n, 32) : 0.933 + 0.142 * seededRandom(n, 4))
        const y = dense ? 0.014 + 0.021 * seededRandom(n, 37) : 0.028
        const frame = born.age * 60
        const car: Space.Placement = other
          ? { position: [3.4, 0, rivalAt(frame)] }
          : { rotation: [0, steeringAt(frame), 0] }
        return { position: Space.placement([car])([x, y, axle(n)]) }
      },
      velocity: ({ id }) => {
        const n = id + offset
        return dense
          ? [
              side(n) * (0.92 + 6.8 * seededRandom(n, 35) ** 2),
              0.42 + 5.63 * seededRandom(n, 36) ** 2,
              -23 - 17 * seededRandom(n, 34),
            ]
          : [
              side(n) * (0.55 + 6.9 * seededRandom(n, 2) ** 2),
              (n % 4 < 2 ? 1.15 : 1) * (0.48 + 4.65 * seededRandom(n, 3) ** 2),
              -18 - 18 * seededRandom(n, 1),
            ]
      },
      acceleration: [0, dense ? -12 : -12.8, 0],
      collision: ground,
    })
    for (const p of water) {
      const n = p.id + offset,
        t = p.life.age
      if (dense) {
        const strength =
          (1 - smoothStep(t, 0.02, 0.109)) *
          (inside ? 0.35 : other ? 0.56 : 1) *
          (0.8 + 0.2 * Math.sin(41 * p.born.age + axle(n) * 3))
        const fog = n % 3 === 0
        drop(
          p,
          fog ? 0.089 + 2.08 * t : 0.006 + 0.021 * seededRandom(n, 38) ** 2,
          fog ? 12 : 2.4 + 5 * seededRandom(n, 39),
          strength * (fog ? 0.136 : 0.48 + 0.47 * seededRandom(n, 40)),
          inside ? "#ffe8cc" : fog ? "#b4d6ef" : "#e4f7ff",
        )
        continue
      }
      const pulse = 0.79 + 0.21 * Math.sin(p.born.age * 24 + axle(n) * 0.62 + side(n) * 1.1)
      const opacity = (1 - smoothStep(t, 0.034, 0.39)) * (inside ? 0.43 : 1) * (other ? 0.78 : 1) * pulse
      const tint = inside
        ? "#fbe8cf"
        : n % 4 < 2 && t < 0.14 && f >= 667 && f < 736 && seededRandom(n, 7) < 0.38
          ? "#ff8778"
          : "#c9e8ff"
      if (n % 5 === 0) {
        drop(p, 0.215 + 2.4 * t, 15, 0.127 * opacity, tint)
      } else {
        drop(
          p,
          0.007 + 0.019 * seededRandom(n, 5) ** 2,
          4 + 6 * seededRandom(n, 6),
          (0.28 + 0.7 * seededRandom(n, 8)) * opacity,
          tint,
        )
      }
    }
  }
  if (!cockpit) {
    wheels(false, false)
    wheels(false, true)
  }
  if (f >= 585 && f < 736) {
    wheels(true, false)
    wheels(true, true)
  }
  if (!inside) {
    const drops = rain(Animation.emit(time, { during: {}, perSecond: 5600, lifetime: "0.62 seconds" }))
    for (const p of drops) {
      const [x, y, z] = p.position
      if (Math.abs(x) < 1.12 && Math.abs(z) < 2.23 && y < 1.62) continue
      drop(
        p,
        0.006 + 0.009 * seededRandom(p.id, 16),
        4 + 3 * seededRandom(p.id, 17),
        (0.09 + 0.34 * seededRandom(p.id, 18)) * smoothStep(y, 0, 0.5),
        "#d6ecff",
      )
    }
  }
  return Space.tags.instances.placements(rows).children(sprite)
}
