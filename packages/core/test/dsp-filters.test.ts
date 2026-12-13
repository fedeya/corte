import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { crush, drive, echo, equalizer, highpass, lowpass, tremolo } from "../src/internal/dsp/filters.ts"
import * as NativeAudio from "../src/internal/native-audio.ts"
import { reverb } from "../src/internal/dsp/reverb.ts"
import { programme, residue, throughFfmpeg } from "../../../tests/fixtures/through-ffmpeg.ts"
import { services } from "../../../tests/support.ts"

// The mix's simple filters: held to their definitions, and where the definition is the one FFmpeg
// uses too, to FFmpeg's output, run as a program.

const sampleRate = 48_000
const seconds = 4

const against = (graph: string, actual: (input: ReadonlyArray<Float32Array>) => ReadonlyArray<Float32Array>) =>
  Effect.gen(function* () {
    const input = programme(seconds)
    const reference = yield* throughFfmpeg([{ channels: input, sampleRate }], `[0:a]${graph}[out]`)
    const output = actual(input)
    expect(output[0]?.length).toBe(reference[0]?.length)
    return residue(output, reference)
  }).pipe(Effect.provide(services))

describe("filters", () => {
  it.effect.each([80, 1200, 9000])("passes high at %s Hz, as FFmpeg's highpass does", (frequency) =>
    Effect.gen(function* () {
      const level = yield* against(`highpass=f=${frequency}:poles=2`, (input) => highpass(input, sampleRate, frequency))
      expect(level).toBeLessThan(-60)
    }),
  )

  it.effect.each([300, 3400, 16_000])("passes low at %s Hz, as FFmpeg's lowpass does", (frequency) =>
    Effect.gen(function* () {
      const level = yield* against(`lowpass=f=${frequency}:poles=2`, (input) => lowpass(input, sampleRate, frequency))
      expect(level).toBeLessThan(-60)
    }),
  )

  it.effect.each([
    { frequency: 1000, gain: 6, octaves: 1 },
    { frequency: 250, gain: -9, octaves: 2 },
    { frequency: 4000, gain: 3, octaves: 0.5 },
  ])(
    "lifts $frequency Hz by $gain dB, $octaves octaves wide, as FFmpeg's equalizer does",
    ({ frequency, gain, octaves }) =>
      Effect.gen(function* () {
        const level = yield* against(`equalizer=f=${frequency}:t=o:w=${octaves}:g=${gain}`, (input) =>
          equalizer(input, sampleRate, { frequency, octaves, gain }),
        )
        expect(level).toBeLessThan(-60)
      }),
  )

  it.each([
    [5, 0.5],
    [11, 0.9],
  ])("swings between full and 1 - depth with tremolo at %s Hz, depth %s", (frequency, depth) => {
    const ones = [new Float32Array(sampleRate).fill(1)]
    const [out] = tremolo(ones, sampleRate, { frequency, depth })
    expect(out?.[0]).toBeCloseTo(1, 6)
    // Half a period in, at its lowest.
    expect(out?.[Math.round(sampleRate / frequency / 2)]).toBeCloseTo(1 - depth, 4)
    expect(Math.min(...(out ?? []))).toBeGreaterThanOrEqual(1 - depth - 1e-6)
  })

  it.each([
    [8, 6],
    [4, 2.2],
    [12, 1],
  ])("crushes to %s bits, holding each sample for %s", (bits, hold) => {
    const [input] = programme(1)
    const [out] = crush(input === undefined ? [] : [input], { bits, hold })
    const levels = new Set(out)
    // Signed steps either side of zero, and zero.
    expect(levels.size).toBeLessThanOrEqual(2 ** bits + 1)
    for (const level of levels) {
      expect(Math.abs(level * 2 ** (bits - 1) - Math.round(level * 2 ** (bits - 1)))).toBeLessThan(1e-3)
    }
    // A new value no more often than every `hold` samples on average.
    let changes = 0
    for (let index = 1; index < (out?.length ?? 0); index++) if (out?.[index] !== out?.[index - 1]) changes++
    expect(changes).toBeLessThanOrEqual(Math.ceil((out?.length ?? 0) / hold))
  })

  it.effect.each([0.2, 0.6, 1])("drives as a tanh soft clipper at amount %s, as FFmpeg's asoftclip does", (amount) =>
    Effect.gen(function* () {
      const gain = 1 + 15 * amount
      const makeup = 1 / Math.sqrt(gain)
      const level = yield* against(`volume=${gain},asoftclip=type=tanh,volume=${makeup}`, (input) =>
        drive(input, { gain, makeup }),
      )
      expect(level).toBeLessThan(-60)
    }),
  )

  it("echoes an impulse as copies at each delay, each decayed from the one before", () => {
    const impulse = new Float32Array(100)
    impulse[0] = 1
    const [out] = echo([impulse], sampleRate, { delay: 0.01, decay: 0.5, repeats: 4, level: 0.9 })
    expect(out?.length).toBe(100 + 480 * 4)
    for (const copy of [0, 1, 2, 3, 4]) expect(out?.[copy * 480]).toBeCloseTo(0.9 * 0.5 ** copy, 6)
    expect(out?.reduce((sum, sample) => sum + Math.abs(sample), 0)).toBeCloseTo(
      0.9 * (1 + 0.5 + 0.25 + 0.125 + 0.0625),
      6,
    )
  })
})

describe("reverb", () => {
  it.effect("reproduces every float across silent blocks, changes of FFT size and moving wet levels", () =>
    Effect.gen(function* () {
      const native = yield* NativeAudio.audio
      if (native?.convolve === undefined) return yield* Effect.die("Missing native convolution")
      // The impulse at a block's end must ring through the next, silent block.
      // Halfway through the following block the signal starts again.
      for (const tail of [0.1, 0.25, 1.6, 0.1]) {
        const block = Math.round(tail * sampleRate)
        const samples = new Float32Array(3 * block + 7)
        samples[block - 1] = 0.75
        for (let i = Math.floor(block * 2.5); i < samples.length; i++) samples[i] = 0.35 * Math.sin(0.07 * i)
        const channels = [samples, samples.slice().reverse()]
        const options = { tail, wet: tail === 0.25 ? (index: number) => index / samples.length : 0.6 }
        const expected = reverb(channels, sampleRate, options)
        const actual = reverb(channels, sampleRate, options, native.convolve)
        expect(actual).toHaveLength(2)
        for (const [channel, output] of actual.entries()) {
          expect(output.length).toBe(samples.length + block)
          expect(output[block]).not.toBe(0)
          expect(output.every((sample, i) => Object.is(sample, expected[channel]?.[i]))).toBe(true)
        }
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect.each([
    { tail: 0.8, wet: 0.3 },
    { tail: 2.5, wet: 0.5 },
    { tail: 1.234, wet: 1 },
  ])("rings as the old graph's afir did with a $tail s tail, $wet wet", ({ tail, wet }) =>
    Effect.gen(function* () {
      const decay = Math.log(1000) / tail
      const scale = 1 / Math.sqrt((sampleRate * tail) / (3 * 2 * Math.log(1000)))
      const ear = (seed: number) => {
        const wave = `sin(n*12.9898+${(78.233 * seed).toFixed(3)})*43758.5453`
        return `((${wave}-floor(${wave}))*2-1)*${scale.toPrecision(6)}*exp(-${decay.toFixed(6)}*t)`
      }
      const [dry, space] = [Math.cos((wet * Math.PI) / 2), Math.sin((wet * Math.PI) / 2)]
      const level = yield* against(
        `apad=pad_dur=${tail.toFixed(3)},asplit=2[dry][send];` +
          `aevalsrc=exprs='${ear(1)}|${ear(2)}':s=${sampleRate}:d=${tail.toFixed(3)},` +
          `aformat=sample_fmts=fltp:channel_layouts=stereo[space];` +
          `[send][space]afir=irnorm=-1[wet];` +
          `[dry][wet]amix=inputs=2:normalize=0:weights=${dry.toFixed(4)} ${space.toFixed(4)}`,
        (input) => reverb(input, sampleRate, { tail, wet }),
      )
      expect(level).toBeLessThan(-60)
    }),
  )
})
