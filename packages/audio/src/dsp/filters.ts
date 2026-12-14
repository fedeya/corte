import type { Channels } from "@corte/runtime/Resample"
import { panWeights } from "./pan.ts"

// The mix's simple filters, each the textbook form of its effect: what goes in, a channel at a time,
// through a filter whose state starts at rest, into new channels.

/** A clip's sound: one array of samples a channel, from -1 to 1, all at the mix's rate. */
export type { Channels }

/** A filter's knob: a number, or its value at each sample of the clip, the first being 0. */
export type Param = number | ((index: number) => number)

/** A knob's value at each sample. */
export const paramAt = (param: Param): ((index: number) => number) => (typeof param === "number" ? () => param : param)

type Coefficients = readonly [a0: number, a1: number, a2: number, b0: number, b1: number, b2: number]

// A knob that moves has the filter's coefficients worked out again every this many samples: 0.7 ms,
// faster than a sweep's steps can be heard, at a thirty-second of the cost of every sample.
const every = 32

// The same filter with coefficients that move, worked out from the knobs at the first sample of each
// run of `every`, in direct form I, which keeps its state through the change without a click. Where
// `coefficients` gives nothing, as a frequency at or past Nyquist, the sound goes through as it is.
const movingBiquad = (channels: Channels, coefficients: (index: number) => Coefficients | undefined): Channels =>
  channels.map((samples) => {
    const out = new Float32Array(samples.length)
    let [c0, c1, c2, d1, d2] = [1, 0, 0, 0, 0]
    let [x1, x2, y1, y2] = [0, 0, 0, 0]
    for (let index = 0; index < samples.length; index++) {
      if (index % every === 0) {
        const now = coefficients(index)
        ;[c0, c1, c2, d1, d2] =
          now === undefined
            ? [1, 0, 0, 0, 0]
            : [now[3] / now[0], now[4] / now[0], now[5] / now[0], now[1] / now[0], now[2] / now[0]]
      }
      const x = samples[index] ?? 0
      const y = c0 * x + c1 * x1 + c2 * x2 - d1 * y1 - d2 * y2
      x2 = x1
      x1 = x
      y2 = y1
      y1 = y
      out[index] = y
    }
    return out
  })

/** The angle of `frequency` at `sampleRate`, when it's below Nyquist. */
const angle = (frequency: number, sampleRate: number) => {
  const w0 = (2 * Math.PI * frequency) / sampleRate
  return w0 >= Math.PI || w0 <= 0 ? undefined : w0
}

// Robert Bristow-Johnson's "Cookbook formulae for audio EQ biquad filter coefficients", in direct
// form I: each takes the angle of its frequency and gives a0, a1, a2, b0, b1, b2. A frequency at or
// past Nyquist, where the formulas have no meaning, leaves the sound as it is.
const biquad = (
  channels: Channels,
  sampleRate: number,
  frequency: number,
  coefficients: (w0: number) => readonly [a0: number, a1: number, a2: number, b0: number, b1: number, b2: number],
): Channels => {
  const w0 = (2 * Math.PI * frequency) / sampleRate
  if (w0 >= Math.PI || w0 <= 0) return channels.map((samples) => samples.slice())
  const [a0, a1, a2, b0, b1, b2] = coefficients(w0)
  return channels.map((samples) => {
    const out = new Float32Array(samples.length)
    const [c0, c1, c2, d1, d2] = [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
    let [x1, x2, y1, y2] = [0, 0, 0, 0]
    for (let index = 0; index < samples.length; index++) {
      const x = samples[index] ?? 0
      const y = c0 * x + c1 * x1 + c2 * x2 - d1 * y1 - d2 * y2
      x2 = x1
      x1 = x
      y2 = y1
      y1 = y
      out[index] = y
    }
    return out
  })
}

// Butterworth: the flattest pass band two poles give, 3 dB down at the frequency.
const butterworth = Math.SQRT1_2

const highpassAt = (w0: number): Coefficients => {
  const alpha = Math.sin(w0) / (2 * butterworth)
  const cos = Math.cos(w0)
  return [1 + alpha, -2 * cos, 1 - alpha, (1 + cos) / 2, -(1 + cos), (1 + cos) / 2]
}

const lowpassAt = (w0: number): Coefficients => {
  const alpha = Math.sin(w0) / (2 * butterworth)
  const cos = Math.cos(w0)
  return [1 + alpha, -2 * cos, 1 - alpha, (1 - cos) / 2, 1 - cos, (1 - cos) / 2]
}

const peakAt = (w0: number, octaves: number, gain: number): Coefficients => {
  const A = 10 ** (gain / 40)
  const alpha = Math.sin(w0) * Math.sinh(((Math.LN2 / 2) * octaves * w0) / Math.sin(w0))
  const cos = Math.cos(w0)
  return [1 + alpha / A, -2 * cos, 1 - alpha / A, 1 + alpha * A, -2 * cos, 1 - alpha * A]
}

// The cookbook's shelves at a slope of 1, the steepest that doesn't overshoot: 2√A·α is
// sin w0 · √(2A), and A is the gain's square root, so the shelf is `gain` dB at its flat end and half
// of it at `frequency`.
const shelfAt = (w0: number, gain: number, high: boolean): Coefficients => {
  const A = 10 ** (gain / 40)
  const cos = Math.cos(w0)
  const root = Math.sin(w0) * Math.sqrt(2 * A)
  const [plus, minus] = [A + 1, A - 1]
  return high
    ? [
        plus - minus * cos + root,
        2 * (minus - plus * cos),
        plus - minus * cos - root,
        A * (plus + minus * cos + root),
        -2 * A * (minus + plus * cos),
        A * (plus + minus * cos - root),
      ]
    : [
        plus + minus * cos + root,
        -2 * (minus + plus * cos),
        plus + minus * cos - root,
        A * (plus - minus * cos + root),
        2 * A * (minus - plus * cos),
        A * (plus - minus * cos - root),
      ]
}

/** Two-pole Butterworth high-pass, 3 dB down at `frequency`. */
export const highpass = (channels: Channels, sampleRate: number, frequency: Param): Channels => {
  if (typeof frequency === "number") return biquad(channels, sampleRate, frequency, highpassAt)
  return movingBiquad(channels, (index) => {
    const w0 = angle(frequency(index), sampleRate)
    return w0 === undefined ? undefined : highpassAt(w0)
  })
}

/** Two-pole Butterworth low-pass, 3 dB down at `frequency`. */
export const lowpass = (channels: Channels, sampleRate: number, frequency: Param): Channels => {
  if (typeof frequency === "number") return biquad(channels, sampleRate, frequency, lowpassAt)
  return movingBiquad(channels, (index) => {
    const w0 = angle(frequency(index), sampleRate)
    return w0 === undefined ? undefined : lowpassAt(w0)
  })
}

/** A peak of `gain` dB at `frequency`, `octaves` wide between its half-gain points: the cookbook's peaking EQ. */
export const equalizer = (
  channels: Channels,
  sampleRate: number,
  { frequency, octaves, gain }: { readonly frequency: Param; readonly octaves: Param; readonly gain: Param },
): Channels => {
  if (typeof frequency === "number" && typeof octaves === "number" && typeof gain === "number") {
    if (octaves <= 0 || gain === 0) return channels.map((samples) => samples.slice())
    return biquad(channels, sampleRate, frequency, (w0) => peakAt(w0, octaves, gain))
  }
  const [frequencyAt, octavesAt, gainAt] = [paramAt(frequency), paramAt(octaves), paramAt(gain)]
  return movingBiquad(channels, (index) => {
    const w0 = angle(frequencyAt(index), sampleRate)
    return w0 === undefined ? undefined : peakAt(w0, octavesAt(index), gainAt(index))
  })
}

/** Everything below `frequency`, or above it when `high`, raised or lowered by `gain` dB: the cookbook's shelves. */
export const shelf = (
  channels: Channels,
  sampleRate: number,
  { frequency, gain, high }: { readonly frequency: Param; readonly gain: Param; readonly high: boolean },
): Channels => {
  if (gain === 0) return channels.map((samples) => samples.slice())
  const [frequencyAt, gainAt] = [paramAt(frequency), paramAt(gain)]
  return movingBiquad(channels, (index) => {
    const w0 = angle(frequencyAt(index), sampleRate)
    return w0 === undefined ? undefined : shelfAt(w0, gainAt(index), high)
  })
}

/**
 * The level swung by a sine `frequency` times a second, between full and `1 - depth`, starting at
 * full so a clip doesn't open in a dip.
 */
export const tremolo = (
  channels: Channels,
  sampleRate: number,
  { frequency, depth }: { readonly frequency: Param; readonly depth: Param },
): Channels => {
  if (typeof frequency === "number" && typeof depth === "number") {
    const step = (2 * Math.PI * frequency) / sampleRate
    return channels.map((samples) =>
      samples.map((sample, index) => sample * (1 - (depth * (1 - Math.cos(step * index))) / 2)),
    )
  }
  // A frequency that moves is added up a sample at a time, so its sine bends without a jump.
  const [frequencyAt, depthAt] = [paramAt(frequency), paramAt(depth)]
  const length = channels.reduce((longest, samples) => Math.max(longest, samples.length), 0)
  const level = new Float32Array(length)
  let phase = 0
  for (let index = 0; index < length; index++) {
    level[index] = 1 - (depthAt(index) * (1 - Math.cos(phase))) / 2
    phase += (2 * Math.PI * frequencyAt(index)) / sampleRate
  }
  return channels.map((samples) => samples.map((sample, index) => sample * (level[index] ?? 1)))
}

/**
 * A bit crusher: each sample held for `hold` samples, which lowers the rate the sound seems to be
 * sampled at and folds its highs back down as a cheap converter's would, and rounded to `bits` bits,
 * the steps a cheap converter's would have.
 */
export const crush = (channels: Channels, { bits, hold }: { readonly bits: Param; readonly hold: Param }): Channels => {
  if (typeof bits !== "number" || typeof hold !== "number") {
    // Bits that move step from one whole number to the next; a hold that moves takes the next sample
    // as far on as it is where the last was taken.
    const [bitsAt, holdAt] = [paramAt(bits), paramAt(hold)]
    return channels.map((samples) => {
      const out = new Float32Array(samples.length)
      let held = 0
      let next = 0
      for (let index = 0; index < samples.length; index++) {
        if (index >= next) {
          const steps = 2 ** (Math.round(bitsAt(index)) - 1)
          held = Math.round((samples[index] ?? 0) * steps) / steps
          next += Math.max(1, holdAt(index))
        }
        out[index] = held
      }
      return out
    })
  }
  // Steps either side of zero: 8 bits round to 128 steps of 1/128 each way, as a signed 8-bit sample.
  const steps = 2 ** (bits - 1)
  const every = Math.max(1, hold)
  return channels.map((samples) => {
    const out = new Float32Array(samples.length)
    // `every` needn't be whole: a new sample is taken on the first one past each multiple of it, so
    // the holds average it.
    let held = 0
    let next = 0
    for (let index = 0; index < samples.length; index++) {
      if (index >= next) {
        held = Math.round((samples[index] ?? 0) * steps) / steps
        next += every
      }
      out[index] = held
    }
    return out
  })
}

/** Pushed by `gain` into a tanh soft clipper, which rounds off peaks as tape and valves do, then down by `makeup`. */
export const drive = (channels: Channels, { gain, makeup }: { readonly gain: Param; readonly makeup: Param }) => {
  if (typeof gain === "number" && typeof makeup === "number") {
    return channels.map((samples) => samples.map((sample) => Math.tanh(sample * gain) * makeup))
  }
  const [gainAt, makeupAt] = [paramAt(gain), paramAt(makeup)]
  return channels.map((samples) => samples.map((sample, index) => Math.tanh(sample * gainAt(index)) * makeupAt(index)))
}

/** The original and each delayed copy, in samples from the input's start. */
export const echoOffsets = (delay: number, sampleRate: number, repeats: number) => {
  const step = Math.round(delay * sampleRate)
  return Array.from({ length: repeats + 1 }, (_, copy) => copy * step)
}

/**
 * A multi-tap echo: the sound at `level`, with `repeats` copies after it, `delay` seconds apart, each
 * `decay` times the one before. With `spread`, the copies go left and right in turn, the first to
 * the left, as far as it says, so one channel comes out as two. As much longer as the last copy
 * needs to finish.
 */
export const echo = (
  channels: Channels,
  sampleRate: number,
  {
    delay,
    decay,
    repeats,
    level,
    spread = 0,
  }: {
    readonly delay: number
    readonly decay: Param
    readonly repeats: number
    readonly level: number
    readonly spread?: Param | undefined
  },
): Channels => {
  const offsets = echoOffsets(delay, sampleRate, repeats)
  const tail = offsets.at(-1) ?? 0
  if (typeof decay === "number" && spread === 0) {
    return channels.map((samples) => {
      const out = new Float32Array(samples.length + tail)
      let gain = level
      for (const offset of offsets) {
        for (let index = 0; index < samples.length; index++) {
          out[offset + index] = (out[offset + index] ?? 0) + (samples[index] ?? 0) * gain
        }
        gain *= decay
      }
      return out
    })
  }
  const [left, right] = channels
  if (left === undefined) return []
  const [decayAt, spreadAt] = [paramAt(decay), paramAt(spread)]
  const spreading = spread !== 0
  const mono = right === undefined
  const source = Math.max(left.length, right?.length ?? 0)
  const length = source + tail
  const out = Array.from({ length: spreading ? 2 : channels.length }, () => new Float32Array(length))
  const toLeft = out[0] ?? new Float32Array(0)
  const toRight = out[1] ?? toLeft
  // A copy at a time, each sample of it where it's heard: its loudness and its side as they are
  // there, worked out once for the copy when they don't move.
  for (const [copy, offset] of offsets.entries()) {
    const loudness = (at: number) => level * decayAt(at) ** copy
    const steadyLoudness = typeof decay === "number" ? loudness(0) : undefined
    const side = copy === 0 ? 0 : copy % 2 === 1 ? -1 : 1
    const weights = (at: number) => (copy === 0 ? undefined : panWeights(side * spreadAt(at), mono))
    const steadyWeights = typeof spread === "number" ? weights(0) : undefined
    for (let index = 0; index < source; index++) {
      const at = offset + index
      const heard = steadyLoudness ?? loudness(at)
      if (!spreading) {
        for (const [channel, samples] of channels.entries()) {
          const target = out[channel]
          if (target !== undefined) target[at] = (target[at] ?? 0) + (samples[index] ?? 0) * heard
        }
        continue
      }
      const l = left[index] ?? 0
      const r = right === undefined ? l : (right[index] ?? 0)
      const turned = steadyWeights ?? weights(at)
      if (turned === undefined) {
        toLeft[at] = (toLeft[at] ?? 0) + l * heard
        toRight[at] = (toRight[at] ?? 0) + r * heard
        continue
      }
      toLeft[at] = (toLeft[at] ?? 0) + (turned[0] * l + turned[1] * r) * heard
      toRight[at] = (toRight[at] ?? 0) + (turned[2] * l + turned[3] * r) * heard
    }
  }
  return out
}

/**
 * Two channels made narrower or wider by their difference: what's in both, their middle, kept, and
 * what's in one and not the other, their sides, `amount` times as loud, 0 one channel in both ears.
 * One channel has no sides and goes through as it is.
 */
export const width = (channels: Channels, amount: Param): Channels => {
  const [left, right] = channels
  if (left === undefined || right === undefined || amount === 1) return channels.map((samples) => samples.slice())
  const amountAt = paramAt(amount)
  const length = Math.max(left.length, right.length)
  const [toLeft, toRight] = [new Float32Array(length), new Float32Array(length)]
  for (let index = 0; index < length; index++) {
    const [l, r] = [left[index] ?? 0, right[index] ?? 0]
    const middle = (l + r) / 2
    const side = ((l - r) / 2) * amountAt(index)
    toLeft[index] = middle + side
    toRight[index] = middle - side
  }
  return [toLeft, toRight]
}
