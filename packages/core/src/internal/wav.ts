/**
 * 16-bit PCM WAV from one channel of samples or more, between -1 and 1 and clipped past them,
 * interleaved. Shorter channels are padded with silence to the longest.
 */
export const pcm16 = (channels: ReadonlyArray<Float32Array>, sampleRate: number): Uint8Array => {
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
  channels.forEach((samples, channel) => {
    for (let index = 0; index < samples.length; index++) {
      const value = Math.max(-1, Math.min(1, samples[index] ?? 0))
      view.setInt16(44 + index * blockAlign + channel * 2, Math.round(value * 32767), true)
    }
  })
  return bytes
}

/** Mono 16-bit PCM WAV from samples between -1 and 1. */
export const mono16 = (samples: Float32Array, sampleRate: number): Uint8Array => pcm16([samples], sampleRate)
