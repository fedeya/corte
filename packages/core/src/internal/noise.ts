import { hash } from "./hash.ts"

// Smooth noise over a plane, for the filters that draw with it: gradient noise, as Ken Perlin's
// improved noise has it, summed over octaves. A pure function of where it's read, the seed and
// the detail, so a frame draws the same on every thread.

/** How many octaves the noise sums, at most: past six, a finer one is under a pixel at any size worth drawing. */
export const finest = 6

// The lattice repeats every `period` waves: 4096, past the frame at any size the filters are used at.
const period = 4096

// A permutation of the lattice for each seed, twice over so a corner's neighbors need no wrap. A film
// that boils its lines changes the seed several times a second: only the latest few are kept.
const tables = new Map<number, Uint16Array>()
const kept = 64

const tableOf = (seed: number): Uint16Array => {
  const found = tables.get(seed)
  if (found !== undefined) return found
  const order = Uint16Array.from({ length: period }, (_, index) => index)
  for (let index = period - 1; index > 0; index--) {
    const other = hash(seed, [index]) % (index + 1)
    const swapped = order[index] ?? 0
    order[index] = order[other] ?? 0
    order[other] = swapped
  }
  const table = new Uint16Array(2 * period)
  table.set(order)
  table.set(order, period)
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

const single = (table: Uint16Array, x: number, y: number) => {
  const column = Math.floor(x)
  const row = Math.floor(y)
  const fx = x - column
  const fy = y - row
  const i = column & (period - 1)
  const j = row & (period - 1)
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

const octavesOf = (detail: number) => Math.max(1, Math.min(finest, Math.round(detail)))

/** The noise summed over its octaves, each half as strong and twice as fine, as it comes. */
const summed = (seed: number, octaves: number) => {
  const table = tableOf(seed)
  let total = 0
  for (let octave = 0, strength = 1; octave < octaves; octave++, strength /= 2) total += strength
  return (x: number, y: number) => {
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
  }
}

// How the noise of each detail is spread: its values read at points over many waves, sorted. The
// share of the plane under a value is where it sorts among them, the same for any seed.
const samples = 16_384
const spreads = new Map<number, { readonly sorted: Float64Array; readonly peak: number }>()

const spreadOf = (octaves: number) => {
  const found = spreads.get(octaves)
  if (found !== undefined) return found
  const at = summed(0, octaves)
  const sorted = Float64Array.from({ length: samples }, (_, index) =>
    at((hash(1, [index]) / 2 ** 32) * period, (hash(2, [index]) / 2 ** 32) * period),
  )
  sorted.sort()
  // What all but the rarest quarter percent at either end stay within: more detail sums more
  // octaves that cancel out, so its raw values reach less far.
  const peak = Math.max(
    Math.abs(sorted[Math.floor(0.0025 * samples)] ?? 1),
    Math.abs(sorted[Math.ceil(0.9975 * samples) - 1] ?? 1),
  )
  const spread = { sorted, peak }
  spreads.set(octaves, spread)
  return spread
}

/** Noise over the plane, read with `at`. */
export interface Field {
  readonly at: (x: number, y: number) => number
}

/**
 * The noise of `seed` at (x, y), in waves one unit across, with `detail` octaves: each half as
 * strong and twice as fine as the one before. It's centered on 0 and reaches -1 and 1, past which
 * the rarest of it is held, at every detail.
 */
export const field = (seed: number, detail: number): Field => {
  const octaves = octavesOf(detail)
  const at = summed(seed, octaves)
  const { peak } = spreadOf(octaves)
  return { at: (x, y) => Math.max(-1, Math.min(1, at(x, y) / peak)) }
}

/**
 * The value of `field`'s noise with `detail` octaves that `share` of the plane falls under, from 0,
 * the lowest it reaches, to 1, the highest.
 */
export const below = (detail: number, share: number): number => {
  const { sorted, peak } = spreadOf(octavesOf(detail))
  const value = sorted[Math.round(Math.min(1, Math.max(0, share)) * (samples - 1))] ?? 0
  return Math.max(-1, Math.min(1, value / peak))
}
