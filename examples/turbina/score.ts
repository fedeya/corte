import { Sound } from "corte-video"
import {
  acid,
  at,
  Bus,
  clap,
  cowbell808,
  creak,
  crickets,
  crush,
  gabber,
  hat,
  hoover,
  kick,
  level,
  limit,
  moo,
  noise,
  pad,
  pattern,
  patterns,
  play,
  rate,
  reverb,
  riser,
  snare,
  square,
  stab,
  tapeStop,
  tau,
  tero,
  wind,
  Biquad,
} from "./synth.ts"
import { avance, beatOf, beatsFrom, lengthOf, type ShotName, shot, startOf, total } from "./timeline.ts"

// Turbina's score, laid out on the timeline in seconds and beats: the pampa at dawn, the hum of
// the trip coming on, then acid house, crushed to bits when the picture is, faster at 150 and
// gabber at 180, until the tape stops; dusk; and the beat once more, under the title. What happens
// on screen, the bites and bells, the script plays where it happens. Every render sounds the same.

/** A stretch of the beat: where it starts, in seconds of the film, and how long a beat lasts there. */
interface Section {
  readonly from: number
  readonly beat: number
}

/** The beat from where a shot's beats start. */
const section = (name: ShotName): Section => ({ from: beatsFrom(name), beat: beatOf(name) })

/** The sample `beat` beats into a section, and `share` of one more. */
const onBeat = ({ from, beat: length }: Section, beat: number, share = 0) => at(from + (beat + share) * length)

/** How many beats into a section a shot starts. */
const beatsTo = ({ from, beat }: Section, name: ShotName) => Math.round((startOf(name) - from) / beat)

/** Samples in a sixteenth of a section. */
const sixteenth = ({ beat }: Section) => (beat * rate) / 4

/** Kick, clap, hats and cowbell from beat `from` to `to` of a section, as `parts` says. */
const drums = (
  bus: Bus,
  send: Bus,
  section: Section,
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
  for (let beat = from; beat < to; beat++) {
    const start = onBeat(section, beat)
    if (parts.kick === "gabber") play(bus, start, 0.34, gabber, 0.75 * gain)
    else if (parts.kick === "soft") play(bus, start, 0.4, () => kick(0.5), 0.45 * gain)
    else if (parts.kick === "909") play(bus, start, 0.45, () => kick(1), 0.9 * gain)
    if (parts.clap === true && beat % 2 === 1) {
      play(bus, start, 0.35, () => clap(beat), 0.32 * gain)
      play(send, start, 0.35, () => clap(beat), 0.3 * gain)
    }
    if (parts.open === true) {
      const length = Math.min(0.3, section.beat * 0.5)
      play(bus, onBeat(section, beat, 0.5), length, () => hat(beat + 3, true), 0.18 * gain, 0.3)
    }
    if (parts.closed === true) {
      for (let part = 0; part < 4; part++) {
        const loud = (part === 2 ? 0.05 : 0.11) * gain
        play(bus, onBeat(section, beat, part / 4), 0.06, () => hat(beat * 4 + part, false), loud, -0.35)
      }
    }
    if (parts.cowbell === true && beat % 4 === 2) {
      play(bus, onBeat(section, beat, 0.75), 0.4, cowbell808, 0.16 * gain, 0.45)
    }
    if (parts.cowbell === true && beat % 4 === 0) {
      play(bus, onBeat(section, beat, 0.5), 0.4, cowbell808, 0.13 * gain, 0.45)
    }
  }
}

/** A roll of snares getting faster over `beats` beats from beat `from`, into what comes next. */
const roll = (bus: Bus, section: Section, from: number, beats: number, gain = 0.25) => {
  for (let beat = 0; beat < beats; beat++) {
    const hits = beat < beats / 2 ? 2 : beat < beats * 0.75 ? 4 : 8
    for (let hit = 0; hit < hits; hit++) {
      const share = (beat + hit / hits) / beats
      const start = onBeat(section, from + beat, hit / hits)
      play(bus, start, 0.15, () => snare(beat * 16 + hit), gain * (0.4 + 0.6 * share))
    }
  }
}

const Am = [45, 52, 55, 59, 60]
const F = [41, 48, 52, 57]
const C = [48, 52, 55, 59]
const G = [43, 50, 55, 59]

const compose = (): Bus => {
  const length = at(total) + rate
  const music = new Bus(length)
  const send = new Bus(length)

  // Act one: the pampa at dawn, until the trip. Spot's bite cuts it short: the script fades it.
  const dawn = { from: startOf("Pampas"), to: startOf("Efecto") }
  wind(music, at(dawn.from), at(dawn.to), 0.5, 3)
  for (const bus of [music, send]) {
    const gain = bus === music ? 0.045 : 0.03
    pad(bus, at(dawn.from + 0.7), at(dawn.to), [Am, F, C, G], at(4), { gain, cutoff: 800, attack: 3 })
  }
  // Lapwings, scolding from round the pampa.
  for (const [time, pan, seed] of [
    [startOf("Pampas") + 2.3, -0.6, 115],
    [startOf("Pampas") + 8.7, 0.55, 307],
    [startOf("Spot") + 7.9, -0.35, 631],
    [startOf("Cubo") + 1.3, 0.6, 815],
  ] as const) {
    play(music, at(time), 1, () => tero(seed), 0.16, pan)
    play(send, at(time), 1, () => tero(seed), 0.25, pan)
  }
  // The windmill, every five seconds.
  for (let time = dawn.from + 1.3; time < dawn.to - 1.4; time += 5) {
    play(music, at(time), 0.8, () => creak(Math.round(time * 100)), 0.05, -0.4)
  }

  // The texture takes effect: a drone, a heartbeat, and the 303 waking up, until the beat comes in.
  const E = startOf("Efecto")
  const trip = section("Efecto")
  play(
    music,
    at(E + 0.33),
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
  for (let time = E + 2; time < trip.from - 0.01; time += 1) play(music, at(time), 0.4, () => kick(0.4), 0.3)
  for (const time of [2.07, 3.33, 4.47, 5.27, 5.67]) {
    acid(music, {
      from: at(E + time),
      to: at(E + time + 0.27),
      step: sixteenth(trip),
      steps: pattern("A2!"),
      cutoff: () => 900,
      resonance: () => 0.85,
      gain: 0.35,
      echo: 0.6,
    })
  }
  riser(music, at(E + 4), at(trip.from), 0.15)

  // 120: the beat comes in.
  const bit = beatsTo(trip, "Bit")
  const herd = beatsTo(trip, "Manada")
  const mooed = beatsTo(trip, "Muuu")
  const first = beatsTo(trip, "Tele")
  const step0 = sixteenth(trip)
  drums(music, send, trip, 0, bit, { kick: "909", closed: true, gain: 0.85 })
  drums(music, send, trip, bit, herd, { kick: "909", clap: true, open: true, closed: true, cowbell: true })
  drums(music, send, trip, herd, mooed, { kick: "909", clap: true, open: true, closed: true })
  drums(music, send, trip, mooed, first, { kick: "909", open: true })
  acid(music, {
    from: onBeat(trip, 0),
    to: onBeat(trip, bit),
    step: step0,
    steps: patterns.a,
    cutoff: (sample) => 220 + 1400 * (sample / (onBeat(trip, bit) - onBeat(trip, 0))) ** 2,
    resonance: () => 0.78,
    gain: 0.42,
  })
  riser(music, onBeat(trip, bit - 8), onBeat(trip, bit), 0.3)
  roll(music, trip, bit - 4, 4)
  acid(music, {
    from: onBeat(trip, bit),
    to: onBeat(trip, herd),
    step: step0,
    steps: patterns.a,
    cutoff: (sample) => 700 + 1900 * (0.5 + 0.5 * Math.sin((sample / (step0 * 16)) * tau * 0.5)),
    resonance: () => 0.86,
    gain: 0.45,
    drive: 2.2,
  })
  acid(music, {
    from: onBeat(trip, herd),
    to: onBeat(trip, mooed),
    step: step0,
    steps: patterns.b,
    cutoff: (sample) => 900 + 2600 * (0.5 + 0.5 * Math.sin((sample / (step0 * 32)) * tau)),
    resonance: () => 0.88,
    gain: 0.45,
    drive: 2.4,
  })
  for (let beat = herd; beat < mooed; beat++) {
    const chord = beat % 8 < 4 ? [57, 60, 64, 67] : [53, 57, 60, 64]
    play(music, onBeat(trip, beat, 0.5), 0.3, () => stab(chord), 0.5, 0)
    play(send, onBeat(trip, beat, 0.5), 0.3, () => stab(chord), 0.5, 0)
  }
  // MUUU: a moo, and the 303 answers it.
  play(music, onBeat(trip, mooed), 1.4, () => moo(1.4, 1), 0.7)
  play(send, onBeat(trip, mooed), 1.4, () => moo(1.4, 1), 0.6)
  acid(music, {
    from: onBeat(trip, mooed + 2),
    to: onBeat(trip, first),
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
  roll(music, trip, first - 4, 4, 0.3)
  riser(music, onBeat(trip, first - 8), onBeat(trip, first), 0.3)
  crush(music, at(startOf("Bit")), at(startOf("Manada")), 5, 5)

  // 150: on television, and inside the spots.
  const tele = section("Tele")
  const fractal = beatsTo(tele, "Fractal")
  const second = beatsTo(tele, "Turbina")
  const step1 = sixteenth(tele)
  drums(music, send, tele, 0, second, { kick: "909", clap: true, open: true, closed: true })
  acid(music, {
    from: onBeat(tele, 0),
    to: onBeat(tele, fractal),
    step: step1,
    steps: patterns.a,
    transpose: 5,
    cutoff: (sample) => 900 + 1800 * (0.5 + 0.5 * Math.sin((sample / (step1 * 16)) * tau * 0.5)),
    resonance: () => 0.86,
    gain: 0.42,
    drive: 2.2,
  })
  acid(music, {
    from: onBeat(tele, fractal),
    to: onBeat(tele, second),
    step: step1,
    steps: patterns.c,
    cutoff: (sample) => 1200 + 2500 * (sample / (onBeat(tele, second) - onBeat(tele, fractal))),
    resonance: () => 0.84,
    gain: 0.36,
    drive: 2,
  })
  const arp = [69, 72, 76, 79, 81, 79, 76, 72]
  for (let beat = 8; beat < second; beat++) {
    for (let k = 0; k < 2; k++) {
      const note = (arp[(beat * 2 + k) % arp.length] ?? 69) + (beat >= fractal ? 12 : 0)
      play(music, onBeat(tele, beat, k / 2), 0.3, () => square(note, 12), 0.22, k === 0 ? -0.5 : 0.5)
      play(send, onBeat(tele, beat, k / 2), 0.3, () => square(note, 12), 0.25, 0)
    }
  }
  pad(music, onBeat(tele, fractal), onBeat(tele, second), [[69, 76, 81, 83, 88]], at(8), {
    gain: 0.03,
    cutoff: 3000,
    attack: 2,
  })
  riser(music, onBeat(tele, second - 8), onBeat(tele, second), 0.25)

  // 180: the turbine spins up, says its name on beat 10, and the tape stops on beat 36.
  const turbine = section("Turbina")
  const step2 = sixteenth(turbine)
  play(
    music,
    onBeat(turbine, 0),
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
  drums(music, send, turbine, 0, 6, { kick: "909", closed: true })
  acid(music, {
    from: onBeat(turbine, 0),
    to: onBeat(turbine, 10),
    step: step2,
    steps: patterns.a,
    cutoff: (sample) => 500 + 3000 * (sample / (onBeat(turbine, 10) - onBeat(turbine, 0))),
    resonance: () => 0.85,
    gain: 0.4,
    drive: 2.4,
  })
  roll(music, turbine, 6, 4, 0.35)
  riser(music, onBeat(turbine, 4), onBeat(turbine, 10), 0.35)
  drums(music, send, turbine, 10, 40, { kick: "gabber", clap: true, open: true, closed: true, gain: 0.95 })
  acid(music, {
    from: onBeat(turbine, 10),
    to: onBeat(turbine, 40),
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
    play(music, onBeat(turbine, beat), 0.42, () => hoover(note), 0.42, 0)
    play(send, onBeat(turbine, beat), 0.42, () => hoover(note), 0.3, 0)
  }
  tapeStop(music, onBeat(turbine, 36), onBeat(turbine, 40))
  for (const channel of [music.left, music.right, send.left, send.right]) {
    channel.fill(0, onBeat(turbine, 40), at(startOf("Bajon")))
  }

  // Act three: dusk, until the title. The fox's bite cuts it short: the script fades it.
  const dusk = { from: startOf("Bajon"), to: beatsFrom("Fin") }
  wind(music, at(dusk.from), at(dusk.to), 0.4, 8)
  crickets(music, at(dusk.from + 1), at(dusk.to), 0.02)
  pad(music, at(dusk.from + 0.7), at(dusk.to), [[45, 57, 64]], at(33), { gain: 0.04, cutoff: 500, attack: 4 })
  play(music, at(dusk.from + 3), 1, () => tero(91), 0.06, 0.7)
  play(send, at(dusk.from + 3), 1, () => tero(91), 0.12, 0.7)

  // The title: the beat comes back, once more.
  const title = section("Fin")
  const last = shot("Fin").beats ?? 0
  drums(music, send, title, 0, last, { kick: "909", clap: true, open: true, closed: true })
  acid(music, {
    from: onBeat(title, 0),
    to: onBeat(title, last),
    step: sixteenth(title),
    steps: patterns.a,
    cutoff: () => 1600,
    resonance: () => 0.88,
    gain: 0.45,
    drive: 2.4,
  })
  play(music, onBeat(title, last - 1), 1.2, () => stab([57, 60, 64, 69], 3000), 0.7)
  play(send, onBeat(title, last - 1), 1.2, () => stab([57, 60, 64, 69], 3000), 0.8)

  reverb(send, music, 0.6)

  // The cold open: a second and a half of the peak, before anything makes sense.
  const peak = at(startOf("Turbina") + avance)
  const open = at(lengthOf("Avance"))
  for (const channel of [music.left, music.right]) {
    for (let index = 0; index < open; index++) {
      channel[index] = (channel[peak + index] ?? 0) * Math.min(1, (open - index) / (rate * 0.01))
    }
  }
  return music
}

let made: Sound.Sound | undefined

/** The score, which ducks under the voices: made once, softly limited, and cut at the film's end. */
export const score = (): Sound.Sound => {
  if (made !== undefined) return made
  const music = compose()
  const scale = level([music])
  const limited = (channel: Float32Array) => channel.subarray(0, at(total)).map((sample) => limit(sample) * scale)
  made = Sound.fromSamples("turbina/score", {
    sampleRate: rate,
    channels: [limited(music.left), limited(music.right)],
    role: "music",
  })
  return made
}
