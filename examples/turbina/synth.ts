import { Animation, Speech } from "corte-video"

// Turbina's instruments, synthesized in TypeScript: wind and lapwings over the pampa, a cowbell, a
// cow, and acid house: a 303 through a ladder filter, 909 drums, an 808 cowbell, a hoover. Each is
// a voice, a function of the seconds since it started, built fresh for every note, so it keeps
// whatever state it needs; `play` lays one on a bus. The score and the effects are made of them.

export const rate = 48_000
export const tau = Math.PI * 2
/** The sample at `seconds`. */
export const at = (seconds: number) => Math.round(seconds * rate)
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)

/** Seeded noise from -1 to 1. */
export const noise = (seed: number) => {
  let state = seed >>> 0 || 1
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 0x80_00_00_00 - 1
  }
}

/** A biquad filter, from the Audio EQ Cookbook. */
export class Biquad {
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

export type Voice = (t: number) => number

/** A sound of `seconds` at sample `start`: `make` builds its voice, with whatever state it keeps. */
export const play = (bus: Bus, start: number, seconds: number, make: () => Voice, gain = 1, pan = 0) => {
  const voice = make()
  const length = Math.round(seconds * rate)
  for (let index = 0; index < length; index++) bus.add(start + index, voice(index / rate) * gain, pan)
}

// ---------------------------------------------------------------------------------------------
// Drums.

export const kick = (punch = 1): Voice => {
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
export const gabber = (): Voice => {
  let phase = 0
  return (t) => {
    phase += (52 + 420 * Math.exp(-t * 40)) / rate
    return Math.tanh(Math.sin(tau * phase) * Math.exp(-t * 3.2) * 7) * 0.8 * Math.min(1, (0.32 - t) * 40)
  }
}

export const clap = (seed: number): Voice => {
  const n = noise(seed)
  const band = new Biquad("bandpass", 1300, 1.4)
  return (t) => {
    const bursts = [0, 0.011, 0.022].reduce((sum, start) => sum + (t >= start ? Math.exp(-(t - start) * 280) : 0), 0)
    return band.run(n()) * (bursts * 1.4 + Math.exp(-t * 16) * 0.9) * 1.6
  }
}

export const hat = (seed: number, open: boolean): Voice => {
  const n = noise(seed)
  const high = new Biquad("highpass", 7600, 0.9)
  return (t) => high.run(n()) * Math.exp(-t * (open ? 11 : 75)) * 0.9
}

export const snare = (seed: number): Voice => {
  const n = noise(seed)
  const band = new Biquad("bandpass", 2400, 0.8)
  return (t) => band.run(n()) * Math.exp(-t * 22) * 1.4 + Math.sin(tau * 190 * t) * Math.exp(-t * 30) * 0.5
}

/** The 808's cowbell: two squares, bandpassed. */
export const cowbell808 = (): Voice => {
  const band = new Biquad("bandpass", 1600, 1.2)
  return (t) => {
    const square = Math.sign(Math.sin(tau * 540 * t)) + Math.sign(Math.sin(tau * 800 * t))
    return band.run(square) * (t < 0.03 ? 1 : 0.7 * Math.exp(-(t - 0.03) * 14)) * 0.9
  }
}

/** A cowbell on a cow's neck, the cencerro: a dull iron clonk. */
export const cencerro = (seed: number): Voice => {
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

export interface Step {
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
export const pattern = (text: string): ReadonlyArray<Step> =>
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

export const patterns = {
  a: pattern("A1! A1 A2~ A1 C2! A1 . G1~ A1! A2 E2~ A1 D2! C2~ A1 A2"),
  b: pattern("A1! . A2! A1 C3~ C2 A1 E2! A1 G2~ A2 A1! D2 . C2! A2~"),
  c: pattern("A2! E3 A3~ E3 C3! A2 G3~ A2 A2! E3 C4~ G3 E3! A2 D3~ E3"),
  /** The moo: long slides that open and close like a mouth. */
  moo: pattern("A1!~ A1~ A1~ A1 C2!~ C2~ E2~ E2 G1!~ G1~ A1~ A1 D2!~ C2~ A1~ A1"),
}

export interface Acid {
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
export const acid = (bus: Bus, spec: Acid) => {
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
export const pad = (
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
export const stab = (notes: ReadonlyArray<number>, brightness = 2400): Voice => {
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
export const hoover = (note: number): Voice => {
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

export const square = (note: number, decay = 10): Voice => {
  const low = new Biquad("lowpass", 3000, 0.7)
  return (t) => low.run(Math.sign(Math.sin(tau * hz(note) * t))) * Math.exp(-t * decay) * 0.25
}

// ---------------------------------------------------------------------------------------------
// The pampa.

export const wind = (bus: Bus, from: number, to: number, gain: number, seed: number) => {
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
export const tero = (seed: number): Voice => {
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
export const crickets = (bus: Bus, from: number, to: number, gain: number) => {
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
export const creak = (seed: number): Voice => {
  const n = noise(seed)
  const band = new Biquad("bandpass", 1100, 5)
  let phase = 0
  return (t) => {
    phase += (640 + 260 * Math.sin(t * 7) + 40 * n()) / rate
    return band.run(saw(phase % 1, 0.01)) * Math.sin(Math.PI * Math.min(1, t / 0.7)) * 0.6
  }
}

/** The missing texture's hum, and its glitches. */
/** Something crunchy being bitten, and a texture breaking as it goes. */
export const crunch = (seed: number): Voice => {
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
export const crush = (bus: Bus, from: number, to: number, hold: number, bits: number) => {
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
export const tapeStop = (bus: Bus, from: number, to: number) => {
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
export const reverb = (send: Bus, into: Bus, amount: number) => {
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

/** Noise swept up a band, louder and higher as it goes: what comes before a drop. */
export const riser = (bus: Bus, from: number, to: number, gain = 0.25) => {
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

/** A soft limit: what's too loud bends round instead of clipping. */
export const limit = (sample: number) => Math.tanh(sample * 1.1)

/** The scale that brings the loudest of `buses`, softly limited, to `ceiling`: one for all, so they keep their balance. */
export const level = (buses: ReadonlyArray<Bus>, ceiling = 0.9): number => {
  let peak = 0
  for (const bus of buses) {
    for (const channel of [bus.left, bus.right]) {
      for (let index = 0; index < channel.length; index++) peak = Math.max(peak, Math.abs(limit(channel[index] ?? 0)))
    }
  }
  return peak > 0 ? ceiling / peak : 1
}

/** A mono WAV of one voice, `seconds` long: the moo Spot says out loud. */
export const voiceWav = (seconds: number, make: () => Voice, gain = 1): Uint8Array => {
  const bus = new Bus(Math.round(seconds * rate))
  play(bus, 0, seconds, make, gain)
  const scale = level([bus], 0.85)
  return Speech.wav({ sampleRate: rate, channels: [bus.left.map((sample) => limit(sample) * scale)] })
}
