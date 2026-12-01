import { Animation, Space } from "corte"

// The drive-in: a meadow, a screen on posts under a neon marquee, pines round it, string lights,
// two searchlights, a booth with a chrome projector, and foxes to fill it. Meshes made once.

export const lime = "#DCFF47"
export const coral = "#FF6443"
export const cream = "#FFFAED"
export const night = "#0B0A12"

const font = (file: string) => new URL(`../cuadro/assets/fonts/${file}`, import.meta.url)

/** A texture drawn in code: `paint` gives each texel's color. */
const texture = (
  width: number,
  height: number,
  paint: (x: number, y: number) => readonly [number, number, number, number],
): Space.Texture => {
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(paint(x, y), (y * width + x) * 4)
  return { width, height, rgba }
}

/** Smooth noise across a plane, from 0 to 1, repeating every `period` cells. */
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

const grass = texture(256, 256, (x, y) => {
  const n = noise2(3, x / 32, y / 32, 8) * 0.6 + noise2(5, x / 8, y / 8, 32) * 0.4 - 0.5
  const blade = Animation.random(7, x, y) > 0.93 ? 14 : 0
  return [Math.round(96 + n * 36 + blade), Math.round(150 + n * 34 + blade), Math.round(78 + n * 18), 255]
})

const pine = Space.combine([
  { mesh: Space.cylinder({ radius: 0.12, height: 0.8, segments: 8 }), position: [0, 0.4, 0], color: "#6B4A35" },
  {
    mesh: Space.lathe({
      profile: [
        [0, 0],
        [0.9, 0],
        [0.9, 0],
        [0, 2],
      ],
      segments: 10,
    }),
    position: [0, 0.7, 0],
    color: "#2F7A58",
  },
  {
    mesh: Space.lathe({
      profile: [
        [0, 0],
        [0.7, 0],
        [0.7, 0],
        [0, 1.6],
      ],
      segments: 10,
    }),
    position: [0, 1.7, 0],
    color: "#3B9067",
  },
])

/** Cubo, standing, in one mesh: lime, with its eyes and legs, its feet at y = 0. */
const cubo = Space.combine([
  { mesh: Space.box({ radius: 0.16, segments: 3 }), position: [0, 0.8, 0], color: lime },
  {
    mesh: Space.box({ width: 0.13, height: 0.24, depth: 0.06, radius: 0.04, segments: 2 }),
    position: [-0.2, 0.86, 0.5],
    color: "#15121C",
  },
  {
    mesh: Space.box({ width: 0.13, height: 0.24, depth: 0.06, radius: 0.04, segments: 2 }),
    position: [0.2, 0.86, 0.5],
    color: "#15121C",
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

/** A cone pointing up y, from a point at the origin to a disc of radius 1 at height 1: a beam of light. */
const beam = Space.lathe({
  profile: [
    [0, 0],
    [1, 1],
    [0, 1],
  ],
  segments: 32,
})

// Named with its film: Pase shows Cubo's world beside its own.
export const World = Space.source("pase/World", {
  meshes: {
    meadow: Space.plane({ width: 160, height: 160, repeat: [40, 40] }),
    screen: Space.plane({ width: 16, height: 9 }),
    frame: Space.box({ radius: 0.05, segments: 2 }),
    post: Space.cylinder({ radius: 0.25, height: 1, segments: 16 }),
    marquee: Space.text("PASE", { font: font("Limelight-Regular.ttf"), depth: 0.35, spacing: 0.04 }),
    corte: Space.text("corte", { font: font("InterDisplay-Black.otf"), depth: 0.3 }),
    pine,
    bulb: Space.sphere({ radius: 0.12, segments: 12, rings: 8 }),
    wire: Space.cylinder({ radius: 0.015, height: 1, segments: 6 }),
    lamp: Space.cylinder({ radius: 0.6, height: 1, segments: 24 }),
    beam,
    booth: Space.box({ radius: 0.1, segments: 2 }),
    reel: Space.cylinder({ radius: 0.6, height: 0.12, segments: 32 }),
    lens: Space.cylinder({ radius: 0.22, height: 0.6, segments: 24 }),
    ball: Space.sphere({ radius: 0.5, segments: 16, rings: 10 }),
    star: Space.sphere({ radius: 0.5, segments: 6, rings: 4 }),
    spark: Space.sphere({ radius: 0.5, segments: 8, rings: 5 }),
    cubo,
    fox: Space.file(new URL("./assets/Fox.glb", import.meta.url), { size: 1.6 }),
  },
  textures: { grass },
})

export type Vec3 = readonly [number, number, number]

/** The screen: where its middle is, and how big. */
export const screen = { center: [0, 6.2, -22] as Vec3, width: 16, height: 9 }

/** Turns, in degrees, that point a mesh's +y along `direction`. */
export const pointing = (direction: Vec3): Vec3 => {
  const [x, y, z] = direction
  const length = Math.hypot(x, y, z) || 1
  const pitch = (Math.acos(Math.max(-1, Math.min(1, y / length))) * 180) / Math.PI
  const heading = (Math.atan2(x, z) * 180) / Math.PI
  return [pitch, heading, 0]
}

/** A fox: where it stands, which way it faces, what it plays and how far in. */
export const fox = (
  position: Vec3,
  heading: number,
  clip: "Walk" | "Run" | "Survey",
  time: number,
  color = "#FFFFFF",
  scale = 1,
): Space.Thing => ({ mesh: "fox", position, rotation: [0, heading, 0], scale, color, animation: { clip, time } })

/** Pines in a ring round the drive-in, the same every frame, none in front of the screen. */
export const forest = Array.from({ length: 160 }, (_, index): Space.Thing => {
  const angle = Animation.random(21, index) * Math.PI * 2
  const distance = 30 + Animation.random(22, index) ** 0.8 * 40
  return {
    mesh: "pine",
    position: [Math.cos(angle) * distance, 0, Math.sin(angle) * distance - 10],
    rotation: [0, Animation.random(23, index) * 360, 0],
    scale: 1.4 + Animation.random(24, index) * 1.6,
    color: "#FFFFFF",
  }
})

/** Stars on a dome, far away, glowing. */
export const stars = (brightness: number): ReadonlyArray<Space.Thing> =>
  brightness <= 0
    ? []
    : Array.from({ length: 240 }, (_, index) => {
        const around = Animation.random(31, index) * Math.PI * 2
        const up = 0.12 + Animation.random(32, index) ** 0.7 * 1.3
        const distance = 150
        return {
          mesh: "star",
          position: [
            Math.cos(around) * Math.cos(up) * distance,
            Math.sin(up) * distance,
            Math.sin(around) * Math.cos(up) * distance,
          ],
          scale: 0.25 + Animation.random(33, index) * 0.45,
          color: "#FFF4D6",
          shadow: false,
          material: { emission: brightness * (1.5 + Animation.random(34, index) * 2) },
        }
      })
