/** The rate the mix runs at, and a movie carries. */
export const sampleRate = 48_000

export type AddSamples = (target: Float32Array, samples: Float32Array, gain: number) => void

export const add: AddSamples = (target, samples, gain) => {
  for (let i = 0; i < target.length; i++) target[i] = (target[i] ?? 0) + (samples[i] ?? 0) * gain
}
