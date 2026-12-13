import { Animation, Space, Video } from "corte-video"
import { seededRandom, smoothStep } from "./art.ts"

// A soft, subpixel streak. Its center lives in the world; only the flat
// footprint of a drop during the shutter interval faces the lens.
const plane: Space.Mesh = Space.plane()
const card: Space.Mesh = { ...plane, surfaces: [{ triangles: plane.triangles.length / 3, alpha: "blend" }] }
const rgba = new Uint8Array(64 * 64 * 4)
for (let j = 0; j < 64; j++) {
  for (let i = 0; i < 64; i++) {
    const x = (i - 31.5) / 32,
      y = (j - 31.5) / 32
    rgba.set([255, 255, 255, Math.round(255 * Math.max(0, 1 - x * x - y * y) ** 2.6)], (j * 64 + i) * 4)
  }
}
const sprite = Space.tags
  .mesh(card)
  .shadow(false)
  .material({ unlit: true, texture: { width: 64, height: 64, rgba } })
const deg = 180 / Math.PI

export function spray(
  f: number,
  eye: Space.Vec3,
  target: Space.Vec3,
  inside: boolean,
  cockpit: boolean,
  steer: number,
  rivalZ: number,
) {
  const g = Space.tags
  const time = Video.makeNow({ age: f / 60, fps: 60, length: "80 seconds" })
  const rows: Array<Space.Instance> = []
  const az = Math.atan2(eye[0] - target[0], eye[2] - target[2])
  const sn = Math.sin(az),
    cs = Math.cos(az)
  const pitch = Math.atan2(eye[1] - target[1], Math.hypot(eye[0] - target[0], eye[2] - target[2]))
  const sp = Math.sin(pitch),
    cp = Math.cos(pitch)
  function drop(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    diameter: number,
    shutter: number,
    opacity: number,
    tint: string,
  ) {
    const dx = x - eye[0],
      dy = y - eye[1],
      dz = z - eye[2]
    const d = dx * sn + dz * cs
    const depth = -d * cp - dy * sp
    const u = dx * cs - dz * sn,
      v = dy * cp - d * sp
    if (
      depth < 0.46 ||
      Math.abs(u) > depth * 1.04 + diameter ||
      Math.abs(v) > depth * 0.59 + diameter ||
      opacity < 0.002
    ) {
      return
    }
    const drift = vx * sn + vz * cs
    const toward = drift * cp + vy * sp
    const a = vx * cs - vz * sn + (toward * u) / depth,
      b = vy * cp - drift * sp + (toward * v) / depth
    rows.push({
      position: [u, v, -depth],
      rotation: [0, 0, Math.atan2(b, a) * deg],
      scale: [diameter + shutter * Math.hypot(a, b), diameter, 1],
      opacity,
      tint,
    })
  }
  const stream = Animation.emit(time, { during: {}, perSecond: 4400, lifetime: "0.44 seconds" })
  function wheels(x: number, z: number, turn: number, other: boolean) {
    const sin = Math.sin(turn),
      cos = Math.cos(turn)
    for (const { id, life } of stream) {
      const n = id + (other ? 79_273 : 0),
        t = life.age
      const side = n % 2 ? 1 : -1,
        rear = n % 4 < 2
      const mist = n % 5 === 0
      const speed = 18 + 18 * seededRandom(n, 1)
      const fan = side * (0.55 + 6.9 * seededRandom(n, 2) ** 2)
      const up = (rear ? 1.15 : 1) * (0.48 + 4.65 * seededRandom(n, 3) ** 2)
      const y = 0.028 + up * t - 6.4 * t * t
      if (y < 0.01) continue
      const startX = side * (0.933 + 0.142 * seededRandom(n, 4)),
        startZ = (rear ? -1.475 : 1.474) - 0.085
      const px = x + startX * cos + startZ * sin + fan * t
      const pz = z + startZ * cos - startX * sin - speed * t
      const pulse = 0.79 + 0.21 * Math.sin((f / 60 - t) * 24 + startZ * 0.62 + side * 1.1)
      const lifeFade = 1 - smoothStep(t, 0.034, 0.39)
      const opacity = lifeFade * (inside ? 0.43 : 1) * (other ? 0.78 : 1) * pulse
      const tint = inside
        ? "#fbe8cf"
        : rear && t < 0.14 && f >= 667 && f < 736 && seededRandom(n, 7) < 0.38
          ? "#ff8778"
          : "#c9e8ff"
      if (mist) {
        drop(px, y, pz, fan, up - 12.8 * t, -speed, 0.215 + 2.4 * t, 0.015, 0.127 * opacity, tint)
      } else {
        drop(
          px,
          y,
          pz,
          fan,
          up - 12.8 * t,
          -speed,
          0.007 + 0.019 * seededRandom(n, 5) ** 2,
          0.004 + 0.006 * seededRandom(n, 6),
          (0.28 + 0.7 * seededRandom(n, 8)) * opacity,
          tint,
        )
      }
    }
    // The denser sheet peeled off the tread lasts only a few frames. Follow
    // the contact patch backwards, then break into a fan rising off the road.
    for (const { id, life } of sheet) {
      const n = id + (other ? 11_271 : 0),
        t = life.age
      const side = n % 2 ? 1 : -1,
        rear = n % 4 < 2
      const startZ = (rear ? -1.475 : 1.474) - 0.09 + 0.16 * seededRandom(n, 33)
      const startX = side * (1.006 + 0.083 * seededRandom(n, 32))
      const speed = 23 + 17 * seededRandom(n, 34),
        fan = side * (0.92 + 6.8 * seededRandom(n, 35) ** 2)
      const up = 0.42 + 5.63 * seededRandom(n, 36) ** 2
      const px = x + startX * cos + startZ * sin + fan * t
      const pz = z + startZ * cos - startX * sin - speed * t
      const y = 0.014 + 0.021 * seededRandom(n, 37) + t * (up - 6 * t)
      const strength =
        (1 - smoothStep(t, 0.02, 0.109)) *
        (inside ? 0.35 : other ? 0.56 : 1) *
        (0.8 + 0.2 * Math.sin(41 * (f / 60 - t) + startZ * 3))
      const fog = n % 3 === 0
      drop(
        px,
        y,
        pz,
        fan,
        up - 12 * t,
        -speed,
        fog ? 0.089 + 2.08 * t : 0.006 + 0.021 * seededRandom(n, 38) ** 2,
        fog ? 0.012 : 0.0024 + 0.005 * seededRandom(n, 39),
        strength * (fog ? 0.136 : 0.48 + 0.47 * seededRandom(n, 40)),
        inside ? "#ffe8cc" : fog ? "#b4d6ef" : "#e4f7ff",
      )
    }
  }
  const sheet = Animation.emit(time, { during: {}, perSecond: 19_600, lifetime: "0.11 seconds" })
  if (!cockpit) wheels(0, 0, steer / deg, false)
  if (f >= 585 && f < 736) wheels(3.4, rivalZ, 0, true)
  if (!inside) {
    for (const { id, life } of Animation.emit(time, { during: {}, perSecond: 5600, lifetime: "0.62 seconds" })) {
      const t = life.age
      const x = 16 * seededRandom(id, 13) - 8 + t * 1.8
      const y = 6.1 - t * 10
      const z = 28 * seededRandom(id, 15) + 2 - t * 39.6
      if (y < 0 || (Math.abs(x) < 1.12 && Math.abs(z) < 2.23 && y < 1.62)) continue
      drop(
        x,
        y,
        z,
        1.8,
        -10,
        -39.6,
        0.006 + 0.009 * seededRandom(id, 16),
        0.004 + 0.003 * seededRandom(id, 17),
        (0.09 + 0.34 * seededRandom(id, 18)) *
          smoothStep(y, 0, 0.5) *
          smoothStep(Math.hypot(x - eye[0], y - eye[1], z - eye[2]), 0.75, 2.1),
        "#d6ecff",
      )
    }
  }
  return g
    .group(g.group(g.instances.placements(rows).children(sprite)).rotation([-pitch * deg, 0, 0]))
    .rotation([0, az * deg, 0])
    .position(eye)
}
