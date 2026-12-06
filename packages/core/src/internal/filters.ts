import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Pixels from "../pixels.ts"
import * as Scene from "../scene.ts"
import { hash } from "./hash.ts"

// corte's own filters of a layer's pixels. Each is a `Pixels.filter`, as a film's own is: a pure
// function of the pixels, their place on the layer's grid and its params, so a frame draws the same
// every time, on every rasterizer and on any thread. Every render knows them by name, and a layer
// names one with `Scene.Filter.Dither({ ... })` and the others.

// Animation lands on the edges of these ranges, as on a scene's: decoding clamps the params.
const clampTo = (minimum: number, maximum: number) =>
  SchemaTransformation.transform({
    decode: (value: number) => Math.min(maximum, Math.max(minimum, value)),
    encode: (value: number) => value,
  })
const between = (minimum: number, maximum: number) =>
  Schema.Finite.pipe(
    Schema.decodeTo(Schema.Finite.check(Schema.isBetween({ minimum, maximum })), clampTo(minimum, maximum)),
  )

/** The names a layer's `filters` give corte's own. */
export const names = {
  Dither: "corte/Dither",
  Grain: "corte/Grain",
  Posterize: "corte/Posterize",
  GradientMap: "corte/GradientMap",
} as const

const Colors = Schema.Array(Scene.Color).check(Schema.isMinLength(2))

export const DitherParams = Schema.Struct({
  /** Two colors or more, darkest to lightest: an array, so a palette worked out in code needs no tuple. */
  palette: Colors,
  /**
   * What the shades in between become: an ordered grid of thresholds 2, 4 or 8 of the layer's pixels
   * across, which holds still from frame to frame (`bayer4` by default), or `none`, the nearest color.
   */
  pattern: Schema.optional(Schema.Literals(["none", "bayer2", "bayer4", "bayer8"])),
  /** Pushes every pixel toward the palette's first color (-1) or its last (1): animated, it fades through the pattern. */
  bias: Schema.optional(between(-1, 1)),
})

export const GrainParams = Schema.Struct({
  /** How strong, from 0 to 1. */
  amount: between(0, 1),
  /** The noise, the same for the same seed: give it the frame number for grain that moves. */
  seed: Schema.optional(Schema.Int),
})

export const PosterizeParams = Schema.Struct({
  /** How many even steps each of red, green and blue keeps, from 2 to 256. */
  levels: Schema.Int.pipe(
    Schema.decodeTo(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 256 })), clampTo(2, 256)),
  ),
})

export const GradientMapParams = Schema.Struct({
  /** Two colors or more, for the darkest pixels to the lightest, evenly spaced. */
  colors: Colors,
})

const wrap = (value: number, size: number) => ((value % size) + size) % size

// Bayer matrices: each level puts the thresholds of the one before in the four corners, so every
// neighborhood of pixels spans the whole range. Thresholds are centered in (0, 1).
const bayer = (size: number): Float64Array => {
  let matrix: ReadonlyArray<ReadonlyArray<number>> = [[0]]
  while (matrix.length < size) {
    const half = matrix.length
    matrix = Array.from({ length: half * 2 }, (_, y) =>
      Array.from({ length: half * 2 }, (_, x) => {
        const base = 4 * (matrix[y % half]?.[x % half] ?? 0)
        return base + (y < half ? (x < half ? 0 : 2) : x < half ? 3 : 1)
      }),
    )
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

// Rec. 709 luma of the stored values: how light a pixel looks, from 0 to 1.
const lightAt = (rgba: Uint8Array, at: number) =>
  ((rgba[at] ?? 0) * 0.2126 + (rgba[at + 1] ?? 0) * 0.7152 + (rgba[at + 2] ?? 0) * 0.0722) / 255

// The grid cells of a canvas's top-left pixel, counted from the layer's origin: patterns hold
// still as the view moves. A layer whose pixels land on the frame's starts its grid at the frame
// pixel its origin falls in, less than one of them before it: its patterns move with it in whole
// pixels.
const cornerOf = ({ box }: Pixels.Placed) => ({ column: Math.round(-box.left), row: Math.round(-box.top) })

const dither: Pixels.FilterDraw<typeof DitherParams.Type> = (canvas, { palette, pattern = "bayer4", bias = 0 }) => {
  const { rgba, width, height } = canvas
  const { column, row } = cornerOf(canvas)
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
      const shade = Math.min(1, Math.max(0, lightAt(rgba, at) + bias))
      const [r, g, b] = ramp[Math.min(steps, Math.floor(shade * steps + threshold))] ?? ramp[steps] ?? [0, 0, 0]
      rgba[at] = r
      rgba[at + 1] = g
      rgba[at + 2] = b
      rgba[at + 3] = alpha / 255 > threshold ? 255 : 0
    }
  }
}

// Each grid cell's noise is a hash of the cell and the seed: the same wherever the cell is drawn.
const grain: Pixels.FilterDraw<typeof GrainParams.Type> = (canvas, { amount, seed = 0 }) => {
  const { rgba, width, height } = canvas
  const { column, row } = cornerOf(canvas)
  const strength = amount * 255 * 2
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4
      if ((rgba[at + 3] ?? 0) === 0) continue
      const noise = (hash(seed, [column + x, row + y]) / 0xff_ff_ff_ff - 0.5) * strength
      for (let channel = at; channel < at + 3; channel++) {
        rgba[channel] = Math.min(255, Math.max(0, Math.round((rgba[channel] ?? 0) + noise)))
      }
    }
  }
}

const posterize: Pixels.FilterDraw<typeof PosterizeParams.Type> = ({ rgba }, { levels }) => {
  const steps = levels - 1
  // Each stored value's step, worked out once.
  const stepped = Uint8Array.from({ length: 256 }, (_, value) =>
    Math.round((Math.round((value / 255) * steps) / steps) * 255),
  )
  for (let at = 0; at < rgba.length; at += 4) {
    if ((rgba[at + 3] ?? 0) === 0) continue
    for (let channel = at; channel < at + 3; channel++) rgba[channel] = stepped[rgba[channel] ?? 0] ?? 0
  }
}

const gradientMap: Pixels.FilterDraw<typeof GradientMapParams.Type> = ({ rgba }, { colors }) => {
  const ramp = colors.map(channels)
  const steps = ramp.length - 1
  for (let at = 0; at < rgba.length; at += 4) {
    if ((rgba[at + 3] ?? 0) === 0) continue
    const along = lightAt(rgba, at) * steps
    const step = Math.min(steps - 1, Math.floor(along))
    const share = along - step
    const [r0, g0, b0] = ramp[step] ?? [0, 0, 0]
    const [r1, g1, b1] = ramp[step + 1] ?? [r0, g0, b0]
    rgba[at] = Math.round(r0 + (r1 - r0) * share)
    rgba[at + 1] = Math.round(g0 + (g1 - g0) * share)
    rgba[at + 2] = Math.round(b0 + (b1 - b0) * share)
  }
}

/** corte's own filters, which every render knows without their being declared. */
export const builtIn: ReadonlyArray<Pixels.Filter<never>> = [
  Pixels.filter(names.Dither, { params: DitherParams, draw: dither }),
  Pixels.filter(names.Grain, { params: GrainParams, draw: grain }),
  Pixels.filter(names.Posterize, { params: PosterizeParams, draw: posterize }),
  Pixels.filter(names.GradientMap, { params: GradientMapParams, draw: gradientMap }),
]
