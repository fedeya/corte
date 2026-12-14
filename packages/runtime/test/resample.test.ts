import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { resample, resampledSpans } from "../src/resample.ts"
import { residue, throughFfmpeg } from "../../../tests/fixtures/through-ffmpeg.ts"
import { services } from "../../../tests/support.ts"

// The resampler held to what a mix needs of it: the band kept flat and in step, nothing mirrored or
// folded into it, and the same sound FFmpeg's resampler made of a clip.

const sine = (frequency: number, sampleRate: number, length: number, level = 0.5) =>
  Float32Array.from({ length }, (_, index) => level * Math.sin((2 * Math.PI * frequency * index) / sampleRate))

/** A radix-2 FFT in place: the power of each bin from zero to Nyquist. */
const power = (samples: Float64Array): Float64Array => {
  const size = samples.length
  const re = samples.slice()
  const im = new Float64Array(size)
  for (let index = 1, swap = 0; index < size; index++) {
    let bit = size >> 1
    for (; swap & bit; bit >>= 1) swap ^= bit
    swap ^= bit
    if (index < swap) {
      ;[re[index], re[swap]] = [re[swap] ?? 0, re[index] ?? 0]
    }
  }
  for (let width = 2; width <= size; width *= 2) {
    const angle = (-2 * Math.PI) / width
    for (let start = 0; start < size; start += width) {
      for (let offset = 0; offset < width / 2; offset++) {
        const [cos, sin] = [Math.cos(angle * offset), Math.sin(angle * offset)]
        const [even, odd] = [start + offset, start + offset + width / 2]
        const oddRe = (re[odd] ?? 0) * cos - (im[odd] ?? 0) * sin
        const oddIm = (re[odd] ?? 0) * sin + (im[odd] ?? 0) * cos
        re[odd] = (re[even] ?? 0) - oddRe
        im[odd] = (im[even] ?? 0) - oddIm
        re[even] = (re[even] ?? 0) + oddRe
        im[even] = (im[even] ?? 0) + oddIm
      }
    }
  }
  return Float64Array.from({ length: size / 2 + 1 }, (_, bin) => (re[bin] ?? 0) ** 2 + (im[bin] ?? 0) ** 2)
}

const bessel = (x: number) => {
  let [sum, term] = [1, 1]
  for (let k = 1; k < 60; k++) {
    term *= (x / (2 * k)) ** 2
    sum += term
  }
  return sum
}

// A Kaiser window with β = 16: its sidelobes are some 150 dB down, under anything measured here, and
// its main lobe six bins each side.
const size = 2 ** 15
const lobe = 12
const window = Float64Array.from({ length: size }, (_, index) => {
  const x = (2 * index) / (size - 1) - 1
  return bessel(16 * Math.sqrt(1 - x * x)) / bessel(16)
})

/**
 * The spectrum of `size` samples from the middle of `samples`: the power around `frequency`, and the
 * loudest bin anywhere else, in dB under it.
 */
const spurious = (samples: Float32Array, sampleRate: number, frequency: number) => {
  const start = Math.floor((samples.length - size) / 2)
  const bins = power(
    Float64Array.from({ length: size }, (_, index) => (samples[start + index] ?? 0) * (window[index] ?? 0)),
  )
  const peak = Math.round((frequency / sampleRate) * size)
  let tone = 0
  let loudest = 0
  bins.forEach((bin, index) => {
    if (Math.abs(index - peak) <= lobe) tone = Math.max(tone, bin)
    else loudest = Math.max(loudest, bin)
  })
  return 10 * Math.log10(loudest / tone)
}

/** The RMS of the middle of `samples`, away from the ends where a clip starts and stops. */
const level = (samples: Float32Array, margin: number) => {
  let sum = 0
  for (let index = margin; index < samples.length - margin; index++) sum += (samples[index] ?? 0) ** 2
  return Math.sqrt(sum / (samples.length - 2 * margin))
}

const ratios = [
  [44_100, 48_000],
  [24_000, 48_000],
  [22_050, 48_000],
  [52_917, 48_000],
  [48_000, 44_100],
  [96_000, 48_000],
  [44_100.5, 48_000],
]

describe("resample", () => {
  it.each([[48_000, 48_000], ...ratios])("maps input intervals to the actual outputs at %s → %s Hz", (from, to) => {
    const length = 249
    // Impulses expose the nonzero taps even when an output falls exactly on a
    // copied input sample. Check both edges of the buffer and an interior gap.
    const positions = [0, 90, 91, 123, length - 1]
    const inputs = positions.map((index) => {
      const impulse = new Float32Array(length)
      impulse[index] = 1
      return impulse
    })
    const outputs = resample(inputs, from, to)
    for (const [i, start] of positions.entries()) {
      const output = outputs[i]
      if (!output) throw new Error("Missing resampled impulse")
      const mask = new Uint8Array(output.length)
      for (const span of resampledSpans(from, to, length, { start, end: start + 1 })) {
        expect(span.start).toBeGreaterThanOrEqual(0)
        expect(span.end).toBeLessThanOrEqual(output.length)
        mask.fill(1, span.start, span.end)
      }
      expect(mask).toEqual(Uint8Array.from(output, (value) => Number(value !== 0)))
    }
    expect(resampledSpans(from, to, length, { start: 100, end: 100 })).toEqual([])
  })

  it.each(ratios)("gives round(length × to / from) samples from %s to %s Hz", (from, to) => {
    for (const length of [0, 1, 7, 1001, 44_101]) {
      const [out] = resample([new Float32Array(length)], from, to)
      expect(out?.length).toBe(Math.round((length * to) / from))
    }
  })

  it.each(ratios)("keeps a sine's frequency, level and instant from %s to %s Hz", (from, to) => {
    const lower = Math.min(from, to) / 2
    const worst = { gain: 0, kept: Number.NEGATIVE_INFINITY }
    for (const frequency of [997, 0.5 * lower, 0.9 * lower]) {
      const input = sine(frequency, from, Math.round(from * 2))
      const [out = new Float32Array(0)] = resample([input], from, to)
      // Sample k is at k / to: the sine as it should be there, with nothing before it.
      const expected = sine(frequency, to, out.length)
      const margin = Math.ceil(64 * Math.max(1, to / from)) * 2
      const gain = 20 * Math.log10(level(out, margin) / level(expected, margin))
      expect(Math.abs(gain)).toBeLessThan(frequency < 0.8 * lower ? 0.05 : 0.1)
      const kept = residue(
        [out.subarray(margin, out.length - margin)],
        [expected.subarray(margin, out.length - margin)],
      )
      expect(kept).toBeLessThan(-80)
      worst.gain = Math.max(worst.gain, Math.abs(gain))
      worst.kept = Math.max(worst.kept, kept)
    }
    console.log(
      `resample ${from} → ${to} Hz: sines within ${worst.gain.toFixed(4)} dB, off the ideal by ${worst.kept.toFixed(1)} dB`,
    )
  })

  it.each([
    [44_100, 48_000],
    [24_000, 48_000],
    [22_050, 48_000],
    [52_917, 48_000],
    [48_000, 44_100],
  ])("mirrors and folds nothing into the band from %s to %s Hz, 90 dB down", (from, to) => {
    const lower = Math.min(from, to) / 2
    // A sweep in steps up to 0.9 of the lower Nyquist, each step's spectrum on its own.
    let worst = Number.NEGATIVE_INFINITY
    for (const step of [0.3, 0.5, 0.7, 0.8, 0.85, 0.9]) {
      const frequency = step * lower
      const [out = new Float32Array(0)] = resample([sine(frequency, from, Math.round(from * 1.5))], from, to)
      worst = Math.max(worst, spurious(out, to, frequency))
    }
    console.log(`resample ${from} → ${to} Hz: images and aliases ${worst.toFixed(1)} dB`)
    expect(worst).toBeLessThan(-90)
  })

  it.each([
    [96_000, 48_000],
    [96_000, 44_100],
    [52_917, 44_100],
  ])("stops what's past the new Nyquist from %s to %s Hz, 90 dB down", (from, to) => {
    // Above 1.1 of the new Nyquist, where nothing may fold back into the band that's kept.
    let worst = Number.NEGATIVE_INFINITY
    for (const frequency of [1.1 * (to / 2), 0.95 * (from / 2)]) {
      const input = sine(frequency, from, Math.round(from * 1.5))
      const [out = new Float32Array(0)] = resample([input], from, to)
      const margin = 256
      worst = Math.max(worst, 20 * Math.log10(level(out, margin) / level(input, margin)))
    }
    console.log(`resample ${from} → ${to} Hz: past the band ${worst.toFixed(1)} dB`)
    expect(worst).toBeLessThan(-90)
  })

  it.effect.each([
    { from: 44_100, to: 48_000 },
    { from: 24_000, to: 48_000 },
    { from: 22_050, to: 48_000 },
  ])("sounds as FFmpeg's aresample does from $from to $to Hz", ({ from, to }) =>
    Effect.gen(function* () {
      const input = banded(4, from)
      const reference = yield* throughFfmpeg(
        [{ channels: input, sampleRate: from }],
        "[0:a]aformat=sample_rates=48000[out]",
      )
      const output = resample(input, from, to)
      // Away from the ends, where FFmpeg's start and its flush differ from a clip's silence around it.
      const margin = 4800
      const middle = (channels: ReadonlyArray<Float32Array>) =>
        channels.map((samples) => samples.subarray(margin, (output[0]?.length ?? 0) - margin))
      const left = residue(middle(output), middle(reference))
      console.log(`resample ${from} → ${to} Hz against FFmpeg: ${left.toFixed(1)} dB`)
      expect(left).toBeLessThan(-60)
    }).pipe(Effect.provide(services)),
  )
})

/**
 * A stereo programme with nothing at or above 0.85 of Nyquist: a chord, a low sweep, and a hundred
 * partials spread up the band in place of noise, so both resamplers keep all of it.
 */
const banded = (seconds: number, sampleRate: number): ReadonlyArray<Float32Array> =>
  [1, 2].map((ear) => {
    const samples = new Float32Array(Math.round(seconds * sampleRate))
    const partials = Array.from({ length: 100 }, (_, index) => ({
      frequency: 60 + ((index + 0.37 * ear) / 100) * (0.85 * (sampleRate / 2) - 60),
      phase: (index * 2.399 + ear) % (2 * Math.PI),
    }))
    for (let index = 0; index < samples.length; index++) {
      const t = index / sampleRate
      const sweep = Math.sin(2 * Math.PI * (40 * t + (4000 * t * t) / (2 * seconds)))
      const chord = [220, 277.18, 329.63].reduce((sum, hz) => sum + Math.sin(2 * Math.PI * hz * t), 0) / 3
      let noise = 0
      for (const { frequency, phase } of partials) noise += Math.sin(2 * Math.PI * frequency * t + phase)
      samples[index] = 0.45 * chord + 0.25 * sweep + 0.01 * noise
    }
    return samples
  })
