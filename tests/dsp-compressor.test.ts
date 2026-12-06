import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { compress, duck, reduction } from "../packages/core/src/internal/dsp/compressor.ts"
import { programme, residue, throughFfmpeg } from "./fixtures/through-ffmpeg.ts"

// The mix's compressor: its static curve and its ballistics held to what its settings say, and its
// sound held near FFmpeg's `acompressor` and `sidechaincompress`, which the mix used before, with
// the settings soundtrack.ts gave them.

const sampleRate = 48_000
// FFmpeg's default knee, 2.82843 as a ratio, twice the root of two: 9 dB wide.
const knee = 20 * Math.log10(2 * Math.SQRT2)

const decibels = (gain: number) => 20 * Math.log10(gain)

/** A stereo 1 kHz sine whose peak is `level(t)` dBFS at `t` seconds. */
const sine = (seconds: number, level: (t: number) => number): ReadonlyArray<Float32Array> => {
  const samples = new Float32Array(Math.round(seconds * sampleRate))
  for (let index = 0; index < samples.length; index++) {
    const t = index / sampleRate
    samples[index] = 10 ** (level(t) / 20) * Math.sin(2 * Math.PI * 1000 * t)
  }
  return [samples, samples.slice()]
}

/** The gain `key` gives each sample, in dB: a steady one ducked under it reads it out exactly. */
const gainOf = (key: ReadonlyArray<Float32Array>, settings: Parameters<typeof duck>[2]): Float64Array => {
  const ones = new Float32Array(key[0]?.length ?? 0).fill(1)
  const [gain = new Float32Array(0)] = duck([ones], key, settings)
  return Float64Array.from(gain, decibels)
}

/** Short-term levels, the RMS of both channels over each 100 ms, in dB. */
const shortTerm = (channels: ReadonlyArray<Float32Array>): ReadonlyArray<number> => {
  const window = sampleRate / 10
  const length = channels[0]?.length ?? 0
  const levels: Array<number> = []
  for (let start = 0; start + window <= length; start += window) {
    let sum = 0
    for (const samples of channels) {
      for (let index = start; index < start + window; index++) sum += (samples[index] ?? 0) ** 2
    }
    levels.push(10 * Math.log10(sum / (window * channels.length) + 1e-20))
  }
  return levels
}

const quantile = (values: ReadonlyArray<number>, q: number) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? Number.NaN
}

/** How far apart two renders' short-term levels are: the median and the 95th percentile, in dB. */
const apart = (actual: ReadonlyArray<Float32Array>, reference: ReadonlyArray<Float32Array>) => {
  const ours = shortTerm(actual)
  const theirs = shortTerm(reference)
  const differences = theirs.map((level, index) => Math.abs((ours[index] ?? Number.NaN) - level))
  return { median: quantile(differences, 0.5), p95: quantile(differences, 0.95), residue: residue(actual, reference) }
}

describe("compressor", () => {
  const settings = { sampleRate, threshold: -20, ratio: 4, knee, attack: 5, release: 80 }

  it.each([-40, -30, -25, -22, -20, -18, -15, -10, -5, 0])(
    "turns a steady sine at %s dBFS down by what the gain computer says",
    (level) => {
      const gain = gainOf(
        sine(1.5, () => level),
        settings,
      )
      const expected = -reduction(level, settings)
      // The last half second, long after the release has settled: every sample, ripple and all.
      for (const value of gain.subarray(sampleRate)) expect(Math.abs(value - expected)).toBeLessThan(0.1)
    },
  )

  it("reads the knee as the paper's quadratic, centred on the threshold", () => {
    expect(reduction(-40, settings)).toBe(0)
    expect(reduction(-20 - knee / 2, settings)).toBe(0)
    // At the threshold, a quarter of the knee's width times the ratio's share, halved.
    expect(reduction(-20, settings)).toBeCloseTo((0.75 * knee) / 8, 10)
    expect(reduction(-20 + knee / 2, settings)).toBeCloseTo((0.75 * knee) / 2, 10)
    expect(reduction(0, settings)).toBeCloseTo(15, 10)
  })

  // A step from -40 to -6 dBFS and back, well past a threshold of -30 at 10:1, so 21.6 dB of
  // reduction. The smooth branching detector alone reaches 63% of a step in exactly its time
  // constant; the level's mean square, two poles of 1.5 ms, rises and falls a little behind the
  // sine, so the attack is asserted between 1 and 1.4 times its setting and the release between 1
  // and 1.15 times its, where the reduction is a larger share of the step and the delay a smaller.
  it.each([
    [5, 80],
    [8, 150],
    [20, 300],
  ])("moves by 63%% about %s ms after a step up and %s ms after a step down", (attack, release) => {
    const step = { ...settings, threshold: -30, ratio: 10, attack, release }
    const gain = gainOf(
      sine(3, (t) => (t >= 1 && t < 2 ? -6 : -40)),
      step,
    )
    const full = reduction(-6, step)
    const crossing = (from: number, reached: (reducedBy: number) => boolean) => {
      for (let index = from; index < gain.length; index++) {
        if (reached(-(gain[index] ?? 0))) return ((index - from) / sampleRate) * 1000
      }
      return Number.POSITIVE_INFINITY
    }
    const up = crossing(sampleRate, (reducedBy) => reducedBy >= (1 - Math.exp(-1)) * full)
    const down = crossing(2 * sampleRate, (reducedBy) => reducedBy <= Math.exp(-1) * full)
    console.log(`step: attack ${attack} ms took ${up.toFixed(2)} ms, release ${release} ms took ${down.toFixed(2)} ms`)
    expect(up).toBeGreaterThanOrEqual(attack)
    expect(up).toBeLessThan(attack * 1.4)
    expect(down).toBeGreaterThanOrEqual(release)
    expect(down).toBeLessThan(release * 1.15)
  })

  it("compresses the channels together by one gain, made up after", () => {
    const input = programme(2)
    const output = compress(input, { ...settings, makeup: 6 })
    const gain = duck(
      input.map((samples) => samples.map(() => 1)),
      input,
      settings,
    )
    for (const [channel, samples] of output.entries()) {
      expect(samples.length).toBe(input[channel]?.length)
      for (let index = 0; index < samples.length; index += 997) {
        const expected = (input[channel]?.[index] ?? 0) * (gain[channel]?.[index] ?? 0) * 10 ** (6 / 20)
        expect(samples[index]).toBeCloseTo(expected, 6)
      }
    }
  })

  it("gives the main back full length, a short key counting as silence", () => {
    const main = programme(2)
    const key = programme(1).map((samples) => samples.map((sample) => sample * 4))
    const [left = new Float32Array(0)] = duck(main, key, { ...settings, release: 20 })
    expect(left.length).toBe(main[0]?.length)
    // Ducked while the key plays, and back to the main as it was a second after it stops.
    expect(left[sampleRate / 2]).not.toBeCloseTo(main[0]?.[sampleRate / 2] ?? 0, 4)
    for (let index = Math.round(1.5 * sampleRate); index < left.length; index += 101) {
      expect(left[index]).toBeCloseTo(main[0]?.[index] ?? 0, 6)
    }
  })

  const seconds = 10

  it.effect.each([0.25, 0.5, 1])("sounds as FFmpeg's acompressor did, at Mix.compress(%s)", (amount) =>
    Effect.gen(function* () {
      const input = programme(seconds)
      // As soundtrack.ts wrote it.
      const graph =
        `[0:a]acompressor=threshold=${(10 ** (-(6 + 24 * amount) / 20)).toFixed(5)}:ratio=${(1 + 9 * amount).toFixed(3)}:` +
        `attack=5:release=80:makeup=${(10 ** ((12 * amount) / 20)).toFixed(4)}[out]`
      const reference = yield* throughFfmpeg([{ channels: input, sampleRate }], graph)
      const output = compress(input, {
        sampleRate,
        threshold: -(6 + 24 * amount),
        ratio: 1 + 9 * amount,
        knee,
        attack: 5,
        release: 80,
        makeup: 12 * amount,
      })
      expect(output[0]?.length).toBe(reference[0]?.length)
      const { median, p95, residue: left } = apart(output, reference)
      console.log(
        `compress ${amount}: short-term levels ${median.toFixed(2)} dB apart (median), ${p95.toFixed(2)} dB (95th), residue ${left.toFixed(1)} dB`,
      )
      expect(median).toBeLessThan(1)
      expect(p95).toBeLessThan(3)
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("ducks as FFmpeg's sidechaincompress did, the music under the voices", () =>
    Effect.gen(function* () {
      const music = programme(seconds)
      // A programme gated on and off every second, as lines come and go.
      const voices = programme(seconds).map((samples) =>
        samples.map((sample, index) => (Math.floor(index / sampleRate) % 2 === 0 ? sample : 0)),
      )
      const reference = yield* throughFfmpeg(
        [
          { channels: music, sampleRate },
          { channels: voices, sampleRate },
        ],
        "[0:a][1:a]sidechaincompress=threshold=0.075:ratio=3:attack=8:release=150[out]",
      )
      const output = duck(music, voices, {
        sampleRate,
        threshold: decibels(0.075),
        ratio: 3,
        knee,
        attack: 8,
        release: 150,
      })
      // FFmpeg reads each input on its own thread and can end a few hundred samples early, as
      // soundtrack.ts says: compared over what it gave back.
      expect(output[0]?.length).toBe(music[0]?.length)
      const { median, p95, residue: left } = apart(output, reference)
      console.log(
        `duck: short-term levels ${median.toFixed(2)} dB apart (median), ${p95.toFixed(2)} dB (95th), residue ${left.toFixed(1)} dB`,
      )
      expect(median).toBeLessThan(1)
      expect(p95).toBeLessThan(3)
    }).pipe(Effect.provide(BunServices.layer)),
  )
})
