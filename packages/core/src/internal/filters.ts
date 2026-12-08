import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Pixels from "../pixels.ts"
import * as Scene from "../scene.ts"
import { hash } from "./hash.ts"
import * as Noise from "./noise.ts"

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
const atLeast = (minimum: number) =>
  Schema.Finite.pipe(
    Schema.decodeTo(
      Schema.Finite.check(Schema.isGreaterThanOrEqualTo(minimum)),
      clampTo(minimum, Number.POSITIVE_INFINITY),
    ),
  )

/** The names a layer's `filters` give corte's own. */
export const names = {
  Dither: "corte/Dither",
  Grain: "corte/Grain",
  Posterize: "corte/Posterize",
  GradientMap: "corte/GradientMap",
  Displace: "corte/Displace",
  Holes: "corte/Holes",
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
  /** The noise, the same for the same seed, any number: give it the frame for grain that moves. */
  seed: Schema.optional(Schema.Finite),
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

// The noise both filters read: its waves `size` of the layer's units across, its `detail` octaves.
const NoiseFields = {
  /** How far across its waves are, in the layer's units: the noise grows and shrinks with the layer. */
  size: atLeast(0.01),
  /** How many finer layers of waves it has, from 1, smooth, to 6, ragged, to the nearest whole one; 2 by default. */
  detail: Schema.optional(between(1, Noise.finest)),
  /** The noise, the same for the same seed, any number: a new one is another noise, so changing it makes the pattern jump. */
  seed: Schema.optional(Schema.Finite),
  /** Moves the noise across the layer, in its units: animated, its waves flow, as heat rises or water runs. */
  offset: Schema.optional(Scene.Translation),
}

export const DisplaceParams = Schema.Struct({
  /** How far a pixel moves at most, in the layer's units: most move a fraction of it. */
  amount: atLeast(0),
  ...NoiseFields,
})

export const HolesParams = Schema.Struct({
  /** What share of the layer the holes clear, from 0, none, to 1, all of it. */
  amount: between(0, 1),
  /**
   * How gradually a hole's edge fades, from 0, hard, to 1, as soft as the amount allows: near 0
   * and 1 the edges sharpen, so the share cleared stays the amount. 0.2 by default.
   */
  softness: Schema.optional(between(0, 1)),
  ...NoiseFields,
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

// The noise both read is laid on the layer's box, in its units, so it moves, turns and scales with
// the layer, `offset` units along: a pixel's middle is at `x * step - left` in the noise, and
// likewise down.
const noiseGrid = (
  { box, scale }: Pixels.Placed,
  { size, offset }: { readonly size: number; readonly offset?: Scene.Translation | undefined },
) => {
  const step = 1 / (size * scale)
  return {
    step,
    left: (box.left - 0.5) * step + (offset?.x ?? 0) / size,
    top: (box.top - 0.5) * step + (offset?.y ?? 0) / size,
  }
}

// Squares of the layer's pixels, to skip those no displaced pixel can come from.
const tile = 16

/** Which tiles hold some of the layer, or one within `reach` pixels of them. */
const tilesNear = (rgba: Uint8Array, width: number, height: number, reach: number) => {
  const across = Math.ceil(width / tile)
  const down = Math.ceil(height / tile)
  const held = new Uint8Array(across * down)
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / tile) * across
    for (let x = 0; x < width; x++) {
      if ((rgba[(y * width + x) * 4 + 3] ?? 0) > 0) held[row + Math.floor(x / tile)] = 1
    }
  }
  const by = Math.ceil(reach / tile)
  const wide = new Uint8Array(across * down)
  for (let ty = 0; ty < down; ty++) {
    for (let tx = 0; tx < across; tx++) {
      if (held[ty * across + tx] !== 1) continue
      wide.fill(1, ty * across + Math.max(0, tx - by), ty * across + Math.min(across - 1, tx + by) + 1)
    }
  }
  const near = new Uint8Array(across * down)
  for (let tx = 0; tx < across; tx++) {
    for (let ty = 0; ty < down; ty++) {
      if (wide[ty * across + tx] !== 1) continue
      for (let other = Math.max(0, ty - by); other <= Math.min(down - 1, ty + by); other++) {
        near[other * across + tx] = 1
      }
    }
  }
  return { across, down, near }
}

// Each pixel takes the layer's from where the noise says it came, between pixels smoothly: the four
// around it weighed by how close they are and how opaque, so a clear pixel's color doesn't bleed.
const displace: Pixels.FilterDraw<typeof DisplaceParams.Type> = (canvas, params, layer) => {
  const { rgba, width, height, scale } = canvas
  const reach = params.amount * scale
  if (reach <= 0) return
  const { at } = Noise.field(params.seed ?? 0, params.detail ?? 2)
  const { step, left, top } = noiseGrid(canvas, params)
  const from = layer.rgba
  // What the four pixels around a point add up to: red, green and blue weighed by opacity, and opacity.
  const sum = new Float64Array(4)
  const take = (x: number, y: number, weight: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height || weight === 0) return
    const index = (y * width + x) * 4
    const opaque = ((from[index + 3] ?? 0) / 255) * weight
    sum[0] = (sum[0] ?? 0) + (from[index] ?? 0) * opaque
    sum[1] = (sum[1] ?? 0) + (from[index + 1] ?? 0) * opaque
    sum[2] = (sum[2] ?? 0) + (from[index + 2] ?? 0) * opaque
    sum[3] = (sum[3] ?? 0) + opaque
  }
  const { across, down, near } = tilesNear(from, width, height, reach)
  for (let ty = 0; ty < down; ty++) {
    for (let tx = 0; tx < across; tx++) {
      // Nothing comes into a tile far from the layer: it stays clear, as it was.
      if (near[ty * across + tx] !== 1) continue
      for (let y = ty * tile; y < Math.min(height, (ty + 1) * tile); y++) {
        const v = y * step - top
        for (let x = tx * tile; x < Math.min(width, (tx + 1) * tile); x++) {
          const u = x * step - left
          // Two readings far apart in the noise, each from -1 to 1: one moves the pixel across,
          // the other down.
          const sx = x - at(u, v) * reach
          const sy = y - at(u + 57.1, v + 23.9) * reach
          const column = Math.floor(sx)
          const row = Math.floor(sy)
          const fx = sx - column
          const fy = sy - row
          sum.fill(0)
          take(column, row, (1 - fx) * (1 - fy))
          take(column + 1, row, fx * (1 - fy))
          take(column, row + 1, (1 - fx) * fy)
          take(column + 1, row + 1, fx * fy)
          const index = (y * width + x) * 4
          const alpha = sum[3] ?? 0
          if (alpha <= 0) {
            rgba.fill(0, index, index + 4)
            continue
          }
          rgba[index] = Math.round((sum[0] ?? 0) / alpha)
          rgba[index + 1] = Math.round((sum[1] ?? 0) / alpha)
          rgba[index + 2] = Math.round((sum[2] ?? 0) / alpha)
          rgba[index + 3] = Math.round(alpha * 255)
        }
      }
    }
  }
}

// How many even steps of the noise's ranks a soft edge is drawn across.
const edgeSteps = 16

// Each pixel is ranked by the share of the noise under its value. Ranked under `amount`, less a
// soft edge, it clears; over it, plus the edge, it stays; across the edge, centered on `amount`,
// it fades evenly by rank, so the share cleared is the amount at any softness. The edge is as wide
// as the amount leaves room for on both sides.
const holes: Pixels.FilterDraw<typeof HolesParams.Type> = (canvas, params) => {
  const { rgba, width, height } = canvas
  const { amount, softness = 0.2 } = params
  if (amount <= 0) return
  if (amount >= 1) {
    for (let at = 3; at < rgba.length; at += 4) rgba[at] = 0
    return
  }
  const detail = params.detail ?? 2
  const half = softness * Math.min(amount, 1 - amount)
  // The values the edge's ranks fall at, from fully cleared to fully kept.
  const edge = Float64Array.from({ length: edgeSteps + 1 }, (_, index) =>
    Noise.below(detail, amount - half + (2 * half * index) / edgeSteps),
  )
  const cleared = edge[0] ?? 0
  const kept = edge[edgeSteps] ?? 0
  // How much of a pixel stays at a value inside the edge: its step, and how far into it.
  const keptAt = (value: number) => {
    let low = 0
    let high = edgeSteps
    while (high - low > 1) {
      const middle = (low + high) >> 1
      if ((edge[middle] ?? 0) <= value) low = middle
      else high = middle
    }
    const from = edge[low] ?? 0
    const to = edge[high] ?? 0
    return (low + (to > from ? (value - from) / (to - from) : 1)) / edgeSteps
  }
  const { at } = Noise.field(params.seed ?? 0, detail)
  const { step, left, top } = noiseGrid(canvas, params)
  for (let y = 0; y < height; y++) {
    const v = y * step - top
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4 + 3
      const alpha = rgba[index] ?? 0
      if (alpha === 0) continue
      const value = at(x * step - left, v)
      const share = value >= kept ? (value > cleared ? 1 : 0) : value <= cleared ? 0 : keptAt(value)
      rgba[index] = Math.round(alpha * share)
    }
  }
}

/** corte's own filters, which every render knows without their being declared. */
export const builtIn: ReadonlyArray<Pixels.Filter<never>> = [
  Pixels.filter(names.Dither, { params: DitherParams, draw: dither }),
  Pixels.filter(names.Grain, { params: GrainParams, draw: grain }),
  Pixels.filter(names.Posterize, { params: PosterizeParams, draw: posterize }),
  Pixels.filter(names.GradientMap, { params: GradientMapParams, draw: gradientMap }),
  Pixels.filter(names.Displace, { params: DisplaceParams, reach: ({ amount }) => amount, draw: displace }),
  Pixels.filter(names.Holes, { params: HolesParams, draw: holes }),
]
