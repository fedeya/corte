import { hash } from "./hash.ts"

// Smooth noise over a plane, for the filters that draw with it: gradient noise, as Ken Perlin's
// improved noise has it, summed over octaves. A pure function of where it's read, the seed and
// the detail, so a frame draws the same on every thread.

/** How many octaves the noise sums, at most: past six, a finer one is under a pixel at any size worth drawing. */
export const finest = 6

// A permutation of 0..255 for each seed, twice over so a lattice corner's neighbors need no wrap.
// A film that boils its lines changes the seed every frame or two: only the latest few are kept.
const tables = new Map<number, Uint8Array>()
const kept = 64

const tableOf = (seed: number): Uint8Array => {
  const found = tables.get(seed)
  if (found !== undefined) return found
  const order = Uint8Array.from({ length: 256 }, (_, index) => index)
  for (let index = 255; index > 0; index--) {
    const other = hash(seed, [index]) % (index + 1)
    const swapped = order[index] ?? 0
    order[index] = order[other] ?? 0
    order[other] = swapped
  }
  const table = new Uint8Array(512)
  table.set(order)
  table.set(order, 256)
  if (tables.size >= kept) tables.clear()
  tables.set(seed, table)
  return table
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)

// Eight gradients: the axes and the diagonals.
const gradient = (corner: number, x: number, y: number) => {
  switch (corner & 7) {
    case 0:
      return x + y
    case 1:
      return y - x
    case 2:
      return x - y
    case 3:
      return -x - y
    case 4:
      return x
    case 5:
      return -x
    case 6:
      return y
    default:
      return -y
  }
}

const single = (table: Uint8Array, x: number, y: number) => {
  const column = Math.floor(x)
  const row = Math.floor(y)
  const fx = x - column
  const fy = y - row
  const i = column & 255
  const j = row & 255
  const a = (table[i] ?? 0) + j
  const b = (table[i + 1] ?? 0) + j
  const u = fade(fx)
  const v = fade(fy)
  const top =
    gradient(table[a] ?? 0, fx, fy) + u * (gradient(table[b] ?? 0, fx - 1, fy) - gradient(table[a] ?? 0, fx, fy))
  const bottom =
    gradient(table[a + 1] ?? 0, fx, fy - 1) +
    u * (gradient(table[b + 1] ?? 0, fx - 1, fy - 1) - gradient(table[a + 1] ?? 0, fx, fy - 1))
  return top + v * (bottom - top)
}

/** Noise over the plane, read with `at`. */
export interface Field {
  readonly at: (x: number, y: number) => number
}

/**
 * The noise of `seed` at (x, y), in waves one unit across, with `detail` octaves: each one half as
 * strong and twice as fine as the one before. Mostly within (-1, 1), centered on 0.
 */
export const field = (seed: number, detail: number): Field => {
  const table = tableOf(seed)
  const octaves = Math.max(1, Math.min(finest, Math.round(detail)))
  let total = 0
  for (let octave = 0, strength = 1; octave < octaves; octave++, strength /= 2) total += strength
  return {
    at: (x, y) => {
      let sum = 0
      let strength = 1
      let scale = 1
      // Each octave is read a little aside of the one before, so their lattices don't line up.
      for (let octave = 0; octave < octaves; octave++) {
        sum += strength * single(table, x * scale + octave * 17.3, y * scale + octave * 31.7)
        strength /= 2
        scale *= 2
      }
      return sum / total
    },
  }
}

// What share of the plane the noise falls under: its values read at points spread over many waves,
// sorted, for each detail. The share under a value is where it sorts among them.
const samples = 4096
const sorted = new Map<number, Float64Array>()

const sortedOf = (detail: number): Float64Array => {
  const found = sorted.get(detail)
  if (found !== undefined) return found
  const { at } = field(0, detail)
  const values = Float64Array.from({ length: samples }, (_, index) =>
    at((hash(1, [index]) / 2 ** 32) * 256, (hash(2, [index]) / 2 ** 32) * 256),
  )
  values.sort()
  sorted.set(detail, values)
  return values
}

/**
 * The value of the noise with `detail` octaves that `share` of the plane falls under, from 0, the
 * lowest it was read at, to 1, the highest.
 */
export const below = (detail: number, share: number): number => {
  const values = sortedOf(Math.max(1, Math.min(finest, Math.round(detail))))
  return values[Math.round(Math.min(1, Math.max(0, share)) * (samples - 1))] ?? 0
}
