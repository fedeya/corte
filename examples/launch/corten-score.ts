import { Effect } from "effect"
import type { TimelineInput } from "corte/Audio"
import { approval, claps, fps, iris, music, stamps, video, wipes } from "./corten-timeline.ts"
import { stereoPcm16 } from "./wav.ts"

// The song restarts on every clap and tape-stops on every "¡Corten!". G minor, 120 BPM: two bars
// of intro vamp, then the chorus, which only the last take lives long enough to hear.

const sampleRate = 48_000
const beat = 0.5
const eighth = beat / 2
const tapeStop = 9 / fps
const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)
const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12)
const samples = Math.round(video.durationInFrames * sampleRate / fps)

// One entry per eighth note; 0 rests.
const introBass = [43, 0, 43, 46, 0, 48, 0, 50, 36, 0, 36, 39, 0, 40, 0, 41]
const chorusBass = [
  39, 0, 51, 39, 0, 39, 46, 39, 41, 0, 53, 41, 0, 41, 48, 41,
  38, 0, 50, 38, 0, 38, 45, 38, 43, 0, 55, 43, 0, 46, 50, 43,
]
const introChords = [[55, 58, 62, 65], [52, 55, 58, 62]]
const chorusChords = [[55, 58, 63, 67], [57, 60, 65, 69], [57, 62, 65, 69], [55, 58, 62, 67]]
const lead = [
  74, 0, 77, 79, 0, 79, 77, 74, 72, 0, 74, 77, 0, 72, 70, 0,
  69, 0, 70, 74, 0, 77, 74, 72, 70, 0, 67, 70, 74, 0, 0, 0,
]

/** Where the song is at a moment of the film, and how loud: nowhere between runs. */
const clock = (seconds: number) => {
  for (const run of music) {
    const from = run.from / fps
    const to = run.to / fps
    if (seconds < from) return undefined
    if (seconds < to) return { at: seconds - from, level: 1 }
    // A tape stop: the reels slow to a halt, so the pitch falls with the speed.
    if (run.stops && seconds < to + tapeStop) {
      const slowed = (seconds - to) / tapeStop
      return { at: to - from + tapeStop * (slowed - slowed * slowed / 2), level: 1 - slowed }
    }
  }
  return undefined
}

// Seeded white noise, restarted by each track so every render sounds the same.
let seed = 0
const noise = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 0x80000000 - 1
}

const song = (at: number) => {
  const step = Math.floor(at / eighth)
  const onStep = at - step * eighth
  const count = Math.floor(at / beat)
  const onBeat = at - count * beat
  const chorus = step >= 16
  const bar = Math.floor(step / 8)
  const kick = (count % 2 === 0 || chorus ? 0.6 : 0.3) * sine(46 * onBeat + 5.2 * (1 - Math.exp(-34 * onBeat))) * Math.exp(-15 * onBeat)
  const snare = count % 2 === 1 ? (0.3 * noise() + 0.14 * sine(186 * onBeat)) * Math.exp(-24 * onBeat) * Math.min(1, onBeat * 600) : 0
  const hat = noise() * (step % 2 === 1 ? 0.12 : 0.05) * Math.exp(-70 * onStep) * Math.min(1, onStep * 900)
  const bassNote = chorus ? chorusBass[(step - 16) % chorusBass.length] ?? 0 : introBass[step % introBass.length] ?? 0
  const bassPhase = hertz(bassNote) * onStep
  const bass = bassNote === 0 ? 0
    : Math.tanh(1.6 * (sine(bassPhase) + 0.5 * sine(2 * bassPhase) + 0.25 * sine(3 * bassPhase)))
      * 0.34 * Math.exp(-4.5 * onStep) * Math.min(1, onStep * 140)
  // Electric piano stabs on the offbeats: the skank that keeps it on set and not in a bank.
  const chord = chorus ? chorusChords[(bar - 2) % chorusChords.length] ?? [] : introChords[bar % introChords.length] ?? []
  const stab = step % 2 === 1 ? chord.reduce((sum, note) => {
    const phase = hertz(note) * onStep
    return sum + sine(phase + 0.8 * sine(2 * phase) * Math.exp(-12 * onStep))
  }, 0) * 0.075 * Math.exp(-9 * onStep) * Math.min(1, onStep * 300) : 0
  // Under the chorus, the same chords held: the song finally opens up.
  const pad = chorus ? chord.reduce((sum, note) => sum + sine(hertz(note) * at) + 0.3 * sine(2.003 * hertz(note) * at), 0)
    * 0.028 * Math.min(1, (at - 16 * eighth) * 2) : 0
  const leadNote = chorus ? lead[(step - 16) % lead.length] ?? 0 : 0
  const leadPhase = hertz(leadNote) * onStep
  const vibrato = 0.004 * sine(5.5 * at)
  const melody = leadNote === 0 ? 0
    : (sine(leadPhase * (1 + vibrato)) + 0.33 * sine(3 * leadPhase) + 0.2 * sine(5 * leadPhase))
      * 0.1 * Math.exp(-3.2 * onStep) * Math.min(1, onStep * 90)
  const pan = step % 2 === 0 ? 0.2 : -0.2
  const center = kick + snare + bass
  return [
    center + hat * (1 + pan) + stab * (1 - pan) + melody + pad,
    center + hat * (1 - pan) + stab * (1 + pan) + melody + pad,
  ] as const
}

/** The music bed: ducked under the director when she talks over it. */
export const score = () => {
  seed = 1234
  const { bytes, write } = stereoPcm16(sampleRate, samples)
  for (let i = 0; i < samples; i++) {
    const now = clock(i / sampleRate)
    if (now === undefined) continue
    const [left, right] = song(now.at)
    const level = now.level * Math.min(1, now.at * 400)
    write(i, Math.tanh(left * level) * 30_000, Math.tanh(right * level) * 30_000)
  }
  return bytes
}

interface Sound {
  readonly frame: number
  readonly play: (age: number) => number
}

const clack: Sound["play"] = (age) =>
  (noise() * 0.9 * Math.exp(-90 * age) + sine(1900 * age) * 0.35 * Math.exp(-60 * age) + sine(95 * age) * 0.6 * Math.exp(-28 * age))
    * Math.min(1, age * 4000)
const thump: Sound["play"] = (age) =>
  (sine(52 * age - 20 * age * age) * 0.9 * Math.exp(-9 * age) + noise() * 0.5 * Math.exp(-38 * age)) * Math.min(1, age * 2000)
const whoosh: Sound["play"] = (age) => {
  const swell = Math.sin(Math.PI * Math.min(1, age / 0.4))
  return noise() * 0.34 * swell * swell * (0.5 + 0.5 * sine(age * (300 + 1400 * age)))
}
const slide: Sound["play"] = (age) =>
  age > 0.7 ? 0 : sine(1100 * age - 560 * age * age) * 0.4 * Math.sin(Math.PI * age / 0.7)
// A major chord after an hour of minor: the take is good.
const chime: Sound["play"] = (age) => [67, 71, 74, 79].reduce((sum, note, index) => {
  const late = age - index * 0.03
  if (late <= 0) return sum
  const phase = hertz(note) * late
  return sum + sine(phase + 0.6 * sine(2 * phase) * Math.exp(-4 * late)) * Math.exp(-2.2 * late)
}, 0) * 0.11

const sounds: ReadonlyArray<Sound> = [
  ...claps.map((frame) => ({ frame, play: clack })),
  ...stamps.map((frame) => ({ frame, play: thump })),
  ...wipes.map((frame) => ({ frame: frame - 2, play: whoosh })),
  { frame: approval, play: chime },
  { frame: approval, play: thump },
  { frame: iris, play: slide },
]

/** The sound effects: claps, stamps, wipes and the iris, never ducked. */
export const effects = () => {
  seed = 4321
  const { bytes, write } = stereoPcm16(sampleRate, samples)
  const mix = new Float32Array(samples)
  for (const { frame, play } of sounds) {
    const begin = Math.round(frame * sampleRate / fps)
    const length = Math.min(samples - begin, sampleRate * 3)
    for (let i = 0; i < length; i++) mix[begin + i] = (mix[begin + i] ?? 0) + play(i / sampleRate)
  }
  for (let i = 0; i < samples; i++) {
    const value = Math.tanh(mix[i] ?? 0) * 30_000
    write(i, value, value)
  }
  return bytes
}

/** Synthesized when the sound is first needed: `corte frame` never waits for it. */
export const soundtrack = Effect.sync((): TimelineInput => ({
  duckMusic: true,
  clips: [
    { source: { kind: "wav", bytes: score() }, role: "music", gain: 0.85 },
    { source: { kind: "wav", bytes: effects() }, gain: 0.9 },
  ],
}))
