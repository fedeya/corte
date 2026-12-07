import FFT from "fft.js"
import type { Channels, Param } from "./filters.ts"

// `Mix.reverb`: a space's sound, made by convolving with one, as the FFmpeg graph corte mixed with
// before made it: noise in each ear, apart so it's wide, dying away by 60 dB over its tail, scaled
// so it carries the energy of what goes in. The noise is a hash of the sample and the ear, so it's
// the same on every render. The numbers are rounded as the graph wrote them, so a film sounds as it
// did.

/** One ear's impulse response: `length` samples of noise decaying over `seconds`. */
const ear = (seed: number, seconds: number, length: number, sampleRate: number): Float64Array => {
  const decay = Number((Math.log(1000) / seconds).toFixed(6))
  // Uniform noise has a power of a third, so this makes the response's energy one.
  const scale = Number((1 / Math.sqrt((sampleRate * seconds) / (3 * 2 * Math.log(1000)))).toPrecision(6))
  const phase = Number((78.233 * seed).toFixed(3))
  return Float64Array.from({ length }, (_, n) => {
    const wave = Math.sin(n * 12.9898 + phase) * 43_758.5453
    // FFmpeg made the response in doubles and handed it on as floats.
    return Math.fround(((wave - Math.floor(wave)) * 2 - 1) * scale * Math.exp(-decay * (n / sampleRate)))
  })
}

const nextPowerOfTwo = (value: number) => 2 ** Math.ceil(Math.log2(Math.max(2, value)))

/**
 * `samples` convolved with `response`, as long as `samples`: overlap-add, each block of the input
 * and the response transformed once, so a long tail costs a few transforms, not a product a sample.
 */
const convolve = (samples: Float32Array, response: Float64Array): Float32Array => {
  const out = new Float64Array(samples.length + response.length)
  // Blocks as long as the response, or the input when that's shorter, transformed at twice that.
  const block = Math.max(1024, Math.min(samples.length, response.length))
  const size = nextPowerOfTwo(block + response.length - 1)
  const fft = new FFT(size)
  const padded = new Float64Array(size)
  padded.set(response)
  const kernel = new Float64Array(size * 2)
  fft.realTransform(kernel, padded)
  const spectrum = new Float64Array(size * 2)
  const product = new Float64Array(size * 2)
  const result = new Float64Array(size * 2)
  for (let start = 0; start < samples.length; start += block) {
    padded.fill(0)
    padded.set(samples.subarray(start, Math.min(samples.length, start + block)))
    fft.realTransform(spectrum, padded)
    // The product of the bins up to Nyquist; the rest mirror them, as a real signal's do.
    for (let bin = 0; bin <= size / 2; bin++) {
      const re =
        (spectrum[2 * bin] ?? 0) * (kernel[2 * bin] ?? 0) - (spectrum[2 * bin + 1] ?? 0) * (kernel[2 * bin + 1] ?? 0)
      const im =
        (spectrum[2 * bin] ?? 0) * (kernel[2 * bin + 1] ?? 0) + (spectrum[2 * bin + 1] ?? 0) * (kernel[2 * bin] ?? 0)
      product[2 * bin] = re
      product[2 * bin + 1] = im
      if (bin > 0 && bin < size / 2) {
        product[2 * (size - bin)] = re
        product[2 * (size - bin) + 1] = -im
      }
    }
    fft.inverseTransform(result, product)
    const length = Math.min(size, out.length - start)
    for (let index = 0; index < length; index++) {
      out[start + index] = (out[start + index] ?? 0) + (result[2 * index] ?? 0)
    }
  }
  return Float32Array.from(out.subarray(0, samples.length))
}

/**
 * Stereo `channels` with a `tail` of space after them, `wet` of it against the dry sound at equal
 * power: half and half at 0.5, the space alone at 1. The sound is `tail` longer, for it to ring.
 */
export const reverb = (
  channels: Channels,
  sampleRate: number,
  { tail, wet }: { readonly tail: number; readonly wet: Param },
): Channels => {
  // The graph wrote the tail's length to the millisecond, and its decay and scale from the tail.
  const pad = Math.round(Number(tail.toFixed(3)) * sampleRate)
  if (typeof wet === "number") {
    const dry = Number(Math.cos((wet * Math.PI) / 2).toFixed(4))
    const space = Number(Math.sin((wet * Math.PI) / 2).toFixed(4))
    return channels.map((samples, channel) => {
      const padded = new Float32Array(samples.length + pad)
      padded.set(samples)
      const wetted = convolve(padded, ear(channel + 1, tail, pad, sampleRate))
      return padded.map((sample, index) => sample * dry + (wetted[index] ?? 0) * space)
    })
  }
  // A wet that moves crossfades the dry sound and the space as they're heard, at the same power.
  return channels.map((samples, channel) => {
    const padded = new Float32Array(samples.length + pad)
    padded.set(samples)
    const wetted = convolve(padded, ear(channel + 1, tail, pad, sampleRate))
    return padded.map((sample, index) => {
      const turn = (wet(index) * Math.PI) / 2
      return sample * Math.cos(turn) + (wetted[index] ?? 0) * Math.sin(turn)
    })
  })
}
