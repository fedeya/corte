import { Easing, Mix, Sound, Tempo } from "corte-video"
import { Effect, Stream } from "effect"
import { bpm, type Era } from "./timeline.ts"

// The score, synthesized in TypeScript: one tune, played by each era's instruments. Silent-film
// piano, a funeral march for the hearse, a clarinet off a record, strings and a harp for color,
// a theremin for the Moon, a sound chip, a tracker, an FM piano, and today's drop.
//
// Nothing is laid out in seconds. Each era's section is a list of notes on its beats, and plays on
// the film's own beat lines while its shot runs (Cuadro.ts starts it), so the picture's bars are
// the music's. What the music does because of the picture, the tape that jams with the camera,
// the march that comes in when the film runs again, the strings that bloom with the color, the
// script plays where it happens.

const rate = 48_000
/** Seconds in a beat, for how long a note is held: the film keeps one tempo. */
const beat = 60 / bpm
const tau = 2 * Math.PI
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)

/** A sound at a time: `sample` is called once a sample, in order, from the sound's start. */
type Sample = (age: number) => number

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

// ---------------------------------------------------------------------------------------------
// The buses: each era's band, at its level in the mix, in its own room or through its own machine.

/** The score's level: every bus is this loud times its own gain. */
const level = 0.34

const bus = (name: string, gain: number, filters: ReadonlyArray<Mix.Filter> = []) =>
  Mix.group(name, { role: "music", gain: gain * level, filters })

const room = (wet: number) => Mix.reverb({ tail: "1.6 seconds", wet })

/** The pit piano of the silent years, which the jam stops. */
const Pit = bus("Pit", 1.25)
/** What the jammed tape plays while the pit is stopped. */
const Tape = bus("Tape", 1.25)
/** An old record: what's below 300 and above 3,500 hertz worn away. */
const Gramophone = bus("Gramophone", 1.9, [Mix.highpass(300), Mix.lowpass(3500)])
const Orchestra = bus("Orchestra", 1.6, [room(0.3)])
const Space = bus("Space", 1.15, [room(0.45)])
const Chip = bus("Chip", 1.8)
const Deck = bus("Deck", 1.2)
const Studio = bus("Studio", 1, [room(0.2)])
const Club = bus("Club", 1, [room(0.15)])
const Floor = bus("Floor", 1.35)
/** The drop's synths, ducked on every beat as a compressor keyed to the kick would. */
const Synths = bus("Synths", 1.3, [room(0.15)])

// ---------------------------------------------------------------------------------------------
// Notes, as the film plays them.

/** A note's sound and its samples: made once, since an instrument keeps state from one sample to the next. */
interface Tone {
  readonly sound: Sound.Sound
  readonly samples: Float32Array
}

const tones = new Map<string, Tone>()

/** The tone under `name`, made the first time it's asked for: a film finds each sound by its name. */
const toneOf = (name: string, note: () => Note): Tone => {
  const known = tones.get(name)
  if (known !== undefined) return known
  const { duration, sample } = note()
  const samples = Float32Array.from({ length: Math.round(duration * rate) }, (_, index) => sample(index / rate))
  const tone = {
    sound: Sound.fromSamples(`score/${name}`, { sampleRate: rate, channels: [samples], role: "music" }),
    samples,
  }
  tones.set(name, tone)
  return tone
}

/** An instrument under the name its notes are found by. */
interface Voice {
  readonly name: string
  readonly instrument: Instrument
}
const voice = (name: string, instrument: Instrument): Voice => ({ name, instrument })

const honky = voice("honky piano", piano(0.55))
const parlor = voice("parlor piano", piano(0.2))
const grand = voice("piano", piano(0))
const bells = voice("glockenspiel", glockenspiel)
const reed = voice("clarinet", clarinet)
const violins = voice("strings", strings)
const lead = voice("pulse lead", pulse(0.5))
const arp = voice("pulse arp", pulse(0.25))
const triangle = voice("chip triangle", chipTriangle)
const bassline = voice("acid", acid)
const saws = voice("supersaw", supersaw)
const rhodes = voice("electric piano", electricPiano)
const chime = voice("bell", bell)
const wash = voice("pad", pad)
const low = voice("sub", sub)

/** One note of a section: what plays, through which bus, and the beat of the section it plays on. */
interface Cue {
  readonly at: number
  readonly tone: Tone
  readonly gain: number
  readonly pan: number
  readonly through: Mix.Group<"music">
}

/** A section being written: its notes, in any order. */
class Part {
  readonly cues: Array<Cue> = []
  private readonly through: Mix.Group<"music">
  constructor(through: Mix.Group<"music">) {
    this.through = through
  }
  /** A note of `instrument` on beat `at`, held `beats` beats. */
  play(instrument: Voice, at: number, note: number, beats: number, velocity: number, pan = 0) {
    const tone = toneOf(`${instrument.name} ${note} ${beats}`, () => instrument.instrument(hz(note), beats * beat, 1))
    this.cues.push({ at, tone, gain: velocity, pan, through: this.through })
  }
  /** A drum, or any sound that isn't a note, on beat `at`. */
  hit(name: string, at: number, drum: () => Note, velocity = 1, pan = 0) {
    this.cues.push({ at, tone: toneOf(name, drum), gain: velocity, pan, through: this.through })
  }
  /** A phrase from beat `at`: all of it, or its notes from `from` to `to`. */
  melody(
    instrument: Voice,
    at: number,
    phrase: Phrase,
    options: {
      readonly from?: number
      readonly to?: number
      readonly transpose?: number
      readonly velocity?: number
      readonly pan?: number
    } = {},
  ) {
    const { from = 0, to = Infinity, transpose = 0, velocity = 1, pan = 0 } = options
    for (const [position, note, beats] of phrase) {
      if (position < from || position >= to) continue
      this.play(instrument, at + position - from, note + transpose, beats, velocity, pan)
    }
  }
  /** Stride piano: the bass on one and three, the chord on two and four, a bar per chord. */
  stride(instrument: Voice, fromBar: number, bars: number, chord: number, velocity = 1) {
    for (let index = 0; index < bars; index++) {
      const [root, notes] = chordAt(chord + index)
      const at = (fromBar + index) * 4
      this.play(instrument, at, root, 0.9, velocity * 1.1, -0.2)
      this.play(instrument, at + 2, root + 7, 0.9, velocity, -0.2)
      for (const offset of [1, 3]) {
        for (const note of notes) this.play(instrument, at + offset, note, 0.6, velocity * 0.55, 0.15)
      }
    }
  }
}

/**
 * Notes mixed down to samples in hand, in stereo, from `from` seconds for `seconds`: for what's
 * done to a stretch of music as a tape would, which the notes one by one can't be asked for.
 */
const mixdown = (cues: ReadonlyArray<Cue>, from: number, seconds: number) => {
  const length = Math.round(seconds * rate)
  const first = Math.round(from * rate)
  const left = new Float32Array(length)
  const right = new Float32Array(length)
  for (const { at, tone, gain, pan } of cues) {
    const start = Math.round(at * beat * rate) - first
    const angle = ((pan + 1) * Math.PI) / 4
    for (let index = Math.max(0, start); index < Math.min(length, start + tone.samples.length); index++) {
      const value = (tone.samples[index - start] ?? 0) * gain
      left[index] = (left[index] ?? 0) + value * Math.cos(angle)
      right[index] = (right[index] ?? 0) + value * Math.sin(angle)
    }
  }
  return [left, right] as const
}

/** A section's notes, each on its beat line as the film reaches it, until the shot it's forked in ends. */
const playing = (cues: ReadonlyArray<Cue>) =>
  Tempo.lines("beat", { orNow: true }).pipe(
    Stream.zipWithIndex,
    Stream.runForEach(([, index]) =>
      Effect.forEach(
        cues.filter(({ at }) => Math.floor(at) === index),
        ({ at, tone, gain, pan, through }) =>
          Effect.flatMap(Tempo.beats(at - index), (offset) => Sound.play(tone.sound, { offset, gain, pan, through })),
        { discard: true },
      ),
    ),
  )

// ---------------------------------------------------------------------------------------------
// The film, era by era: each section's notes, on the beats of its own shot.

/**
 * The beats today's era turns on, which its script and its picture keep too: the build starts and
 * the wall of eras comes up, the four words slam one a beat under four stabs, and a bar of nothing
 * for the setup.
 */
export const today = { build: 8, slams: 12, setup: 16 } as const

/** The beat the demo turns on: its drums and its tune come in, and the picture drops into the tunnel. */
export const demoscene = { drop: 6 } as const

const sections: Readonly<Record<Era, () => ReadonlyArray<Cue>>> = {
  // The pit piano: a bar of the picture alone, then stride, and the tune from the fourth bar.
  horse: () => {
    const pit = new Part(Pit)
    pit.stride(honky, 1, 4, 0, 0.8)
    pit.melody(honky, 12, theme, { to: 8, velocity: 0.9, pan: 0.1 })
    return pit.cues
  },
  // The tune goes on, as if nothing were about to happen. The jam stops it: `jammed`.
  jam: () => {
    const pit = new Part(Pit)
    pit.stride(honky, 0, 2, 0, 0.8)
    pit.melody(honky, 0, theme, { from: 8, velocity: 0.9, pan: 0.1 })
    return pit.cues
  },
  // The Moon: the tune again, a glockenspiel doubling it, and a thud when the rocket lands.
  moon: () => {
    const pit = new Part(Pit)
    pit.stride(honky, 0, 3, 0, 0.75)
    pit.melody(honky, 0, theme, { to: 12, velocity: 0.85, pan: 0.1 })
    pit.melody(bells, 0, theme, { to: 12, transpose: 12, velocity: 0.8, pan: 0.4 })
    pit.play(honky, 7, 33, 2, 1.2)
    pit.play(honky, 7, 45, 2, 1)
    return pit.cues
  },
  // A clarinet, off a record.
  talkie: () => {
    const record = new Part(Gramophone)
    record.stride(parlor, 0, 3, 0, 0.7)
    record.melody(reed, 0, theme, { to: 8, velocity: 0.9, pan: -0.1 })
    record.melody(reed, 8, theme, { from: 12, velocity: 0.9, pan: -0.1 })
    return record.cues
  },
  // Gray, before the color: one soft chord. The harp and the strings come with the color, `blooms`,
  // and from the third bar the strings are on the beat again.
  color: () => {
    const band = new Part(Orchestra)
    for (const note of [57, 60, 64]) band.play(grand, 0, note, 5, 0.5)
    for (const note of [50, 62, 66, 69, 74]) band.play(violins, 8, note, 2, 1)
    for (const note of [52, 64, 68, 71, 76]) band.play(violins, 10, note, 2, 1)
    return band.cues
  },
  // Pads, and a theremin: the tune, half as fast, gliding from note to note.
  tv: () => {
    const space = new Part(Space)
    ;[0, 1, 2].forEach((index) => {
      const [root, notes] = chordAt(index)
      for (const note of [root - 12, ...notes]) space.play(wash, 4 + index * 4, note, 4, 0.9)
    })
    const notes = theme.filter(([position]) => position < 6)
    space.hit(
      "theremin",
      4,
      () => {
        let frequency = hz(69)
        let phase = 0
        return {
          duration: 12 * beat,
          sample: (age) => {
            const position = age / beat / 2
            const current = [...notes].reverse().find(([from]) => from <= position) ?? notes[0]
            frequency += (hz(current?.[1] ?? 69) - frequency) * 0.0009
            phase += (frequency * (1 + 0.01 * Math.sin(tau * 6 * age))) / rate
            return (Math.sin(tau * phase) + 0.12 * Math.sin(2 * tau * phase)) * Math.min(1, age * 3) * 0.13
          },
        }
      },
      1,
      0.1,
    )
    return space.cues
  },
  // A sound chip: an arpeggio, a triangle for the bass, noise for the drums, and the tune.
  pixels: () => {
    const chip = new Part(Chip)
    for (let index = 0; index < 3; index++) {
      const [root, notes] = chordAt(index)
      for (let step = 0; step < 16; step++) {
        const at = index * 4 + step / 4
        chip.play(arp, at, (notes[step % 3] ?? 60) + 12, 0.22, 0.6, 0.3)
        if (step % 2 === 0) chip.play(triangle, at, root, 0.45, 1)
        if (step % 2 === 1) chip.hit("chip noise", at, () => chipNoise(false), 0.8, -0.2)
        if (step % 8 === 4 && at >= 6) chip.hit("chip crash", at, () => chipNoise(true))
      }
    }
    chip.melody(lead, 0, theme, { to: 8, velocity: 0.8, pan: -0.2 })
    return chip.cues
  },
  // A tracker: an acid riff, and from the middle of the second bar the drums and the tune.
  demo: () => {
    const deck = new Part(Deck)
    const riff = [0, 0, 12, 0, 3, 0, 10, 0, 0, 7, 0, 12, 0, 5, 3, 0]
    for (let index = 0; index < 3; index++) {
      const [root] = chordAt(index)
      for (let step = 0; step < 16; step++) {
        const at = index * 4 + step / 4
        deck.play(bassline, at, root + 12 + (riff[step] ?? 0), 0.2, step % 4 === 0 ? 1 : 0.75, 0)
        deck.hit(`hat ${step}`, at, () => hat(false, 1, step), step % 2 === 0 ? 0.6 : 1, 0.3)
        if (at >= demoscene.drop) {
          if (step % 4 === 0) deck.hit("kick", at, () => kick())
          if (step % 8 === 4) deck.hit("snare 3", at, () => snare(), 1, -0.1)
        }
      }
    }
    deck.melody(saws, demoscene.drop, theme, { to: 6, velocity: 1.1, pan: 0.15 })
    return deck.cues
  },
  // The nineties: an electric piano, a sub, a drum machine, and the tune on a bell.
  triangles: () => {
    const studio = new Part(Studio)
    for (let index = 0; index < 4; index++) {
      const [root, notes] = chordAt(index)
      const at = index * 4
      for (const offset of [0, 1.5, 3]) {
        for (const note of notes) studio.play(rhodes, at + offset, note, 1, 0.7, 0.2)
      }
      studio.play(low, at, root, 1.5, 1)
      studio.play(low, at + 2.5, root, 1.5, 0.9)
      for (const offset of [0, 1.75, 2.5]) studio.hit("kick", at + offset, () => kick(), 0.8)
      for (const offset of [1, 3]) studio.hit("snare 3", at + offset, () => snare(), 0.8)
      for (let step = 0; step < 8; step++) {
        studio.hit(
          `${step % 4 === 3 ? "open hat" : "hat"} ${step}`,
          at + step / 2,
          () => hat(step % 4 === 3, 1, step),
          0.7,
          0.25,
        )
      }
    }
    studio.melody(chime, 8, theme, { to: 8, velocity: 1, pan: -0.2 })
    return studio.cues
  },
  // Today: a clock, a build, four stabs under the four words, and a bar of nothing before the drop.
  now: () => {
    const { build, slams } = today
    const club = new Part(Club)
    for (let step = 0; step < slams * 2; step++) {
      club.hit(`hat ${step}`, step / 2, () => hat(false, 1, step), step % 2 === 0 ? 1 : 0.5, 0.4)
    }
    for (let index = 0; index < 3; index++) {
      club.play(low, index * 4, 33, 1, 0.8)
      for (const note of [57, 60, 64]) club.play(wash, index * 4, note, 4, 0.5)
    }
    // The build: a roll that tightens.
    for (let step = 0; step < 8; step++) {
      club.hit(`snare ${step}`, build + step / 4, () => snare(1, step), 0.25 + step / 16)
    }
    for (let step = 0; step < 16; step++) {
      club.hit(`snare ${step + 20}`, build + 2 + step / 8, () => snare(1, step + 20), 0.6 + step / 40)
    }
    const stabs = [
      [57, 60, 64, 69],
      [53, 57, 60, 65],
      [55, 59, 62, 67],
      [57, 61, 64, 69],
    ]
    stabs.forEach((notes, index) => {
      for (const note of notes) club.play(saws, slams + index, note, 0.6, 1.3, 0)
      club.play(low, slams + index, (notes[0] ?? 57) - 24, 0.6, 1)
      club.hit("kick", slams + index, () => kick())
    })
    club.hit("crash", slams, () => crash())
    return club.cues
  },
  // The drop: a low A swelling under it, the tune in two octaves over four on the floor, then the
  // pit piano again, the tune's last notes, and the end.
  corte: () => {
    const club = new Part(Club)
    club.play(wash, 0, 33, 4, 1.4)
    const floor = new Part(Floor)
    const synths = new Part(Synths)
    const pit = new Part(Pit)
    floor.hit("crash", 0, () => crash(), 1.3)
    for (let index = 0; index < 4; index++) {
      const [root, notes] = chordAt(index)
      const at = index * 4
      for (let step = 0; step < 4; step++) {
        floor.hit("kick", at + step, () => kick())
        if (step % 2 === 1) floor.hit(`snare ${step}`, at + step, () => snare(1, step), 1.1)
        floor.hit(`open hat ${step}`, at + step + 0.5, () => hat(true, 1, step), 0.9, 0.3)
        floor.play(low, at + step, root - 12, 0.5, 1)
        floor.play(low, at + step + 0.5, root - 12, 0.45, 0.8)
      }
      for (const note of [...notes, (notes[0] ?? 57) + 12]) synths.play(saws, at, note, 4, 1, 0)
    }
    synths.melody(saws, 0, theme, { velocity: 1.4, transpose: 12, pan: 0.1 })
    synths.melody(saws, 0, theme, { velocity: 0.8, pan: -0.1 })
    ;[76, 74, 72, 71].forEach((note, index) => pit.play(honky, 16 + index / 2, note, 0.5, 0.79))
    for (const note of [33, 45, 57, 60, 64, 69]) pit.play(honky, 18, note, 4, 0.88)
    return [...club.cues, ...floor.cues, ...synths.cues, ...pit.cues]
  },
}

const written = new Map<Era, ReadonlyArray<Cue>>()

/** An era's notes, written the first time they're asked for. */
const cuesOf = (era: Era): ReadonlyArray<Cue> => {
  const known = written.get(era)
  if (known !== undefined) return known
  const cues = sections[era]()
  written.set(era, cues)
  return cues
}

/** Ducks the drop's synths on every beat of its four bars, and lets them back up before the next. */
const pump = Tempo.lines("beat", { orNow: true }).pipe(
  Stream.take(16),
  Stream.runForEach(() =>
    Effect.forkScoped(
      Effect.sleep("20 millis").pipe(
        Mix.fade(Synths, { to: 0.35, release: { over: "0.3 seconds", easing: Easing.easeOut } }),
      ),
    ),
  ),
)

/**
 * An era's section of the score, from its first beat on, on the film's beat lines. Cuadro.ts forks
 * it in the era's shot, and it stops when the shot ends, its last notes ringing on.
 */
export const score = (era: Era) =>
  era === "corte"
    ? Effect.asVoid(Effect.all([playing(cuesOf(era)), pump], { concurrency: "unbounded" }))
    : playing(cuesOf(era))

/**
 * The camera jams on beat `at` of its era, and so does the music: the last sixteenth repeats, the
 * tape slows to a stop, and the pit is silent for as long as `until` takes, when the film runs again.
 */
export const jammed = <A, E, R>(at: number, until: Effect.Effect<A, E, R>) => {
  const chunk = Math.round((beat / 4) * rate)
  const stutter = Math.round(0.42 * rate)
  const slow = Math.round(0.5 * rate)
  // What the pit was playing round the jam: the sixteenth before it, and the half second after.
  const heard = mixdown(cuesOf("jam"), at * beat - chunk / rate, (chunk + slow) / rate + 0.01)
  const tape = heard.map((source) => {
    const side = new Float32Array(stutter + slow)
    for (let index = 0; index < stutter; index++) {
      side[index] = (source[index % chunk] ?? 0) * (1 - (index / stutter) * 0.5)
    }
    let position = chunk
    for (let index = 0; index < slow; index++) {
      const speed = 1 - index / slow
      position += speed
      const whole = Math.floor(position)
      const value = (source[whole] ?? 0) + ((source[whole + 1] ?? 0) - (source[whole] ?? 0)) * (position - whole)
      side[stutter + index] = value * 0.8 * speed
    }
    return side
  })
  const sound = Sound.fromSamples(`score/jammed tape ${at}`, {
    sampleRate: rate,
    channels: [tape[0] ?? new Float32Array(0), tape[1] ?? new Float32Array(0)],
    role: "music",
  })
  return Effect.andThen(Sound.play(sound, { through: Tape }), until.pipe(Mix.fade(Pit, { to: 0 })))
}

/**
 * The hearse, from where the film runs again: Chopin's march, slow and low, over a drone of open
 * fifths, and a run up the keys into the cut. Fork it there.
 */
export const hearse = Effect.suspend(() => {
  const funeral = new Part(Pit)
  for (let index = 0; index < 8; index++) {
    funeral.play(honky, index, 45, 0.9, 0.9, -0.2)
    funeral.play(honky, index, 52, 0.9, 0.6, -0.2)
  }
  funeral.melody(honky, 0, march, { velocity: 1, transpose: -12 })
  ;[57, 60, 64, 67, 69, 72, 76, 79].forEach((note, index) => funeral.play(honky, 8 + index * 0.25, note, 0.3, 0.7, 0.2))
  return playing(funeral.cues)
})

/** How far into the harp's run the color blooms, in beats. */
const upbeat = 0.7

/**
 * The color blooms, now: a harp up the A major scale into it, the strings on an A chord until the
 * next bar, and a glockenspiel over them. Play it where the picture blooms.
 */
export const blooms = Effect.gen(function* () {
  const band = new Part(Orchestra)
  const scale = [57, 59, 61, 62, 64, 66, 68, 69, 71, 73, 74, 76, 78, 80, 81, 85]
  scale.forEach((note, index) =>
    band.play(voice(`harp ${index}`, pluck(index)), index * 0.1, note, 1, 0.8, -0.5 + index / 16),
  )
  const [left, right] = mixdown(band.cues, 0, scale.length * 0.1 * beat + 2.2)
  const harp = Sound.fromSamples("score/harp", {
    sampleRate: rate,
    channels: [left, right],
    role: "music",
    points: { bloom: `${upbeat * beat} seconds` },
  })
  yield* Sound.play(harp, { sync: "bloom", through: Orchestra })
  // The strings, held for as long as it takes the bar to end.
  const held = yield* Effect.forEach([45, 57, 61, 64, 69, 73], (note) =>
    Sound.play(toneOf(`strings ${note} held`, () => strings(hz(note), 8 * beat, 1)).sound, {
      through: Orchestra,
      pan: note % 2 === 0 ? -0.3 : 0.3,
      fadeOut: "0.5 seconds",
    }),
  )
  yield* Effect.forkScoped(
    Effect.andThen(
      Tempo.next("bar"),
      Effect.forEach(held, (string) => string.stop, { discard: true }),
    ),
  )
  const ring = [81, 85, 88, 93]
  for (let index = 0; index < 14; index++) {
    const note = ring[index % ring.length] ?? 81
    yield* Sound.play(toneOf(`glockenspiel ${note} 0.5`, () => glockenspiel(hz(note), 0.5 * beat, 1)).sound, {
      offset: yield* Tempo.beats(1 + index * 0.5),
      through: Orchestra,
      gain: 0.5,
      pan: Math.sin(index) * 0.6,
    })
  }
})
