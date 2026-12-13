import { sampleRate } from "./signal.ts"
import { peakOf } from "./dsp/oversample.ts"

// Loudness as ITU-R BS.1770 measures it, and as platforms do before they turn a video up or
// down: each channel K-weighted, a filter shaped like a head's hearing, then the power of 400 ms
// blocks, in LUFS. Every signal here is 48 kHz.

// Each channel keeps its own history across pushes. Both stages feed back
// at full precision and pass Float32 samples on, just like the stored signal.
const weighting = () => {
  let [x1, x2, y1, y2, z1, z2] = [0, 0, 0, 0, 0, 0]
  return (x: number) => {
    const y =
      1.53512485958697 * x -
      2.69169618940638 * x1 +
      1.19839281085285 * x2 +
      1.69065929318241 * y1 -
      0.73248077421585 * y2
    const z = Math.fround(y) - 2 * Math.fround(y1) + Math.fround(y2) + 1.99004745483398 * z1 - 0.99007225036621 * z2
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    z2 = z1
    z1 = z
    return Math.fround(z)
  }
}

/** Retain the weighted samples when measuring individual lines over arbitrary spans. */
export const kWeighted = (channel: Float32Array): Float32Array => {
  const weigh = weighting()
  const out = new Float32Array(channel.length)
  for (let i = 0; i < channel.length; i++) out[i] = weigh(channel[i] ?? 0)
  return out
}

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
export const hop = 4800

// Include a short programme as one partial block. Otherwise only full
// 400 ms windows count, starting every 100 ms.
const blocks = (from: number, to: number, at: (start: number, end: number) => number) => {
  const out: Array<number> = []
  for (let start = from; start + block <= to || (out.length === 0 && start < to); start += hop) {
    out.push(at(start, Math.min(to, start + block)))
  }
  return out
}

/** The integrated loudness of the powers of 400 ms blocks, gated as BS.1770 gates them. */
const gated = (powers: ReadonlyArray<number>): number => {
  const heard = powers.filter((value) => lufs(value) > range.minimum)
  if (heard.length === 0) return Number.NEGATIVE_INFINITY
  const threshold = lufs(heard.reduce((sum, value) => sum + value, 0) / heard.length) - 10
  const kept = heard.filter((value) => lufs(value) > threshold)
  return lufs(kept.reduce((sum, value) => sum + value, 0) / Math.max(1, kept.length))
}

/**
 * Integrated loudness measured as a sound streams through, a block of samples at a time, every channel
 * K-weighted on its way: what `integrated` measures of the whole, holding only each 100 ms's power.
 */
export const metering = () => {
  // Sum each channel separately so the order of additions never depends
  // on block boundaries, even at the absolute gate.
  const states: Array<{ readonly weigh: ReturnType<typeof weighting>; readonly sums: Array<number> }> = []
  let total = 0
  const energy = (at: number) => states.reduce((sum, state) => sum + (state.sums[at] ?? 0), 0)
  const windows = () =>
    blocks(0, total, (start, end) => {
      let sum = 0
      for (let at = start / hop; at * hop < end; at++) sum += energy(at)
      return sum / (end - start)
    })
  return {
    push: (channels: ReadonlyArray<Float32Array>, count: number) => {
      for (const [channel, samples] of channels.entries()) {
        const { weigh, sums } = (states[channel] ??= { weigh: weighting(), sums: [] })
        let at = Math.floor(total / hop)
        let left = hop - (total % hop)
        let sum = sums[at] ?? 0
        for (let index = 0; index < count; index++) {
          const z = weigh(samples[index] ?? 0)
          sum += z * z
          if (--left === 0) {
            sums[at++] = sum
            left = hop
            sum = 0
          }
        }
        sums[at] = sum
      }
      total += count
    },
    /** Mean square every 100 ms, padding a final partial interval with silence. */
    powers: () => Float64Array.from({ length: Math.ceil(total / hop) }, (_, at) => energy(at) / hop),
    windows,
    integrated: () => gated(windows()),
  }
}

/** Run a whole programme through the same meter used during mixing. */
export const metered = (channels: ReadonlyArray<Float32Array>) => {
  const meter = metering()
  meter.push(channels, channels[0]?.length ?? 0)
  return meter
}

export const integrated = (channels: ReadonlyArray<Float32Array>): number => metered(channels).integrated()

/** True peak in dBTP, including the points between samples heard by the limiter. */
export const peak = (channels: ReadonlyArray<Float32Array>) => {
  const { level, at } = peakOf(channels)
  return { truePeak: 20 * Math.log10(level), peakSeconds: at / (4 * sampleRate) }
}

export const truePeak = (channels: ReadonlyArray<Float32Array>): number => peak(channels).truePeak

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
  const powers = (channels: ReadonlyArray<Float32Array>) =>
    blocks(from, to, (start, end) => power(channels, start, end))
  return overWindows(powers(voice), powers(under))
}

/** Compare 400 ms windows from two streaming meters, gating both on the first signal. */
export const overWindows = (spoken: ReadonlyArray<number>, rest: ReadonlyArray<number>) => {
  const loudest = lufs(spoken.reduce((maximum, value) => Math.max(maximum, value), 0))
  const active = spoken.flatMap((value, index) => (lufs(value) > Math.max(range.minimum, loudest - 15) ? [index] : []))
  const mean = (values: ReadonlyArray<number>) =>
    active.reduce((sum, index) => sum + (values[index] ?? 0), 0) / Math.max(1, active.length)
  const loud = lufs(mean(spoken))
  // The gate selects speech blocks. Even a background below it can mask a quiet voice.
  const background = lufs(mean(rest))
  // A silent line is inaudible even with nothing underneath it.
  return {
    voice: loud,
    under: background,
    margin: Number.isFinite(loud) ? loud - background : Number.NEGATIVE_INFINITY,
  }
}

/** Measure a mix or a decoded track with the same BS.1770 gate and inter-sample peaks. */
export const measure = (channels: ReadonlyArray<Float32Array>) => ({
  loudness: integrated(channels),
  ...peak(channels),
})

/** Highest true peak allowed after encoding, in dBTP. */
export const peakLimit = -1

/** A whole programme is on target within half a loudness unit. */
export const missed = (measured: number | null, target: number) =>
  measured === null || Math.abs(measured - target) > 0.5
