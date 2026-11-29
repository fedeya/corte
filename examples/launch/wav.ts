export const stereoPcm16 = (sampleRate: number, samples: number) => {
  const bytes = new Uint8Array(44 + samples * 4)
  const pcm = new DataView(bytes.buffer)
  pcm.setUint32(0, 0x52494646) // RIFF
  pcm.setUint32(4, bytes.length - 8, true)
  pcm.setUint32(8, 0x57415645) // WAVE
  pcm.setUint32(12, 0x666d7420) // fmt
  pcm.setUint32(16, 16, true)
  pcm.setUint16(20, 1, true)
  pcm.setUint16(22, 2, true)
  pcm.setUint32(24, sampleRate, true)
  pcm.setUint32(28, sampleRate * 4, true)
  pcm.setUint16(32, 4, true)
  pcm.setUint16(34, 16, true)
  pcm.setUint32(36, 0x64617461) // data
  pcm.setUint32(40, samples * 4, true)
  return {
    bytes,
    write: (index: number, left: number, right: number) => {
      pcm.setInt16(44 + index * 4, left, true)
      pcm.setInt16(46 + index * 4, right, true)
    },
  }
}
