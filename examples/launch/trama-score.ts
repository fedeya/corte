import { Effect } from "effect"
import type { TimelineInput } from "corte/Audio"
import { Animation, Sound } from "corte"
import { fps, start, video } from "./trama-timeline.ts"
import { stereoPcm16 } from "./wav.ts"

// A chiptune for a film about pixels: square waves at 120 BPM over A minor, F, C and G, a bar
// each. Under the mosaic each sample is held longer and longer, as the picture's pixels are.

const sampleRate = 48_000
const beat = 0.5
const sixteenth = beat / 4
const bar = beat * 4
const samples = Math.round((video.durationInFrames * sampleRate) / fps)
const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)
// Squares and pulses with their corners rounded a little, so they buzz without hissing.
const square = (cycles: number) => Math.tanh(5 * sine(cycles))
const pulse = (cycles: number) => Math.tanh(5 * (sine(cycles) - 0.7))
const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12)
const chords = [
  [57, 60, 64],
  [53, 57, 60],
  [48, 52, 55],
  [55, 59, 62],
]
// The arpeggio climbs each chord over two octaves, a sixteenth a note.
const climb = [0, 1, 2, 3, 4, 5, 4, 3, 0, 1, 2, 3, 4, 5, 4, 3]

// Seeded white noise, restarted for each render so every render sounds the same.
let seed = 0
const noise = () => {
  seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
  return seed / 0x80_00_00_00 - 1
}

const mosaic = start("mosaic") / fps
const oneBit = start("oneBit") / fps
const fade = start("fade") / fps
const end = start("end") / fps

/** The song at a moment: the drums join with the mosaic and leave with the fade. */
const song = (at: number) => {
  const step = Math.floor(at / sixteenth)
  const onStep = at - step * sixteenth
  const chord = chords[Math.floor(at / bar) % chords.length] ?? []
  const onBeat = at % beat
  const drums = at >= mosaic && at < fade
  const kick = drums ? 0.6 * sine(50 * onBeat + 5 * (1 - Math.exp(-28 * onBeat))) * Math.exp(-10 * onBeat) : 0
  const backbeat = Math.floor(at / beat) % 2 === 1
  const snare =
    drums && backbeat
      ? (noise() * 0.24 + 0.1 * sine(190 * onBeat)) * Math.exp(-18 * onBeat) * Math.min(1, onBeat * 900)
      : 0
  const onEighth = at % (beat / 2)
  const hat = drums ? noise() * 0.05 * Math.exp(-70 * onEighth) : 0
  const root = (chord[0] ?? 57) - 24
  const bassNote = Math.floor(at / (beat / 2)) % 2 === 0 ? root : root + 12
  const bass = square(hertz(bassNote) * onEighth) * 0.16 * Math.min(1, onEighth * 200) * Math.exp(-2.5 * onEighth)
  const degree = climb[step % climb.length] ?? 0
  const arpNote = (chord[degree % 3] ?? 60) + 12 * Math.floor(degree / 3) + 12
  const arp = pulse(hertz(arpNote) * onStep) * 0.07 * Math.min(1, onStep * 300) * Math.exp(-6 * onStep)
  const pan = step % 2 === 0 ? 0.3 : -0.3
  const center = kick + snare + bass
  return [center + hat + arp * (1 + pan), center + hat * 0.8 + arp * (1 - pan)] as const
}

/** The song, crushed under the mosaic, gone quiet through the fade. */
export const score = () => {
  seed = 4321
  const { bytes, write } = stereoPcm16(sampleRate, samples)
  for (let index = 0; index < samples; index++) {
    const seconds = index / sampleRate
    if (seconds >= end) break
    // The mosaic holds each sample for up to 24, the way it holds each pixel for 32.
    const hold =
      seconds >= mosaic && seconds < oneBit
        ? Math.round(
            Animation.interpolate(
              seconds,
              [
                [mosaic, 1],
                [mosaic + 1.6, 24],
              ],
              "easeInOut",
            ),
          )
        : 1
    const [left, right] = song((index - (index % hold)) / sampleRate)
    const level = seconds < fade ? 1 : Math.max(0, 1 - (seconds - fade) / (end - fade))
    write(index, Math.tanh(left * level) * 26_000, Math.tanh(right * level) * 26_000)
  }
  return bytes
}

/** The sound effects, on the cuts between looks. */
export const effects: ReadonlyArray<Sound.Clip> = [
  Sound.whoosh({ startFrame: start("mosaic") - 4, seconds: 0.8, gain: 0.8 }),
  Sound.impact({ startFrame: start("oneBit"), gain: 0.9 }),
  Sound.pop({ startFrame: start("handheld"), gain: 1 }),
  Sound.click({ startFrame: start("handheld") + 6, gain: 0.8 }),
  Sound.riser({ startFrame: start("four") - 30, seconds: 1, gain: 0.5 }),
  Sound.impact({ startFrame: start("four"), gain: 0.9 }),
  Sound.sweep({ startFrame: start("fade"), from: 1800, to: 300, seconds: 1.8, gain: 0.35 }),
  Sound.chime({ startFrame: start("end"), gain: 0.8 }),
]

/** Synthesized when the sound is first needed: `corte frame` never waits for it. */
export const soundtrack = Effect.sync((): TimelineInput => ({
  clips: [{ source: { kind: "wav", bytes: score() }, role: "music", gain: 0.75 }, ...effects],
}))
