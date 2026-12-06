import * as Duration from "effect/Duration"
import type { FrameIndex, Spec } from "../composition.ts"
import { compress, ducker } from "../internal/dsp/compressor.ts"
import { gate, loudness } from "../internal/dsp/dynamics.ts"
import {
  type Channels,
  crush,
  drive,
  echo,
  equalizer,
  highpass,
  lowpass,
  type Param,
  shelf,
  tremolo,
  width,
} from "../internal/dsp/filters.ts"
import { limiter, limiting } from "../internal/dsp/limiter.ts"
import * as Meter from "../internal/loudness.ts"
import { chorus, phaser } from "../internal/dsp/modulation.ts"
import { panned, panSample } from "../internal/dsp/pan.ts"
import { pitch } from "../internal/dsp/pitch.ts"
import { resample } from "../internal/dsp/resample.ts"
import { reverb } from "../internal/dsp/reverb.ts"
import { type Resolved, valueAt } from "../internal/level.ts"
import { type Knob, keptRange, knobs } from "../internal/mix-filter.ts"
import * as Rate from "../internal/rate.ts"
import { Filter, type Role } from "../internal/timeline.ts"

// The film's sound, mixed: each sound and line as a clip, rendered ahead with its fades in it, taken
// to the mix's rate, through its filters, turned by its gain and set left to right by its pan; a
// line summed with its voice's others through the voice's strip, and what goes through a group
// summed with the group's others through the group's, out as the group's role; then
// through the clips of the nests it plays in, each the same way, the nest's own changes before each,
// with the sounds of its role heard through the same clip summed, as the nest's own mix gives them
// out; placed on the sample it starts on; summed by role, each role through the changes made to it,
// its inserts, its gain and its pan; the music and the ambience ducked under the dialogue; all of it
// through the master's changes, and held under a ceiling between samples too. The roles go through
// the film a block at a time, so the mix holds the clips and what it gives back, and not a role of
// the whole film: only what an insert takes in is summed whole, over the time it lasts.

/** A number over time, at a second of the film. */
export type Curve = (seconds: number) => number

/**
 * Filters put on a strip from `start` to `end`, seconds of the film: what enters it then goes through
 * them, their points counted from `start`, and rings on past `end`; the rest goes by them. It comes
 * in and goes off over a hundredth of a second, so neither clicks.
 */
export interface Insert {
  readonly filters: ReadonlyArray<Filter>
  readonly start: number
  readonly end: number
}

/**
 * A strip, as the mix plays it: its own filters, a group's or a voice's, then the inserts changes put
 * on it in the order they were made, then its gain and its pan, its own moved by the changes.
 */
export interface Strip {
  /** Its own, which keep still: a group's or a voice's. */
  readonly filters?: ReadonlyArray<Filter> | undefined
  readonly inserts: ReadonlyArray<Insert>
  readonly gain?: Curve | undefined
  readonly pan?: Curve | undefined
}

/**
 * A clip's way into the mix after its own: a nest's clip, faded at its edges, filtered, turned and
 * panned, after the nest's own changes, which its sound goes out through inside the nest.
 */
export interface Stage {
  /** The nest's changes to the sound's role: none on the clip's own way. */
  readonly roleStrip?: Strip | undefined
  /** The nest's changes to its master, which take in every role of the nest heard through the clip. */
  readonly masterStrip?: Strip | undefined
  /** What its fades leave of the sound, at each second of the film, before its filters. */
  readonly fade?: Curve | undefined
  /**
   * The second of the film its filters' points count from, where it starts unless it says: the
   * clip's own start, for a clip.
   */
  readonly origin?: number | undefined
  readonly filters: ReadonlyArray<Filter>
  readonly gain: number | Curve
  readonly pan?: number | Curve | undefined
}

/**
 * A nest's clip a sound is heard through, as a stage of its way into the mix, and which of the nest's
 * clips it is: the sounds of a role heard through the same clip go through it summed, as one.
 */
export interface NestClip extends Stage {
  readonly placement: number
  /**
   * The seconds of the film the clip plays, from the moment it starts to where it's heard to: what
   * the nest gives out before them was fed to it, and is heard only as what rings on into them.
   */
  readonly heard: { readonly from: number; readonly to: number }
}

/**
 * A strip a clip is summed on before its role, in the timing it's placed in: a voice's or a group's.
 * `name` tells it from the others of that timing.
 */
export interface Bus {
  readonly name: string
  readonly strip: Strip
  /**
   * The second of the film the timing it's in starts at, its own filters' time: with filters of its
   * own, what's summed on it goes through them from there, so a tremolo swings where it would have.
   */
  readonly zero: number
}

/**
 * One placement of a sound or a line, as the mix plays it: its samples at their own rate, from the
 * frame it starts on, its fades in them; its role, what it goes through, its gain and its pan; its
 * voice's strip and its group's; and the nests' clips it's heard through, innermost first.
 */
export interface Clip extends Stage {
  readonly channels: Channels
  readonly sampleRate: number
  /** The sound's name or the line's voice, for tests and for whoever reads a mix. */
  readonly name: string
  readonly startFrame: number
  readonly role: Role
  /** Its voice's strip, a line's, when it changes what it's given. */
  readonly voice?: Bus | undefined
  /** The group it goes through, which goes out as `role`. */
  readonly group?: Bus | undefined
  readonly through?: ReadonlyArray<NestClip> | undefined
  /**
   * What `Mix.listen` tells it by, in the cut it's from: its placement in the timing's sounds, a
   * line's voice by its key, and the placement of the cut's nest it's heard through.
   */
  readonly source?:
    | { readonly sound?: number | undefined; readonly voice?: string | undefined; readonly nest?: number | undefined }
    | undefined
}

/** Part of a film: `video.durationInFrames` of its `totalFrames`, from `startFrame`. */
export interface Window {
  readonly startFrame: FrameIndex
  readonly totalFrames: number
}

/** The rate the mix runs at, and a movie carries. */
export const sampleRate = 48_000

/** A mixed soundtrack: the mix, and apart, the voices and everything under them, as the mix has them. */
export interface Stems {
  readonly audio: Channels
  readonly voice: Channels
  readonly under: Channels
  /**
   * The loudest the limiter hears what's given back, between samples too, before it holds it under
   * its ceiling: over the ceiling, how far it pulls it down.
   */
  readonly peak: number
  /** How far the limiter pulls what's given back down at most, in dB: its release from a peak before it included. */
  readonly pulled: number
  /** The whole film's integrated loudness before the limiter, in LUFS, when the mix was asked to measure it. */
  readonly unlimited?: number | undefined
}

// A clip as its filters take it: one channel 3 dB down, as the middle of the constant-power pan law
// hears it in each ear, so it stays one channel until its pan; of more than two, the front pair.
const sourceOf = (channels: Channels): Channels => {
  const [left, right] = channels
  if (left === undefined) return []
  if (right === undefined) return [left.map((sample) => sample * Math.SQRT1_2)]
  return [left, right]
}

// A clip set left to right at `pan`, from -1 to 1, at each of its samples, the first of which is
// sample `at` of the film, by the pan laws `panned` follows.
const pannedAt = (channels: Channels, pan: number | Curve | undefined, at: number): Channels =>
  panned(channels, typeof pan === "function" ? (index) => pan((at + index) / sampleRate) : pan)

// A clip turned by `curve` at each of its samples, the first of which is sample `at` of the film.
// The curve is worked out once a sample, for every channel.
const turned = (channels: Channels, curve: Curve, at: number): Channels => {
  const length = channels.reduce((longest, samples) => Math.max(longest, samples.length), 0)
  const gains = new Float64Array(length)
  for (let index = 0; index < length; index++) gains[index] = curve((at + index) / sampleRate)
  return channels.map((samples) => samples.map((sample, index) => sample * (gains[index] ?? 0)))
}

// How long an insert takes to come in and to go off: a hundredth of a second, or half of it, if it
// lasts less than two.
const crossfade = sampleRate / 100

/** Where an insert lasts, in samples of the film, and how much of what enters the strip it takes at each. */
const windowOf = ({ start, end }: Insert) => {
  const [from, to] = [Math.round(start * sampleRate), Math.round(end * sampleRate)]
  const ramp = Math.min(crossfade, Math.floor((to - from) / 2))
  const share = (sample: number) =>
    sample < from || sample >= to ? 0 : ramp === 0 ? 1 : Math.min(1, (sample - from + 1) / ramp, (to - sample) / ramp)
  return { from, to, share }
}

const longest = (channels: Channels) => channels.reduce((length, samples) => Math.max(length, samples.length), 0)

// Two channels of what's one, as the mix hears one never panned: as much in each ear.
const stereo = (channels: Channels): Channels =>
  channels.length === 1 ? [channels[0] ?? new Float32Array(0), channels[0] ?? new Float32Array(0)] : channels

/**
 * What of `channels`, whose first sample is sample `at` of the film, an insert takes in, through its
 * filters, from where it starts to where it ends: `undefined` when it takes none of them.
 */
const wetOf = (channels: Channels, insert: Insert, at: number) => {
  const { from, to, share } = windowOf(insert)
  // Over the insert's whole window, silence before and after what it takes in included, as the
  // film's own strips feed theirs: what moves in time, a tremolo's swing or a phaser's sweep, is
  // where it would be had it heard everything since, and a filter that holds what it heard, a
  // low-pass or a phaser, rings out to the insert's end, wherever the sound plays.
  const [first, last] = [from, to]
  if (Math.min(at + longest(channels), to) <= Math.max(at, from)) return undefined
  const taken = channels.map((samples) => {
    const part = new Float32Array(last - first)
    for (let index = first; index < last; index++) part[index - first] = (samples[index - at] ?? 0) * share(index)
    return part
  })
  return {
    at: first,
    channels: insert.filters.reduce<Channels>((sound, filter) => through(sound, filter, first, insert.start), taken),
  }
}

// A clip, its first sample sample `at` of the film, through an insert: what it takes in through its
// filters, the rest by them.
const inserted = (channels: Channels, insert: Insert, at: number): Channels => {
  const wet = wetOf(channels, insert, at)
  if (wet === undefined) return channels
  const { share } = windowOf(insert)
  const both = wet.channels.length > 1 || channels.length > 1
  const [dry, wetted] = both ? [stereo(channels), stereo(wet.channels)] : [channels, wet.channels]
  const length = Math.max(longest(dry), wet.at - at + longest(wetted))
  return dry.map((samples, channel) => {
    const out = new Float32Array(length)
    for (let index = 0; index < samples.length; index++) out[index] = (samples[index] ?? 0) * (1 - share(at + index))
    const added = wetted[channel] ?? new Float32Array(0)
    for (let index = Math.max(0, at - wet.at); index < added.length; index++) {
      const into = wet.at - at + index
      out[into] = (out[into] ?? 0) + (added[index] ?? 0)
    }
    return out
  })
}

// A clip through a strip: its own filters, which keep still, then its changes.
const stripped = (channels: Channels, { filters = [], inserts, gain, pan }: Strip, at: number): Channels => {
  const own = filters.reduce((sound, filter) => through(sound, filter, at, 0), channels)
  const filtered = inserts.reduce((sound, insert) => inserted(sound, insert, at), own)
  return pannedAt(gain === undefined ? filtered : turned(filtered, gain, at), pan, at)
}

// A clip through one stage of the way into the mix: the nest's changes, then its fades, its filters,
// its gain and its pan.
const stage = (
  channels: Channels,
  { roleStrip, masterStrip, fade, origin, filters, gain, pan }: Stage,
  at: number,
  start: number,
): Channels => {
  const changed = [roleStrip, masterStrip].reduce<Channels>(
    (sound, strip) => (strip === undefined ? sound : stripped(sound, strip, at)),
    channels,
  )
  const faded = fade === undefined ? changed : turned(changed, fade, at)
  const from = origin ?? start / sampleRate
  const filtered = filters.reduce((sound, filter) => through(sound, filter, at, from), faded)
  const louder =
    typeof gain === "number" ? (gain === 1 ? filtered : turned(filtered, () => gain, at)) : turned(filtered, gain, at)
  return pannedAt(louder, pan, at)
}

// The ceiling the mix is held under, -1.5 dB, with room left for an encoder; its look-ahead and
// release, quick enough not to be heard pumping.
const ceiling = { ceiling: 0.84, attack: 4, release: 65 }

// A knob at each sample of a clip whose first is sample `at` of the film: a number as it is, points
// counted from `origin`, a second of the film, moving as the knob does.
const knobAt = (level: Resolved, knob: Knob, at: number, origin: number): Param => {
  if (typeof level === "number") return level
  const value = valueAt(level, keptRange(knob), knob.scale)
  return (index) => value((at + index) / sampleRate - origin)
}

// A knob that's a number, or one worked out from one at each sample.
const mapped = (param: Param, map: (value: number) => number): Param =>
  typeof param === "number" ? map(param) : (index) => map(param(index))

// A clip through one of its filters, at the mix's rate, its first sample sample `at` of the film and
// its knobs' points counted from `origin`, a second of the film.
const through = (channels: Channels, filter: Filter, at: number, origin: number): Channels => {
  const knob = (level: Resolved, which: Knob) => knobAt(level, which, at, origin)
  return Filter.match(filter, {
    Highpass: ({ frequency }) => highpass(channels, sampleRate, knob(frequency, knobs.Highpass.frequency)),
    Lowpass: ({ frequency }) => lowpass(channels, sampleRate, knob(frequency, knobs.Lowpass.frequency)),
    Eq: ({ frequency, gain, width: octaves }) =>
      equalizer(channels, sampleRate, {
        frequency: knob(frequency, knobs.Eq.frequency),
        gain: knob(gain, knobs.Eq.gain),
        octaves: knob(octaves, knobs.Eq.width),
      }),
    LowShelf: ({ frequency, gain }) =>
      shelf(channels, sampleRate, {
        frequency: knob(frequency, knobs.LowShelf.frequency),
        gain: knob(gain, knobs.LowShelf.gain),
        high: false,
      }),
    HighShelf: ({ frequency, gain }) =>
      shelf(channels, sampleRate, {
        frequency: knob(frequency, knobs.HighShelf.frequency),
        gain: knob(gain, knobs.HighShelf.gain),
        high: true,
      }),
    // Held for as many of the mix's samples as one of the kept rate's lasts.
    Crush: ({ bits, sampleRate: kept }) =>
      crush(channels, {
        bits: knob(bits, knobs.Crush.bits),
        hold: mapped(knob(kept, knobs.Crush.sampleRate), (rate) => Math.max(1, Math.min(250, sampleRate / rate))),
      }),
    // From a threshold of -6 dB at a ratio of 1, untouched, to -30 dB at 10, made up by up to 12 dB.
    Compress: ({ amount }) => {
      const settings = (value: number) => ({ threshold: -(6 + 24 * value), ratio: 1 + 9 * value, makeup: 12 * value })
      const steady = typeof amount === "number" ? amount : 0
      const moving = knob(amount, knobs.Compress.amount)
      return compress(
        channels,
        { sampleRate, knee: 9, attack: 5, release: 80, ...settings(steady) },
        typeof moving === "number" ? undefined : (index) => settings(moving(index)),
      )
    },
    // A gate opens and closes on the clip's own level, not after any gain.
    Gate: ({ threshold, release }) =>
      gate(channels, sampleRate, {
        threshold: knob(threshold, knobs.Gate.threshold),
        release: Duration.toSeconds(release),
      }),
    // A sound's own peaks held as the mix holds its sum: a ceiling that moves is followed by holding
    // the sound over it under 1, then turning it back.
    Limit: ({ ceiling }) => {
      const limit = { attack: 4, release: 65 }
      const under = knob(ceiling, knobs.Limit.ceiling)
      if (typeof under === "number") return limiter(channels, sampleRate, { ceiling: 10 ** (under / 20), ...limit })
      const linear = (index: number) => 10 ** (under(index) / 20)
      const held = limiter(
        channels.map((samples) => samples.map((sample, index) => sample / linear(index))),
        sampleRate,
        { ceiling: 1, ...limit },
      )
      return held.map((samples) => samples.map((sample, index) => sample * linear(index)))
    },
    Loudness: ({ lufs }) => loudness(channels, lufs),
    Chorus: ({ depth, frequency, wet }) =>
      chorus(channels, sampleRate, {
        depth: knob(depth, knobs.Chorus.depth),
        frequency: knob(frequency, knobs.Chorus.frequency),
        wet: knob(wet, knobs.Chorus.wet),
      }),
    Phaser: ({ depth, frequency }) =>
      phaser(channels, sampleRate, {
        depth: knob(depth, knobs.Phaser.depth),
        frequency: knob(frequency, knobs.Phaser.frequency),
      }),
    Width: ({ amount }) => width(channels, knob(amount, knobs.Width.amount)),
    // A room is heard in both ears, each its own: one channel rings in both.
    Reverb: ({ tail, wet }) =>
      reverb(
        channels.length === 1 ? [channels[0] ?? new Float32Array(0), channels[0] ?? new Float32Array(0)] : channels,
        sampleRate,
        { tail: Duration.toSeconds(tail), wet: knob(wet, knobs.Reverb.wet) },
      ),
    Pitch: ({ semitones }) => pitch(channels, knob(semitones, knobs.Pitch.semitones), sampleRate),
    Tremolo: ({ frequency, depth }) =>
      tremolo(channels, sampleRate, {
        frequency: knob(frequency, knobs.Tremolo.frequency),
        depth: knob(depth, knobs.Tremolo.depth),
      }),
    // Pushed into a soft clipper, then brought back down near its own level.
    Drive: ({ amount }) => {
      const gain = mapped(knob(amount, knobs.Drive.amount), (value) => 1 + 15 * value)
      return drive(channels, { gain, makeup: mapped(gain, (value) => 1 / Math.sqrt(value)) })
    },
    // Four repeats, with room after the clip for them to ring out.
    Echo: ({ delay, decay, spread }) =>
      echo(channels, sampleRate, {
        delay: Duration.toSeconds(delay),
        decay: knob(decay, knobs.Echo.decay),
        repeats: 4,
        level: 0.9,
        spread: knob(spread, knobs.Echo.spread),
      }),
  })
}

/**
 * Where the mix puts things for `video`, or the film `window` is part of: the sample a frame's sound
 * starts on, counted exactly at any rate, and how many samples the whole film's mix runs to.
 */
export const extent = (video: Spec, window?: Window) => {
  const samplesAt = (frame: number) => Rate.firstSample(frame, sampleRate, video.fps)
  return { samplesAt, totalSamples: samplesAt(window?.totalFrames ?? video.durationInFrames) }
}

// How many samples of each bus are mixed at once.
const block = 4096

const stereoBlock = (): ReadonlyArray<Float32Array> => [new Float32Array(block), new Float32Array(block)]

// Adds what of `channels`, placed from sample `at` and turned by `gain`, falls in the block from
// `start`, `count` long, into `bus`.
const addInto = (bus: Channels, channels: Channels, at: number, gain: number, start: number, count: number) => {
  const from = Math.max(start, at)
  for (const [channel, target] of bus.entries()) {
    const samples = channels[channel]
    if (samples === undefined) continue
    const to = Math.min(start + count, at + samples.length)
    for (let index = from; index < to; index++) {
      target[index - start] = (target[index - start] ?? 0) + (samples[index - at] ?? 0) * gain
    }
  }
}

const roles: ReadonlyArray<Role> = ["dialogue", "music", "effects", "ambience"]

/** The changes made to each role and to the master, by what they're made to: none where none was. */
export type Strips = { readonly [T in Role | "master"]?: Strip | undefined }

/** What a film gives the mix: the clips it sums, and the changes made to each role and to the master. */
export interface Mixing {
  readonly clips: ReadonlyArray<Clip>
  readonly strips: Strips
}

/** A clip on its way into its role: its channels from sample `at` of the film, turned by `gain` as it's summed. */
interface Placed {
  readonly at: number
  readonly channels: Channels
  readonly gain: number
}

/**
 * A sound on its way into the mix: its voice's strip and its group's, when it still goes through
 * them, and the nests' clips it still goes out through, innermost first.
 */
interface Going extends Placed {
  readonly role: Role
  readonly voice?: Bus | undefined
  readonly group?: Bus | undefined
  readonly rest: ReadonlyArray<NestClip>
}

/**
 * `sounds` summed on `bus`, through its strip: two channels, as a role's, so its pan goes by one law
 * whatever it's given, and a line panned on its own doesn't move its voice's others. With filters of
 * its own, from the start of its timing.
 */
const onBus = (sounds: ReadonlyArray<Going>, bus: Bus): Placed => {
  const first = sounds.reduce((earliest, sound) => Math.min(earliest, sound.at), Number.POSITIVE_INFINITY)
  const own = (bus.strip.filters ?? []).length > 0
  const at = own ? Math.min(first, Math.round(bus.zero * sampleRate)) : first
  const end = sounds.reduce((last, sound) => Math.max(last, sound.at + longest(sound.channels)), at)
  const sum: Channels = [new Float32Array(end - at), new Float32Array(end - at)]
  for (const sound of sounds) {
    addInto(sum, stereo(sound.channels), sound.at, sound.gain, at, end - at)
  }
  return { at, channels: stripped(sum, bus.strip, at), gain: 1 }
}

/**
 * Sounds through their voices' strips and their groups', each in the timing it was placed in: a
 * voice's lines through one group summed on its strip, then what goes through a group summed on its
 * own, which goes out as its role.
 */
const throughBuses = (sounds: ReadonlyArray<Going>): ReadonlyArray<Going> => {
  const chainOf = (sound: Going) => sound.rest.map(({ placement }) => placement).join(" ")
  const summed = (
    going: ReadonlyArray<Going>,
    busOf: (sound: Going) => Bus | undefined,
    keyOf: (sound: Going, bus: Bus) => string,
  ) => {
    const out: Array<Going> = []
    const onEach = new Map<string, { readonly bus: Bus; readonly sounds: Array<Going> }>()
    for (const sound of going) {
      const bus = busOf(sound)
      if (bus === undefined) {
        out.push(sound)
        continue
      }
      const key = keyOf(sound, bus)
      const known = onEach.get(key)
      if (known === undefined) onEach.set(key, { bus, sounds: [sound] })
      else known.sounds.push(sound)
    }
    for (const { bus, sounds: on } of onEach.values()) {
      const [first] = on
      if (first !== undefined) out.push({ ...first, ...onBus(on, bus), voice: undefined })
    }
    return out
  }
  const voiced = summed(
    sounds,
    (sound) => sound.voice,
    (sound, bus) => `${chainOf(sound)}|${bus.name}|${sound.group?.name ?? ""}`,
  )
  return summed(
    voiced,
    (sound) => sound.group,
    (sound, bus) => `${chainOf(sound)}|${bus.name}`,
  ).map((sound) => ({ ...sound, group: undefined }))
}

/**
 * Inserts on what several roles give out together, as a nest's master takes them in: their sum goes
 * through each insert, and each role keeps what it gave, plus a share of what the insert changed of
 * the sum as large as its share of the loudness there, over the last twentieth of a second: an insert
 * that changes nothing leaves every role as it was. Two channels each.
 */
const insertedTogether = (parts: ReadonlyArray<Channels>, inserts: ReadonlyArray<Insert>, at: number) => {
  const smoothing = Math.exp(-1 / (0.05 * sampleRate))
  return inserts.reduce<ReadonlyArray<Channels>>((current, insert) => {
    const sum = [new Float32Array(current.reduce((length, part) => Math.max(length, longest(part)), 0))]
    sum.push(new Float32Array(sum[0]?.length ?? 0))
    for (const part of current) addInto(sum, part, at, 1, at, sum[0]?.length ?? 0)
    const wet = wetOf(sum, insert, at)
    if (wet === undefined) return current
    const wetted = stereo(wet.channels)
    const { share } = windowOf(insert)
    const length = Math.max(longest(sum), wet.at - at + longest(wetted))
    const energies = current.map(() => 0)
    let shares = current.map(() => 1 / current.length)
    const outs = current.map(() => [new Float32Array(length), new Float32Array(length)])
    for (let index = 0; index < length; index++) {
      for (const [which, part] of current.entries()) {
        const [left, right] = [part[0]?.[index] ?? 0, part[1]?.[index] ?? 0]
        energies[which] = smoothing * (energies[which] ?? 0) + (1 - smoothing) * (left * left + right * right)
      }
      const total = energies.reduce((all, energy) => all + energy, 0)
      // In silence, the shares stay as they were last heard.
      if (total > 1e-12) shares = energies.map((energy) => energy / total)
      // What the inserts changed of the sum, shared out; what each role gave stays its own.
      const into = index - (wet.at - at)
      for (const channel of [0, 1]) {
        const added = into >= 0 ? (wetted[channel]?.[into] ?? 0) : 0
        const difference = added - (sum[channel]?.[index] ?? 0) * share(at + index)
        for (const [which, part] of current.entries()) {
          const out = outs[which]?.[channel]
          if (out !== undefined) out[index] = (part[channel]?.[index] ?? 0) + difference * (shares[which] ?? 0)
        }
      }
    }
    return outs
  }, parts)
}

/**
 * Sounds through the nests' clips they're heard through, innermost first, as the nest's own mix
 * gives them out: those of a role heard through the same clip of a nest summed, then through its
 * changes to the role; every role of the clip through its master's inserts together, then each
 * through the rest of the clip on its own, so the roles stay apart for the film. One sound alone of
 * its role, with no insert on the master, as it is.
 */
const throughNests = (sounds: ReadonlyArray<Going>): ReadonlyArray<Placed & { readonly role: Role }> => {
  let going = sounds
  for (let depth = going.reduce((deepest, { rest }) => Math.max(deepest, rest.length), 0); depth > 0; depth--) {
    const next: Array<Going> = []
    const clips = new Map<string, Map<Role, Array<Going>>>()
    for (const sound of going) {
      if (sound.rest.length < depth) {
        next.push(sound)
        continue
      }
      const key = sound.rest.map(({ placement }) => placement).join(" ")
      const byRole = clips.get(key) ?? new Map<Role, Array<Going>>()
      byRole.set(sound.role, [...(byRole.get(sound.role) ?? []), sound])
      clips.set(key, byRole)
    }
    for (const byRole of clips.values()) {
      const heard = [...byRole.values()].flat()
      const at = heard.reduce((first, sound) => Math.min(first, sound.at), Number.POSITIVE_INFINITY)
      const end = heard.reduce((last, sound) => Math.max(last, sound.at + longest(sound.channels)), 0)
      // Each role's sounds summed, then through the nest's changes to it.
      const summed = [...byRole.values()].flatMap((ofRole) => {
        const [first] = ofRole
        const clip = first?.rest[0]
        if (first === undefined || clip === undefined) return []
        const one = ofRole.length === 1 && first.gain === 1
        const sum: Channels = one
          ? first.channels
          : ofRole.every((sound) => sound.channels.length === 1)
            ? [new Float32Array(end - at)]
            : [new Float32Array(end - at), new Float32Array(end - at)]
        if (!one) {
          for (const sound of ofRole) {
            addInto(sum, sum.length === 1 ? sound.channels : stereo(sound.channels), sound.at, sound.gain, at, end - at)
          }
        }
        const from = one ? first.at : at
        return [
          {
            role: first.role,
            clip,
            rest: first.rest.slice(1),
            at: from,
            channels:
              clip.roleStrip === undefined && clip.masterStrip === undefined
                ? sum
                : // A role's sum is two channels, as the film's are, so its changes pan it by the same law.
                  clip.roleStrip === undefined
                  ? stereo(sum)
                  : stripped(stereo(sum), clip.roleStrip, from),
          },
        ]
      })
      // The master's inserts take in every role together; its gain and pan, and the clip, each.
      const inserts = summed[0]?.clip.masterStrip?.inserts ?? []
      // Where the roles reach once through their changes, a tail an insert left on them included.
      const [first, last] = summed.reduce(
        ([from, to], part) => [Math.min(from, part.at), Math.max(to, part.at + longest(part.channels))],
        [Number.POSITIVE_INFINITY, 0],
      )
      const together =
        inserts.length === 0
          ? summed
          : insertedTogether(
              summed.map(({ channels, at: from }) => {
                const placed = [new Float32Array(last - first), new Float32Array(last - first)]
                addInto(placed, stereo(channels), from, 1, first, last - first)
                return placed
              }),
              inserts,
              first,
            ).flatMap((channels, index) => {
              const part = summed[index]
              return part === undefined ? [] : [{ ...part, at: first, channels }]
            })
      for (const { role, clip, rest, at: placedAt, channels: uncut } of together) {
        // What the nest gives out while the clip plays: what it was fed before only rings into it.
        const [cutFrom, cutTo] = [Math.round(clip.heard.from * sampleRate), Math.round(clip.heard.to * sampleRate)]
        const from = Math.max(placedAt, cutFrom)
        const count = Math.max(0, Math.min(placedAt + longest(uncut), cutTo) - from)
        if (count === 0) continue
        const channels =
          from === placedAt && count === longest(uncut)
            ? uncut
            : uncut.map((samples) => samples.slice(from - placedAt, from - placedAt + count))
        const masterStrip = clip.masterStrip === undefined ? undefined : { ...clip.masterStrip, inserts: [] }
        next.push({
          at: from,
          channels: stage(channels, { ...clip, roleStrip: undefined, masterStrip }, from, from),
          gain: 1,
          role,
          rest,
        })
      }
    }
    going = next
  }
  return going
}

/** What an insert on a role or the master gives back: its filters' sound from sample `at` of the film. */
interface Wet {
  readonly insert: Insert
  readonly at: number
  readonly channels: Channels
}

// A strip's inserts, gain and pan on `count` samples of what's summed on it, from sample `start` of
// the film, in place: what each insert took in comes out of the sum, and its filters' sound goes in.
const throughStrip = (
  sum: Channels,
  start: number,
  count: number,
  strip: Strip | undefined,
  wets: ReadonlyArray<Wet>,
) => {
  if (strip === undefined) return
  for (const wet of wets) {
    const { from, to, share } = windowOf(wet.insert)
    for (const [channel, samples] of sum.entries()) {
      for (let index = Math.max(0, from - start); index < Math.min(count, to - start); index++) {
        samples[index] = (samples[index] ?? 0) * (1 - share(start + index))
      }
      addInto([samples], [wet.channels[channel] ?? wet.channels[0] ?? new Float32Array(0)], wet.at, 1, start, count)
    }
  }
  const { gain, pan } = strip
  const [left, right] = sum
  if (left === undefined || right === undefined) return
  for (let index = 0; index < count; index++) {
    const second = (start + index) / sampleRate
    const turn = gain === undefined ? 1 : gain(second)
    const [l, r] =
      pan === undefined
        ? [(left[index] ?? 0) * turn, (right[index] ?? 0) * turn]
        : panSample((left[index] ?? 0) * turn, (right[index] ?? 0) * turn, pan(second))
    left[index] = l
    right[index] = r
  }
}

/**
 * What a strip's inserts give back, in the order they were made, each from what reaches it: what's
 * summed on the strip, `summed` from a sample of the film for so many, through the inserts before it.
 */
const wetsOf = (strip: Strip | undefined, summed: (start: number, count: number) => Channels): ReadonlyArray<Wet> => {
  const wets: Array<Wet> = []
  for (const insert of strip?.inserts ?? []) {
    const { from, to } = windowOf(insert)
    if (to <= from) continue
    const sum = summed(from, to - from)
    throughStrip(sum, from, to - from, { inserts: [] }, wets)
    const wet = wetOf(sum, insert, from)
    if (wet !== undefined) wets.push({ insert, at: wet.at, channels: stereo(wet.channels) })
  }
  return wets
}

// Turns `count` samples of each channel by `gain`.
const scaled = (channels: Channels, count: number, gain: number) => {
  if (gain === 1) return
  for (const samples of channels) {
    for (let index = 0; index < count; index++) samples[index] = (samples[index] ?? 0) * gain
  }
}

// Each role's clips as they're summed on it: each through its own way into the mix, then its voice's
// strip and its group's, summed with the others on them, then the nests' clips it's heard through.
const byRoleOf = (clips: ReadonlyArray<Clip>, samplesAt: (frame: number) => number) => {
  const byRole = new Map<Role, Array<Placed>>(roles.map((role) => [role, []]))
  const sounds: Array<Going> = []
  for (const clip of clips) {
    const at = samplesAt(clip.startFrame)
    const atRate = clip.sampleRate === sampleRate ? clip.channels : resample(clip.channels, clip.sampleRate, sampleRate)
    // A gain that doesn't move, with nothing after it but its pan, is applied as the clip is summed:
    // the same products, without a copy of the clip.
    const steady = typeof clip.gain === "number" && (clip.through ?? []).length === 0 ? clip.gain : 1
    const own = stage(
      sourceOf(atRate),
      { origin: clip.origin, filters: clip.filters, gain: steady === 1 ? clip.gain : 1, pan: clip.pan },
      at,
      at,
    )
    sounds.push({
      at,
      channels: own,
      gain: steady,
      role: clip.role,
      voice: clip.voice,
      group: clip.group,
      rest: clip.through ?? [],
    })
  }
  for (const {
    at,
    channels: [left, right],
    gain,
    role,
  } of throughNests(throughBuses(sounds))) {
    // Never panned, one channel is heard as much in each ear, as the middle of the pan law has it.
    byRole.get(role)?.push({ at, channels: left === undefined ? [] : [left, right ?? left], gain })
  }
  return byRole
}

// What's summed on a role, from a sample of the film for so many.
const summedOn = (placed: ReadonlyArray<Placed>, start: number, count: number): Channels => {
  const sum = [new Float32Array(count), new Float32Array(count)]
  for (const clip of placed) {
    if (clip.at < start + count && clip.at + (clip.channels[0]?.length ?? 0) > start) {
      addInto(sum, clip.channels, clip.at, clip.gain, start, count)
    }
  }
  return sum
}

/**
 * `clips` as they go into the mix, for the whole of `video`, as though they played alone: each role
 * they go out as through its changes, `strips`, then summed, before the mix ducks the music under the
 * voices and the master and its ceiling take the sum. What `Mix.listen` hears of a role, a voice or a
 * placement.
 */
export const summed = (options: {
  readonly clips: ReadonlyArray<Clip>
  readonly video: Spec
  readonly strips?: Strips | undefined
}): Channels => {
  const { samplesAt, totalSamples } = extent(options.video)
  const strips = options.strips ?? {}
  const sum = [new Float32Array(totalSamples), new Float32Array(totalSamples)]
  for (const [role, placed] of byRoleOf(options.clips, samplesAt)) {
    if (placed.length === 0) continue
    const wets = wetsOf(strips[role], (start, count) => summedOn(placed, start, count))
    for (let start = 0; start < totalSamples; start += block) {
      const count = Math.min(block, totalSamples - start)
      const part = summedOn(placed, start, count)
      throughStrip(part, start, count, strips[role], wets)
      addInto(sum, part, start, 1, 0, totalSamples)
    }
  }
  return sum
}

const run = (
  {
    clips,
    video,
    window,
    strips = {},
  }: {
    readonly clips: ReadonlyArray<Clip>
    readonly video: Spec
    readonly window?: Window | undefined
    readonly strips?: Strips | undefined
  },
  apart: boolean,
  delivery: number,
  metered = false,
): Stems => {
  const { samplesAt, totalSamples } = extent(video, window)
  // What's given back: the part of the film the window is, or all of it.
  const from = window === undefined ? 0 : samplesAt(window.startFrame)
  const length = window === undefined ? totalSamples : samplesAt(video.durationInFrames)
  const output = () => (apart ? [new Float32Array(length), new Float32Array(length)] : [])
  const audio = [new Float32Array(length), new Float32Array(length)]
  const [voice, under] = [output(), output()]
  // Copies `count` samples of `channels`, the film's from `at`, into what's given back.
  const keep = (target: Channels, channels: Channels, at: number, count: number) => {
    const first = Math.max(at, from)
    const last = Math.min(at + count, from + length)
    if (last <= first) return
    for (const [channel, samples] of target.entries()) {
      samples.set((channels[channel] ?? new Float32Array(0)).subarray(first - at, last - at), first - from)
    }
  }

  const byRole = byRoleOf(clips, samplesAt)
  const wets = new Map(
    roles.map((role) => [role, wetsOf(strips[role], (start, count) => summedOn(byRole.get(role) ?? [], start, count))]),
  )
  const heard = (role: Role) => (byRole.get(role) ?? []).length > 0
  const ducks = heard("dialogue") && (heard("music") || heard("ambience"))
  const master = strips.master
  // The mix before the master, a block at a time, each to `each`: the roles summed, each through its
  // strip, the music and the ambience ducked under the dialogue, the voices on top. Apart, the voices
  // and what's under them are kept as the master's gain and pan turn them; its inserts work on the
  // whole, so not on them.
  const beforeMaster = (each: (sum: Channels, start: number, count: number) => void, keepApart: boolean) => {
    const blocks = new Map(roles.map((role) => [role, stereoBlock()]))
    const roleBlock = (role: Role) => blocks.get(role) ?? stereoBlock()
    const [voices, music, other] = [roleBlock("dialogue"), roleBlock("music"), roleBlock("effects")]
    const ambience = roleBlock("ambience")
    // The music ducked under the voices: turned down while they speak, by as much as they're loud.
    const ducking = ducks
      ? ducker({ sampleRate, threshold: -22.5, ratio: 3, knee: 9, attack: 8, release: 150 }, 2)
      : undefined
    const bare = master === undefined ? undefined : { inserts: [], gain: master.gain, pan: master.pan }
    for (let start = 0; start < totalSamples; start += block) {
      const count = Math.min(block, totalSamples - start)
      for (const role of roles) {
        const sum = roleBlock(role)
        for (const channel of sum) channel.fill(0)
        for (const clip of byRole.get(role) ?? []) {
          if (clip.at < start + count && clip.at + (clip.channels[0]?.length ?? 0) > start) {
            addInto(sum, clip.channels, clip.at, clip.gain, start, count)
          }
        }
        throughStrip(sum, start, count, strips[role], wets.get(role) ?? [])
      }
      // The ambience goes under the voices with the music.
      for (const [channel, samples] of music.entries()) {
        const beside = ambience[channel]
        for (let index = 0; index < count; index++) samples[index] = (samples[index] ?? 0) + (beside?.[index] ?? 0)
      }
      ducking?.(music, voices, count)
      // Under the voices, everything else; then the voices on top of it.
      for (const [channel, samples] of other.entries()) {
        const ducked = music[channel]
        for (let index = 0; index < count; index++) samples[index] = (samples[index] ?? 0) + (ducked?.[index] ?? 0)
      }
      if (keepApart) {
        for (const [stem, sum] of [
          [under, other],
          [voice, voices],
        ] as const) {
          const copy = sum.map((samples) => samples.slice(0, count))
          throughStrip(copy, start, count, bare, [])
          scaled(copy, count, delivery)
          keep(stem, copy, start, count)
        }
      }
      for (const [channel, samples] of other.entries()) {
        const spoken = voices[channel]
        for (let index = 0; index < count; index++) samples[index] = (samples[index] ?? 0) + (spoken?.[index] ?? 0)
      }
      each(other, start, count)
    }
  }
  const meter = metered ? Meter.metering() : undefined
  const limit = limiting(
    sampleRate,
    ceiling,
    { channels: 2, length: totalSamples, watch: { from, to: from + length } },
    (out, at, count) => keep(audio, out, at, count),
  )
  // The master's inserts take in the mix before them over the time each lasts: that's gone through
  // once and kept, then the mix is gone through again, through them.
  const windows = (master?.inserts ?? []).map((insert) => {
    const { from, to } = windowOf(insert)
    return { from, channels: [new Float32Array(Math.max(0, to - from)), new Float32Array(Math.max(0, to - from))] }
  })
  if (windows.length > 0) {
    beforeMaster((sum, start, count) => {
      const part = sum.map((samples) => samples.subarray(0, count))
      for (const { from, channels } of windows) addInto(channels, part, start, 1, from, longest(channels))
    }, false)
  }
  const masterWets = wetsOf(master, (start, count) => {
    const kept = windows.find(({ from, channels }) => from === start && longest(channels) === count)
    return kept === undefined
      ? [new Float32Array(count), new Float32Array(count)]
      : kept.channels.map((samples) => samples.slice())
  })
  beforeMaster((sum, start, count) => {
    throughStrip(sum, start, count, master, masterWets)
    scaled(sum, count, delivery)
    meter?.push(sum, count)
    limit.push(sum, count)
  }, apart)
  limit.finish()
  return {
    audio,
    voice,
    under,
    peak: limit.loudest(),
    pulled: -20 * Math.log10(limit.deepest()),
    unlimited: meter?.integrated(),
  }
}

/** What's mixed, for how long, and how loud it's delivered. */
export interface MixOptions {
  readonly clips: ReadonlyArray<Clip>
  readonly video: Spec
  readonly window?: Window | undefined
  readonly strips?: Strips | undefined
  /** The integrated loudness, in LUFS, what's given back is brought to; none leaves it as mixed. */
  readonly loudness?: number | undefined
}

// How close to its loudness a delivered mix is brought, and in how many mixes at most. It's measured
// over the whole film, whatever part of it is given back, so a scene sounds as it does in the film.
// Before the limiter, a mix's loudness follows its gain decibel for decibel, and the limiter only ever
// takes loudness away: turned to where it measures its loudness before the limiter, a mix measures
// that or less, unless quiet blocks it had fall under BS.1770's gate, and turned up by d dB it gets
// at most d louder. So each pass goes by the nearest one over its loudness, or the last one under it,
// and once passes have landed on each side the next is worked out between them, closing in. It's turned up no further than where the limiter would pull its
// peaks down `squashing` dB, and stays short of its loudness there. The limiter hears a peak between
// samples only once it's over the ceiling, so each pass may find one the last didn't: the most it may
// be turned up is the least any pass has found.
const tolerance = 0.05
const passes = 8
const ceilingDb = 20 * Math.log10(ceiling.ceiling)

interface Pass {
  readonly gain: number
  readonly measured: number
  /** How loud it measured before the limiter. */
  readonly unlimited: number
}

const delivered = (options: MixOptions, apart: boolean): Stems => {
  const { loudness, window, video } = options
  if (loudness === undefined) return run(options, apart, 1)
  const whole =
    window === undefined
      ? options
      : { ...options, video: { ...video, durationInFrames: window.totalFrames }, window: undefined }
  // Each pass mixes the whole film and keeps only how loud it came out, before the limiter too, and
  // the peak the limiter heard, so no more than one film's mix is held at once.
  const pass = (gain: number) => {
    const stems = run(whole, false, 10 ** (gain / 20), true)
    const measured = Meter.integrated(stems.audio.map(Meter.kWeighted))
    return { gain, measured, unlimited: stems.unlimited ?? measured, stems }
  }
  // The most a mix turned by `gain` dB may be turned, by the peak the limiter heard in it: none further
  // up when it's squashed already.
  const mostFor = ({ gain, stems }: ReturnType<typeof pass>) =>
    stems.peak > 0 ? gain + ceilingDb + Meter.squashing - 20 * Math.log10(stems.peak) : Number.POSITIVE_INFINITY
  let last = pass(0)
  // Silence, or a mix too quiet for BS.1770 to measure at all, is delivered as it's mixed.
  if (!Number.isFinite(last.measured)) {
    return window === undefined && !apart ? last.stems : run(options, apart, 1)
  }
  let most = Math.max(0, mostFor(last))
  // The nearest passes under and over its loudness, and what each came out as.
  let under: Pass | undefined
  let over: Pass | undefined
  const tried: Array<Pass> = []
  const keep = ({ gain, measured, unlimited }: Pass) => {
    const each = { gain, measured, unlimited }
    tried.push(each)
    if (measured < loudness && (under === undefined || gain > under.gain)) under = each
    if (measured > loudness && (over === undefined || gain < over.gain)) over = each
  }
  keep(last)
  // How far its loudness moved for a decibel of gain on the last turn up: turned up by as much again,
  // it lands near its loudness, and if past it, the next pass closes in between.
  let slope = 1
  for (let count = 1; count < passes; count++) {
    if (Math.abs(loudness - last.measured) < tolerance && last.gain <= most) break
    const wanted =
      under !== undefined && over !== undefined
        ? between(under, over, loudness)
        : over !== undefined
          ? // Where the nearest pass over it would measure its loudness before the limiter: there or
            // further down. Worked out from that pass each time, as blocks that fall under BS.1770's
            // gate as a mix is turned down make it louder than its gain alone says.
            over.gain + (loudness - over.unlimited)
          : last.gain + (loudness - last.measured) / slope
    const next = Math.min(most, wanted)
    if (Math.abs(next - last.gain) < 0.005) break
    const before = last
    last = pass(next)
    if (next > before.gain) {
      slope = Math.min(1, Math.max(0.25, (last.measured - before.measured) / (next - before.gain)))
    }
    most = Math.min(most, Math.max(0, mostFor(last)))
    keep(last)
  }
  // The pass nearest its loudness among those its peaks let be: if a later pass found them louder than
  // the one it would be, one more, turned only as far as they let it.
  const fits = tried.filter(({ gain, measured }) => gain <= most + 0.01 && Number.isFinite(measured))
  if (last.gain > most + 0.01) {
    last = pass(most)
    fits.push({ gain: last.gain, measured: last.measured, unlimited: last.unlimited })
  }
  const best = fits.reduce((nearest, each) =>
    Math.abs(loudness - each.measured) < Math.abs(loudness - nearest.measured) ? each : nearest,
  )
  return window === undefined && !apart && best.gain === last.gain
    ? last.stems
    : run(options, apart, 10 ** (best.gain / 20))
}

// A gain between a pass under its loudness and one over it: where the line through them meets it,
// or halfway when that's at either end or can't be drawn.
const between = (under: Pass, over: Pass, loudness: number) => {
  const reached = Number.isFinite(under.measured)
    ? under.gain + ((loudness - under.measured) * (over.gain - under.gain)) / (over.measured - under.measured)
    : Number.NaN
  const room = (over.gain - under.gain) / 10
  return reached > under.gain + room && reached < over.gain - room ? reached : (under.gain + over.gain) / 2
}

/**
 * `clips` mixed for `video`, or for the part of the film `window` says, each role and the master
 * through the changes made to them, `strips`. The whole film is mixed either way, so the ducking and
 * the limiter keep their history at a cut. With `loudness`, what's given back is turned before the
 * limiter until it measures that.
 */
export const mix = (options: MixOptions): Channels => delivered(options, false).audio

/**
 * `clips` mixed as `mix` mixes them, and apart, the dialogue and everything under it, as the master's
 * gain and pan turn them and as loud as it's delivered, before its inserts and the limiter.
 */
export const mixApart = (options: MixOptions): Stems => delivered(options, true)
