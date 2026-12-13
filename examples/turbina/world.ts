import { Animation, Assets, Space, type Video } from "corte-video"
import { vane } from "./look.ts"
import { SpotTexture } from "./skin.ts"

// The pampa: the meshes and textures every 3D shot draws from, and the world they make at dawn,
// at dusk, or anywhere in between. One unit is a metre.

export type Vec3 = readonly [number, number, number]
/** A mesh of the pampa's, by name. */
export type Mesh = keyof typeof models
/** A part of the pampa: it may be painted with a drawing, which needs what every frame gives. */
export type Entry = Space.Content<Video.Provided>
/** A picture a surface is painted with: pixels, an image file, or a drawing of the frame's. */
export type Picture = NonNullable<Space.Paint["texture"]>

const degrees = 180 / Math.PI
const asset = (path: string) => new URL(`./assets/${path}`, import.meta.url)

// ---------------------------------------------------------------------------------------------
// Textures made in code.

const texture = (
  width: number,
  height: number,
  paint: (x: number, y: number) => readonly [number, number, number, number],
): Space.Texture => {
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rgba.set(paint(x, y), (y * width + x) * 4)
  }
  return { width, height, rgba }
}

/** Value noise that wraps every `period` cells, so the texture it paints tiles. */
const tiling = (seed: number, period: number) => (x: number, y: number) => {
  const [ix, iy] = [Math.floor(x), Math.floor(y)]
  const [fx, fy] = [x - ix, y - iy]
  const at = (cx: number, cy: number) =>
    Animation.random(seed, ((cx % period) + period) % period, ((cy % period) + period) % period)
  const smooth = (t: number) => t * t * (3 - 2 * t)
  const [sx, sy] = [smooth(fx), smooth(fy)]
  const top = at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx
  const bottom = at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx
  return top * (1 - sy) + bottom * sy
}

const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)))

/** Pampa grass seen from above: greens and straw, in patches and blades, tiling. */
const grass = (() => {
  const size = 256
  const patches = tiling(11, 4)
  const tufts = tiling(12, 32)
  const blades = tiling(13, 128)
  return texture(size, size, (x, y) => {
    const patch = patches(x / 64, y / 64)
    const tuft = tufts(x / 8, y / 8)
    const blade = blades(x / 2, y / 6)
    const straw = Math.max(0, patch - 0.55) * 2.2
    const light = 0.72 + 0.28 * tuft + 0.22 * (blade - 0.5)
    const r = (78 + 90 * straw) * light
    const g = (112 + 52 * straw) * light
    const b = (46 + 22 * straw) * light
    return [clamp(r), clamp(g), clamp(b), 255]
  })
})()

export const missingMagenta = "#FF00DC"

/** The texture that's missing: magenta and black, as engines paint what they couldn't load. */
const checker = {
  source: texture(8, 8, (x, y) => ((x + y) % 2 === 0 ? [255, 0, 220, 255] : [0, 0, 0, 255])),
  sampling: "pixelated",
} as const

/** Corrugated iron, for the tank: bright and dark bands that run round it. */
const corrugated = texture(64, 4, (x) => {
  const wave = 0.5 + 0.5 * Math.cos((x / 64) * Math.PI * 2 * 16)
  const value = 150 + 70 * wave
  return [clamp(value), clamp(value * 1.02), clamp(value * 1.05), 255]
})

// ---------------------------------------------------------------------------------------------
// Meshes made in code.

const unit = Space.box()
const round = Space.cylinder({ radius: 0.5, height: 1, segments: 10 })

/** A box from `from` to `to`, `thickness` across: a leg, a brace, a wire. */
export const beam = (from: Vec3, to: Vec3, thickness: number, color?: string, mesh: Space.Mesh = unit): Space.Part => {
  const delta = [to[0] - from[0], to[1] - from[1], to[2] - from[2]] as const
  const length = Math.hypot(...delta)
  const [dx, dy, dz] = [delta[0] / length, delta[1] / length, delta[2] / length]
  return {
    mesh,
    position: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2],
    rotation: [Math.asin(dz) * degrees, 0, Math.atan2(-dx, dy) * degrees],
    scale: [thickness, length, thickness],
    ...(color === undefined ? {} : { color }),
  }
}

/** A ring round the z axis, `radius` to the middle of its tube. */
const ring = (radius: number, tube: number, segments = 48) =>
  Space.combine([
    {
      mesh: Space.lathe({
        segments,
        profile: Array.from({ length: 13 }, (_, step) => {
          const angle = (step / 12) * Math.PI * 2
          return [radius + tube * Math.cos(angle), tube * Math.sin(angle)] as const
        }),
      }),
      rotation: [90, 0, 0],
    },
  ])

const steel = "#9AA3AB"

/** The tower of an Australian windmill: four legs leaning in, braced every metre and a half. */
const tower = (() => {
  const height = 7.6
  const [bottom, top] = [1.2, 0.22]
  const half = (y: number) => bottom + (top - bottom) * (y / height)
  const corners = [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ] as const
  const parts: Array<Space.Part> = []
  for (const [cx, cz] of corners) {
    parts.push(beam([cx * bottom, 0, cz * bottom], [cx * top, height, cz * top], 0.07, steel))
  }
  for (let level = 1; level <= 5; level++) {
    const y = (level / 5.4) * height
    const h = half(y)
    for (let side = 0; side < 4; side++) {
      const [ax, az] = corners[side] ?? [1, 1]
      const [bx, bz] = corners[(side + 1) % 4] ?? [1, 1]
      parts.push(beam([ax * h, y, az * h], [bx * h, y, bz * h], 0.045, steel))
      // A diagonal brace up to the next level.
      const next = ((level + 1) / 5.4) * height
      const hn = half(Math.min(height, next))
      if (level < 5) parts.push(beam([ax * h, y, az * h], [bx * hn, Math.min(height, next), bz * hn], 0.03, steel))
    }
  }
  parts.push(
    // The platform and the head.
    { mesh: unit, position: [0, height + 0.12, 0], scale: [0.7, 0.24, 0.7], color: "#6E757C" },
    { mesh: unit, position: [0, height + 0.42, 0.05], scale: [0.36, 0.36, 0.7], color: "#7C858D" },
    // The pump rod down the middle.
    beam([0, 0, 0], [0, height, 0], 0.03, "#5B6168", round),
  )
  return Space.combine(parts)
})()

/** The fan: eighteen blades, pitched, between two rings, round a hub. It turns round z. */
const fan = (() => {
  const blades = 18
  const blade = Space.combine([
    { mesh: Space.box({ width: 0.3, height: 1.05, depth: 0.025 }), position: [0, 1.05, 0], rotation: [0, 28, 0] },
  ])
  const parts: Array<Space.Part> = Array.from({ length: blades }, (_, index) => ({
    mesh: blade,
    rotation: [0, 0, (index / blades) * 360],
    color: "#D9DDE0",
  }))
  parts.push({ mesh: ring(1.58, 0.028), color: "#B9C0C6" }, { mesh: ring(0.55, 0.025), color: "#B9C0C6" })
  for (let index = 0; index < 6; index++) {
    const angle = (index / 6) * Math.PI * 2
    parts.push(beam([0, 0, 0], [Math.cos(angle) * 1.58, Math.sin(angle) * 1.58, 0], 0.035, "#8F979E"))
  }
  parts.push({ mesh: Space.cylinder({ radius: 0.16, height: 0.3 }), rotation: [90, 0, 0], color: "#4E545A" })
  return Space.combine(parts)
})()

/** The tail's boom, out behind the head along -z; its vane is a plane of its own, painted. */
const boom = Space.combine([
  beam([0, 0, 0], [0, 0.1, -2.2], 0.05, steel),
  beam([0, -0.25, -0.1], [0, 0.05, -2.2], 0.03, steel),
])

/** The Australian tank: corrugated iron, open on top. */
const tank = Space.lathe({
  segments: 64,
  profile: [
    [0, 0],
    [3.6, 0],
    [3.6, 0],
    [3.6, 1.4],
    [3.5, 1.4],
    [3.5, 1.4],
    [3.5, 0.08],
    [0, 0.08],
  ],
})
const water = Space.cylinder({ radius: 3.5, height: 0.04, segments: 64 })

/** A tuft of grass: a dozen blades leaning out of one spot. */
const tuft = (() => {
  const parts: Array<Space.Part> = []
  for (let index = 0; index < 11; index++) {
    const angle = Animation.random(21, index, 0) * Math.PI * 2
    const lean = 0.08 + 0.18 * Animation.random(21, index, 1)
    const height = 0.22 + 0.25 * Animation.random(21, index, 2)
    const shade = Animation.random(21, index, 3)
    const base: Vec3 = [Math.cos(angle) * 0.04, 0, Math.sin(angle) * 0.04]
    const tip: Vec3 = [base[0] + Math.cos(angle) * lean, height, base[2] + Math.sin(angle) * lean]
    parts.push(beam(base, tip, 0.018, shade > 0.7 ? "#B9B36A" : shade > 0.35 ? "#7E9B48" : "#5E8238"))
  }
  return Space.combine(parts)
})()

/** Pampas grass, the cortadera: a fountain of long blades, and plumes standing out of it. */
const cortadera = (() => {
  const parts: Array<Space.Part> = []
  for (let index = 0; index < 26; index++) {
    const angle = Animation.random(31, index, 0) * Math.PI * 2
    const lean = 0.3 + 0.5 * Animation.random(31, index, 1)
    const height = 0.9 + 0.6 * Animation.random(31, index, 2)
    const tip: Vec3 = [Math.cos(angle) * lean, height, Math.sin(angle) * lean]
    parts.push(beam([0, 0, 0], tip, 0.03, Animation.random(31, index, 3) > 0.5 ? "#6F8A45" : "#8C9A55"))
  }
  const plume = Space.sphere({ radius: 0.5, segments: 12, rings: 8 })
  for (let index = 0; index < 7; index++) {
    const angle = Animation.random(32, index, 0) * Math.PI * 2
    const lean = 0.05 + 0.25 * Animation.random(32, index, 1)
    const height = 1.9 + 0.7 * Animation.random(32, index, 2)
    const top: Vec3 = [Math.cos(angle) * lean, height, Math.sin(angle) * lean]
    parts.push(beam([0, 0, 0], [top[0] * 0.8, height - 0.4, top[2] * 0.8], 0.02, "#A89B6A", round), {
      mesh: plume,
      position: top,
      scale: [0.16, 0.55, 0.16],
      color: "#EFE6CF",
    })
  }
  return Space.combine(parts)
})()

/** A fence post and its four wires, three metres of them. */
const fence = Space.combine([
  { mesh: unit, position: [0, 0.6, 0], scale: [0.1, 1.2, 0.1], color: "#7A6048" },
  ...[0.35, 0.6, 0.85, 1.08].map((y) => beam([0, y, 0], [3, y, 0], 0.008, "#9EA4A8")),
])

/** A television from 1978: a wooden cabinet, a grey bezel, four legs and rabbit ears. Its screen is a plane of its own. */
const television = Space.combine([
  { mesh: Space.box({ width: 1.1, height: 0.82, depth: 0.7, radius: 0.06 }), position: [0, 0.71, 0], color: "#6B4128" },
  {
    mesh: Space.box({ width: 0.92, height: 0.66, depth: 0.04, radius: 0.04 }),
    position: [0, 0.73, 0.35],
    color: "#2B2B2E",
  },
  ...[
    [-0.45, -0.25],
    [0.45, -0.25],
    [-0.45, 0.25],
    [0.45, 0.25],
  ].map(([x, z]) => beam([x ?? 0, 0, z ?? 0], [(x ?? 0) * 0.9, 0.32, (z ?? 0) * 0.9], 0.04, "#3A2618", round)),
  beam([0, 1.12, 0], [-0.32, 1.62, -0.05], 0.012, "#C9CED2", round),
  beam([0, 1.12, 0], [0.36, 1.58, 0.02], 0.012, "#C9CED2", round),
  { mesh: Space.sphere({ radius: 0.06 }), position: [0, 1.13, 0], color: "#2B2B2E" },
])

/** A jet engine's fan: rings of blades, more of them and thinner the further out, in a cowl. */
const turbine = (() => {
  const parts: Array<Space.Part> = []
  const rings = [
    { count: 14, from: 0.35, to: 1.0, width: 0.22, pitch: 34 },
    { count: 26, from: 1.0, to: 1.75, width: 0.18, pitch: 42 },
    { count: 40, from: 1.75, to: 2.5, width: 0.15, pitch: 50 },
  ]
  for (const { count, from, to, width, pitch } of rings) {
    const blade = Space.combine([
      {
        mesh: Space.box({ width, height: to - from, depth: 0.02 }),
        position: [0, (from + to) / 2, 0],
        rotation: [0, pitch, 0],
      },
    ])
    for (let index = 0; index < count; index++) parts.push({ mesh: blade, rotation: [0, 0, (index / count) * 360] })
    parts.push({ mesh: ring(to, 0.03, 64) })
  }
  parts.push({
    mesh: Space.lathe({
      profile: [
        [0, -0.5],
        [0.4, -0.2],
        [0.42, 0.15],
        [0, 0.15],
      ],
    }),
    rotation: [-90, 0, 0],
  })
  return Space.combine(parts)
})()

const cowl = Space.lathe({
  segments: 96,
  profile: [
    [2.62, -1.6],
    [2.62, -1.6],
    [2.72, -1.0],
    [2.8, 0.4],
    [2.95, 0.9],
    [3.1, 0.9],
    [3.0, 0.3],
    [2.9, -1.6],
    [2.9, -1.6],
    [2.62, -1.6],
  ],
})

// ---------------------------------------------------------------------------------------------
// The source.

export const models = {
  spot: Assets.model(asset("spot/spot_triangulated.obj"), { size: 1.75 }),
  fox: Assets.model(asset("Fox.glb"), { size: 1.45 }),
  ground: Space.plane({ width: 800, height: 800, repeat: [160, 160] }),
  checkerfloor: Space.plane({ width: 240, height: 240, repeat: [30, 30] }),
  card: Space.plane({ width: 1, height: 1 }),
  cube: Space.box({ width: 0.26, height: 0.26, depth: 0.26, radius: 0.012 }),
  unit,
  ball: Space.sphere({ radius: 0.5 }),
  tower,
  fan,
  boom,
  tank,
  water,
  tuft,
  cortadera,
  fence,
  television,
  turbine,
  cowl: Space.combine([{ mesh: cowl, rotation: [90, 0, 0] }]),
}
export const paints = { grass, checker, corrugated, spot: SpotTexture }

// ---------------------------------------------------------------------------------------------
// Things in the pampa.

/** The way to turn Spot, or anything modelled facing -z, so it faces from `from` toward `to`. */
export const heading = (from: Vec3, to: Vec3) => Math.atan2(-(to[0] - from[0]), -(to[2] - from[2])) * degrees

export interface Cow {
  readonly position: Vec3
  /** Degrees round y; 0 faces -z. */
  readonly heading: number
  /** Leaning the head down to graze, in degrees. */
  readonly graze?: number
  readonly roll?: number
  readonly scale?: number | Vec3
  readonly color?: string
  /** What she's painted with: her picture, or the skin a frame draws over it. */
  readonly texture?: Picture
  readonly material?: Space.Material
}

/** Spot's mesh stands on its feet at y = 0; grazing tips it forward round them. */
export const cow = ({
  position,
  heading: turn,
  graze = 0,
  roll = 0,
  scale = 1,
  color = "#FFFFFF",
  texture = paints.spot,
  material,
}: Cow): Entry =>
  Space.tags.group
    .position(position)
    .rotation([0, turn, 0])
    .scale(scale)
    .children(
      Space.tags
        .mesh(models.spot)
        .rotation([-graze, 0, roll])
        .material({ color, texture, ...material }),
    )

/** The windmill at `position`, its fan turned `spin` degrees, facing `facing` degrees round y. */
export const windmill = ({
  position,
  facing,
  spin,
  fan = true,
}: {
  readonly position: Vec3
  readonly facing: number
  readonly spin: number
  readonly fan?: boolean
}): Entry =>
  Space.tags.group
    .position(position)
    .rotation([0, facing, 0])
    .children(
      Space.tags.mesh(models.tower).material({ roughness: 0.55, metalness: 0.6 }),
      fan &&
        Space.tags
          .mesh(models.fan)
          .position([0, 8.05, 0.55])
          .rotation([0, 0, spin])
          .material({ roughness: 0.4, metalness: 0.7 }),
      Space.tags.mesh(models.boom).position([0, 8.05, 0.1]).material({ roughness: 0.5, metalness: 0.6 }),
      Space.tags
        .mesh(models.card)
        .position([0, 8.2, -2.3])
        .rotation([0, 90, 0])
        .scale([1.5, 0.75, 1])
        .material({ texture: vane, roughness: 0.6, metalness: 0.3 }),
    )

export const tankAt = (position: Vec3): Array<Entry> => [
  Space.tags.mesh(models.tank).position(position).material({ texture: corrugated, roughness: 0.35, metalness: 0.8 }),
  Space.tags
    .mesh(models.water)
    .position([position[0], position[1] + 1.15, position[2]])
    .shadow(false)
    .material({ color: "#3B5F78", roughness: 0.04, metalness: 0.1 }),
]

/** A fence along x at depth `z`, from `from` to `to`. */
export const fenceAlong = (z: number, from: number, to: number): Array<Entry> =>
  Array.from({ length: Math.floor((to - from) / 3) }, (_, index) =>
    Space.tags.mesh(models.fence).position([from + index * 3, 0, z] as Vec3),
  )

/** Tufts and cortaderas scattered round `center`, not within `clear` of it, seeded. */
export const scatter = (center: Vec3, radius: number, count: number, clear: number, seed = 1) => {
  const out: Array<{ readonly position: Vec3; readonly part: Entry }> = []
  for (let index = 0; index < count; index++) {
    const angle = Animation.random(seed, index, 0) * Math.PI * 2
    const distance = clear + (radius - clear) * Math.sqrt(Animation.random(seed, index, 1))
    const position: Vec3 = [center[0] + Math.cos(angle) * distance, 0, center[2] + Math.sin(angle) * distance]
    const big = Animation.random(seed, index, 2) > 0.94
    out.push({
      position,
      part: Space.tags
        .mesh(big ? models.cortadera : models.tuft)
        .position(position)
        .rotation([0, Animation.random(seed, index, 3) * 360, 0])
        .scale(big ? 0.8 + 0.6 * Animation.random(seed, index, 4) : 0.8 + 0.9 * Animation.random(seed, index, 4))
        .shadow(big),
    })
  }
  return out
}

/** The herd: `count` cows across the plain, none within `clear` of the origin, grazing as they are at `seconds`. */
export const herd = (count: number, clear: number, spread: number, seconds = 0, seed = 5): Array<Entry> =>
  Array.from({ length: count }, (_, index) => {
    const x = (Animation.random(seed, index, 0) - 0.5) * 2 * spread
    const z = -clear - Animation.random(seed, index, 1) * spread * 1.4
    const graze = Animation.random(seed, index, 2) > 0.4 ? 14 + 8 * Animation.noise(seconds * 0.6 + index, seed) : 0
    return cow({ position: [x, 0, z], heading: Animation.random(seed, index, 3) * 360, graze })
  })

export interface Sky {
  readonly zenith: string
  readonly horizon: string
  readonly ground: string
  readonly sun: Vec3
  readonly sunColor: string
  readonly fog: string
  readonly glow: number
}

export const dawn: Sky = {
  zenith: "#2E4A8A",
  horizon: "#F2A77A",
  ground: "#6E6A4E",
  sun: [-0.9, 0.13, -1],
  sunColor: "#FFCB94",
  fog: "#E6B596",
  glow: 0.45,
}
export const morning: Sky = {
  zenith: "#2F64C8",
  horizon: "#B9D3EE",
  ground: "#7C7A58",
  sun: [-0.8, 0.6, 0.5],
  sunColor: "#FFF0D8",
  fog: "#C9DBEC",
  glow: 0.5,
}
export const dusk: Sky = {
  zenith: "#241D4A",
  horizon: "#FF7A4A",
  ground: "#5A4E58",
  sun: [0.9, 0.08, -1],
  sunColor: "#FFAA66",
  fog: "#E0906E",
  glow: 0.6,
}

/** The light, sky and air of the pampa under `sky`, for a world of `things` seen by `camera`. */
export const air = (
  sky: Sky,
  camera: Space.Camera,
  things: ReadonlyArray<Entry>,
  {
    lights = [],
    ...extra
  }: Omit<Space.World, "lights" | "camera" | "things"> & { readonly lights?: ReadonlyArray<Entry> } = {},
) =>
  Space.tags.world
    .camera(camera)
    .environment({
      light: { direction: sky.sun, color: sky.sunColor, ambient: 0.21, shadow: { softness: 0.06 } },
      sky: {
        kind: "gradient",
        zenith: sky.zenith,
        horizon: sky.horizon,
        ground: sky.ground,
        sun: { size: 2.2, glow: sky.glow },
      },
      fog: { color: sky.fog, near: 25, far: 260, height: { base: 0.3, falloff: 0.35 } },
      occlusion: { radius: 0.4, strength: 0.7 },
      rays: { strength: 0.35 },
      ...extra,
    })
    .children(things, lights)

export const groundAt = (color = "#FFFFFF"): Entry =>
  Space.tags.mesh(models.ground).rotation([-90, 0, 0]).shadow(false).material({ color, texture: grass })
