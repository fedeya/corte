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

/** The hash's state with a number mixed in, and how many words that number took. */
interface Absorbed {
  readonly state: number
  readonly words: number
}

// A whole number in the 32-bit range is one word; any other number is the two words of its bits.
const absorb = (state: number, value: number): Absorbed => {
  if (Number.isInteger(value) && Math.abs(value) < 2 ** 31) return { state: mixed(state, value | 0), words: 1 }
  bits[0] = value
  return { state: mixed(mixed(state, halves[0] ?? 0), halves[1] ?? 0), words: 2 }
}

/** The same 32 bits for the same seed and numbers, far apart for neighbors. */
export const hash = (seed: number, numbers: ReadonlyArray<number>): number => {
  let { state, words } = absorb(0, seed)
  for (const value of numbers) {
    const next = absorb(state, value)
    state = next.state
    words += next.words
  }
  let h = state ^ words
  h ^= h >>> 16
  h = Math.imul(h, 0x85_eb_ca_6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2_b2_ae_35)
  h ^= h >>> 16
  return h >>> 0
}
