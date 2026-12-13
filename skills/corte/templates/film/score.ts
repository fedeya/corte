import { Easing, Mix, Sound, Tempo } from "corte-video"
import { Duration, Effect, Schema, Stream } from "effect"
import type { ShotName } from "./timeline.ts"

// The score, built the way references/score.md says: a motif first, instruments as kinds of sound,
// and an arrangement that says what plays in each shot and how the motif is set there. Each shot
// plays its section on the film's own beat lines while it runs (Film.ts starts it), so a bar here
// is a bar of the film at whatever tempo it's in, and nothing is counted in seconds. Every part
// goes through one group, the score's bus. Its sound is a scaffold: choose the motif, the
// instruments and their world for the film, and change one thing at each section, as the
// arrangement below does.

const tau = 2 * Math.PI
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)
/** The rate corte synthesizes a sound at: what a sharp edge is smoothed over. */
const rate = 48_000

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
type Part = "kick" | "bass" | "hat" | "pad"

/** What plays in each shot, its root, and how it sets the motif: the shape of the music. */
const arrangement: Readonly<
  Record<ShotName, { readonly root: number; readonly motif: Setting; readonly parts: ReadonlyArray<Part> }>
> = {
  Hook: { root: 57, motif: "plain", parts: ["pad"] },
  Turn: { root: 57, motif: "plain", parts: ["kick", "bass", "hat", "pad"] },
  Button: { root: 53, motif: "inverted", parts: ["bass", "pad"] },
  Landing: { root: 60, motif: "high", parts: ["pad"] },
}

/**
 * The score's bus, its level in the mix: every part goes through it and out as music in one small room.
 * The timeline uses Futz.underDialogue() to lower it under the voices.
 */
export const Score = Mix.group("Score", {
  role: "music",
  gain: 0.15,
  filters: [Mix.reverb({ tail: "1.2 seconds", wet: 0.15 })],
})

// The instruments. Each is a sound at each age, the same however often it's drawn: a phase is
// worked out from the age, never carried from one sample to the next. A filter that moves over
// the note is the mix's, given where the note is played.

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

/** A saw at `frequency`, `age` seconds in, starting `offset` of a cycle along. */
const saw = (frequency: number, age: number, offset = 0) => {
  const phase = (frequency * age + offset) % 1
  return 2 * phase - 1 - blep(phase, frequency / rate)
}

const kick = Sound.synth("film/kick", {
  length: "0.6 seconds",
  role: "music",
  render: (age) => Math.sin(tau * (50 * age + 4.5 * (1 - Math.exp(-age / 0.02)))) * Math.exp(-age / 0.18),
})

/** A closed hat: noise, 40 ms long. Its lows are taken out where it's played. */
const hat = Sound.synth("film/hat", {
  length: "80 millis",
  role: "music",
  render: (age, noise) => noise() * Math.exp(-age / 0.012),
})

/** A saw bass, held `held` seconds. Its filter closes after the attack where it's played. */
const bass = Sound.make("film/bass", { args: { note: Schema.Finite, held: Schema.Finite } }, ({ note, held }) => ({
  length: Duration.seconds(held + 0.15),
  role: "music",
  render: (age) => saw(hz(note), age) * (age < held ? 1 : Math.exp(-(age - held) / 0.03)) * Math.min(1, age * 400),
}))

/** FM, a bell (Chowning's ratio of 1:1.4), for the motif. */
const bell = Sound.make("film/bell", { args: { note: Schema.Finite } }, ({ note }) => ({
  length: "2.5 seconds",
  role: "music",
  render: (age) => {
    const carrier = hz(note)
    const decay = Math.exp(-age / 0.9)
    return (
      Math.sin(tau * carrier * age + 4 * decay * Math.sin(tau * carrier * 1.4 * age)) * decay * Math.min(1, age * 2000)
    )
  },
}))

/** Two saws a few cents apart for each note, swelling in and out over `held` seconds: a pad. */
const pad = Sound.make(
  "film/pad",
  { args: { notes: Schema.Array(Schema.Finite), held: Schema.Finite } },
  ({ notes, held }) => ({
    length: Duration.seconds(held + 1.5),
    role: "music",
    render: (age) => {
      let sum = 0
      notes.forEach((note, index) => {
        // Starting phases spread apart, the same on every render.
        sum += saw(hz(note) * 0.997, age, (index * 0.31) % 1) + saw(hz(note) * 1.003, age, (index * 0.31 + 0.5) % 1)
      })
      const swell = Math.min(1, age / 0.4) * (age < held ? 1 : Math.exp(-(age - held) / 0.5))
      return (sum / (notes.length * 2)) * swell
    },
  }),
)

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

/**
 * A shot's section of the score, from its first beat on, on the film's beat lines at whatever
 * tempo it's in. Film.ts forks it in the shot, and it stops when the shot ends, its last notes
 * ringing on.
 */
export const section = (name: ShotName) => {
  const plan = arrangement[name]
  const has = (part: Part) => plan.parts.includes(part)
  // Each bar: the pad held through it, and the motif in the first bar of every two, so it breathes,
  // each note echoed a dotted eighth later at the tempo it's played in.
  const bars = Tempo.lines("bar", { orNow: true }).pipe(
    Stream.zipWithIndex,
    Stream.runForEach(([, index]) =>
      Effect.gen(function* () {
        if (has("pad")) {
          const held = Duration.toSeconds(yield* Tempo.bars(1))
          yield* Sound.play(pad({ notes: [plan.root - 12, plan.root - 5, plan.root], held }), {
            through: Score,
            gain: 0.22,
            filters: [Mix.lowpass(900)],
          })
        }
        if (index % 2 !== 0) return
        const echo = Mix.echo({ delay: yield* Tempo.beats(0.75), decay: 0.4, spread: 0.3 })
        for (const { note, beat } of notesOf(plan.motif, plan.root)) {
          yield* Sound.play(bell({ note }), {
            offset: yield* Tempo.beats(beat),
            through: Score,
            gain: 0.16,
            pan: -0.2,
            filters: [echo],
          })
        }
      }),
    ),
  )
  // Each beat: the kick on it, the bass and the hat between it and the next.
  const beats = Tempo.lines("beat", { orNow: true }).pipe(
    Stream.runForEach(() =>
      Effect.gen(function* () {
        const between = yield* Tempo.beats(0.5)
        if (has("kick")) yield* Sound.play(kick, { through: Score, gain: 0.9 })
        if (has("bass")) {
          const held = Duration.toSeconds(yield* Tempo.beats(0.35))
          yield* Sound.play(bass({ note: plan.root - 24, held }), {
            offset: between,
            through: Score,
            gain: 0.35,
            filters: [
              Mix.lowpass([
                ["start", 1600],
                ["80 millis", 180, Easing.easeOut],
              ]),
            ],
          })
        }
        if (has("hat")) {
          yield* Sound.play(hat, {
            offset: between,
            through: Score,
            gain: 0.12,
            pan: 0.3,
            filters: [Mix.highpass(6000)],
          })
        }
      }),
    ),
  )
  return Effect.asVoid(Effect.all([bars, beats], { concurrency: "unbounded" }))
}
