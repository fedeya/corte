import { Animation, Sound, Speech } from "corte"
import { avanceFrom, beatIn, fps, sections, shots, total } from "./score.ts"

// Turbina's soundtrack, synthesized in TypeScript from the same score the picture keeps: wind and
// lapwings over the pampa, a cowbell, the buzz of a missing texture, and then acid house: a 303
// through a ladder filter, 909 drums, an 808 cowbell, crushed to bits when the picture is, faster
// at 150 and gabber at 180, until the tape stops. Every render sounds the same.

export const rate = 48_000
const perFrame = rate / fps
const tau = Math.PI * 2
const at = (frame: number) => Math.round(frame * perFrame)
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)

/** Seeded noise from -1 to 1. */
const noise = (seed: number) => {
  let state = seed >>> 0 || 1
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 0x80_00_00_00 - 1
  }
}

/** A biquad filter, from the Audio EQ Cookbook. */
class Biquad {
  private b0 = 1
  private b1 = 0
  private b2 = 0
  private a1 = 0
  private a2 = 0
  private x1 = 0
  private x2 = 0
  private y1 = 0
  private y2 = 0
  private readonly kind: "lowpass" | "highpass" | "bandpass"
  private readonly q: number
  constructor(kind: "lowpass" | "highpass" | "bandpass", frequency: number, q = Math.SQRT1_2) {
    this.kind = kind
    this.q = q
    this.set(frequency)
  }
  set(frequency: number, q = this.q): this {
    const w = (tau * Math.min(rate * 0.45, Math.max(10, frequency))) / rate
    const alpha = Math.sin(w) / (2 * q)
    const cos = Math.cos(w)
    const a0 = 1 + alpha
    const [b0, b1, b2] =
      this.kind === "lowpass"
        ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]
        : this.kind === "highpass"
          ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2]
          : [alpha, 0, -alpha]
    this.b0 = b0 / a0
    this.b1 = b1 / a0
    this.b2 = b2 / a0
    this.a1 = (-2 * cos) / a0
    this.a2 = (1 - alpha) / a0
    return this
  }
  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2
    this.x2 = this.x1
    this.x1 = x
    this.y2 = this.y1
    this.y1 = y
    return y
  }
}

/** A saw without most of its aliasing: polyBLEP. */
const saw = (phase: number, step: number) => {
  let value = 2 * phase - 1
  if (phase < step) {
    const t = phase / step
    value -= t + t - t * t - 1
  } else if (phase > 1 - step) {
    const t = (phase - 1) / step
    value -= t * t + t + t + 1
  }
  return value
}

export class Bus {
  readonly length: number
  readonly left: Float32Array
  readonly right: Float32Array
  constructor(length: number) {
    this.length = length
    this.left = new Float32Array(length)
    this.right = new Float32Array(length)
  }
  add(index: number, value: number, pan = 0) {
    if (index < 0 || index >= this.length) return
    const angle = ((pan + 1) * Math.PI) / 4
    this.left[index] = (this.left[index] ?? 0) + value * Math.cos(angle)
    this.right[index] = (this.right[index] ?? 0) + value * Math.sin(angle)
  }
}

type Voice = (t: number) => number

/** A sound of `seconds` at sample `start`: `make` builds its voice, with whatever state it keeps. */
const play = (bus: Bus, start: number, seconds: number, make: () => Voice, gain = 1, pan = 0) => {
  const voice = make()
  const length = Math.round(seconds * rate)
  for (let index = 0; index < length; index++) bus.add(start + index, voice(index / rate) * gain, pan)
}

// ---------------------------------------------------------------------------------------------
// Drums.

const kick = (punch = 1): Voice => {
  let phase = 0
  return (t) => {
    phase += (46 + 130 * punch * Math.exp(-t * 32)) / rate
    return (
      Math.sin(tau * phase) * Math.exp(-t * 7) * Math.min(1, t * 900) +
      0.25 * Math.exp(-t * 300) * Math.sin(tau * 1800 * t)
    )
  }
}

/** A gabber kick: pitched hard, held long, and broken up. */
const gabber = (): Voice => {
  let phase = 0
  return (t) => {
    phase += (52 + 420 * Math.exp(-t * 40)) / rate
    return Math.tanh(Math.sin(tau * phase) * Math.exp(-t * 3.2) * 7) * 0.8 * Math.min(1, (0.32 - t) * 40)
  }
}

const clap = (seed: number): Voice => {
  const n = noise(seed)
  const band = new Biquad("bandpass", 1300, 1.4)
  return (t) => {
    const bursts = [0, 0.011, 0.022].reduce((sum, start) => sum + (t >= start ? Math.exp(-(t - start) * 280) : 0), 0)
    return band.run(n()) * (bursts * 1.4 + Math.exp(-t * 16) * 0.9) * 1.6
  }
}

const hat = (seed: number, open: boolean): Voice => {
  const n = noise(seed)
  const high = new Biquad("highpass", 7600, 0.9)
  return (t) => high.run(n()) * Math.exp(-t * (open ? 11 : 75)) * 0.9
}

const snare = (seed: number): Voice => {
  const n = noise(seed)
  const band = new Biquad("bandpass", 2400, 0.8)
  return (t) => band.run(n()) * Math.exp(-t * 22) * 1.4 + Math.sin(tau * 190 * t) * Math.exp(-t * 30) * 0.5
}

/** The 808's cowbell: two squares, bandpassed. */
const cowbell808 = (): Voice => {
  const band = new Biquad("bandpass", 1600, 1.2)
  return (t) => {
    const square = Math.sign(Math.sin(tau * 540 * t)) + Math.sign(Math.sin(tau * 800 * t))
    return band.run(square) * (t < 0.03 ? 1 : 0.7 * Math.exp(-(t - 0.03) * 14)) * 0.9
  }
}

/** A cowbell on a cow's neck, the cencerro: a dull iron clonk. */
const cencerro = (seed: number): Voice => {
  const n = noise(seed)
  const partials = [
    [412, 9],
    [611, 12],
    [1033, 16],
    [1489, 22],
  ] as const
  return (t) =>
    partials.reduce((sum, [f, d]) => sum + Math.sin(tau * f * t) * Math.exp(-t * d), 0) * 0.3 +
    n() * Math.exp(-t * 200) * 0.3
}

// ---------------------------------------------------------------------------------------------
// The 303.

interface Step {
  readonly note: number | null
  readonly accent: boolean
  readonly slide: boolean
}

const names = new Map<string, number>([
  ["C", 0],
  ["D", 2],
  ["E", 4],
  ["F", 5],
  ["G", 7],
  ["A", 9],
  ["B", 11],
])

/** A pattern in words: `A2` a note, `!` an accent, `~` slides into the next, `.` a rest. */
const pattern = (text: string): ReadonlyArray<Step> =>
  text
    .trim()
    .split(/\s+/)
    .map((token) => {
      if (token === ".") return { note: null, accent: false, slide: false }
      const match = /^([A-G])(#?)(\d)([!~]*)$/.exec(token)
      if (match === null) throw new Error(`Not a step: ${token}`)
      const [, name = "A", sharp, octave = "2", marks = ""] = match
      return {
        note: 12 * (Number(octave) + 1) + (names.get(name) ?? 9) + (sharp === "#" ? 1 : 0),
        accent: marks.includes("!"),
        slide: marks.includes("~"),
      }
    })

const patterns = {
  a: pattern("A1! A1 A2~ A1 C2! A1 . G1~ A1! A2 E2~ A1 D2! C2~ A1 A2"),
  b: pattern("A1! . A2! A1 C3~ C2 A1 E2! A1 G2~ A2 A1! D2 . C2! A2~"),
  c: pattern("A2! E3 A3~ E3 C3! A2 G3~ A2 A2! E3 C4~ G3 E3! A2 D3~ E3"),
  /** The moo: long slides that open and close like a mouth. */
  moo: pattern("A1!~ A1~ A1~ A1 C2!~ C2~ E2~ E2 G1!~ G1~ A1~ A1 D2!~ C2~ A1~ A1"),
}

interface Acid {
  readonly from: number
  readonly to: number
  /** Samples a sixteenth lasts. */
  readonly step: number
  readonly steps: ReadonlyArray<Step>
  readonly transpose?: number
  /** Cutoff in hertz and resonance from 0 to 1, at a sample from `from`. */
  readonly cutoff: (sample: number) => number
  readonly resonance: (sample: number) => number
  readonly envelope?: number
  readonly decay?: number
  readonly drive?: number
  readonly gain?: number
  readonly echo?: number
}

/** A 303 line into `bus`: a saw through a four-pole ladder, an envelope on the filter, slides and accents. */
const acid = (bus: Bus, spec: Acid) => {
  const length = spec.to - spec.from
  const dry = new Float32Array(length)
  let phase = 0
  let frequency = 110
  let target = 110
  let env = 0
  let amp = 0
  let accent = false
  let [s1, s2, s3, s4, i1, i2, i3, i4] = [0, 0, 0, 0, 0, 0, 0, 0]
  let last = -1
  const decay = spec.decay ?? 0.18
  for (let index = 0; index < length; index++) {
    const stepIndex = Math.floor(index / spec.step)
    const within = index - stepIndex * spec.step
    const current = spec.steps[stepIndex % spec.steps.length] ?? { note: null, accent: false, slide: false }
    const previous = spec.steps[(stepIndex + spec.steps.length - 1) % spec.steps.length]
    if (stepIndex !== last) {
      last = stepIndex
      if (current.note !== null) {
        target = hz(current.note + (spec.transpose ?? 0))
        if (!(previous?.slide === true && previous.note !== null)) {
          frequency = target
          env = 1
          accent = current.accent
        }
      }
    }
    const gate = current.note !== null && (current.slide || within < spec.step * 0.55)
    frequency += (target - frequency) * 0.0016
    amp += ((gate ? (accent ? 1.25 : 1) : 0) - amp) * (gate ? 0.02 : 0.006)
    env *= Math.exp(-1 / (decay * rate * (accent ? 0.7 : 1)))
    phase += frequency / rate
    phase -= Math.floor(phase)
    const osc = saw(phase, frequency / rate)
    const cut = spec.cutoff(index) * (1 + (spec.envelope ?? 3) * env * (accent ? 1.7 : 1))
    const f = Math.min(0.92, (cut / (rate / 2)) * 1.16)
    const fb = 4 * spec.resonance(index) * (1 - 0.15 * f * f)
    let input = Math.tanh((osc - s4 * fb) * 1.2) * 0.35013 * f * f * f * f
    s1 = input + 0.3 * i1 + (1 - f) * s1
    i1 = input
    s2 = s1 + 0.3 * i2 + (1 - f) * s2
    i2 = s1
    s3 = s2 + 0.3 * i3 + (1 - f) * s3
    i3 = s2
    s4 = s3 + 0.3 * i4 + (1 - f) * s4
    i4 = s3
    input = s4
    dry[index] = Math.tanh(input * (spec.drive ?? 1.6)) * amp
  }
  const gain = spec.gain ?? 0.5
  const echo = spec.echo ?? 0.3
  // A dotted eighth to the left, then to the right.
  const delay = Math.round(spec.step * 3)
  for (let index = 0; index < length; index++) {
    const value = dry[index] ?? 0
    bus.add(spec.from + index, value * gain, 0)
    bus.add(spec.from + index + delay, value * gain * echo, -0.7)
    bus.add(spec.from + index + delay * 2, value * gain * echo * 0.6, 0.7)
  }
}

// ---------------------------------------------------------------------------------------------
// Pads, arps, hoovers.

/** Chords of detuned saws, through a lowpass, swelling in and out. */
const pad = (
  bus: Bus,
  from: number,
  to: number,
  chords: ReadonlyArray<ReadonlyArray<number>>,
  each: number,
  { gain = 0.1, cutoff = 900, attack = 1.5 } = {},
) => {
  const filters = [new Biquad("lowpass", cutoff, 0.8), new Biquad("lowpass", cutoff, 0.8)] as const
  const phases = new Float64Array(64)
  for (let index = from; index < to; index++) {
    const t = (index - from) / rate
    const chord = chords[Math.floor((index - from) / each) % chords.length] ?? []
    const swell = Math.min(1, t / attack, (to - index) / rate / 1.5)
    let left = 0
    let right = 0
    chord.forEach((note, voice) => {
      for (let side = 0; side < 2; side++) {
        const slot = voice * 2 + side
        const f = hz(note) * (side === 0 ? 0.997 : 1.003)
        phases[slot] = ((phases[slot] ?? 0) + f / rate) % 1
        const value = saw(phases[slot] ?? 0, f / rate)
        if (side === 0) left += value
        else right += value
      }
    })
    const l = filters[0].run(left) * swell * gain
    const r = filters[1].run(right) * swell * gain
    bus.left[index] = (bus.left[index] ?? 0) + l
    bus.right[index] = (bus.right[index] ?? 0) + r
  }
}

/** A chord struck short, as house stabs are. */
const stab = (notes: ReadonlyArray<number>, brightness = 2400): Voice => {
  const low = new Biquad("lowpass", brightness, 1.5)
  const phases = notes.map(() => 0)
  return (t) => {
    let sum = 0
    notes.forEach((note, index) => {
      const f = hz(note) * (index % 2 === 0 ? 1.004 : 0.996)
      phases[index] = ((phases[index] ?? 0) + f / rate) % 1
      sum += saw(phases[index] ?? 0, f / rate)
    })
    return low.run(sum) * Math.exp(-t * 9) * 0.35
  }
}

/** The hoover: three detuned saws bending down into the note, rave's own sound. */
const hoover = (note: number): Voice => {
  const phases = [0, 0, 0]
  const low = new Biquad("lowpass", 3800, 0.9)
  return (t) => {
    const bend = 2 ** ((-7 * Math.exp(-t * 9)) / 12)
    let sum = 0
    ;[0.985, 1, 1.016].forEach((detune, index) => {
      const f = hz(note) * detune * bend
      phases[index] = ((phases[index] ?? 0) + f / rate) % 1
      sum +=
        saw(phases[index] ?? 0, f / rate) * (index === 1 ? 1 : 0.8) +
        Math.sign(Math.sin(tau * (phases[index] ?? 0))) * 0.3
    })
    return Math.tanh(low.run(sum) * 0.9) * 0.5 * Math.min(1, t * 60)
  }
}

const square = (note: number, decay = 10): Voice => {
  const low = new Biquad("lowpass", 3000, 0.7)
  return (t) => low.run(Math.sign(Math.sin(tau * hz(note) * t))) * Math.exp(-t * decay) * 0.25
}

// ---------------------------------------------------------------------------------------------
// The pampa.

const wind = (bus: Bus, from: number, to: number, gain: number, seed: number) => {
  const left = noise(seed)
  const right = noise(seed + 1)
  const filters = [new Biquad("lowpass", 500, 0.6), new Biquad("lowpass", 500, 0.6)] as const
  const whistle = new Biquad("bandpass", 900, 6)
  for (let index = from; index < to; index++) {
    const t = index / rate
    const gust = 0.55 + 0.45 * Animation.noise(t / 2.3, seed)
    if (index % 64 === 0) {
      filters[0].set(250 + 500 * gust)
      filters[1].set(260 + 480 * gust)
      whistle.set(700 + 500 * gust)
    }
    const fade = Math.min(1, (index - from) / rate / 2, (to - index) / rate / 1.5)
    const howl = whistle.run(left()) * 0.12 * gust
    bus.left[index] = (bus.left[index] ?? 0) + (filters[0].run(left()) * gust + howl) * gain * fade
    bus.right[index] = (bus.right[index] ?? 0) + (filters[1].run(right()) * gust + howl) * gain * fade
  }
}

/** The tero, the southern lapwing that guards the pampa: a scolding "teu-teu-teu". */
const tero = (seed: number): Voice => {
  const n = noise(seed)
  return (t) => {
    const call = Math.floor(t / 0.16)
    const within = t - call * 0.16
    if (call > 5 || within > 0.1) return 0
    const f = 3100 - 6500 * within
    return (
      (Math.sin(tau * f * within) * 0.7 + Math.sign(Math.sin(tau * f * within)) * 0.2 + n() * 0.15) *
      Math.sin((Math.PI * within) / 0.1) *
      0.5
    )
  }
}

/** Crickets at dusk: trills of short chirps. */
const crickets = (bus: Bus, from: number, to: number, gain: number) => {
  for (const [f, pan, period, offset] of [
    [4300, -0.6, 0.62, 0],
    [4700, 0.5, 0.71, 0.2],
    [3900, 0.1, 0.83, 0.4],
  ] as const) {
    for (let index = from; index < to; index++) {
      const t = (index - from) / rate + offset
      const within = t % period
      const pulse = within < 0.12 ? (Math.floor(within / 0.025) % 2 === 0 ? 1 : 0) : 0
      if (pulse === 0) continue
      const fade = Math.min(1, (index - from) / rate / 3)
      bus.add(index, Math.sin(tau * f * t) * gain * fade * 0.6, pan)
    }
  }
}

/** The windmill's squeak as it comes round. */
const creak = (seed: number): Voice => {
  const n = noise(seed)
  const band = new Biquad("bandpass", 1100, 5)
  let phase = 0
  return (t) => {
    phase += (640 + 260 * Math.sin(t * 7) + 40 * n()) / rate
    return band.run(saw(phase % 1, 0.01)) * Math.sin(Math.PI * Math.min(1, t / 0.7)) * 0.6
  }
}

/** The missing texture's hum, and its glitches. */
const buzz = (bus: Bus, from: number, to: number, frame0: number, loud: (frame: number) => number) => {
  const n = noise(77)
  const low = new Biquad("lowpass", 1400, 0.7)
  let phase = 0
  for (let index = from; index < to; index++) {
    const frame = frame0 + (index - from) / perFrame
    const glitch = Animation.random(88, Math.floor(frame / 3)) > 0.86
    phase += (glitch ? 240 + 900 * Animation.random(90, Math.floor(frame / 3)) : 120) / rate
    const hum = Math.sign(Math.sin(tau * phase)) * 0.4 + Math.sin(tau * phase * 0.5) * 0.5
    const value = low.run(hum + (glitch ? n() * 0.6 : 0)) * loud(frame) * (glitch ? 1.6 : 1)
    bus.add(index, value, 0.15)
  }
}

/** Something crunchy being bitten, and a texture breaking as it goes. */
const crunch = (seed: number): Voice => {
  const n = noise(seed)
  const low = new Biquad("lowpass", 3000, 0.7)
  let hold = 0
  return (t) => {
    const grains = [0, 0.05, 0.11, 0.16, 0.24].reduce(
      (sum, start, index) => sum + (t >= start ? Math.exp(-(t - start) * (60 + index * 10)) : 0),
      0,
    )
    if (Math.floor(t * rate) % 12 === 0) hold = n()
    const broken = t > 0.08 ? Math.sign(Math.sin(tau * (900 - 1500 * t) * t)) * 0.25 * Math.exp(-t * 4) : 0
    return low.run(n()) * grains * 1.3 + hold * 0.3 * Math.exp(-t * 9) * (t > 0.06 ? 1 : 0) + broken
  }
}

/** A cow, from a buzzing throat through two formants, closed at the start and opening: mmmUUUuu. */
export const moo = (seconds = 1.25, pitch = 1): Voice => {
  const n = noise(9)
  const f1 = new Biquad("bandpass", 320, 5)
  const f2 = new Biquad("bandpass", 800, 7)
  const f3 = new Biquad("bandpass", 2300, 9)
  const nasal = new Biquad("lowpass", 400, 0.7)
  let phase = 0
  return (t) => {
    const s = t / seconds
    const f0 = pitch * (98 + 30 * Math.sin(Math.PI * Math.min(1, s * 1.3)) - 18 * s + 2.5 * Math.sin(t * 34))
    phase += f0 / rate
    const throat = saw(phase % 1, f0 / rate) + 0.08 * n()
    const open = Math.min(1, Math.max(0, (s - 0.12) / 0.25))
    if (Math.floor(t * rate) % 32 === 0) {
      f1.set(300 + 220 * open)
      f2.set(780 + 260 * open)
    }
    const voiced = f1.run(throat) * 1.4 + f2.run(throat) * 0.8 * open + f3.run(throat) * 0.15 * open
    const hum = nasal.run(throat) * (1 - open) * 0.6
    const envelope = Math.min(1, t / 0.08) * Math.min(1, (seconds - t) / 0.3)
    return Math.tanh((voiced + hum) * 1.6) * envelope * 0.8
  }
}

// ---------------------------------------------------------------------------------------------
// Post: things done to what's already mixed.

/** Fewer samples and fewer bits, over a stretch of the bus. */
const crush = (bus: Bus, from: number, to: number, hold: number, bits: number) => {
  const levels = 2 ** bits
  for (const channel of [bus.left, bus.right]) {
    let held = 0
    for (let index = from; index < to; index++) {
      if ((index - from) % hold === 0) held = Math.round((channel[index] ?? 0) * levels) / levels
      channel[index] = held
    }
  }
}

/** The tape stopping: what's left of the stretch, played slower and slower until it stops. */
const tapeStop = (bus: Bus, from: number, to: number) => {
  const length = to - from
  for (const channel of [bus.left, bus.right]) {
    const source = channel.slice(from, to)
    let position = 0
    for (let index = 0; index < length; index++) {
      const speed = (1 - index / length) ** 1.6
      const whole = Math.floor(position)
      const a = source[whole] ?? 0
      const b = source[whole + 1] ?? 0
      channel[from + index] = (a + (b - a) * (position - whole)) * Math.min(1, (length - index) / (rate * 0.05))
      position += speed
    }
  }
}

/** A little room: Schroeder's combs and allpasses, on a send. */
const reverb = (send: Bus, into: Bus, amount: number) => {
  const combs = [1557, 1617, 1491, 1422]
  const passes = [225, 556]
  for (const [index, channel] of [send.left, send.right].entries()) {
    const out = index === 0 ? into.left : into.right
    const spread = index * 23
    const buffers = combs.map((size) => new Float32Array(size + spread))
    const positions = combs.map(() => 0)
    const damp = combs.map(() => 0)
    const allpass = passes.map((size) => new Float32Array(size + spread))
    const allPositions = passes.map(() => 0)
    for (let at = 0; at < channel.length; at++) {
      const input = (channel[at] ?? 0) * 0.3
      let sum = 0
      buffers.forEach((buffer, k) => {
        const p = positions[k] ?? 0
        const value = buffer[p] ?? 0
        damp[k] = value * 0.6 + (damp[k] ?? 0) * 0.4
        buffer[p] = input + (damp[k] ?? 0) * 0.84
        positions[k] = (p + 1) % buffer.length
        sum += value
      })
      allpass.forEach((buffer, k) => {
        const p = allPositions[k] ?? 0
        const delayed = buffer[p] ?? 0
        buffer[p] = sum + delayed * 0.5
        sum = delayed - sum * 0.5
        allPositions[k] = (p + 1) % buffer.length
      })
      out[at] = (out[at] ?? 0) + sum * amount
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The arrangement.

const section = (index: number) => sections[index] ?? { from: 0, to: 0, beat: 15 }
/** The sample of beat `beat` in section `index`, plus `share` of a beat. */
const beatSample = (index: number, beat: number, share = 0) => {
  const { from, beat: frames } = section(index)
  return at(from + (beat + share) * frames)
}
const beatsIn = (index: number) => {
  const { from, to, beat } = section(index)
  return Math.round((to - from) / beat)
}

/** Kick, clap, hats and cowbell over `beats` of section `index`, as `parts` says. */
const drums = (
  bus: Bus,
  send: Bus,
  index: number,
  from: number,
  to: number,
  parts: {
    readonly kick?: "909" | "gabber" | "soft"
    readonly clap?: boolean
    readonly open?: boolean
    readonly closed?: boolean
    readonly cowbell?: boolean
    readonly gain?: number
  },
) => {
  const gain = parts.gain ?? 1
  const beatLength = (section(index).beat * perFrame) / rate
  for (let beat = from; beat < to; beat++) {
    const start = beatSample(index, beat)
    if (parts.kick === "gabber") play(bus, start, 0.34, gabber, 0.75 * gain)
    else if (parts.kick === "soft") play(bus, start, 0.4, () => kick(0.5), 0.45 * gain)
    else if (parts.kick === "909") play(bus, start, 0.45, () => kick(1), 0.9 * gain)
    if (parts.clap === true && beat % 2 === 1) {
      play(bus, start, 0.35, () => clap(beat), 0.32 * gain)
      play(send, start, 0.35, () => clap(beat), 0.3 * gain)
    }
    if (parts.open === true) {
      play(
        bus,
        beatSample(index, beat, 0.5),
        Math.min(0.3, beatLength * 0.5),
        () => hat(beat + 3, true),
        0.18 * gain,
        0.3,
      )
    }
    if (parts.closed === true) {
      for (let sixteenth = 0; sixteenth < 4; sixteenth++) {
        play(
          bus,
          beatSample(index, beat, sixteenth / 4),
          0.06,
          () => hat(beat * 4 + sixteenth, false),
          (sixteenth === 2 ? 0.05 : 0.11) * gain,
          -0.35,
        )
      }
    }
    if (parts.cowbell === true && beat % 4 === 2) {
      play(bus, beatSample(index, beat, 0.75), 0.4, cowbell808, 0.16 * gain, 0.45)
    }
    if (parts.cowbell === true && beat % 4 === 0) {
      play(bus, beatSample(index, beat, 0.5), 0.4, cowbell808, 0.13 * gain, 0.45)
    }
  }
}

/** A roll of snares getting faster over `beats` beats from beat `from`, into what comes next. */
const roll = (bus: Bus, index: number, from: number, beats: number, gain = 0.25) => {
  for (let beat = 0; beat < beats; beat++) {
    const hits = beat < beats / 2 ? 2 : beat < beats * 0.75 ? 4 : 8
    for (let hit = 0; hit < hits; hit++) {
      const share = (beat + hit / hits) / beats
      play(
        bus,
        beatSample(index, from + beat, hit / hits),
        0.15,
        () => snare(beat * 16 + hit),
        gain * (0.4 + 0.6 * share),
      )
    }
  }
}

const riser = (bus: Bus, from: number, to: number, gain = 0.25) => {
  const n = noise(31)
  const band = new Biquad("bandpass", 400, 1.5)
  let phase = 0
  for (let index = from; index < to; index++) {
    const s = (index - from) / (to - from)
    if (index % 64 === 0) band.set(300 + 7000 * s * s)
    phase += (200 + 1800 * s * s) / rate
    bus.add(index, (band.run(n()) * 0.8 + Math.sin(tau * phase) * 0.15) * s * s * gain, Math.sin(s * 20) * 0.5)
  }
}

const Am = [45, 52, 55, 59, 60]
const F = [41, 48, 52, 57]
const C = [48, 52, 55, 59]
const G = [43, 50, 55, 59]

export interface Soundtrack {
  /** The score and the pampa: ducked under the voices. */
  readonly music: Bus
  /** What happens: bites, bells and static, never ducked. */
  readonly effects: Bus
}

export const compose = (): Soundtrack => {
  const length = at(total) + rate
  const music = new Bus(length)
  const effects = new Bus(length)
  const send = new Bus(length)
  const S = shots

  // Act one: the pampa at dawn.
  const eaten = S.cubo.from + 349
  wind(music, at(S.pampa.from), at(eaten), 0.5, 3)
  pad(music, at(S.pampa.from + 20), at(eaten), [Am, F, C, G], at(120), { gain: 0.045, cutoff: 800, attack: 3 })
  pad(send, at(S.pampa.from + 20), at(eaten), [Am, F, C, G], at(120), { gain: 0.03, cutoff: 800, attack: 3 })
  for (const [frame, pan] of [
    [S.pampa.from + 70, -0.6],
    [S.pampa.from + 262, 0.55],
    [S.spot.from + 236, -0.35],
    [S.cubo.from + 40, 0.6],
  ] as const) {
    play(music, at(frame), 1, () => tero(frame), 0.16, pan)
    play(send, at(frame), 1, () => tero(frame), 0.25, pan)
  }
  for (let frame = S.pampa.from + 40; frame < eaten - 30; frame += 150) {
    play(music, at(frame), 0.8, () => creak(frame), 0.05, -0.4)
  }
  for (let step = 0; step < 7; step++) {
    play(effects, at(S.cubo.from + 244 + step * 14), 0.5, () => cencerro(step), 0.2, 0.1)
  }
  buzz(effects, at(S.cubo.from + 110), at(eaten), 110, (frame) => (frame < 215 ? 0.14 : frame < 290 ? 0.05 : 0.09))
  play(effects, at(eaten), 0.9, () => crunch(5), 0.75)

  // The texture takes effect.
  const E = S.efecto.from
  play(
    music,
    at(E + 10),
    6,
    () => {
      let phase = 0
      return (t) => {
        phase += (55 + 2 * t) / rate
        return Math.sin(tau * phase) * Math.min(1, t / 3) * 0.35
      }
    },
    1,
  )
  for (let frame = E + 60; frame < E + beatIn; frame += 30) play(music, at(frame), 0.4, () => kick(0.4), 0.3)
  for (const frame of [E + 62, E + 100, E + 134, E + 158, E + 170]) {
    acid(music, {
      from: at(frame),
      to: at(frame + 8),
      step: at(15) / 4,
      steps: pattern("A2!"),
      cutoff: () => 900,
      resonance: () => 0.85,
      gain: 0.35,
      echo: 0.6,
    })
  }
  riser(music, at(E + 120), at(E + beatIn), 0.15)

  // 120: the beat comes in.
  const first = beatsIn(0)
  const step0 = (section(0).beat * perFrame) / 4
  const bitAt = (S.bit.from - section(0).from) / section(0).beat
  const herdAt = (S.manada.from - section(0).from) / section(0).beat
  const mooAt = (S.muuu.from - section(0).from) / section(0).beat
  drums(music, send, 0, 0, bitAt, { kick: "909", closed: true, gain: 0.85 })
  drums(music, send, 0, bitAt, herdAt, { kick: "909", clap: true, open: true, closed: true, cowbell: true })
  drums(music, send, 0, herdAt, mooAt, { kick: "909", clap: true, open: true, closed: true })
  drums(music, send, 0, mooAt, first, { kick: "909", open: true })
  acid(music, {
    from: beatSample(0, 0),
    to: beatSample(0, bitAt),
    step: step0,
    steps: patterns.a,
    cutoff: (sample) => 220 + 1400 * (sample / (beatSample(0, bitAt) - beatSample(0, 0))) ** 2,
    resonance: () => 0.78,
    gain: 0.42,
  })
  riser(music, beatSample(0, bitAt - 8), beatSample(0, bitAt), 0.3)
  roll(music, 0, bitAt - 4, 4)
  acid(music, {
    from: beatSample(0, bitAt),
    to: beatSample(0, herdAt),
    step: step0,
    steps: patterns.a,
    cutoff: (sample) => 700 + 1900 * (0.5 + 0.5 * Math.sin((sample / (step0 * 16)) * tau * 0.5)),
    resonance: () => 0.86,
    gain: 0.45,
    drive: 2.2,
  })
  acid(music, {
    from: beatSample(0, herdAt),
    to: beatSample(0, mooAt),
    step: step0,
    steps: patterns.b,
    cutoff: (sample) => 900 + 2600 * (0.5 + 0.5 * Math.sin((sample / (step0 * 32)) * tau)),
    resonance: () => 0.88,
    gain: 0.45,
    drive: 2.4,
  })
  for (let beat = herdAt; beat < mooAt; beat++) {
    const chord = beat % 8 < 4 ? [57, 60, 64, 67] : [53, 57, 60, 64]
    play(music, beatSample(0, beat, 0.5), 0.3, () => stab(chord), 0.5, 0)
    play(send, beatSample(0, beat, 0.5), 0.3, () => stab(chord), 0.5, 0)
  }
  // MUUU: a moo, and the 303 answers it.
  play(music, beatSample(0, mooAt), 1.4, () => moo(1.4, 1), 0.7)
  play(send, beatSample(0, mooAt), 1.4, () => moo(1.4, 1), 0.6)
  acid(music, {
    from: beatSample(0, mooAt + 2),
    to: beatSample(0, first),
    step: step0,
    steps: patterns.moo,
    cutoff: (sample) => 300 + 2200 * Math.abs(Math.sin((sample / (step0 * 4)) * Math.PI * 0.5)),
    resonance: () => 0.93,
    envelope: 1.5,
    decay: 0.4,
    gain: 0.5,
    drive: 2.6,
    echo: 0.4,
  })
  roll(music, 0, first - 4, 4, 0.3)
  riser(music, beatSample(0, first - 8), beatSample(0, first), 0.3)
  crush(music, at(S.bit.from), at(S.bit.to), 5, 5)

  // 150: on television, and inside the spots.
  const second = beatsIn(1)
  const step1 = (section(1).beat * perFrame) / 4
  const fractalAt = (S.fractal.from - section(1).from) / section(1).beat
  drums(music, send, 1, 0, second, { kick: "909", clap: true, open: true, closed: true })
  acid(music, {
    from: beatSample(1, 0),
    to: beatSample(1, fractalAt),
    step: step1,
    steps: patterns.a,
    transpose: 5,
    cutoff: (sample) => 900 + 1800 * (0.5 + 0.5 * Math.sin((sample / (step1 * 16)) * tau * 0.5)),
    resonance: () => 0.86,
    gain: 0.42,
    drive: 2.2,
  })
  acid(music, {
    from: beatSample(1, fractalAt),
    to: beatSample(1, second),
    step: step1,
    steps: patterns.c,
    cutoff: (sample) => 1200 + 2500 * (sample / (beatSample(1, second) - beatSample(1, fractalAt))),
    resonance: () => 0.84,
    gain: 0.36,
    drive: 2,
  })
  const arp = [69, 72, 76, 79, 81, 79, 76, 72]
  for (let beat = 8; beat < second; beat++) {
    for (let k = 0; k < 2; k++) {
      const note = (arp[(beat * 2 + k) % arp.length] ?? 69) + (beat >= fractalAt ? 12 : 0)
      play(music, beatSample(1, beat, k / 2), 0.3, () => square(note, 12), 0.22, k === 0 ? -0.5 : 0.5)
      play(send, beatSample(1, beat, k / 2), 0.3, () => square(note, 12), 0.25, 0)
    }
  }
  for (let frame = 0; frame < S.tele.to - S.tele.from; frame++) {
    // The static when the dolly goes through a screen.
    if ((frame + 48) % 96 === 0) {
      const n = noise(frame)
      play(effects, at(S.tele.from + frame), 0.12, () => (t) => n() * Math.exp(-t * 18), 0.2)
    }
  }
  pad(music, beatSample(1, fractalAt), beatSample(1, second), [[69, 76, 81, 83, 88]], at(240), {
    gain: 0.03,
    cutoff: 3000,
    attack: 2,
  })
  riser(music, beatSample(1, second - 8), beatSample(1, second), 0.25)

  // 180: the turbine.
  const T = S.turbina.from
  const step2 = (section(2).beat * perFrame) / 4
  play(
    music,
    at(T),
    3.4,
    () => {
      let phase = 0
      const n = noise(4)
      const high = new Biquad("highpass", 900, 0.7)
      return (t) => {
        const s = t / 3.4
        phase += (180 + 2600 * s * s) / rate
        return (Math.sin(tau * phase) * 0.25 + high.run(n()) * 0.3 * s) * s
      }
    },
    0.6,
  )
  drums(music, send, 2, 0, 6, { kick: "909", closed: true })
  acid(music, {
    from: beatSample(2, 0),
    to: beatSample(2, 10),
    step: step2,
    steps: patterns.a,
    cutoff: (sample) => 500 + 3000 * (sample / (beatSample(2, 10) - beatSample(2, 0))),
    resonance: () => 0.85,
    gain: 0.4,
    drive: 2.4,
  })
  roll(music, 2, 6, 4, 0.35)
  riser(music, beatSample(2, 4), beatSample(2, 10), 0.35)
  play(
    effects,
    beatSample(2, 10),
    1.2,
    () => {
      let phase = 0
      const n = noise(12)
      return (t) => {
        phase += (40 + 90 * Math.exp(-t * 6)) / rate
        return Math.sin(tau * phase) * Math.exp(-t * 2.5) + n() * Math.exp(-t * 12) * 0.5
      }
    },
    0.7,
  )
  drums(music, send, 2, 10, 40, { kick: "gabber", clap: true, open: true, closed: true, gain: 0.95 })
  acid(music, {
    from: beatSample(2, 10),
    to: beatSample(2, 40),
    step: step2,
    steps: patterns.b,
    transpose: 12,
    cutoff: (sample) => 1500 + 3500 * (0.5 + 0.5 * Math.sin((sample / (step2 * 8)) * tau * 0.5)),
    resonance: () => 0.94,
    gain: 0.38,
    drive: 3.2,
  })
  const hoovers = [57, 57, 60, 55]
  for (let beat = 10; beat < 40; beat += 2) {
    const note = hoovers[Math.floor((beat - 10) / 4) % hoovers.length] ?? 57
    play(music, beatSample(2, beat), 0.42, () => hoover(note), 0.42, 0)
    play(send, beatSample(2, beat), 0.42, () => hoover(note), 0.3, 0)
  }
  tapeStop(music, at(T + 360), at(T + 400))
  for (const channel of [music.left, music.right, send.left, send.right]) channel.fill(0, at(T + 400), at(S.bajon.from))

  // Act three: dusk.
  const B = S.bajon.from
  wind(music, at(B), at(S.fin.from + 95), 0.4, 8)
  crickets(music, at(B + 30), at(S.fin.from + 95), 0.02)
  pad(music, at(B + 20), at(S.fin.from + 95), [[45, 57, 64]], at(1000), { gain: 0.04, cutoff: 500, attack: 4 })
  play(music, at(B + 90), 1, () => tero(91), 0.06, 0.7)
  play(send, at(B + 90), 1, () => tero(91), 0.12, 0.7)
  for (let frame = B + 122; frame < B + 226; frame += 8) {
    const n = noise(frame)
    const low = new Biquad("lowpass", 900, 0.7)
    play(effects, at(frame), 0.06, () => (t) => low.run(n()) * Math.exp(-t * 70), 0.12, 0.4)
  }
  play(effects, at(S.fin.from + 95), 0.9, () => crunch(6), 0.75)

  // The title: the beat comes back, once more.
  const last = beatsIn(3)
  drums(music, send, 3, 0, last, { kick: "909", clap: true, open: true, closed: true })
  acid(music, {
    from: beatSample(3, 0),
    to: beatSample(3, last),
    step: (section(3).beat * perFrame) / 4,
    steps: patterns.a,
    cutoff: () => 1600,
    resonance: () => 0.88,
    gain: 0.45,
    drive: 2.4,
  })
  play(music, beatSample(3, last - 1), 1.2, () => stab([57, 60, 64, 69], 3000), 0.7)
  play(send, beatSample(3, last - 1), 1.2, () => stab([57, 60, 64, 69], 3000), 0.8)

  reverb(send, music, 0.6)

  // The cold open: a second and a half of the peak, before anything makes sense.
  const peak = at(T + avanceFrom)
  for (const bus of [music, effects]) {
    for (const channel of [bus.left, bus.right]) {
      for (let index = 0; index < at(S.avance.to); index++) {
        const fade = Math.min(1, (at(S.avance.to) - index) / (rate * 0.01))
        channel[index] = (channel[peak + index] ?? 0) * fade
      }
    }
  }
  return { music, effects }
}

/** The scale that brings the loudest of `buses`, softly limited, to `ceiling`: one for all, so they keep their balance. */
export const level = (buses: ReadonlyArray<Bus>, ceiling = 0.9): number => {
  let peak = 0
  for (const bus of buses) {
    for (const channel of [bus.left, bus.right]) {
      for (let index = 0; index < channel.length; index++) {
        peak = Math.max(peak, Math.abs(Math.tanh((channel[index] ?? 0) * 1.1)))
      }
    }
  }
  return peak > 0 ? ceiling / peak : 1
}

let made: { readonly music: Sound.Sound; readonly effects: Sound.Sound } | undefined

/**
 * The soundtrack as two sounds, the score, which ducks under the voices, and the effects, which
 * don't: made once, softly limited by one scale so they keep their balance, and cut at the film's
 * end.
 */
export const soundtrack = () => {
  if (made !== undefined) return made
  const { music, effects } = compose()
  const scale = level([music, effects])
  const limit = (channel: Float32Array) =>
    channel.subarray(0, at(total)).map((sample) => Math.tanh(sample * 1.1) * scale)
  made = {
    music: Sound.fromSamples("turbina/score", {
      sampleRate: rate,
      channels: [limit(music.left), limit(music.right)],
      role: "music",
    }),
    effects: Sound.fromSamples("turbina/effects", {
      sampleRate: rate,
      channels: [limit(effects.left), limit(effects.right)],
    }),
  }
  return made
}

/** A mono WAV of one voice, `seconds` long: the moo Spot says out loud. */
export const voiceWav = (seconds: number, make: () => Voice, gain = 1): Uint8Array => {
  const bus = new Bus(Math.round(seconds * rate))
  play(bus, 0, seconds, make, gain)
  const scale = level([bus], 0.85)
  return Speech.wav({ channels: [bus.left.map((sample) => Math.tanh(sample * 1.1) * scale)], sampleRate: rate })
}
