import { Effect } from "effect"
import { Sound } from "corte"
import type { TimelineInput } from "corte/Audio"
import {
  finaleStart,
  fps,
  intro,
  music,
  segments,
  starts,
  storm,
  stormCuts,
  stormStart,
  video,
} from "./cuts-timeline.ts"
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
const samples = Math.round((video.durationInFrames * sampleRate) / fps)

// C, A minor, F, G: a bar each.
const roots = [48, 45, 41, 43]
const chords = [
  [60, 64, 67],
  [60, 64, 69],
  [60, 65, 69],
  [59, 62, 67],
]
// Per sixteenth: 1 the root, 2 its octave, 3 its fifth, 0 a rest.
const bassline = [1, 0, 0, 1, 0, 0, 2, 0, 1, 0, 0, 3, 0, 2, 0, 0]
const stabSteps = new Set([3, 6, 10, 14])
// Per eighth, four bars: the whistled hook of the chorus.
const hook = [
  72, 0, 76, 79, 0, 76, 74, 72, 69, 0, 72, 76, 0, 74, 72, 69, 69, 0, 72, 77, 0, 76, 74, 72, 71, 74, 79, 0, 77, 76, 74,
  0,
]
const chorusFrom = 10

// Seeded white noise, restarted by each track so every render sounds the same.
let seed = 0
const noise = () => {
  seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
  return seed / 0x80_00_00_00 - 1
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
  const clap =
    clapAge < 0
      ? 0
      : noise() *
        0.32 *
        (Math.exp(-90 * clapAge) +
          Math.exp(-90 * Math.max(0, clapAge - 0.011)) * (clapAge > 0.011 ? 1 : 0) +
          Math.exp(-22 * Math.max(0, clapAge - 0.022)) * (clapAge > 0.022 ? 1 : 0))
  const open = inBar % 4 === 2
  const hat =
    noise() * (open ? 0.1 * Math.exp(-14 * onStep) : 0.05 * Math.exp(-80 * onStep)) * Math.min(1, onStep * 900)
  const degree = bassline[inBar] ?? 0
  const bassNote = degree === 0 ? 0 : root + (degree === 2 ? 12 : degree === 3 ? 7 : 0)
  const bassPhase = hertz(bassNote) * onStep
  const bass =
    bassNote === 0
      ? 0
      : Math.tanh(1.8 * (sine(bassPhase) + 0.45 * sine(2 * bassPhase) + 0.2 * sine(3 * bassPhase))) *
        0.32 *
        Math.exp(-5 * onStep) *
        Math.min(1, onStep * 160)
  // Brassy stabs on the offbeats, from the first verse on.
  const stab =
    section !== "intro" && stabSteps.has(inBar)
      ? chord.reduce((sum, note) => {
          const phase = hertz(note) * onStep
          return sum + sine(phase + 1.4 * sine(phase) * Math.exp(-10 * onStep))
        }, 0) *
        0.07 *
        Math.exp(-14 * onStep) *
        Math.min(1, onStep * 400)
      : 0
  const eighth = Math.floor(at / (2 * sixteenth))
  const onEighth = at - eighth * 2 * sixteenth
  const leadNote = chorus ? (hook[eighth % hook.length] ?? 0) : 0
  const leadPhase = hertz(leadNote) * onEighth * (1 + 0.005 * sine(6 * at))
  const lead =
    leadNote === 0
      ? 0
      : (sine(leadPhase) + 0.12 * sine(2 * leadPhase)) * 0.12 * Math.exp(-2.2 * onEighth) * Math.min(1, onEighth * 60)
  const pad = chorus
    ? chord.reduce((sum, note) => sum + sine(hertz(note - 12) * at) + 0.4 * sine(1.002 * hertz(note) * at), 0) * 0.02
    : 0
  const pan = inBar % 2 === 0 ? 0.25 : -0.25
  const center = kick + clap + bass + lead + pad
  return [center + hat * (1 + pan) + stab * (1 - pan), center + hat * (1 - pan) + stab * (1 + pan)] as const
}

// The song's own time at each run: the features carry it on; the finale jumps to the chorus.
const runs = music.map((run, index) => ({
  ...run,
  base: run.stops
    ? music.slice(0, index).reduce((total, previous) => total + (previous.to - previous.from) / fps, 0)
    : chorusFrom * bar,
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
    const played = (time: number) =>
      !run.windsUp ? time : time < tapeStart ? (time * time) / (2 * tapeStart) : time - tapeStart / 2
    // The storm: the song sticks on a stretch of the chorus that halves and halves, and speeds up.
    if (run.stutter === true && seconds < to) {
      const progress = into / (to - from)
      const stretch = 0.5 ** Math.floor(progress * 6)
      return { at: run.base + (into % stretch) * (1 + progress * 0.6), level: Math.min(1, into * 200) }
    }
    // Five milliseconds of fade in, so picking the song up mid-note doesn't click.
    if (seconds < to) return { at: run.base + played(into), level: Math.min(1, into * 200) }
    // A tape stop: the reels slow to a halt, and the pitch falls with them.
    if (run.stops && seconds < to + tapeStop) {
      const slowed = (seconds - to) / tapeStop
      return { at: run.base + played(to - from) + tapeStop * (slowed - (slowed * slowed) / 2), level: 1 - slowed }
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

type Effect = (options: Sound.Options) => Sound.Clip

/** One partial of a reed: a few harmonics, softer as they go up. */
const reed = (phase: number) => [1, 2, 3, 4, 5, 6].reduce((sum, harmonic) => sum + sine(harmonic * phase) / harmonic, 0)

/** A bandoneón chord, short and hard, as a tango ends: two reeds a note, a little apart in tune. */
const bandoneon =
  (notes: ReadonlyArray<number>, seconds: number): Effect =>
  (options) =>
    Sound.custom(
      seconds + 0.06,
      (age) => {
        const envelope =
          Math.min(1, age * 250) * (age < seconds ? 1 - (0.3 * age) / seconds : Math.max(0, 1 - (age - seconds) / 0.06))
        return (
          notes.reduce((sum, note) => sum + reed(hertz(note) * age) + reed(hertz(note) * 1.004 * age), 0) *
          0.035 *
          envelope
        )
      },
      options,
    )

// What each kind of cut sounds like, frames after it starts.
const cutSounds: Record<(typeof segments)[number]["cut"]["kind"], ReadonlyArray<readonly [number, Effect]>> = {
  take: [[4, Sound.impact]],
  snip: [
    [6, Sound.snip],
    [10, Sound.snip],
    [14, Sound.snip],
    [18, Sound.snip],
    [20, Sound.whoosh],
  ],
  clipboard: [
    [10, Sound.click],
    [14, Sound.click],
    [17, (options) => Sound.whoosh({ ...options, seconds: 0.3 })],
  ],
  slash: [
    [0, Sound.shing],
    [10, Sound.whoosh],
  ],
  blackout: [
    [0, Sound.zap],
    [3, Sound.zap],
    [7, Sound.zap],
    [10, Sound.zap],
    [13, Sound.powerDown],
  ],
  butcher: [
    [6, Sound.chop],
    [11, Sound.chop],
    [16, Sound.chop],
    [21, Sound.whoosh],
  ],
  price: [
    [0, Sound.whoosh],
    [12, Sound.click],
    [15, Sound.click],
    [18, Sound.kaching],
  ],
  // Chan, chan: the dominant as he steps in, the tonic as the dip lands.
  tango: [
    [0, Sound.whoosh],
    [1, bandoneon([40, 52, 56, 59, 62], 0.14)],
    [10, bandoneon([33, 45, 57, 60, 64], 0.24)],
  ],
  // The gavel, twice, the set going off, and the seal.
  court: [
    [8, Sound.clack],
    [8, Sound.impact],
    [17, Sound.clack],
    [17, Sound.impact],
    [18, Sound.powerDown],
    [32, Sound.clack],
  ],
  corten: [[2, Sound.impact]],
}

// Every cut of the storm, one click each, in one clip: steel of a different pitch every time.
const stormSeconds = (storm.burst - storm.infinity) / fps
const stormClicks = (age: number, noise: () => number) =>
  stormCuts.reduce((sum, frame, index) => {
    const late = age - (frame - storm.infinity) / fps
    if (late < 0 || late > 0.12) return sum
    const pitch = 1800 + ((index * 337) % 2400)
    return (
      sum +
      (noise() * 0.5 + Math.sin(2 * Math.PI * pitch * late) * 0.5) * Math.exp(-50 * late) * Math.min(1, late * 6000)
    )
  }, 0) * 0.8

/** The sound effects of every cut, never ducked: synthesized clips from Sound. */
export const effects: ReadonlyArray<Sound.Clip> = [
  Sound.clack({ startFrame: intro.clap }),
  ...segments.flatMap((segment, index) =>
    cutSounds[segment.cut.kind].map(([after, sound]) =>
      sound({ startFrame: (starts[index] ?? 0) + segment.bit + after, gain: 0.9 }),
    ),
  ),
  // The storm: Infinity typed, a click on every cut, a riser under them, and a blow cut off by silence.
  ...Array.from({ length: 8 }, (_, key) => Sound.click({ startFrame: stormStart + storm.typed + key * 3, gain: 0.8 })),
  Sound.custom(stormSeconds + 0.2, stormClicks, { startFrame: stormStart + storm.infinity, gain: 0.9 }),
  Sound.riser({ startFrame: stormStart + storm.infinity, seconds: (storm.black - storm.infinity) / fps }),
  { ...Sound.impact({ startFrame: stormStart + storm.black - 4, gain: 1.2 }), durationInFrames: 4 },
  Sound.chime({ startFrame: finaleStart }),
  // Every "Enhance": the computer thinks it over as it's said, and makes it worse when it's done.
  ...["enhance-1", "enhance-2", "enhance-3"].flatMap((cue) => [
    Sound.sweep({ at: cue, offset: 2, from: 700, to: 2200, seconds: 0.25, gain: 0.35 }),
    Sound.zap({ after: cue, gap: 7, gain: 0.8 }),
  ]),
  // The logo blows up like a balloon, twice, and pops; the dot lands.
  Sound.sweep({ after: "pop-1", from: 260, to: 820, seconds: 0.45, gain: 0.45 }),
  Sound.riser({ after: "pop-2", seconds: 12 / fps }),
  Sound.pop({ after: "pop-2", gap: 12, gain: 1.4 }),
  Sound.impact({ after: "pop-2", gap: 12 }),
  Sound.click({ after: "pop-2", gap: 28, gain: 0.9 }),
  // Into the pixel, and it opens its eyes.
  Sound.sweep({ after: "enhance-3", gap: 7, from: 300, to: 1800, seconds: 0.45, gain: 0.4 }),
  Sound.pop({ after: "enhance-3", gap: 23 }),
]

/** Synthesized when the sound is first needed: `corte frame` never waits for it. */
export const soundtrack = Effect.sync((): TimelineInput => ({
  duckMusic: true,
  clips: [{ source: { kind: "wav", bytes: score() }, role: "music", gain: 0.8 }, ...effects],
}))
