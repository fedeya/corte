import { Effect } from "effect"
import type { TimelineInput } from "corte/Audio"
import { Sound } from "corte"
import { beats, fps, skitFrames, sliceFrames, video } from "./mano-timeline.ts"
import { stereoPcm16 } from "./wav.ts"

// A lounge loop for a calm game of rock, paper, scissors: 96 BPM, a ii-V-I-VI in C, brushes, a
// walking bass and vibes. It stops dead when the table is cut, and doesn't come back.

const sampleRate = 48_000
const beat = 60 / 96
const bar = beat * 4
const samples = Math.round((video.durationInFrames * sampleRate) / fps)
const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)
const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12)
// Dm7, G7, Cmaj7, A7: a bar each.
const chords = [
  [62, 65, 69, 72],
  [55, 59, 62, 65],
  [60, 64, 67, 71],
  [57, 61, 64, 67],
]
// The bass walks root, third, fifth, then a step toward the next root.
const walk = [
  [38, 41, 45, 44],
  [43, 47, 50, 49],
  [36, 40, 43, 44],
  [45, 49, 52, 50],
]

// Seeded noise for the brushes, restarted for each render so every render sounds the same.
let seed = 0
const noise = () => {
  seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
  return seed / 0x80_00_00_00 - 1
}

const stops = beats.tableSplit / fps

const song = (at: number) => {
  const step = Math.floor(at / beat)
  const onBeat = at - step * beat
  const inBar = step % 4
  const chord = chords[Math.floor(at / bar) % chords.length] ?? []
  const kick = inBar % 2 === 0 ? 0.42 * sine(46 * onBeat + 4 * (1 - Math.exp(-24 * onBeat))) * Math.exp(-9 * onBeat) : 0
  const onEighth = at % (beat / 2)
  const brush = noise() * 0.04 * Math.exp(-18 * onEighth) * (inBar % 2 === 1 && onBeat < beat / 2 ? 1.8 : 1)
  const bassNote = walk[Math.floor(at / bar) % walk.length]?.[inBar] ?? 38
  const bassPhase = hertz(bassNote) * onBeat
  const bass = (sine(bassPhase) + 0.3 * sine(2 * bassPhase)) * 0.2 * Math.exp(-3.2 * onBeat) * Math.min(1, onBeat * 120)
  // Vibes on two and four, with a slow tremolo.
  const vibes =
    inBar % 2 === 1
      ? chord.reduce((sum, note) => sum + sine(hertz(note) * onBeat), 0) *
        0.035 *
        Math.exp(-2.4 * onBeat) *
        (0.8 + 0.2 * sine(5.5 * at))
      : 0
  const center = kick + bass
  return [center + brush + vibes * 1.2, center + brush * 0.8 + vibes * 0.8] as const
}

/** The loop, from the first frame to the cut. */
export const score = () => {
  seed = 96
  const { bytes, write } = stereoPcm16(sampleRate, samples)
  for (let index = 0; index < samples; index++) {
    const seconds = index / sampleRate
    if (seconds >= stops) break
    // A second to come in.
    const level = Math.min(1, seconds)
    const [left, right] = song(seconds)
    write(index, Math.tanh(left * level) * 28_000, Math.tanh(right * level) * 28_000)
  }
  return bytes
}

/** The sound effects, by the film's frame: the game, the techniques, and the cuts. */
export const effects: ReadonlyArray<Sound.Clip> = [
  ...beats.count.map((frame) => Sound.click({ startFrame: frame, gain: 0.9 })),
  Sound.pop({ startFrame: beats.shoot, gain: 1 }),
  Sound.pop({ startFrame: beats.shoot + 3, gain: 0.8 }),
  Sound.whoosh({ startFrame: beats.capiCutIn.from - 2, seconds: 0.4, gain: 0.8 }),
  Sound.impact({ startFrame: beats.infinite.from, gain: 0.5 }),
  Sound.snip({ startFrame: beats.snip, gain: 0.9 }),
  Sound.snip({ startFrame: beats.snip + 5, gain: 0.9 }),
  // Hits that land together share the headroom.
  Sound.shing({ startFrame: beats.rockSplit, gain: 0.45 }),
  Sound.impact({ startFrame: beats.rockSplit, gain: 0.6 }),
  Sound.whoosh({ startFrame: beats.paperIn - 3, seconds: 0.35, gain: 0.7 }),
  Sound.whoosh({ startFrame: beats.baraCutIn.from - 2, seconds: 0.4, gain: 0.8 }),
  Sound.impact({ startFrame: beats.forbidden.from, gain: 0.5 }),
  ...beats.folds.map((frame) => Sound.clack({ startFrame: frame, gain: 0.8 })),
  Sound.snip({ startFrame: beats.snipPaper, gain: 0.9 }),
  Sound.shing({ startFrame: beats.paperSplit, gain: 0.5 }),
  Sound.chop({ startFrame: beats.tableSplit, gain: 0.6 }),
  Sound.impact({ startFrame: beats.tableSplit, gain: 0.65 }),
  Sound.snip({ startFrame: beats.finalSnip, gain: 1 }),
  Sound.whoosh({ startFrame: beats.finalSnip + 2, seconds: 0.5, gain: 0.8 }),
  Sound.chime({ startFrame: skitFrames - sliceFrames + 10, gain: 0.7 }),
]

/** Synthesized when the sound is first needed: `corte frame` never waits for it. */
export const soundtrack = Effect.sync((): TimelineInput => ({
  duckMusic: true,
  clips: [{ source: { kind: "wav", bytes: score() }, role: "music", gain: 0.7 }, ...effects],
}))
