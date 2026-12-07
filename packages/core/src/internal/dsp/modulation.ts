import { type Channels, type Param, paramAt } from "./filters.ts"

// `Mix.chorus` and `Mix.phaser`, the textbook forms of each (Zölzer, "DAFX", 2nd ed., §2.4 and §3.3;
// Dattorro, "Effect Design, Part 2: Delay-Line Modulation and Chorus", JAES 45(10), 1997): a sine,
// its own LFO, sways a delay or a band of allpass filters, and what comes out is mixed with what went
// in. The LFO's phase is added up a sample at a time, so a rate that moves bends it without a jump.

/** The LFO's phase at each of `length` samples, `frequency` cycles a second, starting at 0. */
const phases = (length: number, frequency: Param, sampleRate: number): Float64Array => {
  const rateAt = paramAt(frequency)
  const out = new Float64Array(length)
  let phase = 0
  for (let index = 0; index < length; index++) {
    out[index] = phase
    phase += (2 * Math.PI * rateAt(index)) / sampleRate
  }
  return out
}

const longest = (channels: Channels) => channels.reduce((length, samples) => Math.max(length, samples.length), 0)

// A copy is this late in the middle of its sway, and sways this far either way at a depth of 1: late
// enough to be heard as a second voice, not an echo, as Dattorro's chorus is.
const late = 0.015
const sway = 0.005

/** How many samples longer a chorus gives a sound back than it took it: its latest copy's room. */
export const chorusTail = (sampleRate: number): number => Math.ceil((late + sway) * sampleRate) + 2

/**
 * `samples` read `delay` samples back from `index`, between samples by a cubic through the four
 * around it, Catmull-Rom's, smooth enough that a sweeping delay doesn't buzz.
 */
const delayed = (samples: Float32Array, index: number, delay: number) => {
  const at = index - delay
  const base = Math.floor(at)
  const t = at - base
  const [y0, y1, y2, y3] = [samples[base - 1] ?? 0, samples[base] ?? 0, samples[base + 1] ?? 0, samples[base + 2] ?? 0]
  return y1 + 0.5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)))
}

/**
 * Two copies of the sound, `late` and swaying by up to `sway` at `depth`, `frequency` times a second,
 * a quarter of a cycle apart, one in each ear: what's heard is `wet` of them and the rest the sound
 * as it was, at equal power, as a reverb's wet is. One channel comes out as two, both copies of it;
 * two each copy their own.
 */
export const chorus = (
  channels: Channels,
  sampleRate: number,
  { depth, frequency, wet }: { readonly depth: Param; readonly frequency: Param; readonly wet: Param },
): Channels => {
  const [left, right = left] = channels
  if (left === undefined || right === undefined) return []
  const length = longest(channels) + chorusTail(sampleRate)
  const phase = phases(length, frequency, sampleRate)
  const [depthAt, wetAt] = [paramAt(depth), paramAt(wet)]
  const [toLeft, toRight] = [new Float32Array(length), new Float32Array(length)]
  for (let index = 0; index < length; index++) {
    const [swaying, turn, at] = [depthAt(index) * sway * sampleRate, (wetAt(index) * Math.PI) / 2, phase[index] ?? 0]
    const [dry, copies] = [Math.cos(turn), Math.sin(turn)]
    const centre = late * sampleRate
    const toThe = (samples: Float32Array, offset: number) =>
      dry * (samples[index] ?? 0) + copies * delayed(samples, index, centre + swaying * Math.sin(at + offset))
    toLeft[index] = toThe(left, 0)
    toRight[index] = toThe(right, Math.PI / 2)
  }
  return [toLeft, toRight]
}

// Six first-order allpasses give three notches; their corner sways about 1 kHz by up to three octaves
// either way at a depth of 1, from 125 Hz to 8 kHz.
const stages = 6
const middle = 1000
const octaves = 3

/**
 * The sound mixed half and half with itself through `stages` allpasses whose corner sways
 * `frequency` times a second, as far as `depth` takes it: where the allpasses turn it half a cycle, the two cancel
 * in a notch, and the notches sweep. Its channels go through the same sway.
 */
export const phaser = (
  channels: Channels,
  sampleRate: number,
  { depth, frequency }: { readonly depth: Param; readonly frequency: Param },
): Channels => {
  const length = longest(channels)
  const phase = phases(length, frequency, sampleRate)
  const depthAt = paramAt(depth)
  // Each sample's allpass coefficient, shared by every channel: (tan(πf/fs) - 1) / (tan(πf/fs) + 1).
  const coefficients = new Float64Array(length)
  for (let index = 0; index < length; index++) {
    const lfo = (1 - Math.cos(phase[index] ?? 0)) / 2
    const corner = Math.min(0.45 * sampleRate, middle * 2 ** (depthAt(index) * octaves * (2 * lfo - 1)))
    const t = Math.tan((Math.PI * corner) / sampleRate)
    coefficients[index] = (t - 1) / (t + 1)
  }
  return channels.map((samples) => {
    const out = new Float32Array(samples.length)
    const inputs = new Float64Array(stages)
    const outputs = new Float64Array(stages)
    for (let index = 0; index < samples.length; index++) {
      const a = coefficients[index] ?? 0
      const dry = samples[index] ?? 0
      let x = dry
      for (let stage = 0; stage < stages; stage++) {
        const y = a * x + (inputs[stage] ?? 0) - a * (outputs[stage] ?? 0)
        inputs[stage] = x
        outputs[stage] = y
        x = y
      }
      out[index] = 0.5 * dry + 0.5 * x
    }
    return out
  })
}
