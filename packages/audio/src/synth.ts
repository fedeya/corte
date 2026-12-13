import { sampleRate } from "./signal.ts"

// A synthesized sound's samples, as `Sound` makes them and a film's soundtrack plays them: its value
// at each age in seconds, softly clipped, with seeded noise from -1 to 1 to hand.

export const samples = (
  seconds: number,
  play: (age: number, noise: () => number) => number,
  seed = 1,
): Float32Array => {
  let state = seed >>> 0
  const noise = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 0x80_00_00_00 - 1
  }
  const out = new Float32Array(Math.round(seconds * sampleRate))
  for (let index = 0; index < out.length; index++) out[index] = Math.tanh(play(index / sampleRate, noise))
  return out
}
