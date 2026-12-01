import { bar, fps, startOf, total } from "./timeline.ts"
import type { PartName } from "./timeline.ts"

// Pase's own music, around the film's: a lounge for the drive-in at dusk, an electric piano,
// a double bass and brushes, with Cubo's tune on a vibraphone when night falls; a chord held while
// the projector starts; then silence, while Cubo plays through the speakers; and the tune again,
// with everything, for the fireworks. Cubo's chords and tempo, so the two films fit together:
// 120 beats a minute, a bar of four beats is two seconds, and 60 frames.

const rate = 48_000
const length = Math.ceil((total / fps) * rate)
const tau = 2 * Math.PI
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)

/** Seconds at a bar and beat. */
const time = (barIndex: number, beat = 0) => (barIndex * 4 + beat) * 0.5
const barOf = (part: PartName) => startOf(part) / bar

interface Bus {
  readonly left: Float32Array
  readonly right: Float32Array
}
const bus = (): Bus => ({ left: new Float32Array(length), right: new Float32Array(length) })

type Sample = (age: number) => number

const add = (into: Bus, at: number, duration: number, pan: number, sample: Sample) => {
  const first = Math.max(0, Math.round(at * rate))
  const last = Math.min(length, Math.round((at + duration) * rate))
  const left = Math.cos(((pan + 1) * Math.PI) / 4)
  const right = Math.sin(((pan + 1) * Math.PI) / 4)
  for (let index = first; index < last; index++) {
    const value = sample((index - first) / rate)
    into.left[index] = (into.left[index] ?? 0) + value * left
    into.right[index] = (into.right[index] ?? 0) + value * right
  }
}

const noise = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 0x80_00_00_00 - 1
  }
}

const envelope = (age: number, attack: number, held: number, release: number) =>
  Math.min(1, age / attack) * (age < held ? 1 : Math.exp(-(age - held) / release))

// Instruments: each takes a frequency, how long the note is held, and how loud.

type Instrument = (
  frequency: number,
  held: number,
  velocity: number,
) => { readonly duration: number; readonly sample: Sample }

/** An electric piano: a sine bent by itself as it's struck, a bell on top, and a slow tremolo. */
const rhodes: Instrument = (frequency, held, velocity) => ({
  duration: held + 0.6,
  sample: (age) => {
    const body = Math.sin(tau * frequency * age + 0.9 * Math.sin(tau * frequency * age) * Math.exp(-age * 3))
    const bell = Math.sin(tau * frequency * 7 * age) * 0.16 * Math.exp(-age * 14)
    const tremolo = 1 + 0.16 * Math.sin(tau * 4.5 * age)
    const decay = age < held ? Math.exp(-age * 0.9) : Math.exp(-held * 0.9 - (age - held) * 8)
    return (body + bell) * tremolo * decay * Math.min(1, age * 900) * velocity * 0.12
  },
})

/** A vibraphone: a bar struck, its fourth partial ringing briefly, the fan's wobble. */
const vibes: Instrument = (frequency, _held, velocity) => ({
  duration: 2,
  sample: (age) =>
    (Math.sin(tau * frequency * age) + 0.3 * Math.sin(tau * frequency * 4 * age) * Math.exp(-age * 10)) *
    (1 + 0.3 * Math.sin(tau * 5.5 * age)) *
    Math.exp(-age * 1.6) *
    Math.min(1, age * 1500) *
    velocity *
    0.15,
})

const glockenspiel: Instrument = (frequency, _held, velocity) => ({
  duration: 1.8,
  sample: (age) =>
    (Math.sin(tau * frequency * age) + 0.35 * Math.sin(tau * frequency * 2.76 * age) * Math.exp(-age * 8)) *
    Math.exp(-age * 2.4) *
    Math.min(1, age * 2000) *
    velocity *
    0.12,
})

/** A double bass, plucked. */
const pizzicato: Instrument = (frequency, _held, velocity) => ({
  duration: 0.6,
  sample: (age) => {
    let value = 0
    for (let n = 1; n <= 5; n++) value += (Math.sin(tau * frequency * n * age) / n) * Math.exp(-age * (5 + n * 4))
    return value * Math.min(1, age * 800) * velocity * 0.34
  },
})

const saw = (phase: number) => 2 * (phase - Math.floor(phase + 0.5))

/** Detuned saws, filtered soft by a one-pole low pass that `brightness` opens. */
const swarm =
  (voices: number, detune: number, brightness: number, attack: number, gain: number): Instrument =>
  (frequency, held, velocity) => {
    let low = 0
    const cutoff = 1 - Math.exp((-tau * Math.min(9000, frequency * brightness)) / rate)
    const spreads = Array.from({ length: voices }, (_, voice) => 1 + detune * (voice / Math.max(1, voices - 1) - 0.5))
    const phases = spreads.map((_, voice) => voice * 0.37)
    return {
      duration: held + 0.4,
      sample: (age) => {
        let raw = 0
        for (let voice = 0; voice < voices; voice++) {
          raw += saw((phases[voice] ?? 0) + frequency * (spreads[voice] ?? 1) * age)
        }
        low += (raw / voices - low) * cutoff
        return low * envelope(age, attack, held, 0.18) * velocity * gain
      },
    }
  }
const pad = swarm(5, 0.012, 3, 0.35, 0.16)
const strings = swarm(6, 0.008, 5, 0.25, 0.14)
const lead = swarm(7, 0.018, 9, 0.01, 0.16)
const sawBass = swarm(3, 0.006, 2.2, 0.005, 0.3)

const sub: Instrument = (frequency, held, velocity) => ({
  duration: held + 0.05,
  sample: (age) => Math.sin(tau * frequency * age) * envelope(age, 0.005, held, 0.04) * velocity * 0.35,
})

const play = (into: Bus, instrument: Instrument, at: number, note: number, beats: number, velocity = 1, pan = 0) => {
  const { duration, sample } = instrument(hz(note), beats * 0.5, velocity)
  add(into, at, duration, pan, sample)
}

// Drums.

const kick = (into: Bus, at: number, velocity = 1) =>
  add(
    into,
    at,
    0.45,
    0,
    (age) => Math.sin(tau * (45 * age + (85 * (1 - Math.exp(-age * 28))) / 28)) * Math.exp(-age * 7) * velocity * 0.6,
  )

const snare = (into: Bus, at: number, seed: number, velocity = 1) => {
  const random = noise(seed)
  add(
    into,
    at,
    0.25,
    0.05,
    (age) =>
      (random() * 0.7 * Math.exp(-age * 18) + Math.sin(tau * 190 * age) * 0.4 * Math.exp(-age * 25)) * velocity * 0.32,
  )
}

const hat = (into: Bus, at: number, seed: number, velocity = 1) => {
  const random = noise(seed)
  let last = 0
  add(into, at, 0.06, 0.3, (age) => {
    const value = random()
    const high = value - last
    last = value
    return high * Math.exp(-age * 60) * velocity * 0.1
  })
}

const clap = (into: Bus, at: number, seed: number, velocity = 1) => {
  const random = noise(seed)
  add(into, at, 0.3, -0.15, (age) => {
    const burst = age < 0.03 ? Math.max(0, Math.sin((age / 0.01) * Math.PI)) : Math.exp(-(age - 0.03) * 16)
    return random() * burst * velocity * 0.22
  })
}

/** Brushes on a snare: a swish of soft noise that swells and settles. */
const brush = (into: Bus, at: number, seed: number, velocity = 1) => {
  const random = noise(seed)
  let low = 0
  add(into, at, 0.35, 0.15, (age) => {
    low += (random() - low) * 0.35
    return low * Math.min(1, age / 0.02) * Math.exp(-age * 9) * velocity * 0.22
  })
}

const crash = (into: Bus, at: number, seed: number) => {
  const random = noise(seed)
  let last = 0
  add(into, at, 2.5, 0, (age) => {
    const value = random()
    const high = value - last * 0.6
    last = value
    return high * Math.exp(-age * 1.6) * 0.09
  })
}

const riser = (into: Bus, at: number, seconds: number, seed: number) => {
  const random = noise(seed)
  let low = 0
  add(into, at, seconds, 0, (age) => {
    const progress = age / seconds
    low += (random() - low) * (0.02 + 0.5 * progress * progress)
    return (low * 0.5 + Math.sin(tau * (200 * age + 600 * age * progress)) * 0.06) * progress ** 2 * 0.5
  })
}

// Cubo's tune: four bars over C, G, A minor and F, the first on bar 0, so a bar of Pase and a bar
// of Cubo that the program plays together have the same chord.

const chords: ReadonlyArray<{ readonly root: number; readonly notes: ReadonlyArray<number> }> = [
  { root: 36, notes: [60, 64, 67] },
  { root: 43, notes: [59, 62, 67] },
  { root: 45, notes: [57, 60, 64] },
  { root: 41, notes: [57, 60, 65] },
]
const melody: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  [
    [0, 76, 0.5],
    [0.5, 79, 0.5],
    [1, 84, 1],
    [2, 83, 0.5],
    [2.5, 79, 0.5],
    [3, 76, 1],
  ],
  [
    [0, 74, 0.5],
    [0.5, 79, 0.5],
    [1, 83, 1],
    [2, 81, 0.5],
    [2.5, 79, 0.5],
    [3, 74, 1],
  ],
  [
    [0, 76, 0.5],
    [0.5, 81, 0.5],
    [1, 84, 1],
    [2, 83, 0.5],
    [2.5, 81, 0.5],
    [3, 79, 0.5],
    [3.5, 76, 0.5],
  ],
  [
    [0, 77, 0.5],
    [0.5, 81, 0.5],
    [1, 84, 1.5],
    [2.5, 83, 0.5],
    [3, 79, 1],
  ],
]
const chordOf = (barIndex: number) => chords[barIndex % 4] ?? { root: 36, notes: [60, 64, 67] }
const melodyOf = (barIndex: number) => melody[barIndex % 4] ?? []

/** The lounge, from dusk until the projector: a piano, then a bass and brushes, then the tune. */
const lounge = (master: Bus, room: Bus) => {
  for (let b = 0; b < barOf("projector"); b++) {
    const chord = chordOf(b)
    // The piano comps: a chord on the one, a short one on the and of two, a long one on three's and.
    for (const [beat, beats, velocity] of [
      [0, 1.4, 0.8],
      [1.5, 0.4, 0.55],
      [2.5, 1.4, 0.7],
    ] as const) {
      chord.notes.forEach((note, index) =>
        play(room, rhodes, time(b, beat + index * 0.015), note, beats, velocity, -0.15),
      )
    }
    if (b >= barOf("arrive")) {
      ;[0, 7, 12, 7].forEach((step, beat) =>
        play(master, pizzicato, time(b, beat), chord.root + 12 + step, 0.9, 0.9, -0.1),
      )
      const seed = b * 37
      brush(master, time(b, 1), seed, 0.9)
      brush(master, time(b, 3), seed + 1, 0.9)
      for (let eighth = 0; eighth < 8; eighth++) {
        hat(
          master,
          time(b, eighth / 2 + (eighth % 2 === 1 ? 0.08 : 0)),
          seed + 10 + eighth,
          eighth % 2 === 0 ? 0.35 : 0.2,
        )
      }
    }
    if (b >= barOf("night")) {
      for (const [beat, note, beats] of melodyOf(b)) play(room, vibes, time(b, beat), note, beats, 0.9, 0.25)
    }
  }
  // The projector: the lounge stops on G and holds it while the reels start turning.
  const held = barOf("projector")
  chordOf(held).notes.forEach((note) => {
    play(room, rhodes, time(held), note, 3.5, 0.75, -0.15)
    play(room, pad, time(held), note, 3.5, 0.45)
  })
  play(master, pizzicato, time(held), chordOf(held).root + 12, 2, 0.9)
  play(room, vibes, time(held), 79, 2, 0.8, 0.25)
}

/** The fireworks: the tune with everything, then a last chord of C for the end. */
const finale = (master: Bus, room: Bus) => {
  const from = barOf("finale")
  const until = barOf("end")
  riser(master, time(from - 1, 2), 1, 7)
  crash(room, time(from), 11)
  for (let b = from; b < until; b++) {
    const chord = chordOf(b)
    for (const [beat, note, beats] of melodyOf(b)) {
      play(master, lead, time(b, beat), note, beats, 0.9)
      play(room, glockenspiel, time(b, beat), note + 12, beats, 0.5, -0.3)
    }
    for (let eighth = 0; eighth < 8; eighth++) {
      play(
        master,
        eighth % 2 === 0 ? sawBass : sub,
        time(b, eighth / 2),
        chord.root + (eighth % 2 === 0 ? 0 : 12),
        0.45,
        0.9,
      )
    }
    const seed = b * 101
    for (let beat = 0; beat < 4; beat++) kick(master, time(b, beat))
    for (let step = 0; step < 16; step++) hat(master, time(b, step * 0.25), seed + step, step % 2 === 0 ? 1 : 0.6)
    snare(master, time(b, 1), seed + 50)
    snare(master, time(b, 3), seed + 51)
    clap(room, time(b, 1), seed + 60, 0.8)
    clap(room, time(b, 3), seed + 61, 0.8)
    chord.notes.forEach((note) => {
      play(room, pad, time(b), note, 4, 0.6)
      play(room, strings, time(b), note + 12, 4, 0.5, 0.3)
    })
  }
  // The end: C, struck once with everything, and the tune's last notes on a glockenspiel.
  crash(room, time(until), 15)
  kick(master, time(until))
  play(master, sawBass, time(until), 36, 3, 0.9)
  chords[0]?.notes.forEach((note) => {
    play(room, pad, time(until), note, 7, 0.7)
    play(room, strings, time(until), note + 12, 7, 0.5, 0.3)
  })
  ;[72, 76, 79, 84, 88].forEach((note, index) =>
    play(room, glockenspiel, time(until, index * 0.5), note + 12, 1, 0.8, 0.2),
  )
}

/** Schroeder's reverb: four combs, two all-passes, a stereo spread. */
const reverb = (from: Bus, into: Bus, amount: number) => {
  const combs = [1687, 1601, 2053, 2251]
  const passes = [556, 441]
  for (const [input, output, spread] of [
    [from.left, into.left, 0],
    [from.right, into.right, 23],
  ] as const) {
    const lines = combs.map((size) => ({ buffer: new Float32Array(size + spread), index: 0, low: 0 }))
    const filters = passes.map((size) => ({ buffer: new Float32Array(size + spread), index: 0 }))
    for (let index = 0; index < length; index++) {
      const dry = input[index] ?? 0
      let wet = 0
      for (const line of lines) {
        const out = line.buffer[line.index] ?? 0
        line.low = out * 0.7 + line.low * 0.3
        line.buffer[line.index] = dry + line.low * 0.82
        line.index = (line.index + 1) % line.buffer.length
        wet += out
      }
      for (const filter of filters) {
        const delayed = filter.buffer[filter.index] ?? 0
        const value = -0.5 * wet + delayed
        filter.buffer[filter.index] = wet + 0.5 * value
        filter.index = (filter.index + 1) % filter.buffer.length
        wet = value
      }
      output[index] = (output[index] ?? 0) + dry + wet * amount * 0.25
    }
  }
}

/** The score as a 16-bit stereo WAV, as long as the film. */
export const score = (): Uint8Array => {
  const master = bus()
  const room = bus()
  lounge(master, room)
  finale(master, room)
  reverb(room, master, 1)
  // The end fades out with the picture.
  const fadeFrom = Math.round(((startOf("end") + 60) / fps) * rate)
  for (let index = fadeFrom; index < length; index++) {
    const share = Math.max(0, 1 - (index - fadeFrom) / (length - fadeFrom))
    master.left[index] = (master.left[index] ?? 0) * share
    master.right[index] = (master.right[index] ?? 0) * share
  }
  let peak = 0
  for (let index = 0; index < length; index++) {
    peak = Math.max(peak, Math.abs(master.left[index] ?? 0), Math.abs(master.right[index] ?? 0))
  }
  const scale = peak === 0 ? 0 : 0.92 / peak
  const bytes = new Uint8Array(44 + length * 4)
  const view = new DataView(bytes.buffer)
  const text = (at: number, value: string) => bytes.set(new TextEncoder().encode(value), at)
  text(0, "RIFF")
  view.setUint32(4, 36 + length * 4, true)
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
  view.setUint32(40, length * 4, true)
  for (let index = 0; index < length; index++) {
    view.setInt16(44 + index * 4, Math.round(Math.tanh((master.left[index] ?? 0) * scale * 1.15) * 32_767), true)
    view.setInt16(46 + index * 4, Math.round(Math.tanh((master.right[index] ?? 0) * scale * 1.15) * 32_767), true)
  }
  return bytes
}
