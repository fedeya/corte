// Loudness as ITU-R BS.1770 measures it, and as platforms do before they turn a video up or
// down: each channel K-weighted, a filter shaped like a head's hearing, then the power of 400 ms
// blocks, in LUFS. Every signal here is 48 kHz.

/** A biquad, run over a whole channel. */
const biquad = (input: Float32Array, b: readonly [number, number, number], a: readonly [number, number]) => {
  const output = new Float32Array(input.length)
  let [x1, x2, y1, y2] = [0, 0, 0, 0]
  for (let index = 0; index < input.length; index++) {
    const x = input[index] ?? 0
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2
    output[index] = y
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
  }
  return output
}

/** A channel K-weighted: BS.1770's high shelf, then its high-pass, both at 48 kHz. */
export const kWeighted = (channel: Float32Array): Float32Array =>
  biquad(
    biquad(channel, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]),
    [1, -2, 1],
    [-1.99004745483398, 0.99007225036621],
  )

/** Mean square, summed over channels, from sample `from` up to `to`. */
const power = (channels: ReadonlyArray<Float32Array>, from: number, to: number) => {
  let sum = 0
  for (const channel of channels) {
    for (let index = Math.max(0, from); index < Math.min(channel.length, to); index++) sum += (channel[index] ?? 0) ** 2
  }
  return to > from ? sum / (to - from) : 0
}

/** The loudness a mix is brought to, or a sound: from -70 LUFS, under which BS.1770 hears silence, to 0. */
export const range = { minimum: -70, maximum: 0 } as const

/**
 * How far a limiter may pull a mix's peaks down, in dB, before it sounds squashed: `Movie.listen`
 * warns past it, and a mix delivered at a loudness is turned no further up than that takes.
 */
export const squashing = 3

/** Power as loudness: LUFS, with silence as -Infinity. */
export const lufs = (power: number) => (power > 0 ? -0.691 + 10 * Math.log10(power) : Number.NEGATIVE_INFINITY)

const block = 19_200
const hop = 4800

/** The power of each 400 ms block, 100 ms apart, of K-weighted channels from `from` to `to`. */
export const blocks = (
  weighted: ReadonlyArray<Float32Array>,
  from = 0,
  to = weighted[0]?.length ?? 0,
): ReadonlyArray<number> => {
  const out: Array<number> = []
  for (let start = from; start + block <= to || (out.length === 0 && start < to); start += hop) {
    out.push(power(weighted, start, Math.min(to, start + block)))
  }
  return out
}

/**
 * Integrated loudness of K-weighted channels: blocks quieter than -70 LUFS are dropped, then those
 * more than 10 LU under what's left, as BS.1770 gates them.
 */
export const integrated = (weighted: ReadonlyArray<Float32Array>): number => {
  const heard = blocks(weighted).filter((value) => lufs(value) > -70)
  if (heard.length === 0) return Number.NEGATIVE_INFINITY
  const threshold = lufs(heard.reduce((sum, value) => sum + value, 0) / heard.length) - 10
  const kept = heard.filter((value) => lufs(value) > threshold)
  return lufs(kept.reduce((sum, value) => sum + value, 0) / Math.max(1, kept.length))
}

// Four times as many points as samples, as BS.1770 finds a true peak: each point between two samples
// is a sinc of the 32 around it under a Kaiser window, the sound a converter would play there. It
// reads within a tenth of a decibel of FFmpeg's ebur128, even on clipped noise.
const taps = 32
const bessel = (x: number) => {
  let [sum, term] = [1, 1]
  for (let k = 1; k < 30; k++) {
    term *= (x / (2 * k)) ** 2
    sum += term
  }
  return sum
}
const phases = [0.25, 0.5, 0.75].map((phase) => {
  const weights = Array.from({ length: taps }, (_, tap) => {
    const t = tap - taps / 2 + 1 - phase
    const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)
    const x = t / (taps / 2)
    return (sinc * bessel(8 * Math.sqrt(Math.max(0, 1 - x * x)))) / bessel(8)
  })
  const sum = weights.reduce((total, weight) => total + weight, 0)
  return weights.map((weight) => weight / sum)
})

/**
 * The loudest point of any channel, between samples too, in dB below full scale (dBTP): what a
 * player's converter or an AAC encoder can reach, up to a few decibels over the loudest sample.
 */
export const truePeak = (channels: ReadonlyArray<Float32Array>): number => {
  let loudest = 0
  for (const channel of channels) {
    for (let index = 0; index < channel.length; index++) {
      loudest = Math.max(loudest, Math.abs(channel[index] ?? 0))
      for (const weights of phases) {
        let point = 0
        for (let tap = 0; tap < taps; tap++) point += (weights[tap] ?? 0) * (channel[index + tap - taps / 2 + 1] ?? 0)
        loudest = Math.max(loudest, Math.abs(point))
      }
    }
  }
  return loudest > 0 ? 20 * Math.log10(loudest) : Number.NEGATIVE_INFINITY
}

/**
 * How a voice stands over what plays under it, from `from` to `to`: the voice's loudness and the
 * rest's, each over the blocks where the voice is speaking, within 15 LU of its loudest block,
 * so the gaps between its words don't count.
 */
export const over = (
  voice: ReadonlyArray<Float32Array>,
  under: ReadonlyArray<Float32Array>,
  from: number,
  to: number,
) => {
  const spoken = blocks(voice, from, to)
  const rest = blocks(under, from, to)
  const loudest = Math.max(...spoken.map(lufs))
  const active = spoken.flatMap((value, index) => (lufs(value) > Math.max(-70, loudest - 15) ? [index] : []))
  const mean = (values: ReadonlyArray<number>) =>
    active.reduce((sum, index) => sum + (values[index] ?? 0), 0) / Math.max(1, active.length)
  return { voice: lufs(mean(spoken)), under: lufs(mean(rest)) }
}
