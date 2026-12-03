import { read } from "../../packages/core/src/internal/wav.ts"

export const stereoPcm16 = (sampleRate: number, samples: number) => {
  const bytes = new Uint8Array(44 + samples * 4)
  const pcm = new DataView(bytes.buffer)
  pcm.setUint32(0, 0x52_49_46_46) // RIFF
  pcm.setUint32(4, bytes.length - 8, true)
  pcm.setUint32(8, 0x57_41_56_45) // WAVE
  pcm.setUint32(12, 0x66_6d_74_20) // fmt
  pcm.setUint32(16, 16, true)
  pcm.setUint16(20, 1, true)
  pcm.setUint16(22, 2, true)
  pcm.setUint32(24, sampleRate, true)
  pcm.setUint32(28, sampleRate * 4, true)
  pcm.setUint16(32, 4, true)
  pcm.setUint16(34, 16, true)
  pcm.setUint32(36, 0x64_61_74_61) // data
  pcm.setUint32(40, samples * 4, true)
  return {
    bytes,
    write: (index: number, left: number, right: number) => {
      pcm.setInt16(44 + index * 4, left, true)
      pcm.setInt16(46 + index * 4, right, true)
    },
  }
}

/** How long a WAV lasts, in seconds, as corte reads it; `undefined` when it isn't one. */
export const wavSeconds = (bytes: Uint8Array): number | undefined => {
  const wav = read(bytes)
  return wav === undefined ? undefined : (wav.channels[0]?.length ?? 0) / wav.sampleRate
}
