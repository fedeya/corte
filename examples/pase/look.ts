import type { Space } from "corte"
import { Animation } from "corte"
import type { Video } from "corte"
import { coral, fox, forest, pointing, screen, stars, World } from "./model.ts"
import type { Vec3 } from "./model.ts"

// The drive-in at any moment: how dark it is, which lights are on, whether the projector runs
// and the screen shows the film, who's in the audience, and the fireworks.

export const full = { x: 0, y: 0, width: 1920, height: 1080 }
export const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
export const lerp = (from: number, to: number, share: number) => from + (to - from) * share
export const ease = (value: number) => {
  const t = clamp01(value)
  return t * t * (3 - 2 * t)
}

const channel = (color: string, at: number) => Number.parseInt(color.slice(at, at + 2), 16)

/** A color between two, as hex. */
export const blend = (from: string, to: string, share: number) => {
  const mixed = [1, 3, 5].map((at) => Math.round(lerp(channel(from, at), channel(to, at), clamp01(share))))
  return `#${mixed
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`
}

type Lamp = NonNullable<Space.World["lights"]>[number]

export interface Moment {
  readonly time: number
  /** From 0, sunset, to 1, night. */
  readonly night: number
  /** How lit the marquee is, from 0 to 1, flicker and all. */
  readonly marquee: number
  /** How many of the string lights are on. */
  readonly bulbs: number
  readonly searchlights: number
  /** How far the projector's beam reaches, from 0 to 1, and whether the screen shows the film. */
  readonly beam: number
  readonly film: boolean
  readonly audience: ReadonlyArray<Space.Thing>
  readonly extra?: ReadonlyArray<Space.Thing | Space.Group>
  /** Lamps of its own, besides the string lights and the screen's glow. */
  readonly lamps?: ReadonlyArray<Lamp>
}

const strands: ReadonlyArray<readonly [Vec3, Vec3]> = [
  [
    [-10, 4.4, -4],
    [10, 4.4, -4],
  ],
  [
    [-10, 4.4, 2],
    [10, 4.4, 2],
  ],
  [
    [-10, 4.4, 8],
    [10, 4.4, 8],
  ],
]
const perStrand = 14
export const bulbCount = strands.length * perStrand

/** A bulb on a strand, hanging in a curve between its poles. */
const bulbAt = (strand: number, index: number): Vec3 => {
  const [from, to] = strands[strand] ?? [
    [0, 0, 0],
    [0, 0, 0],
  ]
  const t = (index + 0.5) / perStrand
  const sag = Math.sin(t * Math.PI) * 0.9
  return [lerp(from[0], to[0], t), lerp(from[1], to[1], t) - sag, lerp(from[2], to[2], t)]
}

export const sky = (night: number): NonNullable<Space.World["sky"]> => ({
  zenith: blend("#2B3F8F", "#060A22", night),
  horizon: blend("#FF9A5C", "#1C2150", night),
  ground: blend("#3B2A3A", "#0B0C16", night),
  sun: { size: lerp(3, 1.1, night), glow: lerp(2.2, 0.25, night) },
})

export const light = (night: number): Space.Light => ({
  // The sun sets behind the screen; the moon rises above it, to the right.
  direction: night < 0.5 ? [-0.35, lerp(0.1, 0.03, night * 2), -1] : [0.35, 0.5, -1],
  color: night < 0.5 ? blend("#FFC28A", "#A05A40", night * 2) : blend("#3A3F70", "#AEB8FF", (night - 0.5) * 2),
  ambient: lerp(0.45, 0.32, night),
  shadow: { softness: 0.12 },
})

/** The drive-in's things at this moment. */
export const things = (moment: Moment): ReadonlyArray<Space.Thing | Space.Group> => {
  const { time, night } = moment
  const [sx, sy, sz] = screen.center
  const filmed = moment.film
  const out: Array<Space.Thing | Space.Group> = [
    {
      mesh: "meadow",
      rotation: [-90, 0, 0],
      color: blend("#FFFFFF", "#6E7699", night),
      texture: "grass",
      shadow: false,
    },
    ...forest,
    // The screen on its posts, in a dark frame, glowing with the film when it runs.
    filmed
      ? { mesh: "screen", position: [sx, sy, sz], color: "#E8E8E8", texture: "film", material: { emission: 0.82 } }
      : { mesh: "screen", position: [sx, sy, sz], color: blend("#E9E4DA", "#3A3A44", night) },
    { mesh: "frame", position: [sx, sy - 4.7, sz - 0.1], scale: [16.8, 0.4, 0.3], color: "#2A2430" },
    { mesh: "frame", position: [sx, sy + 4.7, sz - 0.1], scale: [16.8, 0.4, 0.3], color: "#2A2430" },
    { mesh: "frame", position: [sx - 8.2, sy, sz - 0.1], scale: [0.4, 9.8, 0.3], color: "#2A2430" },
    { mesh: "frame", position: [sx + 8.2, sy, sz - 0.1], scale: [0.4, 9.8, 0.3], color: "#2A2430" },
    { mesh: "post", position: [sx - 6, (sy - 4.7) / 2, sz - 0.4], scale: [1, sy - 4.7, 1], color: "#3A3038" },
    { mesh: "post", position: [sx + 6, (sy - 4.7) / 2, sz - 0.4], scale: [1, sy - 4.7, 1], color: "#3A3038" },
    // The marquee: neon letters on top, warming up with a flicker.
    {
      mesh: "marquee",
      position: [sx, sy + 5.6, sz + 0.1],
      scale: 3.1,
      color: coral,
      shadow: false,
      material: { emission: 0.2 + moment.marquee * 3.2, roughness: 0.3 },
    },
    // The booth behind the audience, and its chrome projector.
    { mesh: "booth", position: [0, 1.25, 15], scale: [3.4, 2.5, 3], color: "#5A3F52", material: { roughness: 0.7 } },
    {
      mesh: "booth",
      position: [0, 2.95, 14.6],
      scale: [1.4, 0.9, 1.8],
      color: "#C9CED6",
      material: { roughness: 0.3, metalness: 0.6 },
    },
    // Two reels, turning round their axles while the film runs: discs with dark spokes that show it.
    ...[-0.55, 0.55].map((z): Space.Group => ({
      position: [0, 3.95, 14.6 + z],
      rotation: [time * 140 * (moment.beam > 0 ? 1 : 0), 0, 0],
      things: [
        { mesh: "reel", rotation: [0, 0, 90], color: "#D7DCE4", material: { roughness: 0.25, metalness: 0.7 } },
        ...[0, 60, 120].map((angle): Space.Thing => ({
          mesh: "frame",
          position: [0.08, 0, 0],
          rotation: [angle, 0, 0],
          scale: [0.04, 1.05, 0.12],
          color: "#2A2430",
        })),
      ],
    })),
    {
      mesh: "lens",
      position: [0, 2.95, 13.45],
      rotation: [90, 0, 0],
      color: "#2E3440",
      material: { roughness: 0.05, metalness: 0.6 },
    },
    ...moment.audience,
    ...stars(clamp01((night - 0.5) * 2)),
  ]
  // String lights over the audience: wires, and bulbs that light one by one.
  strands.forEach(([from, to], strand) => {
    const middle: Vec3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - 0.45, (from[2] + to[2]) / 2]
    const across: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
    out.push({
      mesh: "wire",
      position: middle,
      rotation: pointing(across),
      scale: [1, Math.hypot(...across), 1],
      color: "#1E1A20",
      shadow: false,
    })
    for (let index = 0; index < perStrand; index++) {
      const on = strand * perStrand + index < moment.bulbs
      out.push({
        mesh: "bulb",
        position: bulbAt(strand, index),
        color: on ? "#FFD38A" : "#6B6152",
        shadow: false,
        material: on ? { emission: 2.6 + Animation.noise(time * 3, strand * 100 + index) * 0.4 } : { roughness: 0.3 },
      })
    }
  })
  // Searchlights by the screen, sweeping the sky: lamps and their beams, which light lets through.
  if (moment.searchlights > 0) {
    for (const side of [-1, 1]) {
      const base: Vec3 = [side * 15, 0.6, -18]
      const sweep = Math.sin(time * 0.7 + (side > 0 ? 1.4 : 0)) * 0.45
      const direction: Vec3 = [Math.sin(sweep) - side * 0.15, 1, -0.25 + Math.cos(time * 0.5 + side) * 0.15]
      out.push(
        {
          mesh: "lamp",
          position: base,
          rotation: pointing(direction),
          scale: [1, 1.2, 1],
          color: "#B9C0CC",
          material: { roughness: 0.3, metalness: 1 },
        },
        {
          mesh: "beam",
          position: base,
          rotation: pointing(direction),
          scale: [5, 90 * moment.searchlights, 5],
          color: "#D8ECFF",
          shadow: false,
          material: { opacity: 0.12, emission: 1.2, roughness: 1 },
        },
      )
    }
  }
  // The projector's beam, from the lens to the screen, with dust in it.
  if (moment.beam > 0) {
    const lens: Vec3 = [0, 2.95, 13.1]
    const toward: Vec3 = [sx - lens[0], sy - lens[1], sz - lens[2]]
    const length = Math.hypot(...toward) * moment.beam
    out.push({
      mesh: "beam",
      position: lens,
      rotation: pointing(toward),
      scale: [7.2 * moment.beam, length, 4.1 * moment.beam],
      color: "#EAF4FF",
      shadow: false,
      material: { opacity: 0.08, emission: 0.9, roughness: 1 },
    })
    for (let index = 0; index < 70; index++) {
      const along = (Animation.random(41, index) + time * 0.02 * (0.5 + Animation.random(42, index))) % 1
      if (along > moment.beam) continue
      const spread = along * 0.9
      out.push({
        mesh: "spark",
        scale: 0.05,
        color: "#FFFFFF",
        shadow: false,
        material: { emission: 2 },
        position: [
          lens[0] + toward[0] * along + (Animation.random(43, index) - 0.5) * 12 * spread * 0.5,
          lens[1] + toward[1] * along + Animation.noise(time + index, 44) * 3 * spread,
          lens[2] + toward[2] * along,
        ],
      })
    }
  }
  return [...out, ...(moment.extra ?? [])]
}

/** The marquee's neon, warming up from `start` frames, flickering on. */
export const neon = (frame: number, start: number) => {
  const t = frame - start
  if (t < 0) return 0
  if (t > 40) return 1
  const flicker = [0, 6, 9, 14, 17, 24, 27, 31]
  const lit = flicker.filter((at) => t >= at).length % 2 === 1
  return lit ? 0.6 + t / 100 : 0.05
}

/** The audience, seated: three rows facing the screen, each fox looking about. */
export const seats: ReadonlyArray<Vec3> = Array.from({ length: 18 }, (_, index): Vec3 => {
  const [row, column] = [Math.floor(index / 6), index % 6]
  return [(column - 2.5) * 2.6 + (row % 2) * 0.8, 0, -1 + row * 3.6]
})

export const tints = ["#FFFFFF", "#FFE2C2", "#F2F2FF", "#FFD6B0", "#E8E0FF", "#FFF0D8"] as const

export const seated = (time: number, cheer = 0): ReadonlyArray<Space.Thing> =>
  seats.map((seat, index) => {
    const jump = cheer > 0 ? Math.abs(Math.sin((time * 4 + index * 0.7) * Math.PI)) * 0.6 * cheer : 0
    return fox(
      [seat[0], jump, seat[2]],
      180 + (Animation.random(51, index) - 0.5) * 16,
      cheer > 0.5 ? "Run" : "Survey",
      time * (cheer > 0.5 ? 1.4 : 0.8) + Animation.random(52, index) * 3,
      tints[index % tints.length],
      0.9 + Animation.random(53, index) * 0.2,
    )
  })

/** A world of the drive-in from a camera at a moment, with everything a frame needs to look its best. */
export const drivein = (camera: Space.Camera, moment: Moment, overrides: Partial<Space.World> = {}): Space.World => ({
  camera,
  samples: 2,
  light: light(moment.night),
  sky: sky(moment.night),
  fog: { color: blend("#E7A584", "#1B1F44", moment.night), near: 14, far: 90, height: { base: 0.3, falloff: 0.35 } },
  occlusion: { radius: 0.5, strength: 0.7 },
  bloom: { strength: 0.85, threshold: 1, radius: 28 },
  ...(moment.night < 0.4 ? { rays: { strength: 0.55 * (1 - moment.night * 2.5), decay: 0.965 } } : {}),
  lights: [
    ...(moment.bulbs > bulbCount / 2
      ? [0, 1, 2].map((strand): Lamp => ({
          kind: "point",
          position: bulbAt(strand, perStrand / 2),
          color: "#FFC27A",
          intensity: 1.6,
          range: 9,
        }))
      : []),
    // The screen's own light on the audience.
    ...(moment.film
      ? [
          {
            kind: "spot",
            position: [0, 6, -18],
            target: [0, 0, 4],
            color: "#B8C8FF",
            intensity: 0.9,
            range: 40,
            angle: 70,
            softness: 0.6,
          } satisfies Lamp,
        ]
      : []),
    ...(moment.lamps ?? []),
  ],
  things: things(moment),
  ...overrides,
})

export const WorldView = (h: Video.H, shot: Space.World | Space.Exposures) =>
  h.pixels.source(World.with(shot)).geometry(full)
