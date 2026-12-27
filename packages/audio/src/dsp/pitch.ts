import type { Channels, Param } from "./filters.ts"
import { resample, resampleAlong } from "@corte/runtime/Resample"

// `Mix.pitch`: a voice made higher or lower and kept as long. It's played faster or slower, which
// moves its pitch and its length together, then stretched back to its length by WSOLA, Verhelst and
// Roelands' "An overlap-add technique based on waveform similarity" (ICASSP 1993): the sound cut in
// windows that overlap by half and added back at another spacing, each window taken from near where
// the stretch puts it, at the offset whose waveform best continues the one before, so the periods
// of a voice line up across every seam instead of beating against each other.
//
// Played first, stretched second, as FFmpeg's `asetrate,aresample,atempo` did: the stretch works
// on the sound as it will be heard, so its windows are 30 ms and its seams 15 ms apart at any
// pitch. Stretched first, the playing would squeeze or spread them with the voice: at +12, windows
// of 15 ms, too short to hold two periods of a low voice, with a seam every 7.5 ms, fast enough to
// buzz; at -12, windows of 60 ms with a seam every 30 ms, slow enough to hear as a flutter.

/** `ratio` as a fraction of whole numbers whose denominator is at most `most`, by continued fractions. */
const fraction = (ratio: number, most: number): readonly [numerator: number, denominator: number] => {
  let [numerator, denominator] = [1, 0]
  let [previous, before] = [0, 1]
  let rest = ratio
  for (;;) {
    const whole = Math.floor(rest)
    const next = whole * denominator + before
    if (next > most) break
    ;[numerator, previous] = [whole * numerator + previous, numerator]
    ;[denominator, before] = [next, denominator]
    if (rest - whole < 1e-12) break
    rest = 1 / (rest - whole)
  }
  return [numerator, denominator]
}

/**
 * `channels` a number of semitones higher, or lower when negative, as long as they were: `Mix.pitch`.
 * Every channel is cut at the same seams, so a stereo image stays where it was.
 */
export const pitch = (channels: Channels, semitones: Param, sampleRate: number): Channels => {
  if (semitones === 0) return channels.map((samples) => samples.slice())
  const length = channels.reduce((longest, samples) => Math.max(longest, samples.length), 0)
  if (typeof semitones === "number") {
    // Played at a ratio of small whole numbers, so the resampler counts its phases exactly: with a
    // denominator up to 256 it is within 0.02 cents of 2^(s/12).
    const [faster, slower] = fraction(2 ** (semitones / 12), 256)
    return stretch(resample(channels, faster, slower), length, sampleRate)
  }
  // Moving, it's played at the speed its pitch asks for where it's played: the input sample each of
  // what's played reads, and the speed there. Then each window is taken from where what's played
  // reaches the instant of the input the window is heard at, so the sound stays where it was.
  const read: Array<number> = []
  const speeds: Array<number> = []
  for (let at = 0; at < length;) {
    const speed = 2 ** (semitones(Math.floor(at)) / 12)
    read.push(at)
    speeds.push(speed)
    at += speed
  }
  const positions = Float64Array.from(read)
  const slowest = speeds.reduce((least, speed) => Math.min(least, speed), 1)
  const played = resampleAlong(channels, positions, Float64Array.from(speeds))
  return stretch(played, length, sampleRate, {
    centre: (instant) => reaching(positions, instant),
    spacing: 1 / slowest,
  })
}

/** Where, between two of `positions`, which only grow, `instant` is reached: the last there, or past the end. */
const reaching = (positions: Float64Array, instant: number): number => {
  let [low, high] = [0, positions.length - 1]
  if (high < 0) return 0
  if (instant >= (positions[high] ?? 0)) return high
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if ((positions[middle] ?? 0) <= instant) low = middle
    else high = middle
  }
  const [from, to] = [positions[low] ?? 0, positions[high] ?? 0]
  return low + (to > from ? (instant - from) / (to - from) : 0)
}

/** How finely the coarse search looks: every fourth sample, each the sum of the four. */
const coarse = 4

/**
 * `channels` stretched or squeezed to `length` samples by WSOLA, their pitch kept: evenly, or with
 * `along`, each window centred near where `centre` puts the instant it's heard at, `spacing` being
 * the most input samples an output sample moves on. A line fitted to a mark is stretched evenly.
 */
export const stretch = (
  channels: Channels,
  length: number,
  sampleRate: number,
  along?: { readonly centre: (instant: number) => number; readonly spacing: number },
): Channels => {
  const source = channels.reduce((longest, samples) => Math.max(longest, samples.length), 0)
  if (source === 0 || length === 0) return channels.map(() => new Float32Array(length))
  // Windows of 30 ms, as WSOLA's authors used for speech, overlapping by half; offsets sought up to
  // 10 ms either way, a whole period of a voice down to 100 Hz. Both in steps of the coarse search, and a
  // window's worth of steps a multiple of four.
  const hop = 2 * coarse * Math.max(1, Math.round((0.015 * sampleRate) / (2 * coarse)))
  const frame = 2 * hop
  const tolerance = coarse * Math.max(1, Math.round((0.01 * sampleRate) / coarse))
  // How far apart the windows are taken from the input, against `hop` in the output.
  const spacing = along === undefined ? (hop * source) / length : hop * along.spacing
  const nominal =
    along === undefined ? (index: number) => index * spacing : (index: number) => along.centre(index * hop)
  const margin = Math.ceil(spacing) + tolerance + 3 * hop + 2 * coarse
  const padded = (samples: Float32Array) => {
    const out = new Float32Array(source + 2 * margin)
    out.set(samples, margin)
    return out
  }
  const inputs = channels.map(padded)
  // Every channel gets the same seams, sought on all of them at once: each channel's likeness summed,
  // not the likeness of their sum, which a channel out of phase with another would cancel to silence.
  const centres = seams(inputs, { frames: Math.ceil(length / hop) + 1, hop, tolerance, nominal, margin })
  // A periodic Hann window: two, half a window apart, sum to one, so a steady sound stays as loud.
  const window = Float64Array.from({ length: frame }, (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / frame))
  return inputs.map((samples) => {
    const out = new Float32Array(length)
    centres.forEach((centre, index) => {
      const from = index * hop - hop
      const start = margin + centre - hop
      for (let offset = Math.max(0, -from); offset < frame && from + offset < length; offset++) {
        out[from + offset] = (out[from + offset] ?? 0) + (window[offset] ?? 0) * (samples[start + offset] ?? 0)
      }
    })
    return out
  })
}

/**
 * Where in the input each window is centred, in input samples: the first at the start, each next
 * near where the stretch puts it, at the offset whose window looks most like the input that
 * naturally follows the last one, across every channel. The offset is found first on every fourth
 * sample, then to the sample around it, which costs a fourteenth of a search at full rate.
 */
const seams = (
  inputs: Channels,
  {
    frames,
    hop,
    tolerance,
    nominal: centreOf,
    margin,
  }: {
    readonly frames: number
    readonly hop: number
    readonly tolerance: number
    readonly nominal: (index: number) => number
    readonly margin: number
  },
): Int32Array => {
  const frame = 2 * hop
  const short = frame / coarse
  // Each channel with every four samples summed, for the coarse search.
  const reduced = inputs.map((samples) => {
    const out = new Float64Array(Math.floor(samples.length / coarse))
    for (let index = 0; index < out.length; index++) {
      let sum = 0
      for (let step = 0; step < coarse; step++) sum += samples[index * coarse + step] ?? 0
      out[index] = sum
    }
    return out
  })
  const templates = inputs.map(() => new Float64Array(short))
  const centres = new Int32Array(frames)
  for (let index = 1; index < frames; index++) {
    const nominal = Math.round(centreOf(index))
    // Where the window that would follow the last one on starts, the input a seam would never show.
    const natural = margin + (centres[index - 1] ?? 0)
    let loudness = 0
    for (const [channel, template] of templates.entries()) {
      const samples = inputs[channel]
      for (let at = 0; at < short; at++) {
        let sum = 0
        for (let step = 0; step < coarse; step++) sum += samples?.[natural + at * coarse + step] ?? 0
        template[at] = sum
        loudness += sum * sum
      }
    }
    if (loudness < 1e-12) {
      centres[index] = nominal
      continue
    }
    // Candidates every `coarse` samples, from `tolerance` before the nominal centre to as far after.
    const first = Math.floor((margin + nominal - tolerance - hop) / coarse)
    const count = (2 * tolerance) / coarse + 1
    let energy = 0
    for (const channel of reduced) for (let at = 0; at < short; at++) energy += (channel[first + at] ?? 0) ** 2
    let best = first
    let score = Number.NEGATIVE_INFINITY
    for (let candidate = 0; candidate < count; candidate++) {
      const start = first + candidate
      let product = 0
      for (const [channel, template] of templates.entries()) {
        const samples = reduced[channel]
        if (samples === undefined) continue
        let a = 0
        let b = 0
        let c = 0
        let d = 0
        for (let at = 0; at < short; at += 4) {
          a += (template[at] ?? 0) * (samples[start + at] ?? 0)
          b += (template[at + 1] ?? 0) * (samples[start + at + 1] ?? 0)
          c += (template[at + 2] ?? 0) * (samples[start + at + 2] ?? 0)
          d += (template[at + 3] ?? 0) * (samples[start + at + 3] ?? 0)
        }
        product += a + b + c + d
      }
      const similarity = product / Math.sqrt(energy + 1e-12)
      if (similarity > score) {
        score = similarity
        best = start
      }
      for (const samples of reduced) energy += (samples[start + short] ?? 0) ** 2 - (samples[start] ?? 0) ** 2
    }
    // Then each sample within one coarse step of the best, at full rate.
    const roughly = best * coarse
    let chosen = roughly
    score = Number.NEGATIVE_INFINITY
    for (let start = roughly - coarse + 1; start < roughly + coarse; start++) {
      let product = 0
      let power = 0
      for (const samples of inputs) {
        for (let at = 0; at < frame; at++) {
          const sample = samples[start + at] ?? 0
          product += (samples[natural + at] ?? 0) * sample
          power += sample * sample
        }
      }
      const similarity = product / Math.sqrt(power + 1e-12)
      if (similarity > score) {
        score = similarity
        chosen = start
      }
    }
    centres[index] = chosen - margin + hop
  }
  return centres
}
