import { Animation, Space } from "corte"
import type { Video } from "corte"
import { mill } from "./act1.ts"
import { FractalView } from "./fractal.ts"
import { frameBox, PampaView, TripView, Vignette } from "./look.ts"
import { beatAt, pulse, shots } from "./score.ts"
import { Skin } from "./skin.ts"
import { Tele } from "./tele.ts"
import { acidSky, Bit, Manada, Muuu } from "./trip.ts"
import { air, fenceAlong, groundAt, windmill } from "./world.ts"
import type { Entry, Vec3 } from "./world.ts"

// The peak. The windmill spins up until it's a turbine, the turbine says its name, and every look
// of the trip comes back a beat at a time, until the turbine swallows all of it.

const radians = Math.PI / 180
const facing = mill.facing
const front: Vec3 = [Math.sin(facing * radians), 0, Math.cos(facing * radians)]
const side: Vec3 = [Math.cos(facing * radians), 0, -Math.sin(facing * radians)]
const hub: Vec3 = [mill.position[0] + front[0] * 0.55, 8.05, mill.position[2] + front[2] * 0.55]
const along = (from: Vec3, by: Vec3, distance: number): Vec3 => [
  from[0] + by[0] * distance,
  from[1] + by[1] * distance,
  from[2] + by[2] * distance,
]
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** How far the fan has turned: slow, then faster and faster. The shutter asks from a little before 0. */
const spinAt = (frame: number) => {
  const f = Math.max(0, frame)
  return f * 4 + 1.6 * f ** 2 + 0.004 * f ** 3.2
}

const drop = 100
const montage = { from: 160, to: 360 }
const swallow = 360

const turbineThings = (frame: number): Array<Entry> => {
  const morph = Animation.progress(frame, 60, 36, "easeInOut")
  const kick = pulse(shots.turbina.from + frame, 5)
  const spin = spinAt(frame)
  const title = Animation.spring({ frame: frame - drop, fps: 30, damping: 7, mass: 0.6 })
  const out: Array<Entry> = [
    {
      mesh: "turbine",
      position: hub,
      rotation: [0, facing, spin * 1.3],
      scale: Math.max(0.001, morph * 1.25),
      color: "#E9E4F2",
      material: { roughness: 0.12, metalness: 1 },
    },
    {
      mesh: "cowl",
      position: along(hub, front, -0.3),
      rotation: [0, facing, 0],
      scale: Math.max(0.001, morph * 1.25),
      color: "#B9B2C8",
      material: { roughness: 0.2, metalness: 1 },
    },
    {
      mesh: "ball",
      position: along(hub, front, 0.3),
      scale: 0.5 * morph,
      color: `hsl(${frame * 7} 100% 60%)`,
      material: { emission: 3 + 4 * kick },
      shadow: false,
    },
  ]
  if (frame >= drop) {
    out.push({
      position: along([hub[0], hub[1] - 1.55, hub[2]], front, 5.2),
      rotation: [4 * Math.sin(frame / 9), facing + 4 * Math.sin(frame / 13), 2 * Math.sin(frame / 7)],
      scale: Math.max(0.001, 1.35 * title * (1 + 0.06 * kick)),
      things: [
        { mesh: "title", color: "#FFC93C", material: { roughness: 0.22, metalness: 1, emission: 0.08 + 0.35 * kick } },
      ],
    })
  }
  return out
}

const peakWorld = (frame: number, camera: Space.Camera, blurOffset = 0): Space.World => {
  const f = frame + blurOffset
  const morph = Animation.progress(f, 60, 36, "easeInOut")
  const global = shots.turbina.from + frame
  const kick = pulse(global, 5)
  const tower = windmill({ ...mill, spin: spinAt(f) })
  return air(
    acidSky(1),
    camera,
    [
      groundAt("#C86FD8"),
      // A plain object, typed by a Schema: the rule takes it for a class instance.
      // oxlint-disable-next-line typescript/no-misused-spread
      morph >= 1 ? { ...tower, things: tower.things.filter((_, index) => index !== 1) } : tower,
      ...fenceAlong(-22, -60, 60),
      ...turbineThings(f),
    ],
    {
      bloom: { strength: 1.2, threshold: 0.9, radius: 40 },
      lights: Array.from({ length: 4 }, (_, index) => ({
        kind: "point" as const,
        position: along(along(hub, front, 3), side, (index - 1.5) * 4),
        color: `hsl(${index * 90 + global * 9} 100% 60%)`,
        intensity: 2 + 6 * kick,
        range: 14,
      })),
      samples: 1,
    },
  )
}

const cameraAt = (frame: number): Space.Camera => {
  const global = shots.turbina.from + frame
  const kick = pulse(global, 4)
  const shake: Vec3 = [
    0.08 * kick * (Animation.random(5, global) - 0.5),
    0.08 * kick * (Animation.random(6, global) - 0.5),
    0,
  ]
  if (frame < 60) {
    const t = frame / 60
    return {
      position: along(along([hub[0], 1.4 + 2 * t, hub[2]], front, 10 - 3 * t), side, 2 - 2 * t),
      target: hub,
      projection: { kind: "perspective", fov: 50 },
    }
  }
  if (frame < swallow) {
    const pull = Animation.progress(frame, 60, 40, "easeInOut")
    const distance = lerp(7, 10.5, pull)
    const sway = 1.2 * Math.sin(frame / 25)
    const position = along(along([hub[0], hub[1] - 0.6, hub[2]], front, distance), side, sway)
    return {
      position: [position[0] + shake[0], position[1] + shake[1], position[2]],
      target: along([hub[0], hub[1] - 0.8, hub[2]], front, 2),
      projection: { kind: "perspective", fov: 48 },
    }
  }
  // Into the core.
  const t = Animation.Easing.easeIn(Animation.progress(frame, swallow, 40))
  return {
    position: along([hub[0], hub[1] - 0.6 * (1 - t), hub[2]], front, lerp(10.5, 0.6, t)),
    target: hub,
    up: [Math.sin(t * 6) * side[0], Math.cos(t * 6), Math.sin(t * 6) * side[2]],
    projection: { kind: "perspective", fov: 48 + 40 * t },
  }
}

/** The turbine and its name, with the fan blurred as it spins. */
const Peak = (h: Video.H, frame: number) => {
  const global = shots.turbina.from + frame
  const kick = pulse(global, 5)
  const camera = cameraAt(frame)
  const world = Space.shutter({ samples: 5, open: 0.7 }, (offset) => peakWorld(frame, camera, offset))
  const swirl = frame >= swallow ? 6 * Animation.progress(frame, swallow, 40, "easeIn") ** 2 : 0
  return TripView(
    h,
    {
      t: global / 30,
      swirl: swirl + (frame >= drop ? 0.15 * Math.sin(frame / 8) : 0),
      split: 0.004 + 0.012 * kick,
      acid: frame >= drop ? 0.08 + 0.25 * kick : 0.1,
      bands: 1.5,
      hue: global / 20,
      zoom: 1 + 0.07 * kick + 1.5 * (swirl / 6),
      kaleido: frame >= 280 && frame < swallow ? 8 : 0,
      spin: global / 30,
    },
    [PampaView(h, world, [Skin(h, { frame, missing: 1, rainbow: 0.8, hue: global * 8, eyes: "spiral" })])],
  )
}

/** Every other beat of the montage, a look from earlier in the trip, at its own wildest. */
type Flash = (h: Video.H, beat: number, age: number) => Video.Content
const flashes: readonly [Flash, ...Array<Flash>] = [
  (h, beat, age) => Manada(h, 300 + ((beat * 7) % 50) + age),
  (h, beat, age) => Bit(h, 120 + ((beat * 13) % 100) + age),
  (h, beat, age) => Muuu(h, 100 + ((beat * 11) % 120) + age),
  (h, beat, age) => Tele(h, 40 + ((beat * 17) % 200) + age),
  (h, beat, age) => FractalView(h, 150 + ((beat * 5) % 80) + age, 0.5),
]

export const Turbina = (h: Video.H, frame: number) => {
  const global = shots.turbina.from + frame
  const beat = beatAt(global)
  const white = Animation.progress(frame, 385, 15, "easeIn")
  if (frame >= 400) return h.rect.geometry(frameBox).style({ fill: "#FFFFFF" })
  const flash = frame >= montage.from && frame < montage.to && beat.index % 2 === 1
  const which = Math.floor(beat.index / 2) % flashes.length
  return h.group(
    flash ? (flashes[which] ?? flashes[0])(h, beat.index, beat.age) : Peak(h, frame),
    Vignette(h, 0.5),
    h.rect
      .geometry(frameBox)
      .style({ fill: "#FFFFFF", opacity: Math.max(white, frame === drop || frame === drop + 1 ? 0.9 : 0) }),
  )
}
