import { Animation, Space } from "corte"

// Cubo and its world: the meshes, made once, the textures, drawn in code, and Cubo as a group of
// a body, eyes, legs and arms, posed per frame.

export const lime = "#DCFF47"
export const cream = "#FFFAED"
export const violet = "#5B3DD5"
export const coral = "#FF6443"
export const lilac = "#CCB7FF"
export const night = "#0B0A12"
export const ink = "#15121C"
export const gold = "#FFD048"

/** A texture drawn in code: `paint` gives each texel's color. */
const texture = (
  width: number,
  height: number,
  paint: (x: number, y: number) => readonly [number, number, number, number],
  sampling?: "pixelated",
): Space.Texture => {
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(paint(x, y), (y * width + x) * 4)
  return { width, height, rgba, ...(sampling === undefined ? {} : { sampling }) }
}

const hex = (color: string): readonly [number, number, number, number] => [
  Number.parseInt(color.slice(1, 3), 16),
  Number.parseInt(color.slice(3, 5), 16),
  Number.parseInt(color.slice(5, 7), 16),
  255,
]

/** Tiles of cream and lilac, eight texels a tile, with a thin grout line. */
const tiles = texture(64, 64, (x, y) => {
  const grout = x % 32 === 0 || y % 32 === 0
  const dark = (Math.floor(x / 32) + Math.floor(y / 32)) % 2 === 0
  return grout ? hex("#B9AED6") : hex(dark ? "#E4DAF7" : "#FBF6EC")
})

/** Smooth noise across a plane, from 0 to 1, that repeats every `period` cells. */
const noise2 = (seed: number, x: number, y: number, period: number) => {
  const [cx, cy] = [Math.floor(x), Math.floor(y)]
  const [tx, ty] = [x - cx, y - cy]
  const at = (i: number, j: number) =>
    Animation.random(seed, ((i % period) + period) % period, ((j % period) + period) % period)
  const smooth = (t: number) => t * t * (3 - 2 * t)
  const top = at(cx, cy) + (at(cx + 1, cy) - at(cx, cy)) * smooth(tx)
  const bottom = at(cx, cy + 1) + (at(cx + 1, cy + 1) - at(cx, cy + 1)) * smooth(tx)
  return top + (bottom - top) * smooth(ty)
}

/** Grass: green, mottled by noise that tiles, with lighter blades here and there. */
const grass = texture(
  128,
  128,
  (x, y) => {
    const n = noise2(3, x / 16, y / 16, 8) * 0.6 + noise2(5, x / 4, y / 4, 32) * 0.4 - 0.5
    const blade = Animation.random(7, x, y) > 0.92 ? 18 : 0
    return [Math.round(118 + n * 40 + blade), Math.round(186 + n * 34 + blade), Math.round(92 + n * 20), 255]
  },
  "pixelated",
)

/** Cubo's first photo, as pixel art: the gray default cube, three faces, outlined, in a frame. */
const portraitRows = [
  "WWWWWWWWWWWWWWWWWWWWWWWW",
  "WFFFFFFFFFFFFFFFFFFFFFFW",
  "WFpppppppppppppppppppppFW".slice(0, 24),
  "WFppppppppKKppppppppppFW",
  "WFppppppKKTTKKppppppppFW",
  "WFppppKKTTTTTTKKppppppFW",
  "WFppKKTTTTTTTTTTKKppppFW",
  "WFppKLLTTTTTTTTRRKppppFW",
  "WFppKLLLLTTTTRRRRKppppFW",
  "WFppKLLLLLLKRRRRRKppppFW",
  "WFppKLLLLLLKRRRRRKppppFW",
  "WFppKLLLLLLKRRRRRKppppFW",
  "WFppKLLLLLLKRRRRRKppppFW",
  "WFppKLLLLLLKRRRRRKppppFW",
  "WFppKKLLLLLKRRRRKKppppFW",
  "WFppppKKLLLKRRKKppppppFW",
  "WFppppppKKLKKKppppppppFW",
  "WFppppppppKKppppppppppFW",
  "WFppppppppppppppppppppFW",
  "WFppppppppppppppppppppFW",
  "WFppppppppppppppppppppFW",
  "WFppppppppppppppppppppFW",
  "WFFFFFFFFFFFFFFFFFFFFFFW",
  "WWWWWWWWWWWWWWWWWWWWWWWW",
]
const portraitColors = new Map<string, string>([
  ["W", "#5A3E22"],
  ["F", "#A97B45"],
  ["p", "#FFF4DC"],
  ["K", "#2A2A2E"],
  ["T", "#E2E2E2"],
  ["L", "#A8A8A8"],
  ["R", "#77777C"],
])
const portrait = texture(
  24,
  24,
  (x, y) => hex(portraitColors.get(portraitRows[y]?.[x] ?? "p") ?? "#FFF4DC"),
  "pixelated",
)

const rounded = (radius: number) => Space.box({ radius, segments: 3 })

/** Cubo in one mesh, standing, for crowds: lime, with its eyes and legs. */
const standing = Space.combine([
  { mesh: rounded(0.16), position: [0, 0.8, 0], color: lime },
  {
    mesh: Space.box({ width: 0.13, height: 0.24, depth: 0.06, radius: 0.04, segments: 2 }),
    position: [-0.2, 0.86, 0.5],
    color: ink,
  },
  {
    mesh: Space.box({ width: 0.13, height: 0.24, depth: 0.06, radius: 0.04, segments: 2 }),
    position: [0.2, 0.86, 0.5],
    color: ink,
  },
  {
    mesh: Space.box({ width: 0.22, height: 0.34, depth: 0.24, radius: 0.07, segments: 2 }),
    position: [-0.24, 0.17, 0],
    color: lime,
  },
  {
    mesh: Space.box({ width: 0.22, height: 0.34, depth: 0.24, radius: 0.07, segments: 2 }),
    position: [0.24, 0.17, 0],
    color: lime,
  },
])

/** Cubo for big crowds: the same, in fewer triangles. */
const tiny = Space.combine([
  { mesh: Space.box({ radius: 0.16, segments: 1 }), position: [0, 0.8, 0], color: lime },
  { mesh: Space.box({ width: 0.13, height: 0.24, depth: 0.06 }), position: [-0.2, 0.86, 0.5], color: ink },
  { mesh: Space.box({ width: 0.13, height: 0.24, depth: 0.06 }), position: [0.2, 0.86, 0.5], color: ink },
  { mesh: Space.box({ width: 0.22, height: 0.34, depth: 0.24 }), position: [-0.24, 0.17, 0], color: lime },
  { mesh: Space.box({ width: 0.22, height: 0.34, depth: 0.24 }), position: [0.24, 0.17, 0], color: lime },
])

/** A cone of a pine on a trunk. */
const pine = Space.combine([
  { mesh: Space.cylinder({ radius: 0.08, height: 0.5, segments: 8 }), position: [0, 0.25, 0], color: "#8A5A3C" },
  {
    mesh: Space.lathe({
      profile: [
        [0, 0],
        [0.55, 0],
        [0.55, 0],
        [0, 1.3],
      ],
      segments: 10,
    }),
    position: [0, 0.4, 0],
    color: "#3FA36B",
  },
  {
    mesh: Space.lathe({
      profile: [
        [0, 0],
        [0.42, 0],
        [0.42, 0],
        [0, 1],
      ],
      segments: 10,
    }),
    position: [0, 1.05, 0],
    color: "#4DBA7A",
  },
])

/**
 * A photo studio's sweep: a floor that curves up into a wall, with no corner to see, smooth all
 * the way. A mesh made by hand: a strip of points across x, along an outline front to back.
 */
const cove = ((): Space.Mesh => {
  const radius = 4
  const steps = 32
  // The outline, as [z, y] points with their normals: the floor, the curve, the wall.
  const outline: Array<readonly [number, number, number, number]> = [
    [40, 0, 0, 1],
    [-4, 0, 0, 1],
  ]
  for (let step = 1; step <= steps; step++) {
    const angle = ((step / steps) * Math.PI) / 2
    outline.push([-4 - radius * Math.sin(angle), radius - radius * Math.cos(angle), Math.sin(angle), Math.cos(angle)])
  }
  outline.push([-4 - radius, 40, 1, 0])
  const positions: Array<number> = []
  const normals: Array<number> = []
  const triangles: Array<number> = []
  outline.forEach(([z, y, nz, ny]) => {
    positions.push(-60, y, z, 60, y, z)
    normals.push(0, ny, nz, 0, ny, nz)
  })
  for (let index = 0; index + 1 < outline.length; index++) {
    const [a, b, c, d] = [index * 2, index * 2 + 1, index * 2 + 2, index * 2 + 3]
    triangles.push(a, b, d, a, d, c)
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    triangles: Uint32Array.from(triangles),
  }
})()

// Named with its film: Pase shows Cubo's world beside its own.
export const World = Space.source("cubo/World", {
  meshes: {
    cube: Space.box(),
    body: rounded(0.16),
    bodySoft: rounded(0.08),
    eye: Space.box({ width: 0.13, height: 0.24, depth: 0.06, radius: 0.04, segments: 2 }),
    shine: Space.sphere({ radius: 0.5, segments: 12, rings: 6 }),
    bar: Space.box({ width: 0.2, height: 0.05, depth: 0.06, radius: 0.02, segments: 2 }),
    leg: Space.box({ width: 0.22, height: 0.34, depth: 0.24, radius: 0.07, segments: 2 }),
    arm: Space.box({ width: 0.16, height: 0.36, depth: 0.18, radius: 0.06, segments: 2 }),
    floor: Space.plane({ width: 80, height: 80, repeat: [40, 40] }),
    cove,
    wall: Space.plane({ width: 12, height: 6, repeat: [6, 3] }),
    card: Space.plane(),
    ball: Space.sphere({ radius: 0.5 }),
    pine,
    standing,
    tiny,
    confetti: Space.plane({ width: 0.2, height: 0.12 }),
  },
  textures: { tiles, grass, portrait },
})

export type Vec3 = readonly [number, number, number]

/** How Cubo stands this frame. */
export interface Pose {
  readonly position?: Vec3
  /** Which way it faces, in degrees round y: 0 faces the default camera. */
  readonly heading?: number
  /** How far it leans forward, in degrees. */
  readonly lean?: number
  /** Up off the ground, in world units. */
  readonly hop?: number
  /** Squashed below 1, stretched above. */
  readonly squash?: number
  readonly color?: string
  /** The body's mesh: sharp, a little round, or round. */
  readonly body?: "cube" | "bodySoft" | "body"
  readonly eyes?: "none" | "dots" | "closed" | "happy" | "big"
  /** How grown the eyes, legs and arms are, from 0 to 1, as they pop in. */
  readonly grown?: { readonly eyes?: number; readonly legs?: number; readonly arms?: number }
  /** A stride's phase in turns: the legs and arms swing with it. */
  readonly stride?: number
  /** How high the right arm is raised to wave, from 0 to 1, and its wave's phase in turns. */
  readonly wave?: number
  readonly wavePhase?: number
  /** Both arms up, from 0 to 1. */
  readonly cheer?: number
  /** Where the eyes look, sideways and up, from -1 to 1. */
  readonly gaze?: readonly [number, number]
  readonly scale?: number
}

const eyePair = (pose: Pose): ReadonlyArray<Space.Thing | Space.Group> => {
  const kind = pose.eyes ?? "dots"
  const grown = pose.grown?.eyes ?? 1
  if (kind === "none" || grown <= 0) return []
  const [gx, gy] = pose.gaze ?? [0, 0]
  return [-1, 1].flatMap((side): ReadonlyArray<Space.Thing | Space.Group> => {
    const at: Vec3 = [side * 0.2 + gx * 0.05, 0.06 + gy * 0.05, 0.5]
    if (kind === "closed") return [{ mesh: "bar", position: [at[0], at[1] - 0.04, 0.5], scale: grown, color: ink }]
    if (kind === "happy") {
      // ^ : two short bars leaning together.
      return [
        {
          position: at,
          scale: grown,
          things: [
            { mesh: "bar", position: [-0.045, 0, 0], rotation: [0, 0, 40], scale: [0.7, 1, 1], color: ink },
            { mesh: "bar", position: [0.045, 0, 0], rotation: [0, 0, -40], scale: [0.7, 1, 1], color: ink },
          ],
        },
      ]
    }
    if (kind === "big") {
      // Wide, wet eyes: bigger, with two lights in each.
      return [
        {
          position: at,
          scale: grown,
          things: [
            { mesh: "eye", scale: [1.55, 1.25, 1], color: ink },
            { mesh: "shine", position: [-0.04 * side + 0.02, 0.07, 0.04], scale: 0.075, color: "#FFFFFF" },
            { mesh: "shine", position: [0.035, -0.06, 0.04], scale: 0.035, color: "#FFFFFF" },
          ],
        },
      ]
    }
    return [{ mesh: "eye", position: at, scale: [grown, grown, 1], color: ink }]
  })
}

/** Cubo, posed: a group of its body, eyes, legs and arms, its feet at its position. */
export const cubo = (pose: Pose = {}): Space.Group => {
  const color = pose.color ?? lime
  const stride = (pose.stride ?? 0) * Math.PI * 2
  const legs = pose.grown?.legs ?? 1
  const arms = pose.grown?.arms ?? 1
  const swing = Math.sin(stride) * 28
  const cheer = pose.cheer ?? 0
  const wave = pose.wave ?? 0
  const waving = Math.sin((pose.wavePhase ?? 0) * Math.PI * 2) * 25
  const lift = legs * 0.3
  const squash = pose.squash ?? 1
  const leg = (side: number): Space.Group => ({
    position: [side * 0.24, lift + 0.02, 0],
    rotation: [side * swing, 0, 0],
    things: [{ mesh: "leg", position: [0, -0.16, 0], scale: [legs, legs, legs], color }],
  })
  const arm = (side: number): Space.Group => {
    // Right arm (side 1) waves; both go up to cheer; otherwise they swing against the legs.
    const raised = side === 1 ? Math.max(wave, cheer) : cheer
    const angle =
      -side * swing * 0.8 * (1 - raised) +
      side * raised * (150 + (side === 1 ? waving * wave : 0) + cheer * waving * 0.6)
    return {
      position: [side * 0.56, 0.12, 0],
      rotation: [0, 0, angle],
      things: [{ mesh: "arm", position: [0, -0.15, 0], scale: [arms, arms, arms], color }],
    }
  }
  const bodyAt = lift + 0.5 * squash
  return {
    position: [pose.position?.[0] ?? 0, (pose.position?.[1] ?? 0) + (pose.hop ?? 0), pose.position?.[2] ?? 0],
    rotation: [0, pose.heading ?? 0, 0],
    scale: pose.scale ?? 1,
    things: [
      {
        position: [0, bodyAt, 0],
        rotation: [pose.lean ?? 0, 0, 0],
        scale: [1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash)],
        things: [{ mesh: pose.body ?? "body", color }, ...eyePair(pose), ...(arms > 0 ? [arm(-1), arm(1)] : [])],
      },
      ...(legs > 0 ? [leg(-1), leg(1)] : []),
    ],
  }
}

/** The light most of the film is shot in: a warm sun, a lilac sky, a cream ground, soft shadows. */
export const daylight: Space.Light = {
  direction: [-0.6, 1.1, 1.05],
  color: "#FFF6E8",
  ambient: 0.5,
  sky: "#EEF0FF",
  ground: "#FFEBD2",
  shadow: { softness: 0.06 },
}

/** A box the whole frame. */
export const full = { x: 0, y: 0, width: 1920, height: 1080 }
