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

const allocate = (count: number, sampleRate: number, length: number, width: 2 | 4) => {
  const blockAlign = count * width
  const bytes = new Uint8Array(44 + length * blockAlign)
  const view = new DataView(bytes.buffer)
  const ascii = (at: number, text: string) => {
    for (let index = 0; index < text.length; index++) view.setUint8(at + index, text.charCodeAt(index))
  }
  ascii(0, "RIFF")
  view.setUint32(4, bytes.length - 8, true)
  ascii(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, width === 4 ? 3 : 1, true)
  view.setUint16(22, count, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, width * 8, true)
  ascii(36, "data")
  view.setUint32(40, length * blockAlign, true)
  return bytes
}

/**
 * 16-bit PCM WAV from one channel of samples or more, between -1 and 1 and clipped past them,
 * interleaved. Shorter channels are padded with silence to the longest.
 */
export const pcm16 = (channels: ReadonlyArray<Float32Array>, sampleRate: number, stereo?: StereoPcm16): Uint8Array => {
  const count = Math.max(1, channels.length)
  const length = channels.reduce((longest, channel) => Math.max(longest, channel.length), 0)
  const bytes = allocate(count, sampleRate, length, 2)
  if (stereo === undefined) interleave(channels, new DataView(bytes.buffer), 44, count * 2)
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
      const width: 2 | 4 = float ? 4 : 2
      // Streamed WAVs leave the size at its maximum; the bytes on hand are the length.
      const length = Math.floor(Math.min(size, bytes.length - at - 8) / (width * count))
      return { view, count, sampleRate, width, start: at + 8, length }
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
  const { view, count, sampleRate, length, width, start } = found
  const channels = Array.from({ length: count }, (_, channel) => {
    const samples = new Float32Array(length)
    let offset = start + channel * width
    for (let frame = 0; frame < length; frame++, offset += count * width) {
      samples[frame] = width === 4 ? view.getFloat32(offset, true) : view.getInt16(offset, true) / 32_768
    }
    return samples
  })
  return { sampleRate, channels }
}

/** Measure without decoding whole channels. `heard` counts samples through the last sound above -40 dBFS by default. An entirely quiet recording stays whole. */
export const measure = (
  bytes: Uint8Array,
  trim?: { readonly threshold?: number; readonly beforeSeconds: number; readonly afterSeconds: number },
) => {
  const found = located(bytes)
  if (found === undefined) return undefined
  const { view, count, sampleRate, width, start, length } = found
  const threshold = trim?.threshold ?? 0.01
  const loud = (frame: number) => {
    for (let channel = 0; channel < count; channel++) {
      const offset = start + (frame * count + channel) * width
      const sample = width === 4 ? view.getFloat32(offset, true) : view.getInt16(offset, true) / 32_768
      if (Math.abs(sample) > threshold) return true
    }
    return false
  }
  let last = length - 1
  while (last >= 0 && !loud(last)) last--
  const whole = { wav: bytes, samples: length, sampleRate, heard: last < 0 ? length : last + 1 }
  if (trim === undefined || last < 0) return whole
  let first = 0
  while (first < last && !loud(first)) first++
  const from = Math.max(0, first - Math.round(trim.beforeSeconds * sampleRate))
  const to = Math.min(length, last + 1 + Math.round(trim.afterSeconds * sampleRate))
  if (from === 0 && to === length) return whole
  const blockAlign = count * width
  const body = bytes.subarray(start + from * blockAlign, start + to * blockAlign)
  const trimmed = allocate(count, sampleRate, to - from, width)
  trimmed.set(body, 44)
  return { wav: trimmed, samples: to - from, sampleRate, heard: last + 1 - from }
}
