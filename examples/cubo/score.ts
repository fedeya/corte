import { bar, fps, startOf, total } from "./timeline.ts"
import type { PartName } from "./timeline.ts"

// The score, synthesized in TypeScript, and it gets better as Cubo does: a sound chip alone for
// the wireframe, then a bass, drums, a marimba, claps, a pad, strings, a piano, until the drop
// when Cubo multiplies, which goes up a key every time someone types "stop". "delete the default
// cube" stops the tape; a music box plays the tune in minor for Cubo's eyes; "jk" brings it all
// back. 120 beats a minute, so a beat is half a second and a bar of the picture is a bar here.

const rate = 48_000
const length = Math.ceil((total / fps) * rate)
const tau = 2 * Math.PI
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)

/** Seconds at a bar and beat of the film: 4 beats a bar, half a second a beat. */
const time = (barIndex: number, beat = 0) => (barIndex * 4 + beat) * 0.5
/** The bar a part starts on. */
const barOf = (part: PartName) => startOf(part) / bar
/** Seconds at a frame of a part. */
const frameOf = (part: PartName, frame: number) => (startOf(part) + frame) / fps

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

const envelope = (age: number, attack: number, held: number, release: number) =>
  Math.min(1, age / attack) * (age < held ? 1 : Math.exp(-(age - held) / release))

// Instruments: each takes a frequency, how long the note is held, and how loud.

type Instrument = (
  frequency: number,
  held: number,
  velocity: number,
) => { readonly duration: number; readonly sample: Sample }

const chip =
  (duty: number): Instrument =>
  (frequency, held, velocity) => ({
    duration: held + 0.08,
    sample: (age) => ((age * frequency) % 1 < duty ? 1 : -1) * envelope(age, 0.003, held, 0.03) * velocity * 0.07,
  })

const triangle: Instrument = (frequency, held, velocity) => ({
  duration: held + 0.05,
  sample: (age) => (Math.abs(((age * frequency) % 1) * 4 - 2) - 1) * envelope(age, 0.004, held, 0.03) * velocity * 0.22,
})

const marimba: Instrument = (frequency, _held, velocity) => ({
  duration: 1,
  sample: (age) =>
    (Math.sin(tau * frequency * age) + 0.25 * Math.sin(tau * frequency * 4 * age) * Math.exp(-age * 30)) *
    Math.exp(-age * 5) *
    Math.min(1, age * 1500) *
    velocity *
    0.2,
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

const pizzicato: Instrument = (frequency, _held, velocity) => ({
  duration: 0.5,
  sample: (age) => {
    let value = 0
    for (let n = 1; n <= 5; n++) value += (Math.sin(tau * frequency * n * age) / n) * Math.exp(-age * (6 + n * 4))
    return value * Math.min(1, age * 800) * velocity * 0.32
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

const pianoPartials = [1, 0.55, 0.3, 0.18, 0.1]
const piano: Instrument = (frequency, held, velocity) => ({
  duration: held + 0.8,
  sample: (age) => {
    let value = 0
    for (let k = 0; k < pianoPartials.length; k++) {
      const n = k + 1
      value +=
        (pianoPartials[k] ?? 0) *
        Math.exp(-age * (1.2 + n) * (frequency / 440) ** 0.25) *
        Math.sin(tau * frequency * n * Math.sqrt(1 + 0.0004 * n * n) * age)
    }
    return value * Math.min(1, age * 600) * (age < held ? 1 : Math.exp(-(age - held) * 10)) * velocity * 0.12
  },
})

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

const hat = (into: Bus, at: number, seed: number, velocity = 1, open = false) => {
  const random = noise(seed)
  let last = 0
  add(into, at, open ? 0.3 : 0.06, 0.3, (age) => {
    const value = random()
    const high = value - last
    last = value
    return high * Math.exp(-age * (open ? 12 : 60)) * velocity * 0.1
  })
}

const clap = (into: Bus, at: number, seed: number, velocity = 1) => {
  const random = noise(seed)
  add(into, at, 0.3, -0.15, (age) => {
    const burst = age < 0.03 ? Math.max(0, Math.sin((age / 0.01) * Math.PI)) : Math.exp(-(age - 0.03) * 16)
    return random() * burst * velocity * 0.22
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

/** Noise that rises and a tone that climbs, into whatever comes next. */
const riser = (into: Bus, at: number, seconds: number, seed: number) => {
  const random = noise(seed)
  let low = 0
  add(into, at, seconds, 0, (age) => {
    const progress = age / seconds
    low += (random() - low) * (0.02 + 0.5 * progress * progress)
    return (low * 0.5 + Math.sin(tau * (200 * age + 600 * age * progress)) * 0.06) * progress ** 2 * 0.5
  })
}

// The tune: four bars over C, G, A minor and F, which every arrangement plays.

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
/** The same tune in C minor: thirds, sixths and sevenths flattened. */
const minor = (note: number) => ([4, 9, 11].includes(((note % 12) + 12) % 12) ? note - 1 : note)

const tuneStart = barOf("v1")
const chordOf = (barIndex: number) =>
  chords[(((barIndex - tuneStart) % 4) + 4) % 4] ?? { root: 36, notes: [60, 64, 67] }
const melodyOf = (barIndex: number) => melody[(((barIndex - tuneStart) % 4) + 4) % 4] ?? []

/** How far the drop has been pushed up, in semitones: once for each "stop". */
const keyAt = (barIndex: number) => (barIndex >= barOf("stop") + 2 ? 2 : barIndex >= barOf("stop") ? 1 : 0)

// The arrangement, bar by bar.

const v = (part: PartName) => barOf(part)

const arrange = (master: Bus, room: Bus) => {
  const dropFrom = v("fractal")
  const dropUntil = v("delete") + 1
  const partyFrom = v("party")
  const partyUntil = v("end")
  for (let b = v("v1"); b < v("end") + 3; b++) {
    const inDrop = (b >= dropFrom && b <= dropUntil) || (b >= partyFrom && b < partyUntil)
    const build = b < dropFrom
    const key = b < partyFrom ? keyAt(b) : 0
    const chord = chordOf(b)
    const tune = melodyOf(b)
    const sad = b >= v("eyes") && b < v("jk")
    const quiet = (b >= v("delete") + 2 && b < partyFrom) || sad
    if (quiet && !sad) continue
    // The lead: a sound chip, then a marimba, a supersaw for the drop, a glockenspiel at the end.
    if (b >= v("end")) {
      for (const [beat, note, beats] of tune) play(room, glockenspiel, time(b, beat), note + 12, beats, 0.9, 0.2)
      chord.notes.forEach((note) => play(room, pad, time(b), note, 4, 0.5))
      if (b === v("end") + 2) chords[0]?.notes.forEach((note) => play(room, pad, time(b, 2), note, 6, 0.6))
      continue
    }
    if (sad) {
      // Half as fast: the first two bars of the tune take the three bars, in minor, on a music box.
      const into = (b - v("eyes")) * 4
      for (const [index, line] of melody.slice(0, 2).entries()) {
        for (const [beat, note] of line) {
          const at = (index * 4 + beat) * 2 * 0.75 - into
          if (at >= 0 && at < 4) play(room, glockenspiel, time(b, at), minor(note) + 12, 2, 0.8, 0.1)
        }
      }
      const sadChord = chords[Math.min(1, b - v("eyes"))] ?? chords[0]
      sadChord?.notes.forEach((note) => play(room, pad, time(b), minor(note) - 12, 4, 0.35))
      continue
    }
    const leadInstrument = inDrop ? lead : b >= v("v5") ? marimba : chip(b >= v("v4") ? 0.5 : 0.25)
    for (const [beat, note, beats] of tune) {
      play(
        master,
        leadInstrument,
        time(b, beat),
        note + key + (inDrop ? 0 : 0),
        beats,
        inDrop ? 0.9 : 1,
        inDrop ? 0 : 0.1,
      )
      if (inDrop) play(room, glockenspiel, time(b, beat), note + key + 12, beats, 0.5, -0.3)
    }
    // Bass.
    if (b >= v("v2")) {
      if (inDrop) {
        for (let eighth = 0; eighth < 8; eighth++) {
          play(
            master,
            eighth % 2 === 0 ? sawBass : sub,
            time(b, eighth / 2),
            chord.root + key + (eighth % 2 === 0 ? 0 : 12),
            0.45,
            0.9,
          )
        }
      } else if (b >= v("v6")) {
        const walk = [0, 7, 12, 7]
        walk.forEach((step, beat) => play(master, pizzicato, time(b, beat), chord.root + 12 + step, 0.9, 0.9, -0.2))
      } else {
        play(master, triangle, time(b), chord.root + 12, 1.8)
        play(master, triangle, time(b, 2), chord.root + 12, 1.8)
      }
    }
    // Drums.
    const seed = b * 101
    if (b >= v("v3") || inDrop) {
      for (let beat = 0; beat < 4; beat++) {
        if (inDrop || beat % 2 === 0) kick(master, time(b, beat), inDrop ? 1 : 0.8)
      }
      const sixteenths = inDrop || b >= v("v10")
      for (let step = 0; step < (sixteenths ? 16 : 8); step++) {
        hat(master, time(b, step * (sixteenths ? 0.25 : 0.5)), seed + step, step % 2 === 0 ? 1 : 0.6)
      }
    }
    if (b >= v("v4") || inDrop) {
      snare(master, time(b, 1), seed + 50)
      snare(master, time(b, 3), seed + 51)
    }
    if ((b >= v("v6") && build) || inDrop) {
      clap(room, time(b, 1), seed + 60, 0.8)
      clap(room, time(b, 3), seed + 61, 0.8)
    }
    // Harmony.
    if (b >= v("v7")) chord.notes.forEach((note) => play(room, pad, time(b), note + key, 4, inDrop ? 0.6 : 0.8))
    if (b >= v("v8") && b < dropFrom) {
      chord.notes.forEach((note) => play(room, strings, time(b), note + key + 12, 4, 0.6, 0.25))
    }
    if (b >= v("v9") && b < dropFrom) {
      chord.notes.forEach((note, index) => play(room, piano, time(b, 0.5 + index * 0.08), note + key, 3, 0.8, -0.2))
    }
    if (inDrop) chord.notes.forEach((note) => play(room, strings, time(b), note + key + 12, 4, 0.5, 0.3))
  }
  // Builds and hits.
  riser(master, time(v("v10")), time(2), 7)
  for (let step = 0; step < 16; step++) snare(master, time(v("v11"), step * 0.25), 900 + step, 0.3 + step / 20)
  crash(room, time(dropFrom), 11)
  crash(room, time(v("stop")), 12)
  crash(room, time(v("stop") + 2), 13)
  crash(room, time(partyFrom), 14)
  crash(room, time(v("end")), 15)
  // From "jk", a riser into the party.
  const jkEnter = frameOf("jk", 80)
  riser(master, jkEnter, time(partyFrom) - jkEnter, 21)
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

/**
 * The tape stops: from `at`, the music slows to nothing over `seconds`, as a reel let go of, and
 * then there's silence until `until`.
 */
const tapeStop = (into: Bus, at: number, seconds: number, until: number) => {
  const start = Math.round(at * rate)
  const span = Math.round(seconds * rate)
  const end = Math.min(length, Math.round(until * rate))
  for (const channel of [into.left, into.right]) {
    const source = channel.slice(start, start + span)
    let position = 0
    for (let index = 0; index < span && start + index < length; index++) {
      const speed = 1 - index / span
      position += speed
      const whole = Math.floor(position)
      const share = position - whole
      channel[start + index] = ((source[whole] ?? 0) * (1 - share) + (source[whole + 1] ?? 0) * share) * speed
    }
    channel.fill(0, start + span, end)
  }
}

export const score = (): Uint8Array => {
  const master = bus()
  const room = bus()
  arrange(master, room)
  reverb(room, master, 1)
  // "delete the default cube" stops the tape; the music box and the party come in after.
  const deleteEnter = frameOf("delete", 66)
  tapeStop(master, deleteEnter, 0.8, time(barOf("eyes")))
  // From "Interrupted" to "jk", silence, but for the riser that the arrangement put after it.
  const silentFrom = Math.round(frameOf("jk", 0) * rate)
  const silentUntil = Math.round(frameOf("jk", 80) * rate)
  master.left.fill(0, silentFrom, silentUntil)
  master.right.fill(0, silentFrom, silentUntil)
  // The end fades out with the picture.
  const fadeFrom = Math.round(frameOf("end", 150) * rate)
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
