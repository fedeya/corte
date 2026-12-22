import type * as Effect from "effect/Effect"
import * as Mix from "@corte/core/Mix"

// A catalog of what a sound or a line goes through, as `Foley` is of sound effects: a voice on the
// phone, in a hall, out of a monster. Each is a chain of `Mix` filters, a function of its options,
// for a sound's or a line's `filters`, so any of them can be copied out and changed, and two can be
// put in a row: `[...Futz.telephone(), ...Futz.hall()]`. "Futzing" is what a sound editor calls
// making a clean recording sound like it came through something.

/**
 * How broken a speaker is, `grit` from 0, clean, to 1, broken up: the amount of its `Mix.drive`,
 * checked as that is, with the film.
 *
 * @category models
 */
export interface Speaker {
  readonly grit?: number | undefined
}

/**
 * A space a sound rings in: how long its sound takes to die away, `tail`, and how much of what's
 * heard is the space, `wet` from 0 to 1, as `Mix.reverb` takes them.
 *
 * @category models
 */
export interface Acoustics {
  /** How long its space rings, in words, as `"2 seconds"`. */
  readonly tail?: Parameters<typeof Mix.reverb>[0]["tail"] | undefined
  readonly wet?: number | undefined
}

/**
 * A voice on the phone: thin, narrow and close.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Speech } from "corte-video"
 * import { Futz } from "corte-video/kit"
 *
 * class Caller extends Speech.Voice<Caller>()("film/Caller") {}
 *
 * export const call = Effect.asVoid(Caller.say("It's me. Open the door.", { filters: Futz.telephone() }))
 * ```
 *
 * @category devices
 */
export const telephone = ({ grit = 0 }: Speaker = {}): ReadonlyArray<Mix.Filter> => [
  Mix.highpass(400),
  Mix.lowpass(3200),
  Mix.compress(0.5),
  // A clean line has no drive at all; any other grit goes in, to be checked with the film.
  ...(grit === 0 ? [] : [Mix.drive(grit)]),
]

/**
 * A voice on the radio: a broadcast band, pressed even, a little warm.
 *
 * @category devices
 */
export const radio = ({ grit = 0.2 }: Speaker = {}): ReadonlyArray<Mix.Filter> => [
  Mix.highpass(250),
  Mix.lowpass(5000),
  Mix.compress(0.6),
  Mix.drive(grit),
]

/**
 * A voice through a megaphone: thin, loud, honking and a little broken.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Speech } from "corte-video"
 * import { Futz } from "corte-video/kit"
 *
 * class Arcade extends Speech.Voice<Arcade>()("film/Arcade") {}
 *
 * export const ready = Effect.asVoid(Arcade.say("Player one. Ready!", { filters: Futz.megaphone() }))
 * ```
 *
 * @also bullhorn, loudhailer
 * @category devices
 */
export const megaphone = ({ grit = 0.6 }: Speaker = {}): ReadonlyArray<Mix.Filter> => [
  Mix.highpass(550),
  Mix.lowpass(3400),
  Mix.eq({ frequency: 1500, gain: 6 }),
  Mix.drive(grit),
]

/**
 * A voice over a walkie-talkie: narrower than a phone, and grainy.
 *
 * @also two-way radio, comms
 * @category devices
 */
export const walkieTalkie = ({ grit = 0.5 }: Speaker = {}): ReadonlyArray<Mix.Filter> => [
  Mix.highpass(500),
  Mix.lowpass(2800),
  Mix.crush({ bits: 8, sampleRate: 8000 }),
  Mix.compress(0.7),
  Mix.drive(grit),
]

/**
 * A voice over a stadium's speakers: pressed even, and ringing round the stands.
 *
 * @also pa system, public address
 * @category devices
 */
export const stadium = ({ tail = "2.5 seconds", wet = 0.4 }: Acoustics = {}): ReadonlyArray<Mix.Filter> => [
  Mix.highpass(200),
  Mix.compress(0.7),
  Mix.reverb({ tail, wet }),
  Mix.echo({ delay: "350 millis", decay: 0.25 }),
]

/**
 * A small room: a voice that isn't in a studio.
 *
 * @category spaces
 */
export const room = ({ tail = "0.6 seconds", wet = 0.3 }: Acoustics = {}): ReadonlyArray<Mix.Filter> => [
  Mix.reverb({ tail, wet }),
]

/**
 * A big empty hall.
 *
 * @also auditorium
 * @category spaces
 */
export const hall = ({ tail = "2.5 seconds", wet = 0.45 }: Acoustics = {}): ReadonlyArray<Mix.Filter> => [
  Mix.reverb({ tail, wet }),
]

/**
 * A cathedral: stone, and a long, long tail.
 *
 * @category spaces
 */
export const cathedral = ({ tail = "6 seconds", wet = 0.55 }: Acoustics = {}): ReadonlyArray<Mix.Filter> => [
  Mix.lowpass(9000),
  Mix.reverb({ tail, wet }),
]

/**
 * A cave: a dark space, with its far wall answering back.
 *
 * @category spaces
 */
export const cave = ({ tail = "3 seconds", wet = 0.5 }: Acoustics = {}): ReadonlyArray<Mix.Filter> => [
  Mix.lowpass(6000),
  Mix.reverb({ tail, wet }),
  Mix.echo({ delay: "240 millis", decay: 0.35 }),
]

/**
 * Behind a wall or a door: only the low end gets through.
 *
 * @also muffled
 * @category spaces
 */
export const nextRoom = (): ReadonlyArray<Mix.Filter> => [
  Mix.lowpass(450),
  Mix.reverb({ tail: "0.4 seconds", wet: 0.2 }),
]

/**
 * Under water: dull, wavering and close.
 *
 * @category spaces
 */
export const underwater = (): ReadonlyArray<Mix.Filter> => [
  Mix.lowpass(500),
  Mix.tremolo({ frequency: 3, depth: 0.25 }),
  Mix.reverb({ tail: "0.5 seconds", wet: 0.35 }),
]

/**
 * A monster: moved by `semitones`, -7 by default, a fifth down, with a heavy chest and a growl.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Speech } from "corte-video"
 * import { Futz } from "corte-video/kit"
 *
 * class Troll extends Speech.Voice<Troll>()("film/Troll") {}
 *
 * export const growl = Effect.asVoid(Troll.say("Who goes there?", { filters: Futz.monster({ semitones: -9 }) }))
 * ```
 *
 * @also demon voice, deep voice
 * @category characters
 */
export const monster = ({
  semitones = -7,
}: { readonly semitones?: number | undefined } = {}): ReadonlyArray<Mix.Filter> => [
  Mix.pitch(semitones),
  Mix.eq({ frequency: 150, gain: 6 }),
  Mix.drive(0.3),
]

/**
 * A chipmunk: moved by `semitones`, 9 by default, a sixth up.
 *
 * @also helium voice, squeaky voice
 * @category characters
 */
export const chipmunk = ({
  semitones = 9,
}: { readonly semitones?: number | undefined } = {}): ReadonlyArray<Mix.Filter> => [
  Mix.pitch(semitones),
  Mix.highpass(150),
]

/**
 * A robot: few `bits`, 6 by default, buzzing.
 *
 * @category characters
 */
export const robot = ({ bits = 6 }: { readonly bits?: number | undefined } = {}): ReadonlyArray<Mix.Filter> => [
  Mix.crush({ bits, sampleRate: 12_000 }),
  Mix.tremolo({ frequency: 20, depth: 0.6 }),
  Mix.compress(0.5),
]

/**
 * A ghost: a little low, wavering, and far away.
 *
 * @category characters
 */
export const ghost = ({ tail = "3 seconds", wet = 0.6 }: Acoustics = {}): ReadonlyArray<Mix.Filter> => [
  Mix.pitch(-2),
  Mix.tremolo({ frequency: 5, depth: 0.4 }),
  Mix.reverb({ tail, wet }),
]

/**
 * Lower music and ambience under dialogue while the wrapped timeline runs. Tune the two
 * compressors together, or use `Mix.insert` directly for a different pairing.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Video } from "corte-video"
 * import { Futz } from "corte-video/kit"
 *
 * const Title = Video.view({ name: "Title", view: (h) => h.group() })
 * export const scene = Film.shot(Title, Effect.sleep("4 seconds")).pipe(
 *   Futz.underDialogue({ release: "400 millis" }),
 * )
 * ```
 *
 * @also duck music
 * @category mixing
 */
export const underDialogue = (options: Omit<Mix.Sidechain, "_tag" | "sidechain"> = {}) => {
  const compressor = Mix.compress({ ...options, sidechain: "dialogue" })
  return <A, E, R>(scene: Effect.Effect<A, E, R>) =>
    scene.pipe(Mix.insert("music", compressor), Mix.insert("ambience", compressor))
}
