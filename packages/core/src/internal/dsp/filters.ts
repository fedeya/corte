// The mix's simple filters, each the textbook form of its effect: what goes in, a channel at a time,
// through a filter whose state starts at rest, into new channels.

/** A clip's sound: one array of samples a channel, from -1 to 1, all at the mix's rate. */
export type Channels = ReadonlyArray<Float32Array>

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

/** Two-pole Butterworth high-pass, 3 dB down at `frequency`. */
export const highpass = (channels: Channels, sampleRate: number, frequency: number): Channels =>
  biquad(channels, sampleRate, frequency, (w0) => {
    const alpha = Math.sin(w0) / (2 * butterworth)
    const cos = Math.cos(w0)
    return [1 + alpha, -2 * cos, 1 - alpha, (1 + cos) / 2, -(1 + cos), (1 + cos) / 2]
  })

/** Two-pole Butterworth low-pass, 3 dB down at `frequency`. */
export const lowpass = (channels: Channels, sampleRate: number, frequency: number): Channels =>
  biquad(channels, sampleRate, frequency, (w0) => {
    const alpha = Math.sin(w0) / (2 * butterworth)
    const cos = Math.cos(w0)
    return [1 + alpha, -2 * cos, 1 - alpha, (1 - cos) / 2, 1 - cos, (1 - cos) / 2]
  })

/** A peak of `gain` dB at `frequency`, `octaves` wide between its half-gain points: the cookbook's peaking EQ. */
export const equalizer = (
  channels: Channels,
  sampleRate: number,
  { frequency, octaves, gain }: { readonly frequency: number; readonly octaves: number; readonly gain: number },
): Channels => {
  if (octaves <= 0 || gain === 0) return channels.map((samples) => samples.slice())
  const A = 10 ** (gain / 40)
  return biquad(channels, sampleRate, frequency, (w0) => {
    const alpha = Math.sin(w0) * Math.sinh(((Math.LN2 / 2) * octaves * w0) / Math.sin(w0))
    const cos = Math.cos(w0)
    return [1 + alpha / A, -2 * cos, 1 - alpha / A, 1 + alpha * A, -2 * cos, 1 - alpha * A]
  })
}

/**
 * The level swung by a sine `frequency` times a second, between full and `1 - depth`, starting at
 * full so a clip doesn't open in a dip.
 */
export const tremolo = (
  channels: Channels,
  sampleRate: number,
  { frequency, depth }: { readonly frequency: number; readonly depth: number },
): Channels => {
  const step = (2 * Math.PI * frequency) / sampleRate
  return channels.map((samples) =>
    samples.map((sample, index) => sample * (1 - (depth * (1 - Math.cos(step * index))) / 2)),
  )
}

/**
 * A bit crusher: each sample held for `hold` samples, which lowers the rate the sound seems to be
 * sampled at and folds its highs back down as a cheap converter's would, and rounded to `bits` bits,
 * the steps a cheap converter's would have.
 */
export const crush = (
  channels: Channels,
  { bits, hold }: { readonly bits: number; readonly hold: number },
): Channels => {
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
export const drive = (channels: Channels, { gain, makeup }: { readonly gain: number; readonly makeup: number }) =>
  channels.map((samples) => samples.map((sample) => Math.tanh(sample * gain) * makeup))

/**
 * A multi-tap echo: the sound at `level`, with `repeats` copies after it, `delay` seconds apart, each
 * `decay` times the one before. As much longer as the last copy needs to finish.
 */
export const echo = (
  channels: Channels,
  sampleRate: number,
  {
    delay,
    decay,
    repeats,
    level,
  }: { readonly delay: number; readonly decay: number; readonly repeats: number; readonly level: number },
): Channels => {
  const step = Math.round(delay * sampleRate)
  return channels.map((samples) => {
    const out = new Float32Array(samples.length + step * repeats)
    let gain = level
    for (let copy = 0; copy <= repeats; copy++) {
      const offset = copy * step
      for (let index = 0; index < samples.length; index++) {
        out[offset + index] = (out[offset + index] ?? 0) + (samples[index] ?? 0) * gain
      }
      gain *= decay
    }
    return out
  })
}
