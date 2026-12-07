import { Pixels, Space } from "corte-video"
import { Schema } from "effect"

// Pixels no shape makes, drawn by code as pure functions of their params: a television's snow,
// a demoscene tunnel, and film melting in the gate. And one 3D set for every era that has depth.

/** A whole number from a pixel and a seed, well mixed: the same pixel, the same snow. */
const mix = (x: number, y: number, seed: number): number => {
  let value = Math.imul(x, 374_761_393) + Math.imul(y, 668_265_263) + Math.imul(seed, 1_442_695_041)
  value = Math.imul(value ^ (value >>> 13), 1_274_126_177)
  return (value ^ (value >>> 16)) >>> 0
}

/** Smooth value noise in [0, 1) on a lattice one unit across. */
const smooth = (x: number, y: number, seed: number): number => {
  const [cellX, cellY] = [Math.floor(x), Math.floor(y)]
  const [fx, fy] = [x - cellX, y - cellY]
  const [ex, ey] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)]
  const corner = (dx: number, dy: number) => mix(cellX + dx, cellY + dy, seed) / 2 ** 32
  const top = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * ex
  const bottom = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * ex
  return top + (bottom - top) * ey
}

const put = (rgba: Uint8Array, index: number, r: number, g: number, b: number, a: number) => {
  rgba[index] = r
  rgba[index + 1] = g
  rgba[index + 2] = b
  rgba[index + 3] = a
}

/** A television with no signal: gray snow, new every frame, and a brighter band rolling down. */
export const Snow = Pixels.source("Snow", {
  params: Schema.Struct({ seed: Schema.Int, roll: Schema.Finite }),
  draw: ({ width, height, rgba }, { seed, roll }) => {
    for (let y = 0; y < height; y++) {
      const away = ((((y / height - roll) % 1) + 1) % 1) - 0.5
      const band = 1 + 0.35 * Math.exp(-(away ** 2) * 40)
      for (let x = 0; x < width; x++) {
        const value = Math.min(255, (mix(x, y, seed) & 255) * band)
        put(rgba, (y * width + x) * 4, value, value, value, 255)
      }
    }
  },
})

/**
 * The tunnel every demo of the nineties flew down: each pixel looks up a texture by its angle
 * and its distance from the middle, so the walls rush past as `time` goes on.
 */
export const Tunnel = Pixels.source("Tunnel", {
  params: Schema.Struct({ time: Schema.Finite }),
  draw: ({ width, height, rgba }, { time }) => {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = (x - width / 2 + Math.sin(time * 0.7) * width * 0.08) / height
        const dy = (y - height / 2 + Math.cos(time * 0.9) * height * 0.08) / height
        const distance = Math.hypot(dx, dy) + 1e-4
        const depth = 0.35 / distance + time * 1.1
        const turn = Math.atan2(dy, dx) / Math.PI + time * 0.12
        // The XOR texture: nested squares, which the tunnel bends into rings.
        const texture = ((Math.floor(depth * 48) ^ Math.floor(turn * 96)) & 63) / 63
        const fog = Math.min(1, distance * 2.6)
        const hue = texture * 1.3 + depth * 0.1
        const channel = (phase: number) => 255 * fog * (0.5 + 0.5 * Math.cos(2 * Math.PI * (hue + phase)))
        put(rgba, (y * width + x) * 4, channel(0.0), channel(0.33) * 0.6, channel(0.67), 255)
      }
    }
  },
})

/**
 * Film melting in a jammed projector: a hole grows from (`x`, `y`), shares of the canvas, as
 * `progress` goes from 0 to past 1, white-hot inside, with an orange rim and a charred edge.
 */
export const Burn = Pixels.source("Burn", {
  params: Schema.Struct({ progress: Schema.Finite, x: Schema.Finite, y: Schema.Finite, seed: Schema.Int }),
  draw: ({ width, height, rgba }, { progress, x: cx, y: cy, seed }) => {
    const unit = Math.min(width, height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [dx, dy] = [(x - cx * width) / unit, (y - cy * height) / unit]
        const ragged =
          0.55 * smooth((x / unit) * 6, (y / unit) * 6, seed) +
          0.25 * smooth((x / unit) * 18, (y / unit) * 18, seed + 1)
        const edge = Math.hypot(dx, dy) + ragged * 0.35 - progress
        const index = (y * width + x) * 4
        if (edge < -0.03) put(rgba, index, 255, 246, 222, 255)
        else if (edge < 0) put(rgba, index, 255, 150 + 90 * (edge / -0.03), 40, 255)
        else if (edge < 0.035) put(rgba, index, 52, 22, 8, Math.round(255 * (1 - edge / 0.035)))
      }
    }
  },
})

// Pieces turned on a lathe, from their outlines. A repeated point keeps an edge sharp.

/** A ribbon microphone of the thirties: a rounded capsule. */
const capsule = Space.lathe({
  profile: [
    [0, 0],
    [0.3, 0.02],
    [0.4, 0.12],
    [0.44, 0.4],
    [0.44, 0.8],
    [0.4, 1.08],
    [0.3, 1.18],
    [0, 1.2],
  ],
})
const stand = Space.lathe({
  profile: [
    [0, 0],
    [0.7, 0],
    [0.7, 0.06],
    [0.7, 0.06],
    [0.5, 0.12],
    [0.08, 0.18],
    [0.06, 3],
    [0, 3],
  ],
})
const vase = (segments: number) =>
  Space.lathe({
    segments,
    profile: [
      [0, 0],
      [0.42, 0],
      [0.42, 0.04],
      [0.5, 0.3],
      [0.56, 0.7],
      [0.4, 1.1],
      [0.24, 1.36],
      [0.26, 1.5],
      [0.34, 1.6],
      [0, 1.6],
    ],
  })
/** A five-pointed star, made solid. */
const star = Space.extrude({
  depth: 0.28,
  shape: Array.from({ length: 10 }, (_, index) => {
    const angle = Math.PI / 2 + (index * Math.PI) / 5
    const radius = index % 2 === 0 ? 0.6 : 0.26
    return [radius * Math.cos(angle), radius * Math.sin(angle)] as const
  }),
})

const letter = (name: string) => Space.file(new URL(`./assets/logo/${name}.glb`, import.meta.url))

/** Every 3D thing in the film, in one set: each era places what it needs. */
export const Stage = Space.source("Stage", {
  meshes: {
    box: Space.box(),
    ball: Space.sphere({ radius: 0.5 }),
    ballLow: Space.sphere({ radius: 0.5, segments: 7, rings: 4 }),
    can: Space.cylinder({ radius: 0.5, height: 1 }),
    octagon: Space.cylinder({ radius: 0.5, height: 1, segments: 8 }),
    capsule,
    stand,
    vase: vase(40),
    vaseLow: vase(6),
    star,
    teapot: Space.file(new URL("../features/assets/teapot.obj", import.meta.url), { size: 2.2 }),
    c: letter("c"),
    o: letter("o"),
    r: letter("r"),
    t: letter("t"),
    e: letter("e"),
  },
})

/** A thing on the Stage: its mesh one of the Stage's. */
export type StageThing = Space.Thing<Space.MeshName<typeof Stage>>
