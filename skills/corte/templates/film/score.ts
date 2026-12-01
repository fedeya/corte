import { beatFrames, fps, shots, total } from "./timeline.ts"
import type { ShotName } from "./timeline.ts"

// The score, built the way references/score.md says: a motif first, instruments as functions of
// time, an arrangement table that says what plays in each shot and how the motif is set there,
// and one bus with a delay. It reads the tempo map from timeline.ts, so a bar of the film is a
// bar here. Its sound is a scaffold: choose the motif, the instruments and their world for the
// film, and change one thing at each section, as the arrangement below does.

const rate = 48_000
const tau = 2 * Math.PI
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)

// The motif: semitones above the shot's root, and how many beats each lasts. Every section sets
// these same intervals and rhythm in its own way.
const motif: ReadonlyArray<readonly [step: number, beats: number]> = [
  [0, 1],
  [3, 0.5],
  [7, 0.5],
  [10, 1],
  [7, 1],
]

type Setting = "none" | "plain" | "inverted" | "high"

/** What plays in each shot, its root, and how it sets the motif: the shape of the music. */
const arrangement: Readonly<
  Record<
    ShotName,
    { readonly root: number; readonly motif: Setting; readonly parts: ReadonlyArray<"kick" | "bass" | "hat" | "pad"> }
  >
> = {
  hook: { root: 57, motif: "plain", parts: ["pad"] },
  turn: { root: 57, motif: "plain", parts: ["kick", "bass", "hat", "pad"] },
  button: { root: 53, motif: "inverted", parts: ["bass", "pad"] },
  landing: { root: 60, motif: "high", parts: ["pad"] },
}

/** A sound's value at each age in seconds, called once a sample, in order. */
type Voice = (age: number) => number

/** A naive saw's sharp edge, smoothed (PolyBLEP), so high notes don't alias into a buzz. */
const blep = (t: number, dt: number) => {
  if (t < dt) {
    const u = t / dt
    return 2 * u - u * u - 1
  }
  if (t > 1 - dt) {
    const u = (t - 1) / dt
    return u * u + 2 * u + 1
  }
  return 0
}

/** A state-variable lowpass (Simper's), stable when its cutoff moves. */
const lowpass = (q = 0.9) => {
  let ic1 = 0
  let ic2 = 0
  return (x: number, cutoff: number) => {
    const g = Math.tan((Math.PI * Math.min(cutoff, rate * 0.45)) / rate)
    const k = 1 / q
    const a1 = 1 / (1 + g * (g + k))
    const a2 = g * a1
    const a3 = g * a2
    const v3 = x - ic2
    const v1 = a1 * ic1 + a2 * v3
    const v2 = ic2 + a2 * ic1 + a3 * v3
    ic1 = 2 * v1 - ic1
    ic2 = 2 * v2 - ic2
    return v2
  }
}

const kick: Voice = (age) => Math.sin(tau * (50 * age + 4.5 * (1 - Math.exp(-age / 0.02)))) * Math.exp(-age / 0.18)

/** A saw bass through a lowpass whose cutoff falls after the attack. */
const bass = (note: number, held: number): Voice => {
  const frequency = hz(note)
  const filter = lowpass(1.4)
  let phase = 0
  return (age) => {
    phase = (phase + frequency / rate) % 1
    const saw = 2 * phase - 1 - blep(phase, frequency / rate)
    const gate = age < held ? 1 : Math.exp(-(age - held) / 0.03)
    return filter(saw, 180 + 1400 * Math.exp(-age / 0.08)) * gate * Math.min(1, age * 400)
  }
}

/** FM, a bell (Chowning's ratio of 1:1.4), for the motif. */
const bell = (note: number): Voice => {
  const carrier = hz(note)
  return (age) => {
    const decay = Math.exp(-age / 0.9)
    return (
      Math.sin(tau * carrier * age + 4 * decay * Math.sin(tau * carrier * 1.4 * age)) * decay * Math.min(1, age * 2000)
    )
  }
}

/** Two saws a few cents apart through a lowpass, swelling in and out: a pad. */
const pad = (notes: ReadonlyArray<number>, held: number): Voice => {
  const filter = lowpass(0.7)
  // Starting phases spread apart, the same on every render.
  const phases = notes.flatMap((_, index) => [(index * 0.31) % 1, (index * 0.31 + 0.5) % 1])
  return (age) => {
    let sum = 0
    notes.forEach((note, index) => {
      for (const [voice, detune] of [
        [index * 2, 0.997],
        [index * 2 + 1, 1.003],
      ] as const) {
        const step = (hz(note) * detune) / rate
        phases[voice] = ((phases[voice] ?? 0) + step) % 1
        const phase = phases[voice] ?? 0
        sum += 2 * phase - 1 - blep(phase, step)
      }
    })
    const swell = Math.min(1, age / 0.4) * (age < held ? 1 : Math.exp(-(age - held) / 0.5))
    return filter(sum / (notes.length * 2), 900) * swell
  }
}

/** Seeded noise in [-1, 1): every render sounds the same. */
const noise = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 0x80_00_00_00 - 1
  }
}

/** A closed hat: noise with its lows taken out, 40 ms long. */
const hat = (random: () => number): Voice => {
  let last = 0
  return (age) => {
    const next = random()
    const bright = next - last
    last = next
    return bright * Math.exp(-age / 0.012)
  }
}

/** The motif as notes of a setting, in beats from the start of a bar. */
const notesOf = (setting: Setting, root: number): ReadonlyArray<{ readonly note: number; readonly beat: number }> => {
  let beat = 0
  return setting === "none"
    ? []
    : motif.map(([step, length]) => {
        const note =
          setting === "inverted" ? root + 12 - step : setting === "high" ? root + 24 + step : root + 12 + step
        const at = beat
        beat += length
        return { note, beat: at }
      })
}

/** Sixteen-bit stereo WAV bytes, softly limited so nothing clips. */
const wav = (left: Float32Array, right: Float32Array): Uint8Array => {
  const frames = left.length
  const bytes = new Uint8Array(44 + frames * 4)
  const view = new DataView(bytes.buffer)
  const text = (at: number, value: string) => bytes.set(new TextEncoder().encode(value), at)
  text(0, "RIFF")
  view.setUint32(4, 36 + frames * 4, true)
  text(8, "WAVE")
  text(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 4, true)
  view.setUint16(32, 4, true)
  view.setUint16(34, 16, true)
  text(36, "data")
  view.setUint32(40, frames * 4, true)
  for (let index = 0; index < frames; index++) {
    view.setInt16(44 + index * 4, Math.round(Math.tanh(left[index] ?? 0) * 30_000), true)
    view.setInt16(46 + index * 4, Math.round(Math.tanh(right[index] ?? 0) * 30_000), true)
  }
  return bytes
}

/** The whole score, as WAV bytes as long as the film. */
export const score = (): Uint8Array => {
  const length = Math.ceil((total / fps) * rate)
  const left = new Float32Array(length)
  const right = new Float32Array(length)
  // The bus: everything summed, with a dotted-eighth delay on what's sent to it.
  const send = new Float32Array(length)
  const add = (at: number, seconds: number, pan: number, gain: number, voice: Voice, delay = 0) => {
    const first = Math.round(at * rate)
    const last = Math.min(length, first + Math.round(seconds * rate))
    const toLeft = Math.cos(((pan + 1) * Math.PI) / 4) * gain
    const toRight = Math.sin(((pan + 1) * Math.PI) / 4) * gain
    for (let index = Math.max(0, first); index < last; index++) {
      const value = voice((index - first) / rate)
      left[index] = (left[index] ?? 0) + value * toLeft
      right[index] = (right[index] ?? 0) + value * toRight
      send[index] = (send[index] ?? 0) + value * gain * delay
    }
  }
  const random = noise(7)
  let start = 0
  shots.forEach((shot, index) => {
    const beat = beatFrames(index) / fps
    const plan = arrangement[shot.name]
    for (let bar = 0; bar < shot.bars; bar++) {
      const downbeat = start + bar * 4 * beat
      if (plan.parts.includes("pad")) {
        add(downbeat, 4 * beat + 1.5, 0, 0.22, pad([plan.root - 12, plan.root - 5, plan.root], 4 * beat))
      }
      for (let step = 0; step < 4; step++) {
        const at = downbeat + step * beat
        if (plan.parts.includes("kick")) add(at, 0.6, 0, 0.9, kick)
        if (plan.parts.includes("bass")) add(at + beat / 2, beat / 2, 0, 0.35, bass(plan.root - 24, beat * 0.35))
        if (plan.parts.includes("hat")) add(at + beat / 2, 0.08, 0.3, 0.12, hat(random))
      }
      // The motif in the first bar of every two, so it breathes.
      if (bar % 2 === 0) {
        for (const { note, beat: offset } of notesOf(plan.motif, plan.root)) {
          add(downbeat + offset * beat, 2.5, -0.2, 0.16, bell(note), 0.35)
        }
      }
    }
    start += shot.bars * 4 * beat
  })
  // The delay on the bus: a dotted eighth at the first tempo, each repeat quieter and darker.
  const time = Math.round((beatFrames(0) / fps) * 0.75 * rate)
  const darker = lowpass(0.6)
  for (let index = time; index < length; index++) {
    const echo = darker(send[index - time] ?? 0, 3000)
    send[index] = (send[index] ?? 0) + 0.45 * echo
    left[index] = (left[index] ?? 0) + echo * 0.7
    right[index] = (right[index] ?? 0) + echo
  }
  return wav(left, right)
}
