import { cut, shot, typing, video } from "./final-final-timeline.ts"
import { stereoPcm16 } from "./wav.ts"

const sampleRate = 48_000
const beatSeconds = 12 / video.fps
const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)
const clamp = (value: number) => Math.max(0, Math.min(1, value))
const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12)
const melody = [72, 79, 76, 81, 74, 79, 76, 72].map(hertz)
const riff = [40, 40, 47, 40, 43, 40, 46, 38, 40, 40, 52, 40, 43, 46, 50, 38].map(hertz)

interface Hit {
  readonly frame: number
  readonly pitch: number
  readonly bend: number
  readonly decay: number
  readonly gain: number
}

const chord = (frame: number, notes: ReadonlyArray<number>, gain: number): ReadonlyArray<Hit> =>
  notes.map((note, index) => ({ frame: frame + index * 3, pitch: hertz(note), bend: 0, decay: 6, gain }))

const hits: ReadonlyArray<Hit> = [
  ...typing.flatMap(({ from, to }) =>
    Array.from({ length: to - from }, (_, index) => ({
      frame: from + index,
      pitch: 1900 + ((index * 397) % 700),
      bend: -900,
      decay: 110,
      gain: 0.05,
    })),
  ),
  { frame: shot.launch, pitch: 320, bend: 1450, decay: 21, gain: 0.18 },
  { frame: cut.space, pitch: 62, bend: -32, decay: 6, gain: 0.5 },
  { frame: shot.lunarPass, pitch: 83, bend: -110, decay: 8, gain: 0.42 },
  { frame: shot.moonDodge, pitch: 178, bend: 1360, decay: 11, gain: 0.32 },
  { frame: shot.orbitDeparture, pitch: 208, bend: 1730, decay: 16, gain: 0.24 },
  { frame: cut.undo, pitch: 122, bend: -68, decay: 9, gain: 0.3 },
  ...Array.from({ length: 12 }, (_, index) => ({
    frame: shot.rewind + index * 3,
    pitch: 980 - index * 55,
    bend: -500,
    decay: 34,
    gain: 0.09,
  })),
  { frame: shot.headline, pitch: 54, bend: -24, decay: 5, gain: 0.62 },
  ...shot.beats.flatMap((frame, index) => [
    { frame, pitch: 48 + index * 3, bend: -10, decay: 4.6, gain: 0.62 },
    { frame, pitch: 355 + index * 60, bend: 817, decay: 21, gain: 0.16 },
  ]),
  { frame: cut.delivery, pitch: 105, bend: -133, decay: 6, gain: 0.4 },
  { frame: shot.render, pitch: 300, bend: 1270, decay: 23, gain: 0.2 },
  ...chord(shot.renderDone, [76, 83], 0.19),
  { frame: cut.release, pitch: 51, bend: 217, decay: 7, gain: 0.55 },
  { frame: shot.slogan, pitch: 46, bend: -10, decay: 4.6, gain: 0.66 },
  ...chord(shot.lockup, [64, 71, 76], 0.18),
  { frame: shot.pop, pitch: 140, bend: -736, decay: 12, gain: 0.45 },
  { frame: shot.pop, pitch: 46, bend: -10, decay: 4.6, gain: 0.6 },
  ...chord(shot.logo, [64, 71, 76, 83], 0.17),
]

const accents = (samples: number) => {
  const mix = new Float32Array(samples)
  for (const { frame, pitch, bend, decay, gain } of hits) {
    const start = Math.round((frame * sampleRate) / video.fps)
    const length = Math.min(samples - start, Math.round((sampleRate * 6) / decay))
    for (let i = 0; i < length; i++) {
      const age = i / sampleRate
      const cycles = (pitch + (bend * age) / 2) * age
      const body = sine(cycles) + 0.23 * sine(2 * cycles)
      const texture = sine(age * 1091 + 3 * sine(age * 1713)) * 0.12 * Math.exp(-25 * age)
      const hit = (body + texture) * Math.exp(-decay * age) * Math.min(1, age * 680) * gain
      mix[start + i] = (mix[start + i] ?? 0) + hit
    }
  }
  return mix
}

// Quiet under the brief, a beat in orbit, and the full riff with a lead for the montage and the launch card.
export const wav = () => {
  const samples = Math.round((video.durationInFrames * sampleRate) / video.fps)
  const { bytes, write } = stereoPcm16(sampleRate, samples)
  const effects = accents(samples)
  let seed = 666
  let previousNoise = 0

  for (let i = 0; i < samples; i++) {
    const seconds = i / sampleRate
    const frame = seconds * video.fps
    const beat = Math.floor(seconds / beatSeconds)
    const step = Math.floor((2 * seconds) / beatSeconds)
    const onBeat = seconds - beat * beatSeconds
    const onStep = seconds - (step * beatSeconds) / 2
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
    const noise = seed / 0x80_00_00_00 - 1
    const hiss = noise - previousNoise
    previousNoise = noise

    const corporate = frame < cut.space || frame >= cut.stinger
    const lull =
      (frame >= shot.orbitDeparture + 24 && frame < shot.headline) ||
      (frame >= shot.renderDone && frame < cut.release) ||
      frame >= cut.stinger
    const ramp = frame < cut.montage ? 1 : frame < cut.delivery ? 3 : frame < cut.release ? 1 : 3
    const heavy = (frame >= cut.montage && frame < cut.delivery) || (frame >= cut.release && frame < cut.stinger)
    const drums = lull || corporate ? 0 : heavy ? 1 : 0.55
    const rising =
      Math.max(
        clamp((frame - shot.shake) / (cut.space - shot.shake)),
        clamp((frame - shot.scale - 12) / (shot.pop - shot.scale - 12)),
      ) * (frame < cut.space || (frame >= shot.scale && frame < shot.pop) ? 1 : 0)
    const riser = hiss * 0.22 * rising ** 2 + sine(seconds * (220 + 880 * rising ** 2)) * 0.05 * rising
    const kick =
      (beat % 2 === 0 || ramp > 1 ? 0.52 : 0.25) *
      sine(42 * onBeat + 5.8 * (1 - Math.exp(-36 * onBeat))) *
      Math.exp(-16 * onBeat)
    const snare =
      beat % 2 === 1
        ? (0.27 * noise + 0.12 * sine(174 * onBeat)) * Math.exp(-27 * onBeat) * Math.min(1, onBeat * 550)
        : 0
    const ticks = hiss * (0.08 + ramp * 0.02) * Math.exp(-67 * onStep) * Math.min(1, onStep * 950)
    const bass = (riff[step % riff.length] ?? 82) * onStep
    const chug = Math.tanh(1.45 * (sine(bass) + 0.49 * sine(2 * bass) + 0.24 * sine(3 * bass) + 0.12 * sine(5 * bass)))
    const low = chug * (0.12 + 0.068 * ramp) * Math.exp(-9 * onStep) * Math.min(1, onStep * 125)
    const tone = (melody[step % melody.length] ?? 523) * onStep
    const bell = sine(tone + 0.59 * sine(1.51 * tone)) * Math.exp(-14 * onStep) * Math.min(1, onStep * 165)
    const lead =
      ramp < 2
        ? 0
        : (sine(2 * bass) + 0.42 * sine(3.01 * bass)) *
          (0.06 + ramp * 0.021) *
          Math.exp(-4 * onStep) *
          Math.min(1, onStep * 76)
    const chime = lull ? 0 : bell * (corporate ? 0.086 : 0.046)
    const pan = step % 2 === 0 ? 0.23 : -0.23
    const center = drums * (kick + snare + low) + (effects[i] ?? 0) + riser
    const left = center + drums * (ticks * (0.73 + pan) + lead * (0.88 - pan)) + chime * (0.8 + pan)
    const right = center + drums * (ticks * (0.73 - pan) + lead * (0.88 + pan)) + chime * (0.8 - pan)
    const fade = Math.min(1, i / 240, (samples - i - 1) / 1800)
    write(i, Math.tanh(left) * 30_700 * fade, Math.tanh(right) * 30_700 * fade)
  }
  return bytes
}
