// A 32-bit hash of a seed and some numbers, for randomness that is a function: frames draw in any
// order and at once, so "the next random number" has no meaning, but "the number for star 7" does.
// MurmurHash3's mixing, one 32-bit word at a time.

const mixed = (state: number, word: number) => {
  let k = Math.imul(word, 0xcc_9e_2d_51)
  k = (k << 15) | (k >>> 17)
  k = Math.imul(k, 0x1b_87_35_93)
  const h = state ^ k
  return (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6_54_6b_64) | 0
}

const bits = new Float64Array(1)
const halves = new Uint32Array(bits.buffer)

// A whole number in the 32-bit range is one word; any other number is the two words of its bits.
const isInt32 = (value: number) => Number.isInteger(value) && Math.abs(value) < 2 ** 31

/** The same 32 bits for the same seed and numbers, far apart for neighbors. */
export const hash = (seed: number, numbers: ReadonlyArray<number>): number => {
  let state: number
  let words: number
  if (isInt32(seed)) {
    state = mixed(0, seed | 0)
    words = 1
  } else {
    bits[0] = seed
    state = mixed(mixed(0, halves[0] ?? 0), halves[1] ?? 0)
    words = 2
  }
  for (let index = 0; index < numbers.length; index++) {
    const value = numbers[index] ?? 0
    if (isInt32(value)) {
      state = mixed(state, value | 0)
      words += 1
    } else {
      bits[0] = value
      state = mixed(mixed(state, halves[0] ?? 0), halves[1] ?? 0)
      words += 2
    }
  }
  let h = state ^ words
  h ^= h >>> 16
  h = Math.imul(h, 0x85_eb_ca_6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2_b2_ae_35)
  h ^= h >>> 16
  return h >>> 0
}
