import { expect, it } from "@effect/vitest"
import * as Meter from "../src/audio/loudness.ts"

const wave = Float32Array.from({ length: 48_000 }, (_, i) => Math.sin((2 * Math.PI * 1000 * i) / 48_000))

it("makes the same gate decision for the file and every partition of the mix", () => {
  // This tone straddled the two filters' rounding at the absolute gate.
  const edge = wave.map((sample) => sample * 0.000446868545)
  const tone = wave.map((sample) => sample * 0.1)
  for (const channels of [[edge], [tone, edge], [tone.subarray(0, 10_021)], [tone.subarray(0, 0)]]) {
    const length = channels[0]?.length ?? 0
    const whole = Meter.measure(channels).loudness
    for (const size of [17, 4096, 4800, 19_200]) {
      const meter = Meter.metering()
      for (let start = 0; start < length; start += size) {
        meter.push(
          channels.map((samples) => samples.subarray(start, start + size)),
          Math.min(length - start, size),
        )
      }
      expect(meter.integrated()).toBe(whole)
    }
  }
  expect(Meter.measure([tone]).loudness).toBeCloseTo(-23.003638, 5)
  expect(Meter.measure([edge]).loudness).toBe(-Infinity)
})

it("keeps every nonzero background in the dialogue margin, even below the programme gate", () => {
  const voice = [wave.map((sample) => sample * 0.1)]
  const over = (gain: number) => Meter.over(voice, [wave.map((sample) => sample * gain)], 0, wave.length)
  for (const gain of [0.0005, 0.0004, 5e-14]) {
    expect(over(gain).margin).toBeCloseTo(20 * Math.log10(0.1 / gain), 4)
  }
  expect(over(0)).toMatchObject({ under: -Infinity, margin: Infinity })
  expect(Meter.over([new Float32Array(wave.length)], voice, 0, wave.length)).toEqual({
    voice: -Infinity,
    under: -Infinity,
    margin: -Infinity,
  })
})
