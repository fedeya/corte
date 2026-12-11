import { Easing, type Film, Mix, Sound, Tempo } from "corte-video"
import { Duration, Effect, type Scope, Stream } from "effect"
import {
  acid,
  at,
  Biquad,
  clap,
  cowbell808,
  creak,
  crickets,
  gabber,
  hat,
  hoover,
  kick,
  moo,
  noise,
  pad,
  pattern,
  patterns,
  play,
  rate,
  riser,
  sampled,
  snare,
  square,
  stab,
  type Step,
  tau,
  type Voice,
  wind,
} from "./synth.ts"
import { avance, beatsOf, drop, pampa, type ShotName } from "./timeline.ts"

// Turbina's score: the pampa at dawn, the hum of the trip coming on, then acid house, crushed to
// bits when the picture is, faster at 150 and gabber at 180, until the tape stops; dusk; and the
// beat once more, under the title. Nothing is laid out in seconds: each shot plays its section on
// the film's own beat lines while it runs (Turbina.ts starts it), so a beat here is a beat of the
// film at whatever tempo it's in, and a section moves with its shot. What happens on screen, the
// bites and bells, the script plays where it happens. Every render sounds the same.

/** The rave's bus, its level in the mix: dry, as drums and a 303 are. */
export const Rave = Mix.group("Rave", { role: "music", gain: 0.4 })

/** The same level in a little room: the claps, the stabs, the hoover, whatever rings. */
export const Room = Mix.group("Room", {
  role: "music",
  gain: 0.4,
  filters: [Mix.reverb({ tail: "1.2 seconds", wet: 0.25 })],
})

/** The pampa's bus: its wind, its crickets, its windmill, and the chord under them. A bite stops it. */
export const Pampa = Mix.group("Pampa", { role: "ambience", gain: 0.4 })

// ---------------------------------------------------------------------------------------------
// The instruments, as sounds. A voice keeps state, a filter's, so each is made once into samples;
// one that differs by a value, a note or a length, is made once for each.

/** One voice as a sound, `seconds` of it. */
const voiced = (name: string, seconds: number, make: () => Voice, role?: "ambience") =>
  sampled(name, seconds, (bus) => play(bus, 0, seconds, make), role)

const kick909 = voiced("kick", 0.45, () => kick(1))
const heart = voiced("heart", 0.4, () => kick(0.4))
const gabberKick = voiced("gabber", 0.34, gabber)
const cowbell = voiced("cowbell", 0.4, cowbell808)
const mooing = voiced("moo", 1.4, () => moo(1.4, 1))
const clapOf = (seed: number) => voiced(`clap ${seed % 4}`, 0.35, () => clap(seed % 4))
const hatOf = (seed: number) => voiced(`hat ${seed % 8}`, 0.06, () => hat(seed % 8, false))
/** An open hat, cut where the next one comes. */
const openHat = (seconds: number) => voiced(`open hat ${seconds.toFixed(3)}`, seconds, () => hat(3, true))
const stabOf = (notes: ReadonlyArray<number>, seconds = 0.3, brightness = 2400) =>
  voiced(`stab ${notes.join(" ")} ${brightness}`, seconds, () => stab(notes, brightness))
const hooverOf = (note: number) => voiced(`hoover ${note}`, 0.42, () => hoover(note))
const squareOf = (note: number) => voiced(`square ${note}`, 0.3, () => square(note, 12))

/** Noise swept up for `seconds`, into a drop. */
const riserOf = (seconds: number) =>
  sampled(`riser ${seconds.toFixed(3)}`, seconds, (bus) => riser(bus, 0, bus.length, 1))

/** A roll of snares getting faster over `beats` beats of `beat` seconds, into what comes next. */
const rollOf = (beats: number, beat: number) =>
  sampled(`roll ${beats} at ${beat.toFixed(4)}`, beats * beat + 0.15, (bus) => {
    for (let index = 0; index < beats; index++) {
      const hits = index < beats / 2 ? 2 : index < beats * 0.75 ? 4 : 8
      for (let hit = 0; hit < hits; hit++) {
        const share = (index + hit / hits) / beats
        play(bus, at(share * beats * beat), 0.15, () => snare(index * 16 + hit), 0.4 + 0.6 * share)
      }
    }
  })

/** A chord of detuned saws through a lowpass, swelling in over `attack` seconds and out over its last second and a half. */
const padOf = (notes: ReadonlyArray<number>, seconds: number, cutoff: number, attack: number) =>
  sampled(
    `pad ${notes.join(" ")} ${seconds.toFixed(3)} ${cutoff}`,
    seconds,
    (bus) => pad(bus, 0, bus.length, [notes], bus.length, { gain: 1, cutoff, attack }),
    "ambience",
  )

/** A line of the 303: its pattern, and how its filter moves over it. */
interface Line {
  readonly steps: ReadonlyArray<Step>
  readonly transpose?: number
  /** Its filter's cutoff in hertz, `beat` beats into the line. */
  readonly cutoff: (beat: number) => number
  readonly resonance: number
  readonly envelope?: number
  readonly decay?: number
  readonly drive?: number
  readonly echo?: number
  readonly gain: number
}

/** `beats` beats of a line from its beat `from`, a beat lasting `beat` seconds: a phrase of the 303. */
const phrase = (name: string, line: Line, from: number, beats: number, beat: number) =>
  sampled(`acid ${name} ${from}+${beats} at ${beat.toFixed(4)}`, (beats + 1.5) * beat + 0.05, (bus) =>
    acid(bus, {
      ...line,
      from: 0,
      to: at(beats * beat),
      step: (beat * rate) / 4,
      first: from * 4,
      lead: from === 0 ? 0 : 1,
      cutoff: (sample) => line.cutoff(from + sample / (beat * rate)),
      resonance: () => line.resonance,
      gain: 1,
    }),
  )

/** The filter of a line opening and closing, once every `beats` beats, between `low` and `high` hertz. */
const sweeping = (low: number, high: number, beats: number) => (beat: number) =>
  low + (high - low) * (0.5 + 0.5 * Math.sin((tau * beat) / beats))

const lines = {
  /** The beat comes in: the filter opens over the shot. */
  wakes: {
    steps: patterns.a,
    cutoff: (beat) => 220 + 1400 * (beat / beatsOf("Efecto")) ** 2,
    resonance: 0.78,
    gain: 0.42,
  },
  bit: { steps: patterns.a, cutoff: sweeping(700, 2600, 8), resonance: 0.86, gain: 0.45, drive: 2.2 },
  herd: { steps: patterns.b, cutoff: sweeping(900, 3500, 8), resonance: 0.88, gain: 0.45, drive: 2.4 },
  /** The moo's answer: long slides that open and close like a mouth, twice a bar. */
  moo: {
    steps: patterns.moo,
    cutoff: (beat) => 300 + 2200 * Math.abs(Math.sin((Math.PI * beat) / 2)),
    resonance: 0.93,
    envelope: 1.5,
    decay: 0.4,
    gain: 0.5,
    drive: 2.6,
    echo: 0.4,
  },
  tele: { steps: patterns.a, transpose: 5, cutoff: sweeping(900, 2700, 8), resonance: 0.86, gain: 0.42, drive: 2.2 },
  fractal: {
    steps: patterns.c,
    cutoff: (beat) => 1200 + 2500 * (beat / beatsOf("Fractal")),
    resonance: 0.84,
    gain: 0.36,
    drive: 2,
  },
  build: { steps: patterns.a, cutoff: (beat) => 500 + 3000 * (beat / drop), resonance: 0.85, gain: 0.4, drive: 2.4 },
  peak: { steps: patterns.b, transpose: 12, cutoff: sweeping(1500, 5000, 4), resonance: 0.94, gain: 0.38, drive: 3.2 },
  title: { steps: patterns.a, cutoff: () => 1600, resonance: 0.88, gain: 0.45, drive: 2.4 },
} as const satisfies Readonly<Record<string, Line>>

// ---------------------------------------------------------------------------------------------
// The parts. A part says what it plays on one beat: a section calls each of its parts on every
// beat line of its shot.

/**
 * What a part plays on a beat: `beat` beats into its stretch, with `left` beats of it to go, this
 * one counted.
 */
type Part = (
  beat: number,
  left: number,
) => Effect.Effect<unknown, Film.InvalidValueError, Film.Timeline | Tempo.Tempo | Scope.Scope>

/** A part from beat `from` to beat `to` of the stretch it's in, counting its own beats. */
const between =
  (from: number, to: number, part: Part): Part =>
  (beat, left) =>
    beat >= from && beat < to ? part(beat - from, Math.min(left, to - beat)) : Effect.void

/** Something on the first beat of a stretch. */
const first =
  (plays: ReturnType<Part>): Part =>
  (beat) =>
    beat === 0 ? plays : Effect.void

/** Kick, clap, hats and cowbell on each beat, as `kit` says. */
const drums =
  (kit: {
    readonly kick?: "909" | "gabber"
    readonly clap?: boolean
    readonly open?: boolean
    readonly closed?: boolean
    readonly cowbell?: boolean
    readonly gain?: number
  }): Part =>
  (beat) =>
    Effect.gen(function* () {
      const gain = kit.gain ?? 1
      if (kit.kick === "gabber") yield* Sound.play(gabberKick, { through: Rave, gain: 0.75 * gain })
      if (kit.kick === "909") yield* Sound.play(kick909, { through: Rave, gain: 0.9 * gain })
      if (kit.clap === true && beat % 2 === 1) {
        yield* Sound.play(clapOf(beat >> 1), { through: Room, gain: 0.32 * gain })
      }
      if (kit.open === true) {
        const half = yield* Tempo.beats(0.5)
        yield* Sound.play(openHat(Math.min(0.3, Duration.toSeconds(half))), {
          offset: half,
          through: Rave,
          gain: 0.18 * gain,
          pan: 0.3,
        })
      }
      if (kit.closed === true) {
        for (let part = 0; part < 4; part++) {
          yield* Sound.play(hatOf(beat * 4 + part), {
            offset: yield* Tempo.beats(part / 4),
            through: Rave,
            gain: (part === 2 ? 0.05 : 0.11) * gain,
            pan: -0.35,
          })
        }
      }
      if (kit.cowbell === true && beat % 2 === 0) {
        yield* Sound.play(cowbell, {
          offset: yield* Tempo.beats(beat % 4 === 2 ? 0.75 : 0.5),
          through: Rave,
          gain: (beat % 4 === 2 ? 0.16 : 0.13) * gain,
          pan: 0.45,
        })
      }
    })

/** A line of the 303, a bar at a time, or what's left of its stretch. */
const acidLine =
  (name: keyof typeof lines): Part =>
  (beat, left) =>
    beat % 4 !== 0
      ? Effect.void
      : Effect.gen(function* () {
          const line: Line = lines[name]
          const length = Duration.toSeconds(yield* Tempo.beats(1))
          yield* Sound.play(phrase(name, line, beat, Math.min(4, left), length), { through: Rave, gain: line.gain })
        })

/** Noise swept up over the last `beats` beats of a stretch, into what comes next. */
const rises =
  (beats: number, gain: number): Part =>
  (_, left) =>
    left !== beats
      ? Effect.void
      : Effect.flatMap(Tempo.beats(beats), (length) =>
          Sound.play(riserOf(Duration.toSeconds(length)), { through: Rave, gain }),
        )

/** A roll of snares over the last `beats` beats of a stretch. */
const rolls =
  (beats: number, gain: number): Part =>
  (_, left) =>
    left !== beats
      ? Effect.void
      : Effect.flatMap(Tempo.beats(1), (beat) =>
          Sound.play(rollOf(beats, Duration.toSeconds(beat)), { through: Rave, gain }),
        )

/** House stabs between the beats, the chord changing every bar. */
const stabs: Part = (beat) =>
  Effect.flatMap(Tempo.beats(0.5), (offset) =>
    Sound.play(stabOf(beat % 8 < 4 ? [57, 60, 64, 67] : [53, 57, 60, 64]), { offset, through: Room, gain: 0.5 }),
  )

const arp = [69, 72, 76, 79, 81, 79, 76, 72]

/** Two notes of an arpeggio a beat, one from each side, `up` semitones up. */
const arpeggio =
  (up: number): Part =>
  (beat) =>
    Effect.gen(function* () {
      for (let half = 0; half < 2; half++) {
        yield* Sound.play(squareOf((arp[(beat * 2 + half) % arp.length] ?? 69) + up), {
          offset: yield* Tempo.beats(half / 2),
          through: Room,
          gain: 0.22,
          pan: half === 0 ? -0.5 : 0.5,
        })
      }
    })

/** One bright chord held under a stretch. */
const shimmers: Part = (beat, left) =>
  beat !== 0
    ? Effect.void
    : Effect.flatMap(Tempo.beats(left), (length) =>
        Sound.play(padOf([69, 76, 81, 83, 88], Duration.toSeconds(length), 3000, 2), { through: Rave, gain: 0.03 }),
      )

const hoovers = [57, 57, 60, 55]

/** The hoover every other beat, its note changing every bar. */
const hoovering: Part = (beat) =>
  beat % 2 !== 0
    ? Effect.void
    : Sound.play(hooverOf(hoovers[Math.floor(beat / 4) % hoovers.length] ?? 57), { through: Room, gain: 0.42 })

/**
 * The tape stops: the music slides down an octave and out over what's left of the stretch, and
 * stays out until the shot ends.
 */
const tapeStops: Part = (beat, left) =>
  beat !== 0
    ? Effect.void
    : Effect.gen(function* () {
        const over = yield* Tempo.beats(left)
        yield* Mix.insertScoped(
          "music",
          Mix.pitch([
            ["start", 0],
            [over, -12, Easing.easeIn],
          ]),
        )
        yield* Mix.fadeScoped("music", { to: 0, over, easing: Easing.easeIn })
      })

/** The windmill spinning up: a tone and a hiss, rising for three seconds and a half. */
const spinUp = voiced("spin up", 3.4, () => {
  let phase = 0
  const n = noise(4)
  const high = new Biquad("highpass", 900, 0.7)
  return (t) => {
    const s = t / 3.4
    phase += (180 + 2600 * s * s) / rate
    return (Math.sin(tau * phase) * 0.25 + high.run(n()) * 0.3 * s) * s
  }
})

/** The turbine's shot: the windmill spins up, says its name on the drop, and the tape stops four beats before white. */
const turbine: ReadonlyArray<Part> = [
  first(Sound.play(spinUp, { through: Rave, gain: 0.6 })),
  between(0, 6, drums({ kick: "909", closed: true })),
  between(0, drop, acidLine("build")),
  between(0, drop, rolls(4, 0.35)),
  between(0, drop, rises(6, 0.35)),
  between(drop, 40, drums({ kick: "gabber", clap: true, open: true, closed: true, gain: 0.95 })),
  between(drop, 40, acidLine("peak")),
  between(drop, 40, hoovering),
  between(36, 40, tapeStops),
]

/** What plays in each shot that keeps a beat, and the beat of its parts it starts on: the shape of the music. */
const arrangement: Readonly<
  Record<ShotName, { readonly parts: ReadonlyArray<Part>; readonly from?: number; readonly of?: ShotName }>
> = {
  // A bar of the peak, from the middle of the turbine's shot.
  Avance: { parts: turbine, from: avance, of: "Turbina" },
  // 120: the beat comes in, under noise that rose into it.
  Efecto: {
    parts: [
      first(Sound.play(riserOf(2), { sync: "end", through: Rave, gain: 0.15 })),
      drums({ kick: "909", closed: true, gain: 0.85 }),
      acidLine("wakes"),
      rises(8, 0.3),
      rolls(4, 0.25),
    ],
  },
  // One bit: everything crushed, as the picture is. On the buses, where the music is at its full
  // level: under their gain the same bits would be several times as coarse.
  Bit: {
    parts: [
      first(
        Effect.forEach([Rave, Room], (bus) => Mix.insertScoped(bus, Mix.crush({ bits: 6, sampleRate: 9600 })), {
          discard: true,
        }),
      ),
      drums({ kick: "909", clap: true, open: true, closed: true, cowbell: true }),
      acidLine("bit"),
    ],
  },
  Manada: { parts: [drums({ kick: "909", clap: true, open: true, closed: true }), acidLine("herd"), stabs] },
  // MUUU: a moo, and the 303 answers it.
  Muuu: {
    parts: [
      first(Sound.play(mooing, { through: Room, gain: 0.7 })),
      drums({ kick: "909", open: true }),
      between(2, beatsOf("Muuu"), acidLine("moo")),
      rises(8, 0.3),
      rolls(4, 0.3),
    ],
  },
  // 150: on television, and inside the spots.
  Tele: {
    parts: [
      drums({ kick: "909", clap: true, open: true, closed: true }),
      acidLine("tele"),
      between(8, beatsOf("Tele"), arpeggio(0)),
    ],
  },
  Fractal: {
    parts: [
      drums({ kick: "909", clap: true, open: true, closed: true }),
      acidLine("fractal"),
      arpeggio(12),
      shimmers,
      rises(8, 0.25),
    ],
  },
  // 180.
  Turbina: { parts: turbine },
  // The title: the beat comes back, once more, and a chord on its last beat.
  Fin: {
    parts: [
      drums({ kick: "909", clap: true, open: true, closed: true }),
      acidLine("title"),
      between(5, 6, first(Sound.play(stabOf([57, 60, 64, 69], 1.2, 3000), { through: Room, gain: 0.7 }))),
    ],
  },
}

/**
 * A shot's section of the score, from its first beat on, on the film's beat lines at whatever
 * tempo it's in. Turbina.ts forks it in the shot, and it stops when the shot ends, its last notes
 * ringing on.
 */
export const section = (name: ShotName) => {
  const { parts, from = 0, of = name } = arrangement[name]
  const beats = beatsOf(of)
  return Tempo.lines("beat", { orNow: true }).pipe(
    Stream.take(Math.ceil(beats - from)),
    Stream.zipWithIndex,
    Stream.runForEach(([, index]) =>
      Effect.forEach(parts, (part) => part(from + index, beats - from - index), { discard: true }),
    ),
  )
}

// ---------------------------------------------------------------------------------------------
// The texture coming on, before the beat.

/** A low tone rising, six seconds of it. */
const drone = voiced("drone", 6, () => {
  let phase = 0
  return (t) => {
    phase += (55 + 2 * t) / rate
    return Math.sin(tau * phase) * Math.min(1, t / 3) * 0.35
  }
})

/** One note of the 303, and its echo. */
const blip = sampled("blip", 1.1, (bus) =>
  acid(bus, {
    from: 0,
    to: at(0.27),
    step: rate / 8,
    steps: pattern("A2!"),
    cutoff: () => 900,
    resonance: () => 0.85,
    gain: 1,
    echo: 0.6,
  }),
)

/**
 * The texture takes effect: a drone, a heartbeat on every beat from the third, at the pampa's
 * tempo, and the 303 waking up, a note at a time and sooner each time. It goes on until it's
 * interrupted, where the beat comes in, and its drone stops there.
 */
export const onset = Effect.scoped(
  Effect.gen(function* () {
    yield* Tempo.set({ bpm: pampa })
    yield* Effect.acquireRelease(
      Sound.play(drone, { offset: "0.3 seconds", through: Rave, fadeOut: "50 millis" }),
      (playing) => playing.stop,
    )
    yield* Effect.forkScoped(
      Effect.forEach(
        [2, 1.25, 1.25, 0.75, 0.5],
        (beats) =>
          Effect.gen(function* () {
            yield* Effect.sleep(yield* Tempo.beats(beats))
            yield* Sound.play(blip, { through: Rave, gain: 0.35 })
          }),
        { discard: true },
      ),
    )
    yield* Tempo.lines("beat").pipe(
      Stream.drop(1),
      Stream.runForEach(() => Sound.play(heart, { through: Rave, gain: 0.3 })),
    )
  }),
)

// ---------------------------------------------------------------------------------------------
// The pampa, under the documentary.

const Am = [45, 52, 55, 59, 60]
const F = [41, 48, 52, 57]
const C = [48, 52, 55, 59]
const G = [43, 50, 55, 59]

const windOf = (seed: number) => sampled(`wind ${seed}`, 45, (bus) => wind(bus, 0, bus.length, 1, seed), "ambience")
const chirping = sampled("crickets", 45, (bus) => crickets(bus, 0, bus.length, 1), "ambience")
const creaking = voiced("creak", 0.8, () => creak(130), "ambience")

const beds = {
  /** Dawn: the wind, four chords, and the windmill coming round. */
  Dawn: { wind: 3, windGain: 0.5, chords: [Am, F, C, G], gain: 0.05, cutoff: 800, crickets: false, windmill: true },
  /** Dusk: less wind, one chord, and crickets. */
  Dusk: { wind: 8, windGain: 0.4, chords: [[45, 57, 64]], gain: 0.04, cutoff: 500, crickets: true, windmill: false },
} as const

/** A sound of the bed's: it plays to its end, or to where the bed's Scope closes, and not past it. */
const laid = (sound: Sound.Sound, options: { readonly gain: number; readonly pan?: number }) =>
  Effect.acquireRelease(Sound.play(sound, { through: Pampa, ...options }), (playing) => playing.stop)

/**
 * The pampa's bed, at its own slow tempo: wind, a chord a bar, each swelling into the next, the
 * windmill's squeak every five seconds at dawn and crickets at dusk. Fork it in the Scope of the
 * shots it lies under: it plays until that Scope closes and nothing of it rings past there, so
 * what comes next starts from silence. Fade `Pampa` out before, a bite does, or it's cut short.
 */
export const bed = (name: keyof typeof beds) =>
  Effect.gen(function* () {
    const plan = beds[name]
    yield* Tempo.set({ bpm: pampa })
    yield* Sound.loop(windOf(plan.wind), { through: Pampa, gain: plan.windGain })
    if (plan.crickets) {
      yield* Effect.forkScoped(
        Effect.andThen(Effect.sleep("1 second"), Sound.loop(chirping, { through: Pampa, gain: 0.02 })),
      )
    }
    if (plan.windmill) {
      yield* Effect.forkScoped(
        Effect.andThen(
          Effect.sleep("1.3 seconds"),
          Effect.forever(Effect.andThen(laid(creaking, { gain: 0.05, pan: -0.4 }), Effect.sleep("5 seconds"))),
        ),
      )
    }
    const bar = Duration.toSeconds(yield* Tempo.bars(1))
    yield* Tempo.lines("bar", { orNow: true }).pipe(
      Stream.zipWithIndex,
      Stream.runForEach(([, index]) =>
        laid(padOf(plan.chords[index % plan.chords.length] ?? Am, bar + 1.5, plan.cutoff, 1.5), { gain: plan.gain }),
      ),
    )
  })
