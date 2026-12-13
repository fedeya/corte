import { describe, expect, it } from "@effect/vitest"
import { chorus, phaser } from "../src/dsp/modulation.ts"
import { gate, loudness } from "../src/dsp/dynamics.ts"
import { echo, lowpass, shelf, width, crush } from "../src/dsp/filters.ts"
import { pitch } from "../src/dsp/pitch.ts"
import { sampleRate } from "../src/signal.ts"
import { sine } from "../../../tests/fixtures/sine.ts"

/** The level of `samples` from `from` to `to` seconds, as the root of their mean square. */
const rms = (samples: Float32Array | undefined, from = 0.25, to = 0.75) => {
  const [start, end] = [Math.round(from * sampleRate), Math.round(to * sampleRate)]
  let sum = 0
  for (let index = start; index < end; index++) sum += (samples?.[index] ?? 0) ** 2
  return Math.sqrt(sum / (end - start))
}

const decibels = (ratio: number) => 20 * Math.log10(ratio)

/** How many times `samples` crosses zero upward each second, from `from` to `to` seconds: a sine's frequency. */
const frequencyOf = (samples: Float32Array | undefined, from: number, to: number) => {
  let crossings = 0
  for (let index = Math.round(from * sampleRate) + 1; index < Math.round(to * sampleRate); index++) {
    if ((samples?.[index - 1] ?? 0) < 0 && (samples?.[index] ?? 0) >= 0) crossings++
  }
  return crossings / (to - from)
}

describe("steady filter settings", () => {
  it("raise or lower what's below or above a shelf's frequency, and leave the other side", () => {
    const low = (frequency: number) =>
      decibels(
        rms(shelf([sine(frequency)], sampleRate, { frequency: 200, gain: 12, high: false })[0]) / rms(sine(frequency)),
      )
    expect(low(40)).toBeCloseTo(12, 0)
    expect(low(5000)).toBeCloseTo(0, 1)
    const high = (frequency: number) =>
      decibels(
        rms(shelf([sine(frequency)], sampleRate, { frequency: 4000, gain: -12, high: true })[0]) / rms(sine(frequency)),
      )
    expect(high(15_000)).toBeCloseTo(-12, 0)
    expect(high(100)).toBeCloseTo(0, 1)
  })

  it("cancels a phaser's notch, and lets what's far from it through", () => {
    // At a depth of 0, its allpasses stay at 1 kHz, where six of them turn a sine half a cycle.
    const through = (frequency: number) =>
      decibels(rms(phaser([sine(frequency)], sampleRate, { depth: 0, frequency: 0.5 })[0]) / rms(sine(frequency)))
    expect(through(1000)).toBeLessThan(-40)
    expect(through(60)).toBeGreaterThan(-1)
  })

  it("gates what's quieter than its threshold, after its release, and lets what's louder through", () => {
    const quiet = gate([sine(220, 1, 0.01)], sampleRate, { threshold: -30, release: 0.05 })[0]
    expect(rms(quiet)).toBe(0)
    const loud = gate([sine(220, 1, 0.1)], sampleRate, { threshold: -30, release: 0.05 })[0]
    expect(rms(loud)).toBeCloseTo(rms(sine(220, 1, 0.1)), 6)
  })

  it("leaves silence alone at any target loudness", () => {
    expect(loudness([new Float32Array(sampleRate)], -20)[0]?.every((sample) => sample === 0)).toBe(true)
  })

  it("narrows two channels to one at a width of 0 and widens their sides at 2", () => {
    const [left, right] = [sine(300), sine(300, 1, 0.1)]
    const [narrowLeft, narrowRight] = width([left, right], 0)
    expect(narrowLeft).toEqual(narrowRight)
    const [wideLeft, wideRight] = width([left, right], 2)
    const index = 1000
    const [middle, side] = [
      ((left[index] ?? 0) + (right[index] ?? 0)) / 2,
      ((left[index] ?? 0) - (right[index] ?? 0)) / 2,
    ]
    expect(wideLeft?.[index]).toBeCloseTo(middle + 2 * side, 6)
    expect(wideRight?.[index]).toBeCloseTo(middle - 2 * side, 6)
    // One channel has no width to change.
    expect(width([left], 2)).toEqual([left])
  })

  it("makes two channels of one with a chorus, its copies swaying apart", () => {
    const [left, right] = chorus([sine(440)], sampleRate, { depth: 1, frequency: 0.8, wet: 0.5 })
    expect(left).toBeDefined()
    expect(right).toBeDefined()
    expect(rms(left)).toBeGreaterThan(0.1)
    expect(left).not.toEqual(right)
  })

  it("throws an echo's repeats left and right in turn with its spread, the first to the left", () => {
    const click = new Float32Array(sampleRate)
    click[0] = 1
    const [left, right] = echo([click], sampleRate, { delay: 0.1, decay: 0.5, repeats: 4, level: 0.9, spread: 1 })
    const step = 0.1 * sampleRate
    // The sound itself in the middle, as much in each ear; then left, right, left.
    expect(left?.[0]).toBeCloseTo(right?.[0] ?? 0, 9)
    expect(left?.[step]).toBeCloseTo(0.9 * 0.5 * Math.SQRT2, 6)
    expect(right?.[step]).toBeCloseTo(0, 6)
    expect(left?.[2 * step]).toBeCloseTo(0, 6)
    expect(right?.[2 * step]).toBeCloseTo(0.9 * 0.25 * Math.SQRT2, 6)
    // With no spread and all wet, the echo it always was.
    const [plain] = echo([click], sampleRate, { delay: 0.1, decay: 0.5, repeats: 4, level: 0.9 })
    expect(plain?.[step]).toBeCloseTo(0.45, 6)
  })
})

describe("moving filter controls", () => {
  it("sweeps a lowpass's frequency along its points, a frequency moving by octaves", () => {
    // From 400 Hz to 12 kHz over a second: a 5 kHz sine is cut early on and through by the end.
    const swept = lowpass([sine(5000, 1)], sampleRate, (index) => 400 * 30 ** (index / sampleRate))
    expect(decibels(rms(swept[0], 0.05, 0.15) / rms(sine(5000)))).toBeLessThan(-20)
    expect(decibels(rms(swept[0], 0.9, 1) / rms(sine(5000)))).toBeGreaterThan(-1)
  })

  it("steps a crush's bits from one whole number to the next", () => {
    const ramp = Float32Array.from({ length: 100 }, (_, index) => index / 100)
    const [stepped] = crush([ramp], { bits: (index) => (index < 50 ? 2 : 3.4), hold: 1 })
    expect(new Set(stepped?.slice(0, 50)).size).toBeLessThanOrEqual(3)
    // 3.4 bits are 3: steps of a quarter.
    expect([...(stepped?.slice(50) ?? [])].every((sample) => (sample * 4) % 1 === 0)).toBe(true)
  })

  it("slides a pitch along its points and keeps the sound as long", () => {
    const sound = sine(440, 2)
    const [slid] = pitch([sound], (index) => (index < sampleRate ? 0 : 12), sampleRate)
    expect(slid?.length).toBe(sound.length)
    expect(frequencyOf(slid, 0.2, 0.8)).toBeCloseTo(440, -1)
    expect(frequencyOf(slid, 1.2, 1.8)).toBeCloseTo(880, -1)
  })
})
