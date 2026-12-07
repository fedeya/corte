import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { limiter, limiting } from "../packages/core/src/internal/dsp/limiter.ts"
import { truePeak } from "../packages/core/src/internal/loudness.ts"
import { programme, residue, throughFfmpeg } from "./fixtures/through-ffmpeg.ts"
import { services } from "./support.ts"

// The mix's last stage held to its ceiling between samples, and to how FFmpeg's alimiter, which the
// mix ran before, made it sound, with the settings soundtrack.ts gave FFmpeg.

const sampleRate = 48_000
const settings = { ceiling: 0.84, attack: 4, release: 65 }
const ceilingDb = 20 * Math.log10(settings.ceiling)
const old = "aresample=192000,alimiter=limit=0.84:attack=4:release=65:level=false:latency=true,aresample=48000"

const pushed = (input: ReadonlyArray<Float32Array>, by: number) =>
  input.map((samples) => samples.map((sample) => sample * by))

/** The level of each 100 ms of the channels together, in dB. */
const shortTerm = (channels: ReadonlyArray<Float32Array>): ReadonlyArray<number> => {
  const window = sampleRate / 10
  const length = Math.min(...channels.map((samples) => samples.length))
  return Array.from({ length: Math.floor(length / window) }, (_, at) => {
    let sum = 0
    for (const samples of channels) {
      for (let index = at * window; index < (at + 1) * window; index++) sum += (samples[index] ?? 0) ** 2
    }
    return 10 * Math.log10(sum / (window * channels.length) + 1e-12)
  })
}

const percentile = (values: ReadonlyArray<number>, fraction: number) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))] ?? 0
}

describe("limiter", () => {
  it.each([0.9, 1.6, 3, 10])("holds a programme pushed by %s under the ceiling between samples", (by) => {
    const out = limiter(pushed(programme(6), by), sampleRate, settings)
    expect(out[0]?.length).toBe(6 * sampleRate)
    expect(truePeak(out)).toBeLessThanOrEqual(ceilingDb + 0.05)
  })

  it("leaves a clip whose true peak is under the ceiling as it is", () => {
    const input = pushed(programme(6), 0.5)
    expect(truePeak(input)).toBeLessThan(ceilingDb)
    const out = limiter(input, sampleRate, settings)
    for (const [channel, samples] of input.entries()) expect(out[channel]).toEqual(samples)
  })

  it.effect.each([1.6, 3, 10])("sounds as FFmpeg's alimiter did on a programme pushed by %s", (by) =>
    Effect.gen(function* () {
      const input = pushed(programme(6), by)
      const reference = yield* throughFfmpeg([{ channels: input, sampleRate }], `[0:a]${old}[out]`)
      const out = limiter(input, sampleRate, settings)
      const [ours, theirs] = [shortTerm(out), shortTerm(reference)]
      const differences = ours.map((level, at) => Math.abs(level - (theirs[at] ?? 0)))
      const [median, high] = [percentile(differences, 0.5), percentile(differences, 0.95)]
      console.log(
        `limiter at ${by}: short-term level ${median.toFixed(2)} dB apart (median), ${high.toFixed(2)} dB (95th);` +
          ` residue ${residue(out, reference).toFixed(1)} dB; true peak ${truePeak(out).toFixed(2)} dBTP,` +
          ` FFmpeg's ${truePeak(reference).toFixed(2)} dBTP`,
      )
      expect(median).toBeLessThan(0.5)
      expect(high).toBeLessThan(2)
    }).pipe(Effect.provide(services)),
  )

  it.each([0.5, 1.6, 10])("limits a programme pushed by %s the same in blocks of any size as all at once", (by) => {
    const input = pushed(programme(3.3), by)
    const length = input[0]?.length ?? 0
    const whole = limiter(input, sampleRate, settings)
    const streamed = input.map(() => new Float32Array(length))
    const stream = limiting(sampleRate, settings, { channels: 2, length }, (out, at, count) => {
      for (const [channel, target] of streamed.entries()) {
        target.set((out[channel] ?? new Float32Array(0)).subarray(0, count), at)
      }
    })
    const sizes = [1, 333, 4096, 17, 9000]
    for (let start = 0, turn = 0; start < length; turn++) {
      const count = Math.min(sizes[turn % sizes.length] ?? 1, length - start)
      stream.push(
        input.map((samples) => samples.subarray(start, start + count)),
        count,
      )
      start += count
    }
    stream.finish()
    expect(streamed).toEqual(whole)
  })
})
