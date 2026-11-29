import { Effect } from "effect"
import type { TimelineInput } from "corte/Audio"
import { finaleStart, fps, intro, music, segments, starts, video } from "./cuts-timeline.ts"
import { stereoPcm16 } from "./wav.ts"

// A funk-pop song in C major at 120 BPM that keeps being cut off: every cut stops the tape, and the
// next feature picks the song up where it left off. Only the finale gets to the chorus on purpose.

const sampleRate = 48_000
const sixteenth = 0.125
const bar = 2
const tapeStop = 9 / fps
const tapeStart = 4 / fps
const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)
const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12)
const samples = Math.round(video.durationInFrames * sampleRate / fps)

// C, A minor, F, G: a bar each.
const roots = [48, 45, 41, 43]
const chords = [[60, 64, 67], [60, 64, 69], [60, 65, 69], [59, 62, 67]]
// Per sixteenth: 1 the root, 2 its octave, 3 its fifth, 0 a rest.
const bassline = [1, 0, 0, 1, 0, 0, 2, 0, 1, 0, 0, 3, 0, 2, 0, 0]
const stabSteps = new Set([3, 6, 10, 14])
// Per eighth, four bars: the whistled hook of the chorus.
const hook = [
  72, 0, 76, 79, 0, 76, 74, 72, 69, 0, 72, 76, 0, 74, 72, 69,
  69, 0, 72, 77, 0, 76, 74, 72, 71, 74, 79, 0, 77, 76, 74, 0,
]
const chorusFrom = 10

// Seeded white noise, restarted by each track so every render sounds the same.
let seed = 0
const noise = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 0x80000000 - 1
}

const song = (at: number) => {
  const step = Math.floor(at / sixteenth)
  const onStep = at - step * sixteenth
  const inBar = step % 16
  const barIndex = Math.floor(at / bar)
  // Two bars of intro, then eight of verse and eight of chorus, over and over.
  const section = barIndex < 2 ? "intro" : (barIndex - 2) % 16 < 8 ? "verse" : "chorus"
  const chorus = section === "chorus"
  const chord = chords[barIndex % 4] ?? []
  const root = roots[barIndex % 4] ?? 48
  const onBeat = at % 0.5
  const kick = 0.7 * sine(48 * onBeat + 6 * (1 - Math.exp(-30 * onBeat))) * Math.exp(-11 * onBeat)
  // A clap is three quick bursts of noise.
  const clapAge = inBar === 4 || inBar === 12 ? onStep : -1
  const clap = clapAge < 0 ? 0
    : noise() * 0.32 * (Math.exp(-90 * clapAge) + Math.exp(-90 * Math.max(0, clapAge - 0.011)) * (clapAge > 0.011 ? 1 : 0)
      + Math.exp(-22 * Math.max(0, clapAge - 0.022)) * (clapAge > 0.022 ? 1 : 0))
  const open = inBar % 4 === 2
  const hat = noise() * (open ? 0.1 * Math.exp(-14 * onStep) : 0.05 * Math.exp(-80 * onStep)) * Math.min(1, onStep * 900)
  const degree = bassline[inBar] ?? 0
  const bassNote = degree === 0 ? 0 : root + (degree === 2 ? 12 : degree === 3 ? 7 : 0)
  const bassPhase = hertz(bassNote) * onStep
  const bass = bassNote === 0 ? 0
    : Math.tanh(1.8 * (sine(bassPhase) + 0.45 * sine(2 * bassPhase) + 0.2 * sine(3 * bassPhase)))
      * 0.32 * Math.exp(-5 * onStep) * Math.min(1, onStep * 160)
  // Brassy stabs on the offbeats, from the first verse on.
  const stab = section !== "intro" && stabSteps.has(inBar) ? chord.reduce((sum, note) => {
    const phase = hertz(note) * onStep
    return sum + sine(phase + 1.4 * sine(phase) * Math.exp(-10 * onStep))
  }, 0) * 0.07 * Math.exp(-14 * onStep) * Math.min(1, onStep * 400) : 0
  const eighth = Math.floor(at / (2 * sixteenth))
  const onEighth = at - eighth * 2 * sixteenth
  const leadNote = chorus ? hook[eighth % hook.length] ?? 0 : 0
  const leadPhase = hertz(leadNote) * onEighth * (1 + 0.005 * sine(6 * at))
  const lead = leadNote === 0 ? 0
    : (sine(leadPhase) + 0.12 * sine(2 * leadPhase)) * 0.12 * Math.exp(-2.2 * onEighth) * Math.min(1, onEighth * 60)
  const pad = chorus ? chord.reduce((sum, note) => sum + sine(hertz(note - 12) * at) + 0.4 * sine(1.002 * hertz(note) * at), 0) * 0.02 : 0
  const pan = inBar % 2 === 0 ? 0.25 : -0.25
  const center = kick + clap + bass + lead + pad
  return [center + hat * (1 + pan) + stab * (1 - pan), center + hat * (1 - pan) + stab * (1 + pan)] as const
}

// The song's own time at each run: the features carry it on; the finale jumps to the chorus.
const runs = music.map((run, index) => ({
  ...run,
  base: run.stops ? music.slice(0, index).reduce((total, previous) => total + (previous.to - previous.from) / fps, 0) : chorusFrom * bar,
  windsUp: run.stops && index > 0,
}))

/** Where the song is at a moment of the film, and how loud: nowhere between runs. */
const clock = (seconds: number) => {
  for (const run of runs) {
    const from = run.from / fps
    const to = run.to / fps
    if (seconds < from) return undefined
    const into = seconds - from
    // A tape start: the reels come up to speed, so the pitch rises with it.
    const played = (time: number) => !run.windsUp ? time : time < tapeStart ? time * time / (2 * tapeStart) : time - tapeStart / 2
    // Five milliseconds of fade in, so picking the song up mid-note doesn't click.
    if (seconds < to) return { at: run.base + played(into), level: Math.min(1, into * 200) }
    // A tape stop: the reels slow to a halt, and the pitch falls with them.
    if (run.stops && seconds < to + tapeStop) {
      const slowed = (seconds - to) / tapeStop
      return { at: run.base + played(to - from) + tapeStop * (slowed - slowed * slowed / 2), level: 1 - slowed }
    }
  }
  return undefined
}

/** The song, ducked under every line. */
export const score = () => {
  seed = 1234
  const { bytes, write } = stereoPcm16(sampleRate, samples)
  for (let i = 0; i < samples; i++) {
    const now = clock(i / sampleRate)
    if (now === undefined) continue
    const [left, right] = song(now.at)
    write(i, Math.tanh(left * now.level) * 30_000, Math.tanh(right * now.level) * 30_000)
  }
  return bytes
}

type Sound = (age: number) => number

const clack: Sound = (age) =>
  (noise() * 0.9 * Math.exp(-90 * age) + sine(1900 * age) * 0.35 * Math.exp(-60 * age) + sine(95 * age) * 0.6 * Math.exp(-28 * age))
    * Math.min(1, age * 4000)
const thump: Sound = (age) =>
  (sine(52 * age - 20 * age * age) * 0.9 * Math.exp(-9 * age) + noise() * 0.5 * Math.exp(-38 * age)) * Math.min(1, age * 2000)
const whoosh: Sound = (age) => {
  const swell = Math.sin(Math.PI * Math.min(1, age / 0.4))
  return noise() * 0.3 * swell * swell * (0.5 + 0.5 * sine(age * (300 + 1400 * age)))
}
const snip: Sound = (age) => age > 0.1 ? 0
  : (noise() * 0.5 + sine(5200 * age) * 0.5 + sine(3100 * age) * 0.3) * Math.exp(-60 * age) * Math.min(1, age * 8000)
const key: Sound = (age) => (noise() * 0.6 * Math.exp(-120 * age) + sine(2200 * age) * 0.3 * Math.exp(-90 * age)) * Math.min(1, age * 6000)
const poof: Sound = (age) => age > 0.3 ? 0
  : noise() * 0.3 * Math.sin(Math.PI * age / 0.3) * (0.4 + 0.6 * sine(age * (600 + 6000 * age)))
// A blade: a burst of air, then steel ringing.
const shing: Sound = (age) => (noise() * 0.5 * Math.exp(-35 * age)
  + (sine(2637 * age) + 0.6 * sine(3951 * age) + 0.4 * sine(5274 * age)) * 0.16 * Math.exp(-3.5 * age)) * Math.min(1, age * 3000)
const zap: Sound = (age) => (Math.sign(sine(120 * age)) * 0.22 + noise() * 0.2) * Math.exp(-22 * age) * Math.min(1, age * 3000)
// The mains hum winding down as the lights go.
const powerDown: Sound = (age) => age > 1.2 ? 0
  : (Math.sign(sine(120 * age - 45 * age * age)) * 0.12 + sine(60 * age - 22 * age * age) * 0.3) * Math.exp(-2.6 * age)
const chop: Sound = (age) => (thump(age) * 0.7 + noise() * 0.6 * Math.exp(-70 * age) + sine(180 * age) * 0.4 * Math.exp(-30 * age))
  * Math.min(1, age * 5000)
// A cash register: the drawer's clunk, and its bell, twice.
const kaching: Sound = (age) => {
  const bell = (late: number) => late <= 0 ? 0
    : (sine(2093 * late) + 0.7 * sine(2637 * late) + 0.5 * sine(3136 * late)) * 0.13 * Math.exp(-5 * late)
  return noise() * 0.4 * Math.exp(-80 * age) + bell(age - 0.02) + bell(age - 0.14)
}
const chime: Sound = (age) => [60, 64, 67, 72, 76].reduce((sum, note, index) => {
  const late = age - index * 0.035
  if (late <= 0) return sum
  const phase = hertz(note) * late
  return sum + sine(phase + 0.6 * sine(2 * phase) * Math.exp(-4 * late)) * Math.exp(-1.8 * late)
}, 0) * 0.1

// What each kind of cut sounds like, frames after it starts.
const cutSounds: Record<(typeof segments)[number]["cut"]["kind"], ReadonlyArray<readonly [number, Sound]>> = {
  take: [[4, thump]],
  snip: [[6, snip], [10, snip], [14, snip], [18, snip], [20, whoosh]],
  clipboard: [[10, key], [14, key], [17, poof]],
  slash: [[0, shing], [10, whoosh]],
  blackout: [[0, zap], [3, zap], [7, zap], [10, zap], [13, powerDown]],
  butcher: [[6, chop], [11, chop], [16, chop], [21, whoosh]],
  price: [[0, whoosh], [12, key], [15, key], [18, kaching]],
  corten: [[2, thump]],
}

const sounds: ReadonlyArray<readonly [number, Sound]> = [
  [intro.clap, clack],
  ...segments.flatMap((segment, index) =>
    cutSounds[segment.cut.kind].map(([after, sound]) => [(starts[index] ?? 0) + segment.bit + after, sound] as const)),
  [finaleStart, chime],
]

/** The sound effects of every cut, never ducked. */
export const effects = () => {
  seed = 4321
  const { bytes, write } = stereoPcm16(sampleRate, samples)
  const mix = new Float32Array(samples)
  for (const [frame, play] of sounds) {
    const begin = Math.round(frame * sampleRate / fps)
    const length = Math.min(samples - begin, sampleRate * 2)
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
    { source: { kind: "wav", bytes: score() }, role: "music", gain: 0.8 },
    { source: { kind: "wav", bytes: effects() }, gain: 0.9 },
  ],
}))
