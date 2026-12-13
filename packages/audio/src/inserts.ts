import { compress as compressor } from "./dsp/compressor.ts"
import * as Filters from "./dsp/filters.ts"
import type { Channels, Param } from "./dsp/filters.ts"
import { limiter } from "./dsp/limiter.ts"
import { type Convolve, reverb as reverberate } from "./dsp/reverb.ts"
import { sampleRate } from "./signal.ts"

// The controls whose units or range differ from the processor's. By the time they arrive here
// each is a constant or a function of a sample index. Only the caller knows the film's clock.
const mapped = (param: Param, map: (value: number) => number): Param =>
  typeof param === "number" ? map(param) : (index) => map(param(index))

/** Hold each sample for one period at the requested rate. */
export const crush = (channels: Channels, bits: Param, rate: Param) =>
  Filters.crush(channels, { bits, hold: mapped(rate, (hz) => Math.max(1, Math.min(250, sampleRate / hz))) })

/** Turn an amount from 0 to 1 into a threshold, ratio and makeup gain. */
export const compress = (channels: Channels, amount: Param) => {
  const settings = (value: number) => ({ threshold: -(6 + 24 * value), ratio: 1 + 9 * value, makeup: 12 * value })
  return compressor(
    channels,
    { sampleRate, knee: 9, attack: 5, release: 80, ...settings(typeof amount === "number" ? amount : 0) },
    typeof amount === "number" ? undefined : (index) => settings(amount(index)),
  )
}

/** A moving ceiling in dB follows the signal through a limiter at unity and back. */
export const limit = (channels: Channels, ceiling: Param) => {
  const timing = { attack: 4, release: 65 }
  if (typeof ceiling === "number") return limiter(channels, sampleRate, { ceiling: 10 ** (ceiling / 20), ...timing })
  const linear = (index: number) => 10 ** (ceiling(index) / 20)
  const held = limiter(
    channels.map((samples) => samples.map((sample, index) => sample / linear(index))),
    sampleRate,
    { ceiling: 1, ...timing },
  )
  return held.map((samples) => samples.map((sample, index) => sample * linear(index)))
}

/** Push into a soft clipper and bring the sound back near its own level. */
export const drive = (channels: Channels, amount: Param) => {
  const gain = mapped(amount, (value) => 1 + 15 * value)
  return Filters.drive(channels, { gain, makeup: mapped(gain, (value) => 1 / Math.sqrt(value)) })
}

const repeats = 4

/** Sample offsets used by the echo, including the direct sound. */
export const echoOffsets = (delay: number) => Filters.echoOffsets(delay, sampleRate, repeats)

/** Room for every repeat, including rounding at the sample boundary. */
export const echoTail = (delay: number) => repeats * (Math.ceil(delay * sampleRate) + 1)

/** An echo whose repeats can alternate between the two ears. */
export const echo = (
  channels: Channels,
  options: { readonly delay: number; readonly decay: Param; readonly spread: Param },
) => Filters.echo(channels, sampleRate, { ...options, repeats, level: 0.9 })

/** A room has a different response in each ear even when the source is mono. */
export const reverb = (channels: Channels, tail: number, wet: Param, convolve?: Convolve) => {
  const [mono] = channels
  const stereo = channels.length === 1 && mono !== undefined ? [mono, mono] : channels
  return reverberate(stereo, sampleRate, { tail, wet }, convolve)
}
