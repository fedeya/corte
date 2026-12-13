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

export type Convolve = (samples: Float32Array, response: Float64Array) => Float32Array
export type NativeConvolve = (samples: Float32Array, response: Float64Array, roots: Float64Array) => Float32Array

// Use the same block boundaries in both implementations. Even changing
// where two adjacent blocks overlap changes rounding near silence.
const layout = (samples: Float32Array, response: Float64Array) => {
  const block = Math.max(1024, Math.min(samples.length, response.length))
  return { block, size: 2 ** Math.ceil(Math.log2(block + response.length - 1)) }
}

// Generate the same roots of unity as fft.js, with the host's Math functions.
// Store each butterfly's three complex rotations together so the native FFT
// reads them sequentially. There are floor(size / 3) rows across the stages.
const table = (size: number) => {
  const roots = new Float64Array(Math.floor(size / 3) * 6)
  let at = 0
  for (let n = size; n >= 4; n /= 4) {
    for (let k = 0; k < n / 4; k++) {
      for (let r = 1; r <= 3; r++) {
        const angle = (Math.PI * (2 * k * r)) / n
        roots[at++] = Math.cos(angle)
        roots[at++] = -Math.sin(angle)
      }
    }
  }
  return roots
}

// Keep only the most recent transform size within a mix, shared by both ears.
export const nativeConvolution = (run: NativeConvolve): Convolve => {
  let last: { readonly size: number; readonly roots: Float64Array } | undefined
  return (samples, response) => {
    const { size } = layout(samples, response)
    if (last?.size !== size) last = { size, roots: table(size) }
    return run(samples, response, last.roots)
  }
}

/**
 * `samples` convolved with `response`, as long as `samples`: overlap-add, each block of the input
 * and the response transformed once, so a long tail costs a few transforms, not a product a sample.
 */
const portable: Convolve = (samples, response) => {
  const out = new Float64Array(samples.length)
  const { block, size } = layout(samples, response)
  const fft = new FFT(size)
  const padded = new Float64Array(size)
  padded.set(response)
  const kernel = new Float64Array(size * 2)
  fft.realTransform(kernel, padded)
  const spectrum = new Float64Array(size * 2)
  const product = new Float64Array(size * 2)
  const result = new Float64Array(size * 2)
  for (let start = 0; start < samples.length; start += block) {
    const chunk = samples.subarray(start, start + block)
    // An empty send adds nothing. The preceding blocks' tails are already in out.
    if (chunk.every((sample) => sample === 0)) continue
    padded.fill(0)
    padded.set(chunk)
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
  return new Float32Array(out)
}

/** The response lasts a whole number of milliseconds, converted to samples. */
export const tailSamples = (tail: number, sampleRate: number) => Math.round(Number(tail.toFixed(3)) * sampleRate)

/**
 * Stereo `channels` with a `tail` of space after them, `wet` of it against the dry sound at equal
 * power: half and half at 0.5, the space alone at 1. The sound is `tail` longer, for it to ring.
 */
export const reverb = (
  channels: Channels,
  sampleRate: number,
  { tail, wet }: { readonly tail: number; readonly wet: Param },
  convolve: Convolve = portable,
): Channels => {
  // The graph wrote the tail's length to the millisecond, and its decay and scale from the tail.
  const pad = tailSamples(tail, sampleRate)
  const dry = typeof wet === "number" ? Number(Math.cos((wet * Math.PI) / 2).toFixed(4)) : 0
  const space = typeof wet === "number" ? Number(Math.sin((wet * Math.PI) / 2).toFixed(4)) : 0
  return channels.map((samples, channel) => {
    const padded = new Float32Array(samples.length + pad)
    padded.set(samples)
    const wetted = convolve(padded, ear(channel + 1, tail, pad, sampleRate))
    // The padded dry signal is private to this channel. Reuse it for the result.
    if (typeof wet === "number") {
      for (let i = 0; i < padded.length; i++) padded[i] = (padded[i] ?? 0) * dry + (wetted[i] ?? 0) * space
    } else {
      for (let i = 0; i < padded.length; i++) {
        const turn = (wet(i) * Math.PI) / 2
        padded[i] = (padded[i] ?? 0) * Math.cos(turn) + (wetted[i] ?? 0) * Math.sin(turn)
      }
    }
    return padded
  })
}
