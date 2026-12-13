import { expect, it } from "@effect/vitest"
import { analyse, bands, fromByte, onsetsOf, sampleFromByte } from "../src/analysis.ts"
import { sampleRate } from "../src/signal.ts"
import { samples } from "../src/synth.ts"

it("uses the supplied sample boundaries for unequal windows", () => {
  const signal = new Float32Array(3203)
  signal.fill(0.5, 1602)
  const { reading } = analyse([signal], { frames: 2, sampleAt: (frame) => Math.round(frame * 1601.6) })
  expect(Array.from(reading.levels, fromByte)).toEqual([-120, -3])
  expect(reading.spectrum.length).toBe(2 * bands)
  expect(reading.waveform.length).toBe(2 * Math.ceil(3203 / 48))
  expect(sampleFromByte(reading.waveform.at(-1) ?? 0)).toBeCloseTo(0.5, 2)
})

it("finds the same hits when reading a band on its own and with a spectrum", () => {
  const hz = { from: 100, to: 8000 }
  const beat = samples(1, (age, noise) => (age % 0.5 < 0.08 ? noise() : 0), 23)
  const { onsets } = analyse([beat], { frames: 25, sampleAt: (frame) => (frame * sampleRate) / 25, hz })
  expect(onsets).toEqual(onsetsOf([beat], hz))
  expect(onsets.some((second) => Math.abs(second - 0.5) < 0.03)).toBe(true)
})

it("restarts seeded noise and measures age in samples at the mix rate", () => {
  const render = (seed: number) =>
    samples(3 / sampleRate, (age, noise) => (age === 0 ? noise() : age * sampleRate), seed)
  const sound = render(42)
  expect(sound).toEqual(render(42))
  expect(sound[0]).not.toBe(render(43)[0])
  expect(sound.slice(1)).toEqual(Float32Array.of(Math.tanh(1), Math.tanh(2)))
})
