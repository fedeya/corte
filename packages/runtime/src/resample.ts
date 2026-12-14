export type Channels = ReadonlyArray<Float32Array>

// A clip brought from its own rate to the mix's, by bandlimited interpolation as Julius O. Smith's
// "Digital Audio Resampling Home Page" describes it: each output sample is the input's samples
// weighed by a sinc centred on the output's instant, cut off at the lower of the two Nyquists and
// shortened by a Kaiser window. The weights are worked out once per phase, the fraction of an input
// sample the output's instant falls at, and kept in a table.
//
// The window is designed with Kaiser's formulas (Oppenheim & Schafer, "Discrete-Time Signal
// Processing", §7.6). The band passes flat up to 0.9 of the lower Nyquist and stops from 1.1 of it,
// so anything mirrored or folded below 0.9 is at least 90 dB down; only what's between 0.9 and 1.1
// passes in part, and it lands above 0.9 of Nyquist, past 19.8 kHz for a 44.1 kHz clip. For 96 dB,
// a little over the 90 asked, β = 0.1102 (96 - 8.7) and the order is (96 - 7.95) / (2.285 × 0.2π)
// ≈ 61, so 32 zero crossings each side, 64 taps at the lower rate.

/** Zero crossings of the sinc on each side of an instant, counted at the lower of the two rates. */
const crossings = 32
const beta = 0.1102 * (96 - 8.7)

/** The modified Bessel function I₀, by its power series, for Kaiser's window. */
const bessel = (x: number): number => {
  let sum = 1
  let term = 1
  for (let k = 1; term > sum * 1e-17; k++) {
    term *= (x / (2 * k)) ** 2
    sum += term
  }
  return sum
}
const besselBeta = bessel(beta)

// Shared by the weight table and the interval mapping below. The SIMD padding
// at either end of a row is outside the window and contributes nothing.
const distance = (fraction: number, taps: number, tap: number) => fraction + taps / 2 - 1 - tap
const inWindow = (t: number, half: number) => Math.abs(t / half) < 1

/**
 * The weights of one phase: for an instant `fraction` of the way past an input sample, the weight of
 * each of the `taps` samples from `taps / 2 - 1` before it, summing to one so a constant stays one.
 */
const row = (fraction: number, taps: number, cutoff: number): Float64Array => {
  const half = crossings / cutoff
  const weights = Float64Array.from({ length: taps }, (_, tap) => {
    const t = distance(fraction, taps, tap)
    if (!inWindow(t, half)) return 0
    const u = t / half
    const x = cutoff * t
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
    return (cutoff * sinc * bessel(beta * Math.sqrt(1 - u * u))) / besselBeta
  })
  const sum = weights.reduce((total, weight) => total + weight, 0)
  return weights.map((weight) => weight / sum)
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

// Rows a sample, for a ratio with more phases than it's worth working out one by one, as 52 917 to
// 48 000 Hz's 16 000: weights between two rows are drawn on a line between them, as Smith's page
// does with its table, which errs by the square of the step, here some 110 dB down.
const finePhases = 2048
// A ratio of whole rates gets a row for each of its phases, as 44.1 to 48 kHz's 160, up to this many
// weights in all, 16 MB; past that, its weights are drawn between the fine rows for each sample.
const mostWeights = 2 ** 21

/** A row for each of `phases` fractions of a sample, one after another. */
const table = (phases: number, taps: number, cutoff: number): Float64Array => {
  const out = new Float64Array(phases * taps)
  for (let phase = 0; phase < phases; phase++) out.set(row(phase / phases, taps, cutoff), phase * taps)
  return out
}

/** The fine rows, the last a whole sample on, so there are two rows around any fraction. */
const fineTable = (taps: number, cutoff: number): Float64Array => {
  const out = new Float64Array((finePhases + 1) * taps)
  for (let phase = 0; phase <= finePhases; phase++) out.set(row(phase / finePhases, taps, cutoff), phase * taps)
  return out
}

/** A row for each of `phases` fractions of a sample, drawn between the fine rows around it. */
const drawnTable = (phases: number, taps: number, fine: Float64Array): Float64Array => {
  const out = new Float64Array(phases * taps)
  for (let phase = 0; phase < phases; phase++) {
    const position = (phase / phases) * finePhases
    const at = Math.floor(position)
    const between = position - at
    let sum = 0
    for (let tap = 0; tap < taps; tap++) {
      const low = fine[at * taps + tap] ?? 0
      const weight = low + between * ((fine[(at + 1) * taps + tap] ?? 0) - low)
      out[phase * taps + tap] = weight
      sum += weight
    }
    for (let tap = 0; tap < taps; tap++) out[phase * taps + tap] = (out[phase * taps + tap] ?? 0) / sum
  }
  return out
}

/**
 * `channels` at `from` Hz brought to `to` Hz: `round(length × to / from)` samples, sample `k` at the
 * instant `k / to`, so a clip starts when it did and stays in step.
 */
export const resample = (channels: Channels, from: number, to: number): Channels => {
  if (from === to) return channels.map((samples) => samples.slice())
  const size = (samples: Float32Array) => Math.round((samples.length * to) / from)
  const { taps, cutoff, phases, step } = designOf(from, to)
  if (phases <= finePhases) {
    const weights = table(phases, taps, cutoff)
    return channels.map((samples) =>
      exact(samples, weights, { taps, phases, step, upward: cutoff === 1 }, { start: 0, count: size(samples), at: 0 }),
    )
  }
  const fine = fineTable(taps, cutoff)
  if (phases * taps <= mostWeights) {
    const weights = drawnTable(phases, taps, fine)
    return channels.map((samples) =>
      exact(samples, weights, { taps, phases, step, upward: cutoff === 1 }, { start: 0, count: size(samples), at: 0 }),
    )
  }
  return channels.map((samples) => interpolated(samples, fine, taps, from / to, size(samples)))
}

/** The taps a side an output sample weighs, at most: what a part of the output reads past its ends. */
export const reachOf = (from: number, to: number): number => designOf(from, to).taps / 2

interface Interval {
  readonly start: number
  readonly end: number
}

/**
 * Outputs that read any sample of a half-open input interval. Only the fringes
 * need inspection. At equal rates there is no interpolation, and when sampling
 * up, exact phase zero copies just one sample even inside a neighbouring window.
 */
export const resampledSpans = (
  from: number,
  to: number,
  length: number,
  { start, end }: Interval,
): ReadonlyArray<Interval> => {
  if (end <= start) return []
  if (from === to) return [{ start, end }]
  const { taps, cutoff, phases, step } = designOf(from, to)
  const size = Math.round((length * to) / from)
  if (start === 0 && end === length) return size > 0 ? [{ start: 0, end: size }] : []
  const counted = tabulated(phases, taps)
  // Test the closest input tap against the same open Kaiser window as row().
  // With interpolated weights either adjacent row can reach it.
  const reads = (index: number, nearest: number) => {
    const phase = (index * step) % phases
    const instant = index * (from / to)
    const base = counted ? (index * step - phase) / phases : Math.floor(instant)
    if (counted && cutoff === 1 && phase === 0) return base === nearest
    const tap = nearest - base + taps / 2 - 1
    if (tap < 0 || tap >= taps) return false
    const fraction = counted ? phase / phases : instant - base
    const inside = (part: number) => inWindow(distance(part, taps, tap), crossings / cutoff)
    if (phases <= finePhases) return inside(fraction)
    const position = fraction * finePhases
    return inside(Math.floor(position) / finePhases) || inside(Math.ceil(position) / finePhases)
  }
  const spans: Array<Interval> = []
  let first = Math.max(0, Math.ceil(((start - taps / 2) * to) / from))
  const last = Math.min(size, Math.ceil(((end - 1 + taps / 2) * to) / from))
  const fringe = (low: number, high: number, nearest: number) => {
    for (let i = low; i < high; i++) {
      if (reads(i, nearest)) continue
      if (first < i) spans.push({ start: first, end: i })
      first = i + 1
    }
  }
  fringe(first, Math.min(last, Math.ceil((start * to) / from)), start)
  fringe(Math.max(first, Math.floor(((end - 1) * to) / from) + 1), last, end - 1)
  if (first < last) spans.push({ start: first, end: last })
  return spans
}

const tabulated = (phases: number, taps: number) => phases <= finePhases || phases * taps <= mostWeights

/** Whether `resamplePart` makes part of a ratio's output: one of whole rates, counted exactly. */
export const resamplesInParts = (from: number, to: number): boolean => {
  if (from === to) return true
  const { taps, phases } = designOf(from, to)
  return tabulated(phases, taps)
}

/**
 * Samples `start` to `start + count` of what `resample` makes of a whole input, from only part of it:
 * `channels`, the input's samples from its sample `at`, which must hold every one of them that
 * `reachOf` samples around those outputs reach, as far as the input goes. The same samples, bit for
 * bit, as each is weighed from the same row and the same inputs. `undefined` for a ratio whose
 * instants aren't counted exactly, whose part is made only from the whole.
 */
export const resamplePart = (
  channels: Channels,
  from: number,
  to: number,
  part: { readonly at: number; readonly start: number; readonly count: number },
): Channels | undefined => {
  if (from === to) {
    return channels.map((samples) => samples.slice(part.start - part.at, part.start - part.at + part.count))
  }
  const { taps, cutoff, phases, step } = designOf(from, to)
  const weights =
    phases <= finePhases
      ? table(phases, taps, cutoff)
      : phases * taps <= mostWeights
        ? drawnTable(phases, taps, fineTable(taps, cutoff))
        : undefined
  if (weights === undefined) return undefined
  return channels.map((samples) => exact(samples, weights, { taps, phases, step, upward: cutoff === 1 }, part))
}

/** How a ratio is resampled: its taps, cut off where, and, for whole rates, its phases and step. */
const designOf = (from: number, to: number) => {
  const cutoff = Math.min(1, to / from)
  // Taps a side, a multiple of four so the dot product runs eight at a time.
  const reach = 4 * Math.ceil(crossings / cutoff / 4)
  const divisor = Number.isInteger(from) && Number.isInteger(to) ? gcd(from, to) : 0
  return {
    taps: 2 * reach,
    cutoff,
    phases: divisor > 0 ? to / divisor : Number.POSITIVE_INFINITY,
    step: divisor > 0 ? from / divisor : Number.NaN,
  }
}

/** The samples with `taps / 2` zeros before and one more after, so a dot product never runs off them. */
const padded = (samples: Float32Array, taps: number): Float64Array => {
  const out = new Float64Array(samples.length + taps + 1)
  out.set(samples, taps / 2)
  return out
}

/**
 * A whole ratio: output sample `k` is at input sample `k × step / phases`, so its phase is `k × step`
 * modulo `phases`, counted exactly. On the way up, phase zero falls on an input sample, which it
 * keeps as it is. The dot product, where the time goes, runs eight sums at once so none waits on
 * another. Outputs `start` to `start + count`, from `samples`, the input's from its sample `at`:
 * output `k`'s phase and input sample are counted from `k`, so a part is the whole's, sample for
 * sample.
 */
const exact = (
  samples: Float32Array,
  weights: Float64Array,
  {
    taps,
    phases,
    step,
    upward,
  }: { readonly taps: number; readonly phases: number; readonly step: number; readonly upward: boolean },
  { at, start, count }: { readonly at: number; readonly start: number; readonly count: number },
): Float32Array => {
  const input = padded(samples, taps)
  const out = new Float32Array(count)
  const whole = Math.floor(step / phases)
  const rest = step % phases
  let phase = (start * step) % phases
  let base = (start * step - phase) / phases - at
  for (let index = 0; index < count; index++) {
    if (upward && phase === 0) out[index] = input[base + taps / 2] ?? 0
    else {
      const at = phase * taps
      const start = base + 1
      let a = 0
      let b = 0
      let c = 0
      let d = 0
      let e = 0
      let f = 0
      let g = 0
      let h = 0
      for (let tap = 0; tap < taps; tap += 8) {
        a += (weights[at + tap] ?? 0) * (input[start + tap] ?? 0)
        b += (weights[at + tap + 1] ?? 0) * (input[start + tap + 1] ?? 0)
        c += (weights[at + tap + 2] ?? 0) * (input[start + tap + 2] ?? 0)
        d += (weights[at + tap + 3] ?? 0) * (input[start + tap + 3] ?? 0)
        e += (weights[at + tap + 4] ?? 0) * (input[start + tap + 4] ?? 0)
        f += (weights[at + tap + 5] ?? 0) * (input[start + tap + 5] ?? 0)
        g += (weights[at + tap + 6] ?? 0) * (input[start + tap + 6] ?? 0)
        h += (weights[at + tap + 7] ?? 0) * (input[start + tap + 7] ?? 0)
      }
      out[index] = a + b + c + d + e + f + g + h
    }
    base += whole
    phase += rest
    if (phase >= phases) {
      phase -= phases
      base++
    }
  }
  return out
}

/** Any ratio: each output's instant worked out afresh, its weights between the two nearest rows. */
const interpolated = (
  samples: Float32Array,
  weights: Float64Array,
  taps: number,
  ratio: number,
  size: number,
): Float32Array => {
  const input = padded(samples, taps)
  const out = new Float32Array(size)
  for (let index = 0; index < size; index++) {
    const instant = index * ratio
    const base = Math.floor(instant)
    const position = (instant - base) * finePhases
    const phase = Math.min(finePhases - 1, Math.floor(position))
    const between = position - phase
    const at = phase * taps
    const next = at + taps
    let a = 0
    let b = 0
    let c = 0
    let d = 0
    for (let tap = 0; tap < taps; tap += 2) {
      const sample = input[base + 1 + tap] ?? 0
      const following = input[base + 2 + tap] ?? 0
      a += (weights[at + tap] ?? 0) * sample
      b += (weights[next + tap] ?? 0) * sample
      c += (weights[at + tap + 1] ?? 0) * following
      d += (weights[next + tap + 1] ?? 0) * following
    }
    out[index] = a + c + between * (b + d - a - c)
  }
  return out
}

/**
 * `channels` read at `positions`, each an output sample's instant in input samples, as a clip played
 * at a speed that moves is, `ratios` the speed at each: how many input samples one output sample
 * moves on. Each is cut off at the Nyquist of the speed it's played at, a whole number of semitones
 * up from the one under it, so nothing folds back; its weights are drawn between the fine rows, as
 * `interpolated` draws them.
 */
export const resampleAlong = (channels: Channels, positions: Float64Array, ratios: Float64Array): Channels => {
  // Semitones up from 1 each sample is played at, rounded up: the band its cutoff is taken from.
  const bands = Uint8Array.from(ratios, (ratio) => Math.max(0, Math.min(12, Math.ceil(12 * Math.log2(ratio) - 1e-9))))
  const tables = new Map<number, { readonly taps: number; readonly weights: Float64Array }>()
  const tableOf = (band: number) => {
    const found = tables.get(band)
    if (found !== undefined) return found
    const cutoff = 2 ** (-band / 12)
    const taps = 2 * 4 * Math.ceil(crossings / cutoff / 4)
    const made = { taps, weights: fineTable(taps, cutoff) }
    tables.set(band, made)
    return made
  }
  const widest = tableOf(bands.reduce((most, band) => Math.max(most, band), 0)).taps
  return channels.map((samples) => {
    const input = padded(samples, widest)
    const out = new Float32Array(positions.length)
    for (let index = 0; index < positions.length; index++) {
      const { taps, weights } = tableOf(bands[index] ?? 0)
      const instant = positions[index] ?? 0
      const base = Math.floor(instant)
      const position = (instant - base) * finePhases
      const phase = Math.min(finePhases - 1, Math.floor(position))
      const between = position - phase
      const at = phase * taps
      const next = at + taps
      const start = base + 1 + (widest - taps) / 2
      let a = 0
      let b = 0
      for (let tap = 0; tap < taps; tap++) {
        const sample = input[start + tap] ?? 0
        a += (weights[at + tap] ?? 0) * sample
        b += (weights[next + tap] ?? 0) * sample
      }
      out[index] = a + between * (b - a)
    }
    return out
  })
}
