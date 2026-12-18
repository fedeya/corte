import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { pitch, stretch } from "../src/dsp/pitch.ts"
import { resample } from "@corte/runtime/Resample"
import { programme, throughFfmpeg } from "../../../tests/fixtures/through-ffmpeg.ts"
import { services } from "../../../tests/support.ts"

// `Mix.pitch` held to what a voice needs of it: the pitch moved by as many semitones as asked, the
// length kept, the level FFmpeg's chain gave, and no clicks at the seams.

const sampleRate = 48_000
const shifts = [-9, -2, 5, 12]

const sine = (frequency: number, length: number) =>
  Float32Array.from({ length }, (_, index) => 0.5 * Math.sin((2 * Math.PI * frequency * index) / sampleRate))

/** A sine's frequency, from the time between its first and last upward zero crossings away from the ends. */
const frequency = (samples: Float32Array) => {
  let [first, last, crossings] = [-1, -1, 0]
  for (let index = 4800; index < samples.length - 4800; index++) {
    const [before, after] = [samples[index - 1] ?? 0, samples[index] ?? 0]
    if (before < 0 && after >= 0) {
      const at = index - 1 + before / (before - after)
      if (first < 0) first = at
      else crossings++
      last = at
    }
  }
  return (crossings * sampleRate) / (last - first)
}

const rms = (channels: ReadonlyArray<Float32Array>, length: number) => {
  let sum = 0
  for (const samples of channels) for (let index = 0; index < length; index++) sum += (samples[index] ?? 0) ** 2
  return Math.sqrt(sum / (length * channels.length))
}

/** The largest step from one sample to the next: a click is a step no voice makes. */
const jump = (samples: Float32Array) => {
  let largest = 0
  for (let index = 1; index < samples.length; index++) {
    largest = Math.max(largest, Math.abs((samples[index] ?? 0) - (samples[index - 1] ?? 0)))
  }
  return largest
}

/**
 * Something like a voice saying syllables: a pulse train at 120 Hz through two formants, an /a/'s
 * at 700 and 1220 Hz, on for 220 ms and off for 110, each syllable faded in and out over 20 ms.
 */
const voice = (seconds: number) => {
  const length = Math.round(seconds * sampleRate)
  const excitation = Float64Array.from({ length }, (_, index) => (index % Math.round(sampleRate / 120) === 0 ? 1 : 0))
  const resonate = (input: Float64Array, centre: number, bandwidth: number) => {
    const radius = Math.exp((-Math.PI * bandwidth) / sampleRate)
    const [a1, a2] = [2 * radius * Math.cos((2 * Math.PI * centre) / sampleRate), -radius * radius]
    const out = new Float64Array(input.length)
    for (let index = 0; index < input.length; index++) {
      out[index] = (1 - radius) * (input[index] ?? 0) + a1 * (out[index - 1] ?? 0) + a2 * (out[index - 2] ?? 0)
    }
    return out
  }
  const voiced = resonate(resonate(excitation, 700, 130), 1220, 70)
  const peak = voiced.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0)
  const [on, off, fade] = [0.22, 0.11, 0.02].map((part) => Math.round(part * sampleRate))
  return Float32Array.from(voiced, (sample, index) => {
    const at = index % ((on ?? 0) + (off ?? 0))
    const envelope =
      at >= (on ?? 0)
        ? 0
        : 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, at / (fade ?? 1), ((on ?? 0) - at) / (fade ?? 1)))
    return (0.5 * sample * envelope) / peak
  })
}

it.each([0.8, 1.1, 1.25])("retimes a take at %s× while preserving pitch and the requested sample count", (speed) => {
  const input = sine(220, sampleRate * 2)
  const length = Math.round(input.length / speed)
  const [result = new Float32Array(0)] = stretch([input], length, sampleRate)
  expect(result.length).toBe(length)
  expect(Math.abs(frequency(result) / 220 - 1)).toBeLessThan(0.005)
})

describe("pitch", () => {
  it.each(shifts)("keeps the length and moves a 440 Hz sine by %s semitones", (semitones) => {
    const input = sine(440, sampleRate * 2)
    const [out = new Float32Array(0), right = new Float32Array(0)] = pitch([input, input], semitones, sampleRate)
    expect(out.length).toBe(input.length)
    expect(right.length).toBe(input.length)
    const expected = 440 * 2 ** (semitones / 12)
    expect(Math.abs(frequency(out) / expected - 1)).toBeLessThan(0.005)
  })

  it.effect.each(shifts)("is as loud as FFmpeg's asetrate, aresample and atempo at %s semitones", (semitones) =>
    Effect.gen(function* () {
      const input = programme(4)
      const rate = Math.round(sampleRate * 2 ** (semitones / 12))
      const reference = yield* throughFfmpeg(
        [{ channels: input, sampleRate }],
        `[0:a]asetrate=${rate},aresample=${sampleRate},atempo=${(sampleRate / rate).toFixed(6)}[out]`,
      )
      const output = pitch(input, semitones, sampleRate)
      const length = Math.min(output[0]?.length ?? 0, reference[0]?.length ?? 0)
      const difference = 20 * Math.log10(rms(output, length) / rms(reference, length))
      console.log(
        `pitch ${semitones}: ${output[0]?.length} samples (FFmpeg ${reference[0]?.length}), ` +
          `${difference.toFixed(2)} dB from FFmpeg's level`,
      )
      expect(output[0]?.length).toBe(input[0]?.length)
      expect(Math.abs(difference)).toBeLessThan(0.5)
    }).pipe(Effect.provide(services)),
  )

  it.each(shifts)("makes no clicks in a voice at %s semitones", (semitones) => {
    const input = voice(3)
    const [out = new Float32Array(0)] = pitch([input], semitones, sampleRate)
    // A voice made higher has steeper waves, as many times steeper as it's higher: the step to beat is
    // the voice's own, at the new pitch, played without a seam.
    const rate = Math.round(sampleRate * 2 ** (semitones / 12))
    const [played = new Float32Array(0)] = resample([input], rate, sampleRate)
    const ratio = jump(out) / Math.max(jump(input), jump(played))
    console.log(
      `pitch ${semitones}: largest step ${(jump(out) / jump(input)).toFixed(2)}× the voice's, ` +
        `${(jump(out) / jump(played)).toFixed(2)}× the voice's played at the new pitch`,
    )
    expect(ratio).toBeLessThan(1.5)
  })

  it("cuts both channels at the same seams", () => {
    const input = voice(2)
    // Half as loud on the right, which halving keeps exact through every step: only other seams differ.
    const [left = new Float32Array(0), right = new Float32Array(0)] = pitch(
      [input, input.map((sample) => sample / 2)],
      5,
      sampleRate,
    )
    expect(left.every((sample, index) => sample / 2 === right[index])).toBe(true)
  })

  it.each(shifts)(
    "aligns a stereo sound whose channels are out of phase as well as one in phase, at %s semitones",
    (semitones) => {
      const input = sine(100, 2 * sampleRate)
      const inPhase = pitch([input, input], semitones, sampleRate)
      const outOfPhase = pitch([input, input.map((sample) => -sample)], semitones, sampleRate)
      const length = input.length
      // The same seams either way, so the same level: summed, the two channels would cancel and leave
      // the seams unaligned, and a 100 Hz sine half as loud.
      expect(rms(outOfPhase, length)).toBeCloseTo(rms(inPhase, length), 6)
      expect(outOfPhase[1]?.every((sample, index) => sample === -(outOfPhase[0]?.[index] ?? 0))).toBe(true)
    },
  )
})
