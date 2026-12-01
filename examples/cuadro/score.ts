import { bar, fps, startOf, total } from "./timeline.ts"
import type { Era } from "./timeline.ts"

// The score, synthesized in TypeScript: one tune, played by each era's instruments. Silent-film
// piano, a funeral march for the hearse, a clarinet off a record, strings and a harp for color,
// a theremin for the Moon, a sound chip, a tracker, an FM piano, and today's drop. 120 beats a
// minute, so a beat is half a second and the picture's bars are the music's.

const rate = 48_000
const seconds = total / fps
const length = Math.ceil(seconds * rate)
const beat = 0.5
const tau = 2 * Math.PI
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)

/** A beat of the whole film, counted from its start, where an era starts. */
const beatOf = (era: Era) => (startOf(era) / bar) * 4

interface Bus {
  readonly left: Float32Array
  readonly right: Float32Array
}
const bus = (): Bus => ({ left: new Float32Array(length), right: new Float32Array(length) })

/** A sound at a time: `sample` is called once a sample, in order, from the sound's start. */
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

/** Seeded noise in [-1, 1). */
const noise = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 0x80_00_00_00 - 1
  }
}

const release = (age: number, held: number, rate: number) => (age < held ? 1 : Math.exp(-(age - held) * rate))

// Instruments: each returns how long a note rings and how it sounds.

interface Note {
  readonly duration: number
  readonly sample: Sample
}
type Instrument = (frequency: number, held: number, velocity: number) => Note

const pianoPartials = [1, 0.55, 0.32, 0.2, 0.11, 0.07]
/** A piano, out of tune when `honky`, as the one in the pit always was. */
const piano =
  (honky: number): Instrument =>
  (frequency, held, velocity) => ({
    duration: held + 0.7,
    sample: (age) => {
      let value = 0
      for (let k = 0; k < pianoPartials.length; k++) {
        const n = k + 1
        const partial = frequency * n * Math.sqrt(1 + 0.0004 * n * n)
        const decay = Math.exp(-age * (1.1 + 0.9 * n) * (frequency / 440) ** 0.25)
        value +=
          (pianoPartials[k] ?? 0) *
          decay *
          (Math.sin(tau * partial * age) + honky * Math.sin(tau * partial * 1.0045 * age))
      }
      return value * Math.min(1, age * 600) * release(age, held, 14) * velocity * 0.16
    },
  })

const glockenspiel: Instrument = (frequency, _held, velocity) => ({
  duration: 1.4,
  sample: (age) =>
    (Math.sin(tau * frequency * age) + 0.35 * Math.sin(tau * frequency * 2.76 * age) * Math.exp(-age * 9)) *
    Math.exp(-age * 3) *
    Math.min(1, age * 2000) *
    velocity *
    0.12,
})

const clarinet: Instrument = (frequency, held, velocity) => {
  let phase = 0
  return {
    duration: held + 0.12,
    sample: (age) => {
      phase += (frequency * (1 + 0.006 * Math.sin(tau * 5.3 * age) * Math.min(1, age / 0.3))) / rate
      const value =
        Math.sin(tau * phase) +
        (Math.sin(tau * 3 * phase) / 3) * 0.9 +
        (Math.sin(tau * 5 * phase) / 5) * 0.7 +
        (Math.sin(tau * 7 * phase) / 7) * 0.4
      return value * Math.min(1, age / 0.05) * release(age, held, 25) * velocity * 0.16
    },
  }
}

const strings: Instrument = (frequency, held, velocity) => ({
  duration: held + 0.6,
  sample: (age) => {
    let value = 0
    for (const detune of [0.996, 1, 1.004]) {
      const vibrato = 1 + 0.004 * Math.sin(tau * 5 * age + detune * 40)
      for (let n = 1; n <= 7; n++) value += Math.sin(tau * frequency * detune * vibrato * n * age) / n
    }
    return value * Math.min(1, age / 0.35) * release(age, held, 4) * velocity * 0.035
  },
})

/** A plucked string, by Karplus and Strong: noise in a loop that loses its edge as it rings. */
const pluck =
  (seed: number): Instrument =>
  (frequency, _held, velocity) => {
    const period = Math.max(2, Math.round(rate / frequency))
    const random = noise(seed + period)
    const loop = Float32Array.from({ length: period }, () => random())
    let index = 0
    return {
      duration: 2.2,
      sample: () => {
        const here = index % period
        const value = loop[here] ?? 0
        loop[here] = 0.5 * (value + (loop[(index + 1) % period] ?? 0)) * 0.997
        index++
        return value * velocity * 0.22
      },
    }
  }

const pulse =
  (duty: number): Instrument =>
  (frequency, held, velocity) => {
    let phase = 0
    return {
      duration: held + 0.03,
      sample: (age) => {
        phase = (phase + frequency / rate) % 1
        return (phase < duty ? 1 : -1) * release(age, held, 60) * Math.exp(-age * 0.8) * velocity * 0.05
      },
    }
  }

/** The sound chip's bass: a triangle in sixteen steps. */
const chipTriangle: Instrument = (frequency, held, velocity) => {
  let phase = 0
  return {
    duration: held + 0.02,
    sample: (age) => {
      phase = (phase + frequency / rate) % 1
      return (Math.round((4 * Math.abs(phase - 0.5) - 1) * 7.5) / 7.5) * release(age, held, 80) * velocity * 0.16
    },
  }
}

/** A sawtooth whose corners are rounded off, so it doesn't alias. */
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

const acid: Instrument = (frequency, held, velocity) => {
  let phase = 0
  let low = 0
  let band = 0
  return {
    duration: held + 0.05,
    sample: (age) => {
      phase = (phase + frequency / rate) % 1
      const cutoff = 180 + 2600 * Math.exp(-age * 9)
      const f = 2 * Math.sin(Math.PI * Math.min(0.45, cutoff / rate))
      const input = saw(phase, frequency / rate)
      low += f * band
      const high = input - low - 0.25 * band
      band += f * high
      return low * release(age, held, 40) * velocity * 0.13
    },
  }
}

const supersaw: Instrument = (frequency, held, velocity) => {
  const spread = [-0.11, -0.063, -0.019, 0, 0.019, 0.063, 0.11]
  const phases = spread.map((_, index) => index / 7)
  let smoothed = 0
  return {
    duration: held + 0.25,
    sample: (age) => {
      let value = 0
      spread.forEach((detune, index) => {
        const step = (frequency * (1 + detune * 0.08)) / rate
        const phase = ((phases[index] ?? 0) + step) % 1
        phases[index] = phase
        value += saw(phase, step)
      })
      smoothed += 0.35 * (value - smoothed)
      return smoothed * Math.min(1, age / 0.008) * release(age, held, 9) * velocity * 0.035
    },
  }
}

/** A Rhodes as a DX7 played it: frequency modulation, with a tine on the attack. */
const electricPiano: Instrument = (frequency, held, velocity) => ({
  duration: held + 0.8,
  sample: (age) => {
    const body = Math.sin(tau * frequency * age + (1.6 * Math.exp(-age * 3) + 0.25) * Math.sin(tau * frequency * age))
    const tine =
      Math.sin(tau * frequency * age + 0.7 * Math.exp(-age * 25) * Math.sin(tau * frequency * 14 * age)) *
      Math.exp(-age * 12)
    return (
      (body * 0.8 + tine * 0.4) *
      Math.exp(-age * 1.1) *
      Math.min(1, age * 800) *
      release(age, held, 8) *
      velocity *
      0.14
    )
  },
})

const bell: Instrument = (frequency, _held, velocity) => ({
  duration: 2,
  sample: (age) =>
    Math.sin(tau * frequency * age + 2.2 * Math.exp(-age * 2.4) * Math.sin(tau * frequency * 3.5 * age)) *
    Math.exp(-age * 2.2) *
    Math.min(1, age * 1500) *
    velocity *
    0.15,
})

const pad: Instrument = (frequency, held, velocity) => ({
  duration: held + 1.2,
  sample: (age) =>
    (Math.sin(tau * frequency * age) +
      0.6 * Math.sin(tau * frequency * 1.003 * age) +
      0.3 * Math.sin(tau * frequency * 2.002 * age)) *
    Math.min(1, age / 0.7) *
    release(age, held, 2.5) *
    velocity *
    0.06,
})

const sub: Instrument = (frequency, held, velocity) => ({
  duration: held + 0.05,
  sample: (age) => Math.sin(tau * frequency * age) * Math.min(1, age * 300) * release(age, held, 30) * velocity * 0.3,
})

// Drums.

const kick = (velocity = 1): Note => {
  let phase = 0
  return {
    duration: 0.5,
    sample: (age) => {
      phase += (45 + 130 * Math.exp(-age * 28)) / rate
      return (Math.sin(tau * phase) * Math.exp(-age * 6) + (age < 0.003 ? 0.5 : 0)) * velocity * 0.75
    },
  }
}

const snare = (velocity = 1, seed = 3): Note => {
  const random = noise(seed)
  return {
    duration: 0.3,
    sample: (age) =>
      (random() * 0.6 * Math.exp(-age * 16) + Math.sin(tau * 190 * age) * 0.45 * Math.exp(-age * 28)) * velocity * 0.4,
  }
}

const hat = (open: boolean, velocity = 1, seed = 5): Note => {
  const random = noise(seed)
  let previous = 0
  return {
    duration: open ? 0.4 : 0.06,
    sample: (age) => {
      const value = random()
      const high = value - previous
      previous = value
      return high * Math.exp(-age * (open ? 10 : 70)) * velocity * 0.12
    },
  }
}

const crash = (velocity = 1): Note => {
  const random = noise(77)
  let previous = 0
  return {
    duration: 2.5,
    sample: (age) => {
      const value = random()
      const high = value - previous
      previous = value
      return high * Math.exp(-age * 1.6) * Math.min(1, age * 400) * velocity * 0.14
    },
  }
}

const chipNoise = (long: boolean, velocity = 1): Note => {
  let register = 0x7f_ff
  return {
    duration: long ? 0.16 : 0.04,
    sample: (age) => {
      const bit = (register ^ (register >> 1)) & 1
      register = (register >> 1) | (bit << 14)
      return ((register & 1) * 2 - 1) * Math.exp(-age * (long ? 22 : 90)) * velocity * 0.09
    },
  }
}

// The tune.

type Phrase = ReadonlyArray<readonly [at: number, note: number, beats: number]>

/** Four bars over A minor, F, C and G. */
const theme: Phrase = [
  [0, 69, 1],
  [1, 72, 0.5],
  [1.5, 76, 0.5],
  [2, 81, 2],
  [4, 79, 1],
  [5, 77, 1],
  [6, 76, 1],
  [7, 72, 1],
  [8, 76, 1.5],
  [9.5, 74, 0.5],
  [10, 72, 1],
  [11, 67, 1],
  [12, 71, 1],
  [13, 72, 0.5],
  [13.5, 74, 0.5],
  [14, 71, 2],
]
/** Chopin's funeral march, in A minor, for the hearse. */
const march: Phrase = [
  [0, 69, 1],
  [1, 69, 0.75],
  [1.75, 69, 0.25],
  [2, 69, 1],
  [3, 72, 0.75],
  [3.75, 71, 0.25],
  [4, 71, 0.75],
  [4.75, 69, 0.25],
  [5, 69, 0.75],
  [5.75, 68, 0.25],
  [6, 69, 2],
]
const chords: ReadonlyArray<readonly [root: number, ReadonlyArray<number>]> = [
  [45, [57, 60, 64]],
  [41, [57, 60, 65]],
  [48, [55, 60, 64]],
  [43, [55, 59, 62]],
]
const chordAt = (index: number) => chords[((index % 4) + 4) % 4] ?? [45, [57, 60, 64]]

const play = (
  into: Bus,
  instrument: Instrument,
  atBeat: number,
  note: number,
  beats: number,
  velocity: number,
  pan = 0,
) => {
  const { duration, sample } = instrument(hz(note), beats * beat, velocity)
  add(into, atBeat * beat, duration, pan, sample)
}
const hit = (into: Bus, atBeat: number, note: Note, pan = 0) =>
  add(into, atBeat * beat, note.duration, pan, note.sample)

const melody = (
  into: Bus,
  instrument: Instrument,
  atBeat: number,
  phrase: Phrase,
  options: {
    readonly from?: number
    readonly to?: number
    readonly transpose?: number
    readonly stretch?: number
    readonly velocity?: number
    readonly pan?: number
  } = {},
) => {
  const { from = 0, to = Infinity, transpose = 0, stretch = 1, velocity = 1, pan = 0 } = options
  for (const [at, note, beats] of phrase) {
    if (at < from || at >= to) continue
    play(into, instrument, atBeat + (at - from) * stretch, note + transpose, beats * stretch, velocity, pan)
  }
}

/** Stride piano: the bass on one and three, the chord on two and four, a bar per chord. */
const stride = (into: Bus, instrument: Instrument, fromBar: number, bars: number, chord: number, velocity = 1) => {
  for (let index = 0; index < bars; index++) {
    const [root, notes] = chordAt(chord + index)
    const at = (fromBar + index) * 4
    play(into, instrument, at, root, 0.9, velocity * 1.1, -0.2)
    play(into, instrument, at + 2, root + 7, 0.9, velocity, -0.2)
    for (const offset of [1, 3]) {
      for (const note of notes) play(into, instrument, at + offset, note, 0.6, velocity * 0.55, 0.15)
    }
  }
}

// Effects on a whole bus.

const onePole = (signal: Float32Array, cutoff: number, high: boolean) => {
  const a = 1 - Math.exp((-tau * cutoff) / rate)
  let state = 0
  for (let index = 0; index < signal.length; index++) {
    const input = signal[index] ?? 0
    state += a * (input - state)
    signal[index] = high ? input - state : state
  }
}

/** An old record: what's below 300 and above 3,500 hertz worn away. */
const gramophone = (into: Bus) => {
  for (const side of [into.left, into.right]) {
    onePole(side, 3500, false)
    onePole(side, 3500, false)
    onePole(side, 300, true)
  }
}

/** A room, after Schroeder: four combs into two allpasses, a little different on each side. */
const reverb = (from: Bus, into: Bus, amount: number) => {
  const combs = [1687, 1601, 2053, 2251]
  const passes = [556, 441]
  ;(
    [
      [from.left, into.left, 0],
      [from.right, into.right, 23],
    ] as const
  ).forEach(([input, output, spread]) => {
    const lines = combs.map((size) => ({ buffer: new Float32Array(size + spread), index: 0, low: 0 }))
    const filters = passes.map((size) => ({ buffer: new Float32Array(size + spread), index: 0 }))
    for (let index = 0; index < length; index++) {
      const dry = input[index] ?? 0
      let wet = 0
      for (const line of lines) {
        const out = line.buffer[line.index] ?? 0
        line.low = out * 0.7 + line.low * 0.3
        line.buffer[line.index] = dry + line.low * 0.84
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
      output[index] = (output[index] ?? 0) + wet * amount * 0.25
    }
  })
}

/**
 * The camera jams, and so does the music: the last sixteenth repeats, the tape slows to a stop,
 * and there's silence until the film runs again.
 */
const jamTape = (into: Bus, at: number, until: number) => {
  const start = Math.round(at * rate)
  const chunk = Math.round((beat / 4) * rate)
  const stutter = Math.round(0.42 * rate)
  const slow = Math.round(0.5 * rate)
  const end = Math.round(until * rate)
  for (const side of [into.left, into.right]) {
    const source = side.slice(start - chunk, start + slow)
    for (let index = 0; index < stutter; index++) {
      side[start + index] = (source[index % chunk] ?? 0) * (1 - (index / stutter) * 0.5)
    }
    let position = chunk
    for (let index = 0; index < slow; index++) {
      const speed = 1 - index / slow
      position += speed
      const whole = Math.floor(position)
      const value = (source[whole] ?? 0) + ((source[whole + 1] ?? 0) - (source[whole] ?? 0)) * (position - whole)
      side[start + stutter + index] = value * 0.8 * speed
    }
    for (let index = start + stutter + slow; index < end; index++) side[index] = 0
  }
}

/** Ducks a bus on every beat, as a compressor keyed to the kick would. */
const pump = (into: Bus, fromBeat: number, toBeat: number) => {
  for (const side of [into.left, into.right]) {
    for (
      let index = Math.round(fromBeat * beat * rate);
      index < Math.min(length, Math.round(toBeat * beat * rate));
      index++
    ) {
      const since = (index / rate) % beat
      side[index] = (side[index] ?? 0) * (1 - 0.65 * Math.exp(-since * 10))
    }
  }
}

const mix = (into: Bus, from: Bus, gain = 1) => {
  for (let index = 0; index < length; index++) {
    into.left[index] = (into.left[index] ?? 0) + (from.left[index] ?? 0) * gain
    into.right[index] = (into.right[index] ?? 0) + (from.right[index] ?? 0) * gain
  }
}

// The film, era by era.

const jamAt = (startOf("jam") + 105) / fps
const resumeBeat = (startOf("jam") + 150) / fps / beat

const silent = (master: Bus) => {
  const keys = bus()
  const honky = piano(0.55)
  const horse = beatOf("horse")
  stride(keys, honky, 1, 6, 0, 0.8)
  melody(keys, honky, horse + 12, theme, { velocity: 0.9, pan: 0.1 })
  jamTape(keys, jamAt, resumeBeat * beat)
  // The hearse: the march, slow and low, over a drone of open fifths.
  const funeral = bus()
  for (let index = 0; index < 8; index++) {
    play(funeral, honky, resumeBeat + index, 45, 0.9, 0.9, -0.2)
    play(funeral, honky, resumeBeat + index, 52, 0.9, 0.6, -0.2)
  }
  melody(funeral, honky, resumeBeat, march, { velocity: 1, transpose: -12 })
  // A run up the keys, into the cut.
  ;[57, 60, 64, 67, 69, 72, 76, 79].forEach((note, index) =>
    play(funeral, honky, resumeBeat + 8 + index * 0.25, note, 0.3, 0.7, 0.2),
  )
  // The Moon: the tune again, a glockenspiel doubling it, and a thud when the rocket lands.
  const moon = beatOf("moon")
  stride(keys, honky, moon / 4, 3, 0, 0.75)
  melody(keys, honky, moon, theme, { to: 12, velocity: 0.85, pan: 0.1 })
  melody(keys, glockenspiel, moon, theme, { to: 12, transpose: 12, velocity: 0.8, pan: 0.4 })
  play(keys, honky, moon + 7, 33, 2, 1.2)
  play(keys, honky, moon + 7, 45, 2, 1)
  mix(master, keys, 1.25)
  mix(master, funeral, 1.25)
}

const talkie = (master: Bus) => {
  const record = bus()
  const at = beatOf("talkie")
  stride(record, piano(0.2), at / 4, 3, 0, 0.7)
  melody(record, clarinet, at, theme, { to: 8, velocity: 0.9, pan: -0.1 })
  melody(record, clarinet, at + 8, theme, { from: 12, velocity: 0.9, pan: -0.1 })
  gramophone(record)
  mix(master, record, 1.9)
}

const color = (master: Bus, room: Bus) => {
  const at = beatOf("color")
  const bloom = (startOf("color") + 74) / fps / beat
  const band = bus()
  // Gray, before the color: one soft chord.
  for (const note of [57, 60, 64]) play(band, piano(0), at, note, bloom - at, 0.5)
  // A harp, up the A major scale, and the strings bloom.
  const harp = [57, 59, 61, 62, 64, 66, 68, 69, 71, 73, 74, 76, 78, 80, 81, 85]
  harp.forEach((note, index) => play(band, pluck(index), bloom - 0.7 + index * 0.1, note, 1, 0.8, -0.5 + index / 16))
  const end = at + 12
  for (const note of [45, 57, 61, 64, 69, 73]) {
    play(band, strings, bloom, note, at + 8 - bloom, 1, note % 2 === 0 ? -0.3 : 0.3)
  }
  for (const note of [50, 62, 66, 69, 74]) play(band, strings, at + 8, note, 2, 1, 0)
  for (const note of [52, 64, 68, 71, 76]) play(band, strings, at + 10, note, end - at - 10, 1, 0)
  for (let index = 0; index < 14; index++) {
    play(
      band,
      glockenspiel,
      bloom + 1 + index * 0.5,
      [81, 85, 88, 93][index % 4] ?? 81,
      0.5,
      0.5,
      Math.sin(index) * 0.6,
    )
  }
  mix(master, band, 1.4)
  mix(room, band, 0.8)
}

const television = (master: Bus, room: Bus) => {
  const at = beatOf("tv")
  const space = bus()
  ;[0, 1, 2].forEach((index) => {
    const [root, notes] = chordAt(index)
    for (const note of [root - 12, ...notes]) play(space, pad, at + 4 + index * 4, note, 4, 0.9)
  })
  // A theremin: the tune, half as fast, gliding from note to note.
  const notes = theme.filter(([position]) => position < 6)
  let frequency = hz(69)
  let phase = 0
  const start = (at + 4) * beat
  add(space, start, 6 * 2 * beat, 0.1, (age) => {
    const position = age / beat / 2
    const current = [...notes].reverse().find(([from]) => from <= position) ?? notes[0]
    const target = hz(current?.[1] ?? 69)
    frequency += (target - frequency) * 0.0009
    phase += (frequency * (1 + 0.01 * Math.sin(tau * 6 * age))) / rate
    return (Math.sin(tau * phase) + 0.12 * Math.sin(2 * tau * phase)) * Math.min(1, age * 3) * 0.13
  })
  mix(master, space, 1)
  mix(room, space, 1.2)
}

const chiptune = (master: Bus) => {
  const at = beatOf("pixels")
  const chip = bus()
  for (let index = 0; index < 3; index++) {
    const [root, notes] = chordAt(index)
    for (let step = 0; step < 16; step++) {
      play(chip, pulse(0.25), at + index * 4 + step / 4, (notes[step % 3] ?? 60) + 12, 0.22, 0.6, 0.3)
      if (step % 2 === 0) play(chip, chipTriangle, at + index * 4 + step / 4, root, 0.45, 1)
      if (step % 2 === 1) hit(chip, at + index * 4 + step / 4, chipNoise(false, 0.8), -0.2)
      if (step % 8 === 4 && at + index * 4 + step / 4 >= at + 6) hit(chip, at + index * 4 + step / 4, chipNoise(true))
    }
  }
  melody(chip, pulse(0.5), at, theme, { to: 8, velocity: 0.8, pan: -0.2 })
  mix(master, chip, 1.8)
}

const tracker = (master: Bus) => {
  const at = beatOf("demo")
  const deck = bus()
  const riff = [0, 0, 12, 0, 3, 0, 10, 0, 0, 7, 0, 12, 0, 5, 3, 0]
  for (let index = 0; index < 3; index++) {
    const [root] = chordAt(index)
    for (let step = 0; step < 16; step++) {
      const time = at + index * 4 + step / 4
      play(deck, acid, time, root + 12 + (riff[step] ?? 0), 0.2, step % 4 === 0 ? 1 : 0.75, 0)
      hit(deck, time, hat(false, step % 2 === 0 ? 0.6 : 1, step), 0.3)
      if (time >= at + 6) {
        if (step % 4 === 0) hit(deck, time, kick())
        if (step % 8 === 4) hit(deck, time, snare(), -0.1)
      }
    }
  }
  melody(deck, supersaw, at + 6, theme, { to: 6, velocity: 1.1, pan: 0.15 })
  mix(master, deck, 1.2)
}

const nineties = (master: Bus, room: Bus) => {
  const at = beatOf("triangles")
  const studio = bus()
  for (let index = 0; index < 4; index++) {
    const [root, notes] = chordAt(index)
    const time = at + index * 4
    for (const offset of [0, 1.5, 3]) {
      for (const note of notes) play(studio, electricPiano, time + offset, note, 1, 0.7, 0.2)
    }
    play(studio, sub, time, root, 1.5, 1)
    play(studio, sub, time + 2.5, root, 1.5, 0.9)
    for (const [offset, drum] of [
      [0, "k"],
      [1, "s"],
      [1.75, "k"],
      [2.5, "k"],
      [3, "s"],
    ] as const) {
      hit(studio, time + offset, drum === "k" ? kick(0.8) : snare(0.8), 0)
    }
    for (let step = 0; step < 8; step++) hit(studio, time + step / 2, hat(step % 4 === 3, 0.7, step), 0.25)
  }
  melody(studio, bell, at + 8, theme, { to: 8, velocity: 1, pan: -0.2 })
  mix(master, studio, 1)
  mix(room, studio, 0.4)
}

const today = (master: Bus, room: Bus) => {
  const at = beatOf("now")
  const club = bus()
  // A clock: every frame a tick.
  for (let step = 0; step < 24; step++) hit(club, at + step / 2, hat(false, step % 2 === 0 ? 1 : 0.5, step), 0.4)
  for (let index = 0; index < 3; index++) {
    play(club, sub, at + index * 4, 33, 1, 0.8)
    for (const note of [57, 60, 64]) play(club, pad, at + index * 4, note, 4, 0.5)
  }
  // The build: a roll that tightens.
  for (let step = 0; step < 8; step++) hit(club, at + 8 + step / 4, snare(0.25 + step / 16, step), 0)
  for (let step = 0; step < 16; step++) hit(club, at + 10 + step / 8, snare(0.6 + step / 40, step + 20), 0)
  // The four stabs, under the four words.
  const stabs = [
    [57, 60, 64, 69],
    [53, 57, 60, 65],
    [55, 59, 62, 67],
    [57, 61, 64, 69],
  ]
  stabs.forEach((notes, index) => {
    for (const note of notes) play(club, supersaw, at + 12 + index, note, 0.6, 1.3, 0)
    play(club, sub, at + 12 + index, (notes[0] ?? 57) - 24, 0.6, 1)
    hit(club, at + 12 + index, kick(1))
  })
  hit(club, at + 12, crash())
  // Then nothing but a low A, swelling into the drop.
  play(club, pad, at + 20, 33, 4, 1.4)
  mix(master, club, 1)
  mix(room, club, 0.3)
}

const drop = (master: Bus, room: Bus) => {
  const at = beatOf("corte")
  const floor = bus()
  const synths = bus()
  hit(floor, at, crash(1.3))
  for (let index = 0; index < 4; index++) {
    const [root, notes] = chordAt(index)
    const time = at + index * 4
    for (let step = 0; step < 4; step++) {
      hit(floor, time + step, kick())
      if (step % 2 === 1) hit(floor, time + step, snare(1.1, step))
      hit(floor, time + step + 0.5, hat(true, 0.9, step), 0.3)
      play(floor, sub, time + step, root - 12, 0.5, 1)
      play(floor, sub, time + step + 0.5, root - 12, 0.45, 0.8)
    }
    for (const note of [...notes, (notes[0] ?? 57) + 12]) play(synths, supersaw, time, note, 4, 1, 0)
  }
  melody(synths, supersaw, at, theme, { velocity: 1.4, transpose: 12, pan: 0.1 })
  melody(synths, supersaw, at, theme, { velocity: 0.8, pan: -0.1 })
  pump(synths, at, at + 16)
  // The reprise: the pit piano again, the tune's last notes, and the end.
  const pit = bus()
  const end = at + 16
  ;[76, 74, 72, 71].forEach((note, index) => play(pit, piano(0.55), end + index / 2, note, 0.5, 0.9))
  for (const note of [33, 45, 57, 60, 64, 69]) play(pit, piano(0.55), end + 2, note, 4, 1)
  mix(master, floor, 1.35)
  mix(master, synths, 1.3)
  mix(master, pit, 1.1)
  mix(room, synths, 0.35)
}

/** The whole score, as a stereo WAV: 16 bits at 48 kHz, as long as the film. */
export const score = (): Uint8Array => {
  const master = bus()
  const room = bus()
  silent(master)
  talkie(master)
  color(master, room)
  television(master, room)
  chiptune(master)
  tracker(master)
  nineties(master, room)
  today(master, room)
  drop(master, room)
  reverb(room, master, 1)
  let peak = 0
  for (let index = 0; index < length; index++) {
    peak = Math.max(peak, Math.abs(master.left[index] ?? 0), Math.abs(master.right[index] ?? 0))
  }
  const scale = peak === 0 ? 0 : 0.9 / peak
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
    const left = Math.tanh((master.left[index] ?? 0) * scale * 1.1)
    const right = Math.tanh((master.right[index] ?? 0) * scale * 1.1)
    view.setInt16(44 + index * 4, Math.round(left * 32_767), true)
    view.setInt16(46 + index * 4, Math.round(right * 32_767), true)
  }
  return bytes
}
