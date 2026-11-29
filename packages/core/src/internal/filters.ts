import type * as Scene from "../scene.ts"

// Filters on a layer's pixels: pure functions of the pixels, their place on the layer's grid and
// the filter's settings, so a frame draws the same every time and on every rasterizer.

/** A layer's straight RGBA, changed in place, and where its top-left pixel is on the layer's grid. */
export interface Pixels {
  readonly rgba: Uint8Array
  readonly width: number
  readonly height: number
  /** The grid cell of the top-left pixel, counted from the layer's origin, so patterns hold still as the view moves. */
  readonly column: number
  readonly row: number
}

const wrap = (value: number, size: number) => ((value % size) + size) % size

// Bayer matrices: each level puts the thresholds of the one before in the four corners, so every
// neighborhood of pixels spans the whole range. Thresholds are centered in (0, 1).
const bayer = (size: number): Float64Array => {
  let matrix: ReadonlyArray<ReadonlyArray<number>> = [[0]]
  while (matrix.length < size) {
    const half = matrix.length
    matrix = Array.from({ length: half * 2 }, (_, y) => Array.from({ length: half * 2 }, (_, x) => {
      const base = 4 * (matrix[y % half]?.[x % half] ?? 0)
      return base + (y < half ? (x < half ? 0 : 2) : (x < half ? 3 : 1))
    }))
  }
  return Float64Array.from(matrix.flat(), (value) => (value + 0.5) / (size * size))
}

const patterns = {
  none: { size: 1, thresholds: Float64Array.of(0.5) },
  bayer2: { size: 2, thresholds: bayer(2) },
  bayer4: { size: 4, thresholds: bayer(4) },
  bayer8: { size: 8, thresholds: bayer(8) },
} as const

const channels = (color: string): readonly [number, number, number] => [
  Number.parseInt(color.slice(1, 3), 16),
  Number.parseInt(color.slice(3, 5), 16),
  Number.parseInt(color.slice(5, 7), 16),
]

const dither = ({ rgba, width, height, column, row }: Pixels, { palette, pattern = "bayer4", bias = 0 }: Scene.Dither) => {
  const ramp = palette.map(channels)
  const steps = ramp.length - 1
  const { size, thresholds } = patterns[pattern]
  for (let y = 0; y < height; y++) {
    const across = wrap(row + y, size) * size
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4
      const alpha = rgba[at + 3] ?? 0
      if (alpha === 0) continue
      const threshold = thresholds[across + wrap(column + x, size)] ?? 0.5
      // Rec. 709 luma of the stored values: how light the pixel looks, from 0 to 1.
      const light = ((rgba[at] ?? 0) * 0.2126 + (rgba[at + 1] ?? 0) * 0.7152 + (rgba[at + 2] ?? 0) * 0.0722) / 255
      const shade = Math.min(1, Math.max(0, light + bias))
      const [r, g, b] = ramp[Math.min(steps, Math.floor(shade * steps + threshold))] ?? ramp[steps] ?? [0, 0, 0]
      rgba[at] = r
      rgba[at + 1] = g
      rgba[at + 2] = b
      rgba[at + 3] = alpha / 255 > threshold ? 255 : 0
    }
  }
}

// A 32-bit hash of a grid cell and a seed, for noise that is the same wherever it's drawn.
const hash = (x: number, y: number, seed: number) => {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b9)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

const grain = ({ rgba, width, height, column, row }: Pixels, { amount, seed = 0 }: Scene.Grain) => {
  const strength = amount * 255 * 2
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4
      if ((rgba[at + 3] ?? 0) === 0) continue
      const noise = (hash(column + x, row + y, seed) / 0xffffffff - 0.5) * strength
      for (let channel = at; channel < at + 3; channel++) {
        rgba[channel] = Math.min(255, Math.max(0, Math.round((rgba[channel] ?? 0) + noise)))
      }
    }
  }
}

/** Runs a layer's filters over its pixels, in order. */
export const apply = (pixels: Pixels, filters: ReadonlyArray<Scene.Filter>): void => {
  for (const filter of filters) {
    switch (filter.kind) {
      case "dither":
        dither(pixels, filter)
        break
      case "grain":
        grain(pixels, filter)
        break
      default: {
        const _exhaustive: never = filter
        return _exhaustive
      }
    }
  }
}
