// The points between samples, four to a sample, as BS.1770 finds a true peak: each point between two
// samples is a sinc of the 32 around it under a Kaiser window, the sound a converter would play there.

export const taps = 32
const bessel = (x: number) => {
  let [sum, term] = [1, 1]
  for (let k = 1; k < 30; k++) {
    term *= (x / (2 * k)) ** 2
    sum += term
  }
  return sum
}

/**
 * The weights of the points a quarter, a half and three quarters of the way to the next sample, each
 * on the 32 samples from 15 before to 16 after, summing to one.
 */
export const phases: ReadonlyArray<Float64Array> = [0.25, 0.5, 0.75].map((phase) => {
  const weights = Float64Array.from({ length: taps }, (_, tap) => {
    const t = tap - taps / 2 + 1 - phase
    const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)
    const x = t / (taps / 2)
    return (sinc * bessel(8 * Math.sqrt(Math.max(0, 1 - x * x)))) / bessel(8)
  })
  const sum = weights.reduce((total, weight) => total + weight, 0)
  return weights.map((weight) => weight / sum)
})

/** How many samples before a point its weights start. */
export const before = taps / 2 - 1

/** The point `phase` (0 to 2) of the way past `index`, worked out in full. */
export const point = (channel: Float32Array, index: number, phase: number): number => {
  const weights = phases[phase] ?? phases[0]
  if (weights === undefined) return 0
  let sum = 0
  for (let tap = 0; tap < taps; tap++) sum += (weights[tap] ?? 0) * (channel[index + tap - before] ?? 0)
  return sum
}

// The window and the sinc are even, so the half-way point's weights read the same from either end and
// the three-quarter point's are the quarter point's backwards. Folding each tap with its mirror, the
// quarter and three-quarter points come from their sum and difference, and all three points past a
// sample take sixteen steps over pairs of samples instead of 96 products.
const half = taps / 2
const [quarter = new Float64Array(taps), middle = new Float64Array(taps), threeQuarters = new Float64Array(taps)] =
  phases
const mirrored = (weights: (tap: number) => number) => Float64Array.from({ length: half }, (_, tap) => weights(tap))
const outer = mirrored((tap) => (quarter[tap] ?? 0) + (threeQuarters[tap] ?? 0))
const inner = mirrored((tap) => (quarter[tap] ?? 0) - (threeQuarters[tap] ?? 0))
const centre = mirrored((tap) => middle[tap] ?? 0)

// The eight samples nearest a point carry nearly all of it: the rest can only add as much as their
// weights' size times the loudest sample among them, which is how the loudest points are found
// without working out every one.
const near = half - 4
const far = phases.map((weights) =>
  weights.reduce((sum, weight, tap) => (tap >= near && tap < taps - near ? sum : sum + Math.abs(weight)), 0),
)
const [outer0 = 0, outer1 = 0, outer2 = 0, outer3 = 0] = outer.subarray(near)
const [inner0 = 0, inner1 = 0, inner2 = 0, inner3 = 0] = inner.subarray(near)
const [centre0 = 0, centre1 = 0, centre2 = 0, centre3 = 0] = centre.subarray(near)
const [farQuarter = 1, farMiddle = 1, farThreeQuarters = 1] = far

/** The largest absolute level and its position in quarter samples. Only points
 * above the largest raw sample can change the result. Keep the first tie. */
export const peakOf = (channels: ReadonlyArray<Float32Array>) => {
  let level = 0
  let at = 0
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const value = Math.abs(channel[i] ?? 0)
      if (value > level || (value === level && i * 4 < at)) {
        level = value
        at = i * 4
      }
    }
  }
  const floor = level
  // Bound the padded scratch space even for a whole film. Include the
  // neighbouring taps at each boundary, visiting each interval just once.
  if (level > 0) {
    const block = 16_384
    for (const channel of channels) {
      for (let start = 0; start < channel.length; start += block) {
        const from = Math.max(0, start - before)
        const end = start + block
        louder(channel.subarray(from, end + taps - before - 1), floor, (position, value) => {
          const quarter = 4 * from + position
          if (quarter < start * 4 || quarter >= end * 4) return
          if (value > level || (value === level && quarter < at)) {
            level = value
            at = quarter
          }
        })
      }
    }
  }
  return { level, at }
}

/** Largest sum of absolute weights across all interpolation phases. */
export const peakBound = Math.max(
  ...phases.map((weights) => weights.reduce((sum, weight) => sum + Math.abs(weight), 0)),
)

// The loudest sample of each run of sixteen, the run before and after it included: every point past
// a sample of the run reads only samples in those three runs.
const run = 16
const loudestAround = (channel: Float32Array): Float32Array => {
  const runs = new Float32Array(Math.ceil(channel.length / run))
  for (let index = 0; index < channel.length; index++) {
    const level = Math.abs(channel[index] ?? 0)
    const at = (index / run) | 0
    if (level > (runs[at] ?? 0)) runs[at] = level
  }
  const around = new Float32Array(runs.length)
  for (let at = 0; at < runs.length; at++) {
    around[at] = Math.max(runs[at] ?? 0, runs[at - 1] ?? 0, runs[at + 1] ?? 0)
  }
  return around
}

/**
 * Each point of `channel`, four to a sample, louder than `above`, with its level: `visit(at, level)`
 * where `at` counts quarters of a sample. In order. Points that can't reach `above` aren't worked out.
 * With `floor`, a sample and the points past it must also be louder than `floor` at that sample, so a
 * caller that only needs points over a level of its own, sample by sample, pays for no others.
 */
export const louder = (
  channel: Float32Array,
  above: number,
  visit: (at: number, level: number) => void,
  floor?: Float32Array,
): void => {
  const length = channel.length
  const around = loudestAround(channel)
  // The channel with silence on both sides, so every tap reads a sample and no sum needs a bound.
  const padded = new Float32Array(length + taps)
  padded.set(channel, before)
  for (let first = 0; first < length; first += run) {
    const loudest = around[first / run] ?? 0
    if (loudest * peakBound <= above) continue
    const last = Math.min(length, first + run)
    for (let index = first; index < last; index++) {
      const limit = floor === undefined ? above : Math.max(above, floor[index] ?? 0)
      if (loudest * peakBound <= limit) continue
      const sample = Math.abs(padded[index + before] ?? 0)
      if (sample > limit) visit(index * 4, sample)
      // The four pairs nearest the points, each folded into its sum and its difference, written out
      // since nearly every sample of a loud stretch gets this far. `sum` is of the quarter and
      // three-quarter points, `difference` between them.
      const from = index + near
      const to = index + taps - 1 - near
      // (Plain declarations: a destructured array literal here costs twice the time.)
      const early0 = padded[from] ?? 0
      const late0 = padded[to] ?? 0
      const early1 = padded[from + 1] ?? 0
      const late1 = padded[to - 1] ?? 0
      const early2 = padded[from + 2] ?? 0
      const late2 = padded[to - 2] ?? 0
      const early3 = padded[from + 3] ?? 0
      const late3 = padded[to - 3] ?? 0
      const both0 = early0 + late0
      const both1 = early1 + late1
      const both2 = early2 + late2
      const both3 = early3 + late3
      let sum = outer0 * both0 + outer1 * both1 + outer2 * both2 + outer3 * both3
      let centred = centre0 * both0 + centre1 * both1 + centre2 * both2 + centre3 * both3
      let difference =
        inner0 * (early0 - late0) + inner1 * (early1 - late1) + inner2 * (early2 - late2) + inner3 * (early3 - late3)
      if (
        Math.abs(sum + difference) / 2 + farQuarter * loudest <= limit &&
        Math.abs(centred) + farMiddle * loudest <= limit &&
        Math.abs(sum - difference) / 2 + farThreeQuarters * loudest <= limit
      ) {
        continue
      }
      // Once any of the three may pass the rest is summed for all three: where the sound is over the
      // whole time every point is needed, and a pass that serves three costs about what one would.
      const end = index + taps - 1
      for (let tap = 0; tap < near; tap++) {
        const early = padded[index + tap] ?? 0
        const late = padded[end - tap] ?? 0
        sum += (outer[tap] ?? 0) * (early + late)
        difference += (inner[tap] ?? 0) * (early - late)
        centred += (centre[tap] ?? 0) * (early + late)
      }
      const one = Math.abs(sum + difference) / 2
      const two = Math.abs(centred)
      const three = Math.abs(sum - difference) / 2
      if (one > limit) visit(index * 4 + 1, one)
      if (two > limit) visit(index * 4 + 2, two)
      if (three > limit) visit(index * 4 + 3, three)
    }
  }
}
