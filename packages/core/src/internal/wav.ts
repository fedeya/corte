// WAV files and the encoder's raw input must round, clip and pad identically.
const interleave = (channels: ReadonlyArray<Float32Array>, view: DataView, offset: number, blockAlign: number) => {
  channels.forEach((samples, channel) => {
    for (let index = 0; index < samples.length; index++) {
      const value = Math.max(-1, Math.min(1, samples[index] ?? 0))
      view.setInt16(offset + index * blockAlign + channel * 2, Math.round(value * 32_767), true)
    }
  })
}

export type StereoPcm16 = (left: Float32Array, right: Float32Array) => Uint8Array

/** Signed little-endian samples in bounded blocks, without a WAV header. */
export function* samples16(channels: ReadonlyArray<Float32Array>, stereo?: StereoPcm16) {
  const [left, right] = channels
  const length = channels.reduce((longest, channel) => Math.max(longest, channel.length), 0)
  const blockAlign = channels.length * 2
  const frames = 16_384
  for (let from = 0; from < length; from += frames) {
    const to = Math.min(length, from + frames)
    if (stereo && channels.length === 2 && left && right && left.length === right.length) {
      yield stereo(left.subarray(from, to), right.subarray(from, to))
      continue
    }
    const bytes = new Uint8Array((to - from) * blockAlign)
    interleave(
      channels.map((channel) => channel.subarray(from, to)),
      new DataView(bytes.buffer),
      0,
      blockAlign,
    )
    yield bytes
  }
}

/**
 * 16-bit PCM WAV from one channel of samples or more, between -1 and 1 and clipped past them,
 * interleaved. Shorter channels are padded with silence to the longest.
 */
export const pcm16 = (channels: ReadonlyArray<Float32Array>, sampleRate: number, stereo?: StereoPcm16): Uint8Array => {
  const count = Math.max(1, channels.length)
  const length = channels.reduce((longest, channel) => Math.max(longest, channel.length), 0)
  const blockAlign = count * 2
  const bytes = new Uint8Array(44 + length * blockAlign)
  const view = new DataView(bytes.buffer)
  const ascii = (at: number, text: string) => {
    for (let index = 0; index < text.length; index++) view.setUint8(at + index, text.charCodeAt(index))
  }
  ascii(0, "RIFF")
  view.setUint32(4, bytes.length - 8, true)
  ascii(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, count, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true)
  ascii(36, "data")
  view.setUint32(40, length * blockAlign, true)
  if (stereo === undefined) interleave(channels, view, 44, blockAlign)
  else {
    let offset = 44
    for (const block of samples16(channels, stereo)) {
      bytes.set(block, offset)
      offset += block.length
    }
  }
  return bytes
}

/** Mono 16-bit PCM WAV from samples between -1 and 1. */
export const mono16 = (samples: Float32Array, sampleRate: number): Uint8Array => pcm16([samples], sampleRate)

// Where a WAV's samples are: how they're written, and the bytes of its data chunk. 16-bit PCM or
// 32-bit float, as FFmpeg writes them; undefined for anything else.
const located = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (bytes.length < 12 || ascii(0) !== "RIFF" || ascii(8) !== "WAVE") return undefined
  let format:
    | { readonly tag: number; readonly count: number; readonly sampleRate: number; readonly bits: number }
    | undefined
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = ascii(at)
    const size = view.getUint32(at + 4, true)
    if (id === "fmt ") {
      // A format chunk is 16 bytes at least; one cut short isn't a WAV.
      if (size < 16 || at + 24 > bytes.length) return undefined
      format = {
        tag: view.getUint16(at + 8, true),
        count: view.getUint16(at + 10, true),
        sampleRate: view.getUint32(at + 12, true),
        bits: view.getUint16(at + 22, true),
      }
    }
    if (id === "data" && format !== undefined) {
      const { tag, count, sampleRate, bits } = format
      // 0xFFFE is WAVE_FORMAT_EXTENSIBLE, which FFmpeg writes for float; the bits tell which.
      const float = (tag === 3 || tag === 0xff_fe) && bits === 32
      const pcm = (tag === 1 || tag === 0xff_fe) && bits === 16
      if ((!float && !pcm) || count < 1 || sampleRate < 1) return undefined
      const width = bits / 8
      // Streamed WAVs leave the size at its maximum; the bytes on hand are the length.
      const length = Math.floor(Math.min(size, bytes.length - at - 8) / (width * count))
      const sample = (frame: number, channel: number) => {
        const offset = at + 8 + (frame * count + channel) * width
        return float ? view.getFloat32(offset, true) : view.getInt16(offset, true) / 32_768
      }
      return { float, count, sampleRate, width, start: at + 8, length, sample }
    }
    at += 8 + size + (size % 2)
  }
  return undefined
}

/**
 * The samples of a WAV, a Float32Array a channel from -1 to 1: 16-bit PCM or 32-bit float, as
 * FFmpeg writes them. Undefined for anything else.
 */
export const read = (
  bytes: Uint8Array,
): { readonly sampleRate: number; readonly channels: ReadonlyArray<Float32Array> } | undefined => {
  const found = located(bytes)
  if (found === undefined) return undefined
  const { count, sampleRate, length, sample } = found
  const channels = Array.from({ length: count }, (_, channel) =>
    Float32Array.from({ length }, (_, frame) => sample(frame, channel)),
  )
  return { sampleRate, channels }
}

// What counts as silence around a take: under about -40 dBFS, 330 of a 16-bit sample's 32,768.
const quiet = 330 / 32_768

/**
 * A WAV without the silence around its sound, written as it was, 16-bit PCM or 32-bit float: it
 * keeps 30 ms before the first sample above -40 dBFS and 150 ms after the last. One that is silent
 * all through, or that `read` doesn't read, is left as it is.
 */
export const withoutSilence = (bytes: Uint8Array): Uint8Array => {
  const found = located(bytes)
  if (found === undefined) return bytes
  const { float, count, sampleRate, width, start, length, sample } = found
  const loud = (frame: number) => {
    for (let channel = 0; channel < count; channel++) {
      if (Math.abs(sample(frame, channel)) > quiet) return true
    }
    return false
  }
  let first = 0
  while (first < length && !loud(first)) first++
  if (first === length) return bytes
  let last = length - 1
  while (last > first && !loud(last)) last--
  const from = Math.max(0, first - Math.round(0.03 * sampleRate))
  const to = Math.min(length, last + 1 + Math.round(0.15 * sampleRate))
  if (from === 0 && to === length) return bytes
  const blockAlign = count * width
  const body = bytes.subarray(start + from * blockAlign, start + to * blockAlign)
  const trimmed = new Uint8Array(44 + body.length)
  const view = new DataView(trimmed.buffer)
  const ascii = (at: number, text: string) => {
    for (let index = 0; index < text.length; index++) view.setUint8(at + index, text.charCodeAt(index))
  }
  ascii(0, "RIFF")
  view.setUint32(4, trimmed.length - 8, true)
  ascii(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, float ? 3 : 1, true)
  view.setUint16(22, count, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, width * 8, true)
  ascii(36, "data")
  view.setUint32(40, body.length, true)
  trimmed.set(body, 44)
  return trimmed
}
