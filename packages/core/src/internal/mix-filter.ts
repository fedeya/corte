import * as Duration from "effect/Duration"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Meter from "./loudness.ts"
import {
  inRange,
  type Level,
  levelSchema,
  type PointTimes,
  type Range,
  type Resolved,
  resolve,
  type Scale,
  scaled,
  type Time,
  timeOf,
} from "./level.ts"

// What a sound or a line goes through before it's mixed, as a channel strip's inserts: each filter
// as a film writes it, its knobs numbers or envelopes whose points may name the sound's own; as the
// timing keeps it, every point a Duration from where the placement starts; and what each knob may
// be, and how it moves between its points.

/**
 * A knob of a filter: the values a film may give it, how it moves between an envelope's points, and
 * whether it counts times a second, as an LFO's frequency does, so a nest played faster raises it.
 */
export interface Knob {
  readonly range: Range
  readonly scale: Scale
  readonly perSecond?: boolean
}

const knob = (minimum: number, maximum: number, says: string, scale: Scale, whole = false): Knob => ({
  range: { minimum, maximum, says, ...(whole ? { whole } : {}) },
  scale,
})

// A nest plays from a tenth of its speed to ten times it: what counts time in it, a length or times a
// second, the timing keeps that much further either way, in the film's time.
const nestRates = { slowest: 0.1, fastest: 10 }

/** The values the timing keeps of a knob: a film's, or further for one a nest's rate moves. */
export const keptRange = (knob: Knob): Range =>
  knob.perSecond === true
    ? {
        ...knob.range,
        minimum: knob.range.minimum * nestRates.slowest,
        maximum: knob.range.maximum * nestRates.fastest,
      }
    : knob.range

// What each kind of filter takes, as an error says it.
const says = {
  Highpass: "a highpass's frequency is from 20 to 20,000 Hz",
  Lowpass: "a lowpass's frequency is from 20 to 20,000 Hz",
  Eq: "an eq's frequency is from 20 to 20,000 Hz, its gain from -24 to 24 dB and its width from 0.1 to 4 octaves",
  LowShelf: "a low shelf's frequency is from 20 to 20,000 Hz and its gain from -24 to 24 dB",
  HighShelf: "a high shelf's frequency is from 20 to 20,000 Hz and its gain from -24 to 24 dB",
  Drive: "a drive's amount is from 0 to 1, as a Futz device's grit is",
  Crush: "a crush keeps 1 to 16 bits, a whole number, at 1,000 to 48,000 samples a second",
  Compress: "a compression's amount is from 0 to 1",
  Gate: "a gate's threshold is from -80 to 0 dB and its release from 5 milliseconds to 2 seconds",
  Limit: "a limit's ceiling is from -24 to 0 dB",
  Loudness: `a loudness is from ${Meter.range.minimum} to ${Meter.range.maximum} LUFS`,
  Chorus: "a chorus's depth and wet are from 0 to 1 and its frequency from 0.05 to 10 Hz",
  Phaser: "a phaser's depth is from 0 to 1 and its frequency from 0.05 to 10 Hz",
  Width: "a width is from 0, one channel, to 2, twice as wide",
  Echo: "an echo's delay is from 10 milliseconds to 2 seconds and its decay and spread from 0 to 1",
  Reverb: "a reverb's tail is from 100 milliseconds to 10 seconds and its wet from 0 to 1",
  Pitch: "a pitch is from -12 to 12 semitones",
  Tremolo: "a tremolo's frequency is from 0.1 to 20 Hz and its depth from 0 to 1",
} as const

const hertz = (tag: keyof typeof says) => knob(20, 20_000, says[tag], "logarithm")
const unit = (tag: keyof typeof says) => knob(0, 1, says[tag], "linear")
const shelf = (tag: "Eq" | "LowShelf" | "HighShelf") => knob(-24, 24, says[tag], "linear")
const lfo = (minimum: number, maximum: number, tag: "Chorus" | "Phaser" | "Tremolo"): Knob => ({
  ...knob(minimum, maximum, says[tag], "logarithm"),
  perSecond: true,
})

/** Each filter's knobs: the values each takes, and how it moves between an envelope's points. */
export const knobs = {
  Highpass: { frequency: hertz("Highpass") },
  Lowpass: { frequency: hertz("Lowpass") },
  Eq: { frequency: hertz("Eq"), gain: shelf("Eq"), width: knob(0.1, 4, says.Eq, "linear") },
  LowShelf: { frequency: hertz("LowShelf"), gain: shelf("LowShelf") },
  HighShelf: { frequency: hertz("HighShelf"), gain: shelf("HighShelf") },
  Drive: { amount: unit("Drive") },
  Crush: { bits: knob(1, 16, says.Crush, "linear", true), sampleRate: knob(1000, 48_000, says.Crush, "logarithm") },
  Compress: { amount: unit("Compress") },
  Gate: { threshold: knob(-80, 0, says.Gate, "linear") },
  Limit: { ceiling: knob(-24, 0, says.Limit, "linear") },
  Loudness: {},
  Chorus: { depth: unit("Chorus"), frequency: lfo(0.05, 10, "Chorus"), wet: unit("Chorus") },
  Phaser: { depth: unit("Phaser"), frequency: lfo(0.05, 10, "Phaser") },
  Width: { amount: knob(0, 2, says.Width, "linear") },
  Echo: { decay: unit("Echo"), spread: unit("Echo") },
  Reverb: { wet: unit("Reverb") },
  Pitch: { semitones: knob(-12, 12, says.Pitch, "linear") },
  Tremolo: { frequency: lfo(0.1, 20, "Tremolo"), depth: unit("Tremolo") },
} as const

const level = (knob: Knob) => levelSchema(keptRange(knob))

/** A filter's length of time: the shortest and longest a film may give it, in seconds. */
interface Length {
  readonly shortest: number
  readonly longest: number
}

const lengths = {
  delay: { shortest: 0.01, longest: 2 },
  tail: { shortest: 0.1, longest: 10 },
  release: { shortest: 0.005, longest: 2 },
} as const satisfies Record<string, Length>

/** What the timing keeps of a length: as far again either way as a nest's rate takes it, in seconds. */
const keptLength = ({ shortest, longest }: Length): Length => ({
  shortest: shortest / nestRates.fastest,
  longest: longest / nestRates.slowest,
})

const lengthSchema = (length: Length, says: string) => {
  const { shortest, longest } = keptLength(length)
  return Schema.Duration.check(
    Schema.makeFilter((duration) => {
      const seconds = Duration.toSeconds(duration)
      return (seconds >= shortest && seconds <= longest) || says
    }),
  )
}

const Delay = lengthSchema(lengths.delay, says.Echo)
const Tail = lengthSchema(lengths.tail, says.Reverb)
const Release = lengthSchema(lengths.release, says.Gate)
const Lufs = Schema.Finite.check(Schema.isBetween(Meter.range))

/**
 * What a sound or a line goes through before it's mixed, as the timing keeps it, in order, as a
 * channel strip's inserts: each knob a number, or points from where the placement starts, in the
 * film's time, so a nest played faster keeps its lengths shorter and its frequencies of times a
 * second higher.
 *
 * - `Highpass` cuts what is below `frequency`, in hertz: thinner, as through a small speaker.
 * - `Lowpass` cuts what is above it: muffled, as through a wall.
 * - `Eq` raises or lowers by `gain` decibels a band `width` octaves wide around `frequency`.
 * - `LowShelf` and `HighShelf` raise or lower by `gain` decibels all below or above `frequency`.
 * - `Drive` overdrives it, from 0, clean, to 1, broken up.
 * - `Crush` keeps `bits` bits of each sample and `sampleRate` samples a second: a toy, a robot.
 * - `Compress` evens out its loud and quiet parts, from 0, untouched, to 1, flat and close.
 * - `Gate` silences it while it's quieter than `threshold` decibels, closing over `release`.
 * - `Limit` holds its peaks under `ceiling` decibels.
 * - `Loudness` brings it, measured whole, to `lufs`.
 * - `Chorus` doubles it with copies a little late and moving, `depth`, `frequency` times a second,
 *   `wet` of what's heard, at equal power.
 * - `Phaser` sweeps notches through it, `depth` wide, `frequency` times a second.
 * - `Width` narrows or widens two channels, `amount` from 0, one, to 2, twice as wide.
 * - `Echo` repeats it `delay` apart, each repeat `decay` times as loud as the one before, `spread`
 *   left and right in turn.
 * - `Reverb` rings in a space whose sound dies away over `tail`, `wet` of what's heard, at equal power.
 * - `Pitch` moves it `semitones` up or down, at its own speed.
 * - `Tremolo` swells and dips its loudness `frequency` times a second, `depth` from 0 to 1.
 */
export const Kept = Schema.TaggedUnion({
  Highpass: { frequency: level(knobs.Highpass.frequency) },
  Lowpass: { frequency: level(knobs.Lowpass.frequency) },
  Eq: { frequency: level(knobs.Eq.frequency), gain: level(knobs.Eq.gain), width: level(knobs.Eq.width) },
  LowShelf: { frequency: level(knobs.LowShelf.frequency), gain: level(knobs.LowShelf.gain) },
  HighShelf: { frequency: level(knobs.HighShelf.frequency), gain: level(knobs.HighShelf.gain) },
  Drive: { amount: level(knobs.Drive.amount) },
  Crush: { bits: level(knobs.Crush.bits), sampleRate: level(knobs.Crush.sampleRate) },
  Compress: { amount: level(knobs.Compress.amount) },
  Gate: { threshold: level(knobs.Gate.threshold), release: Release },
  Limit: { ceiling: level(knobs.Limit.ceiling) },
  Loudness: { lufs: Lufs },
  Chorus: { depth: level(knobs.Chorus.depth), frequency: level(knobs.Chorus.frequency), wet: level(knobs.Chorus.wet) },
  Phaser: { depth: level(knobs.Phaser.depth), frequency: level(knobs.Phaser.frequency) },
  Width: { amount: level(knobs.Width.amount) },
  Echo: { delay: Delay, decay: level(knobs.Echo.decay), spread: level(knobs.Echo.spread) },
  Reverb: { tail: Tail, wet: level(knobs.Reverb.wet) },
  Pitch: { semitones: level(knobs.Pitch.semitones) },
  Tremolo: { frequency: level(knobs.Tremolo.frequency), depth: level(knobs.Tremolo.depth) },
})
export type Kept = typeof Kept.Type

type Moving = Exclude<Resolved, number>

/**
 * A filter as a film writes it: each knob the timing keeps as a level, a `Level` whose points may
 * name `At`; each length of time in words, as `"1 second"`.
 */
type WrittenAs<F, At extends string> = F extends unknown
  ? {
      readonly [K in keyof F]: [Exclude<F[K], number>] extends [never]
        ? F[K]
        : [Exclude<F[K], number>] extends [Moving]
          ? Level<At>
          : [F[K]] extends [Duration.Duration]
            ? Time
            : F[K]
    }
  : never

/**
 * A filter as a film writes it, made by `Mix.lowpass`, `Mix.eq`, `Mix.reverb` and the rest: its
 * knobs numbers, or envelopes whose points may name `At`, the points of what it's placed on, as a
 * sound's `"peak"`. The film checks it where it's played.
 *
 * @category models
 */
export type Filter<At extends string = never> = WrittenAs<Kept, At>

/** How each kind of filter is named, as an error says it. */
const names = {
  Highpass: "a highpass",
  Lowpass: "a lowpass",
  Eq: "an eq",
  LowShelf: "a low shelf",
  HighShelf: "a high shelf",
  Drive: "a drive",
  Crush: "a crush",
  Compress: "a compression",
  Gate: "a gate",
  Limit: "a limit",
  Loudness: "a loudness",
  Chorus: "a chorus",
  Phaser: "a phaser",
  Width: "a width",
  Echo: "an echo",
  Reverb: "a reverb",
  Pitch: "a pitch",
  Tremolo: "a tremolo",
} satisfies { readonly [Tag in Kept["_tag"]]: string }

const durationOf = (value: unknown) => (Duration.isDuration(value) ? Duration.format(value) : String(value))

const tags = new Set<string>(Object.keys(names))
const isTag = (tag: unknown): tag is Kept["_tag"] => typeof tag === "string" && tags.has(tag)

/** A filter whose knobs are all numbers, as an error says it. */
const describe = (filter: Filter<string>): string => {
  switch (filter._tag) {
    case "Highpass":
      return `a highpass at ${String(filter.frequency)} Hz`
    case "Lowpass":
      return `a lowpass at ${String(filter.frequency)} Hz`
    case "Eq":
      return `an eq of ${String(filter.gain)} dB at ${String(filter.frequency)} Hz, ${String(filter.width)} octaves wide`
    case "LowShelf":
      return `a low shelf of ${String(filter.gain)} dB below ${String(filter.frequency)} Hz`
    case "HighShelf":
      return `a high shelf of ${String(filter.gain)} dB above ${String(filter.frequency)} Hz`
    case "Drive":
      return `a drive of ${String(filter.amount)}`
    case "Crush":
      return `a crush to ${String(filter.bits)} bits at ${String(filter.sampleRate)} samples a second`
    case "Compress":
      return `a compression of ${String(filter.amount)}`
    case "Gate":
      return `a gate at ${String(filter.threshold)} dB, releasing over ${durationOf(filter.release)}`
    case "Limit":
      return `a limit at ${String(filter.ceiling)} dB`
    case "Loudness":
      return `a loudness of ${String(filter.lufs)} LUFS`
    case "Chorus":
      return `a chorus ${String(filter.depth)} deep, ${String(filter.frequency)} times a second, ${String(filter.wet)} wet`
    case "Phaser":
      return `a phaser ${String(filter.depth)} deep, ${String(filter.frequency)} times a second`
    case "Width":
      return `a width of ${String(filter.amount)}`
    case "Echo":
      return `an echo ${durationOf(filter.delay)} apart, decaying by ${String(filter.decay)}, spread ${String(filter.spread)}`
    case "Reverb":
      return `a reverb with a ${durationOf(filter.tail)} tail, ${String(filter.wet)} wet`
    case "Pitch":
      return `a pitch of ${String(filter.semitones)} semitones`
    case "Tremolo":
      return `a tremolo ${String(filter.frequency)} times a second, ${String(filter.depth)} deep`
  }
}

/**
 * A filter's knobs, resolved or scaled: `each` given every knob's level, the knob it is and its
 * name, gives back its level as the timing keeps it, or why it can't be; `length`, every length of
 * time as a Duration, or why it can't be.
 */
const knobwise = (
  filter: Filter<string>,
  each: (level: Level<string>, knob: Knob, field: string) => Resolved | string,
  length: (input: Time, bounds: Length, field: string) => Duration.Duration | string,
): Kept | string => {
  // Every knob resolved in turn: the first that can't be stops it.
  let wrong: string | undefined
  const take = (level: Level<string>, knob: Knob, field: string): Resolved => {
    if (wrong !== undefined) return 0
    const done = each(level, knob, field)
    if (typeof done === "string") {
      wrong = done
      return 0
    }
    return done
  }
  const time = (input: Time, bounds: Length, field: string): Duration.Duration => {
    if (wrong !== undefined) return Duration.zero
    const done = length(input, bounds, field)
    if (typeof done === "string") {
      wrong = done
      return Duration.zero
    }
    return done
  }
  const made = ((): Kept => {
    switch (filter._tag) {
      case "Highpass":
        return Kept.cases.Highpass.make(
          { frequency: take(filter.frequency, knobs.Highpass.frequency, "frequency") },
          unchecked,
        )
      case "Lowpass":
        return Kept.cases.Lowpass.make(
          { frequency: take(filter.frequency, knobs.Lowpass.frequency, "frequency") },
          unchecked,
        )
      case "Eq":
        return Kept.cases.Eq.make(
          {
            frequency: take(filter.frequency, knobs.Eq.frequency, "frequency"),
            gain: take(filter.gain, knobs.Eq.gain, "gain"),
            width: take(filter.width, knobs.Eq.width, "width"),
          },
          unchecked,
        )
      case "LowShelf":
        return Kept.cases.LowShelf.make(
          {
            frequency: take(filter.frequency, knobs.LowShelf.frequency, "frequency"),
            gain: take(filter.gain, knobs.LowShelf.gain, "gain"),
          },
          unchecked,
        )
      case "HighShelf":
        return Kept.cases.HighShelf.make(
          {
            frequency: take(filter.frequency, knobs.HighShelf.frequency, "frequency"),
            gain: take(filter.gain, knobs.HighShelf.gain, "gain"),
          },
          unchecked,
        )
      case "Drive":
        return Kept.cases.Drive.make({ amount: take(filter.amount, knobs.Drive.amount, "amount") }, unchecked)
      case "Crush":
        return Kept.cases.Crush.make(
          {
            bits: take(filter.bits, knobs.Crush.bits, "bits"),
            sampleRate: take(filter.sampleRate, knobs.Crush.sampleRate, "sample rate"),
          },
          unchecked,
        )
      case "Compress":
        return Kept.cases.Compress.make({ amount: take(filter.amount, knobs.Compress.amount, "amount") }, unchecked)
      case "Gate":
        return Kept.cases.Gate.make(
          {
            threshold: take(filter.threshold, knobs.Gate.threshold, "threshold"),
            release: time(filter.release, lengths.release, "release"),
          },
          unchecked,
        )
      case "Limit":
        return Kept.cases.Limit.make({ ceiling: take(filter.ceiling, knobs.Limit.ceiling, "ceiling") }, unchecked)
      case "Loudness":
        return Kept.cases.Loudness.make({ lufs: filter.lufs }, unchecked)
      case "Chorus":
        return Kept.cases.Chorus.make(
          {
            depth: take(filter.depth, knobs.Chorus.depth, "depth"),
            frequency: take(filter.frequency, knobs.Chorus.frequency, "frequency"),
            wet: take(filter.wet, knobs.Chorus.wet, "wet"),
          },
          unchecked,
        )
      case "Phaser":
        return Kept.cases.Phaser.make(
          {
            depth: take(filter.depth, knobs.Phaser.depth, "depth"),
            frequency: take(filter.frequency, knobs.Phaser.frequency, "frequency"),
          },
          unchecked,
        )
      case "Width":
        return Kept.cases.Width.make({ amount: take(filter.amount, knobs.Width.amount, "amount") }, unchecked)
      case "Echo":
        return Kept.cases.Echo.make(
          {
            delay: time(filter.delay, lengths.delay, "delay"),
            decay: take(filter.decay, knobs.Echo.decay, "decay"),
            spread: take(filter.spread, knobs.Echo.spread, "spread"),
          },
          unchecked,
        )
      case "Reverb":
        return Kept.cases.Reverb.make(
          { tail: time(filter.tail, lengths.tail, "tail"), wet: take(filter.wet, knobs.Reverb.wet, "wet") },
          unchecked,
        )
      case "Pitch":
        return Kept.cases.Pitch.make(
          { semitones: take(filter.semitones, knobs.Pitch.semitones, "semitones") },
          unchecked,
        )
      case "Tremolo":
        return Kept.cases.Tremolo.make(
          {
            frequency: take(filter.frequency, knobs.Tremolo.frequency, "frequency"),
            depth: take(filter.depth, knobs.Tremolo.depth, "depth"),
          },
          unchecked,
        )
    }
  })()
  return wrong ?? made
}

// Made unchecked, as the knobs were checked as they were resolved; the whole is checked after.
const unchecked = { disableChecks: true }

const isKept = Schema.is(Kept)

/**
 * A filter as a film wrote it, as the timing keeps it: each knob's points at their times, `named`
 * the points it may name. Or what's wrong with it, said as `who` goes through it: the whole filter
 * when its knobs are all numbers, else the knob that's wrong.
 */
export const resolveFilter = (filter: Filter<string>, who: string, named: PointTimes): Kept | string => {
  const unknown = `${who} goes through a filter corte doesn't know: make each filter with one of Mix's, such as Mix.lowpass(900)`
  if (typeof filter !== "object" || filter === null || !isTag(filter._tag)) return unknown
  const name = names[filter._tag]
  const said = (detail: string) => `${who} goes through ${name}, ${detail}`
  const steady = levelsOf([filter]).every((level) => typeof level === "number")
  const whole = `${who} goes through ${describe(filter)}: ${says[filter._tag]}`
  const resolved = knobwise(
    filter,
    (level, { range }, field) => {
      if (typeof level !== "number") {
        const done = resolve(level, range, `its ${field}`, named)
        return typeof done === "string" ? said(done) : done
      }
      if (inRange(level, range)) return level
      return steady ? whole : said(`its ${field} of ${level}: ${range.says}`)
    },
    (input, { shortest, longest }, field) => {
      const parsed = timeOf(input)
      if (Option.isNone(parsed)) return said(`its ${field} of ${String(input)}, which isn't a Duration, as "1 second"`)
      const seconds = Duration.toSeconds(parsed.value)
      if (seconds >= shortest && seconds <= longest) return parsed.value
      return steady ? whole : said(`its ${field} of ${Duration.format(parsed.value)}: ${says[filter._tag]}`)
    },
  )
  if (typeof resolved === "string") return resolved
  return isKept(resolved) ? resolved : whole
}

/**
 * A filter in a nest played `rate` times as fast, in the film's time: its points and its lengths
 * `1 / rate` times as long, and what counts times a second, an LFO's frequency, `rate` times as many.
 * Nests in nests whose rates take it past what the timing keeps hold it there.
 */
export const scaledFilter = (filter: Kept, rate: number): Kept => {
  if (rate === 1) return filter
  const by = 1 / rate
  const done = knobwise(
    filter,
    (level, knob, field) => {
      // Each level is one the timing kept, so it resolves as it is.
      const kept = resolve(level, keptRange(knob), `its ${field}`)
      if (typeof kept === "string") return kept
      const faster = knob.perSecond === true ? valuesTimes(kept, rate, keptRange(knob)) : kept
      return scaled(faster, by)
    },
    (input, length) => {
      const parsed = timeOf(input)
      if (Option.isNone(parsed)) return "not a Duration"
      const { shortest, longest } = keptLength(length)
      return Duration.seconds(Math.min(longest, Math.max(shortest, Duration.toSeconds(parsed.value) * by)))
    },
  )
  return typeof done === "string" ? filter : done
}

/** A level whose values are `times` as much, at the same points, held to `range`. */
const valuesTimes = (level: Resolved, times: number, { minimum, maximum }: Range): Resolved => {
  const of = (value: number) => Math.min(maximum, Math.max(minimum, value * times))
  if (typeof level === "number") return of(level)
  const [first, ...rest] = level
  return [
    [first[0], of(first[1])],
    ...rest.map(([at, value, easing]): Exclude<Resolved, number>[number] =>
      easing === undefined ? [at, of(value)] : [at, of(value), easing],
    ),
  ]
}

/** Every knob's level of the filters a film wrote, for what checks where a point may be before it's known. */
export const levelsOf = (filters: ReadonlyArray<Filter<string>> | undefined): ReadonlyArray<Level<string>> =>
  (filters ?? []).flatMap((filter) => {
    if (typeof filter !== "object" || filter === null || !isTag(filter._tag)) return []
    const moving = knobs[filter._tag]
    return Object.entries(filter).flatMap(([field, level]: readonly [string, unknown]) =>
      field in moving && isLevel(level) ? [level] : [],
    )
  })

// A level as a film wrote it, checked as it's resolved: a number, or points.
const isLevel = (value: unknown): value is Level<string> => typeof value === "number" || Array.isArray(value)
