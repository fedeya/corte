import { cut, framesPerBeat, seconds } from "./timeline.ts"
import { stereoPcm16 } from "./wav.ts"

const sampleRate = 48_000
const beatSeconds = seconds(framesPerBeat)
const totalSeconds = seconds(cut.end)
const impactTimes = [cut.enter, cut.overflow, cut.flight, cut.release].map(seconds)
const bassline = [36, 36, 36, 43, 39, 39, 34, 46]
const melody = [72, 79, 82, 79, 75, 82, 77, 84]
const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)
const frequency = (note: number) => 440 * 2 ** ((note - 69) / 12)

// A deterministic stereo PCM score. Frame-aligned cuts drive the impact and tape effects.
export const wav = (): Uint8Array => {
  const samples = Math.round(totalSeconds * sampleRate)
  const { bytes, write } = stereoPcm16(sampleRate, samples)

  let seed = 404
  let previousNoise = 0
  for (let i = 0; i < samples; i++) {
    const time = i / sampleRate
    const beat = Math.floor(time / beatSeconds)
    const step = Math.floor(time / (beatSeconds / 2))
    const onBeat = time - beat * beatSeconds
    const onStep = time - (step * beatSeconds) / 2
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
    const noise = seed / 0x80_00_00_00 - 1
    const hiss = noise - previousNoise
    previousNoise = noise

    const kick = 0.62 * sine(44 * onBeat + 6.8 * (1 - Math.exp(-31 * onBeat))) * Math.exp(-15 * onBeat)
    const snare = beat % 2 === 1 ? (0.29 * noise + 0.14 * sine(174 * onBeat)) * Math.exp(-26 * onBeat) : 0
    const hat = hiss * 0.12 * Math.exp(-58 * onStep)
    const note = frequency(bassline[step % bassline.length] ?? 36) * onStep
    const bass =
      (0.23 * sine(note) + 0.14 * sine(2 * note) + 0.08 * sine(3 * note) + 0.05 * sine(5 * note)) *
      Math.exp(-7 * onStep) *
      Math.min(1, onStep * 95) *
      (1 - 0.75 * Math.exp(-23 * onBeat))
    const chime = frequency(melody[step % melody.length] ?? 72) * onStep
    const arp = (beat < 8 ? 0.065 : 0.13) * sine(chime + 0.64 * sine(1.997 * chime)) * Math.exp(-17 * onStep)

    let effects = 0
    for (const hit of impactTimes) {
      const age = time - hit
      if (age < 0 && age > -0.25) {
        const swell = 1 + age * 4
        effects += (0.08 * hiss + 0.06 * sine(630 * age + 2300 * age ** 2)) * swell ** 2
      }
      if (age >= 0 && age < 0.45) {
        effects += (0.18 * noise + 0.32 * sine(43 * age + 6 * (1 - Math.exp(-22 * age)))) * Math.exp(-12 * age)
      }
    }
    const justBeforeEnter = time >= seconds(cut.enter - 6) && time < seconds(cut.enter)
    const groove = (kick + snare + bass) * (justBeforeEnter ? 0.16 : 1)
    const stereo = step % 2 === 0 ? 0.27 : -0.27
    const fade = Math.min(1, i / 96, (samples - i - 1) / 480)
    const left = groove + effects + hat * (0.7 + stereo) + arp * (0.8 - stereo)
    const right = groove + effects + hat * (0.7 - stereo) + arp * (0.8 + stereo)
    write(i, Math.tanh(left * 1.2) * 24_575 * fade, Math.tanh(right * 1.2) * 24_575 * fade)
  }
  return bytes
}
