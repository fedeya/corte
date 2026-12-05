// The projector's clatter, synthesized in TypeScript, for the page to play as fast as the reader
// turns the reel: mono, through a narrow band and a little hiss, as a 1928 optical track sounded.
// scripts/rollo-audio.ts writes it to public/rollo/clatter.mp3.

export const rate = 44_100
const tau = Math.PI * 2
const sampleOf = (seconds: number) => Math.round(seconds * rate)

/** Seeded noise from -1 to 1. */
const noise = (seed: number) => {
  let state = seed >>> 0 || 1
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 0x80_00_00_00 - 1
  }
}

/** A biquad, from the Audio EQ Cookbook. */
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
  set(frequency: number): this {
    const w = (tau * Math.min(rate * 0.45, Math.max(10, frequency))) / rate
    const alpha = Math.sin(w) / (2 * this.q)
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

/** Adds `voice`, a function of the seconds since it started, at `start` seconds for `length`. */
const add = (bus: Float32Array, start: number, length: number, gain: number, voice: (age: number) => number) => {
  const from = sampleOf(start)
  const count = sampleOf(length)
  for (let i = 0; i < count; i++) {
    const at = from + i
    if (at >= 0 && at < bus.length) bus[at] = (bus[at] ?? 0) + gain * voice(i / rate)
  }
}

/** Every stem's level: the band and the whistle together peak near -5 dBFS, about -16 LUFS. */
const level = 0.42

const age1928 = (bus: Float32Array, options: { readonly hiss?: boolean; readonly gain?: number } = {}) => {
  const low = new Biquad("highpass", 90)
  const high = new Biquad("lowpass", 6500)
  const hiss = noise(1928)
  const crackle = noise(28)
  const gain = options.gain ?? level
  for (let i = 0; i < bus.length; i++) {
    const x = high.run(low.run(bus[i] ?? 0))
    const driven = Math.tanh(x * 1.4) / Math.tanh(1.4)
    const pop = options.hiss === true && crackle() > 0.9993 ? crackle() * 0.25 : 0
    bus[i] = (driven + (options.hiss === true ? hiss() * 0.006 : 0) + pop) * gain
  }
  return bus
}

/**
 * The projector's clatter, one second that loops: the claw pulling the film down the gate 24
 * times a second, and the motor's hum. The page plays it as loud and as fast as the scroll moves,
 * so turning the reel by hand sounds like cranking it.
 */
export const clatterLoop = (): Float32Array => {
  const bus = new Float32Array(rate)
  const random = noise(24)
  const click = new Biquad("bandpass", 2400, 2)
  const thump = new Biquad("lowpass", 300)
  for (let frame = 0; frame < 24; frame++) {
    const at = frame / 24
    const accent = frame % 2 === 0 ? 1 : 0.6
    add(bus, at, 0.03, accent, (age) => click.run(random()) * Math.exp(-age * 260) * 2.4)
    add(bus, at + 0.004, 0.03, accent * 0.8, (age) => thump.run(random()) * Math.exp(-age * 120) * 3)
  }
  add(bus, 0, 1, 0.05, (age) => Math.sin(tau * 120 * age) + 0.5 * Math.sin(tau * 240 * age))
  return age1928(bus, { hiss: true, gain: 0.55 })
}
