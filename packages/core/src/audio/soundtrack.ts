import * as Duration from "effect/Duration"
import type { FrameIndex, Spec } from "../film/value.ts"
import { compress, ducker } from "./dsp/compressor.ts"
import { gate, loudness } from "./dsp/dynamics.ts"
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
} from "./dsp/filters.ts"
import { leadIn, limiter, limiting } from "./dsp/limiter.ts"
import * as Meter from "./loudness.ts"
import { chorus, chorusTail, phaser } from "./dsp/modulation.ts"
import { before, peakBound, point, taps } from "./dsp/oversample.ts"
import { panned, panSample } from "./dsp/pan.ts"
import { pitch } from "./dsp/pitch.ts"
import { resample } from "@corte/runtime/Resample"
import { type Convolve, reverb } from "./dsp/reverb.ts"
import { type Resolved, valueAt } from "./level.ts"
import { type Knob, keptRange, knobs } from "./mix-filter.ts"
import * as Rate from "../time/rate.ts"
import { Filter, type Role } from "../film/timing.ts"

// The film's sound, mixed: each sound and line as a clip, rendered ahead with its fades in it, taken
// to the mix's rate, through its filters, turned by its gain and set left to right by its pan; a
// line summed with its voice's others through the voice's strip, and what goes through a group
// summed with the group's others through the group's, out as the group's role; a nest's stems, mixed
// apart and only where they're played, are clips too; placed on the sample it starts on; summed by
// role, each role through the changes made to it,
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
 * A strip a clip is summed on before its role: a voice's or a group's. `name` tells it from the
 * others of the mix.
 */
export interface Bus {
  readonly name: string
  readonly strip: Strip
  /** First sample excluded from this sum, after processing its tails. */
  readonly stop?: number
}

/**
 * One placement of a sound, a line or a nest's stem, as the mix plays it: its samples at their own
 * rate, from the frame it starts on, its fades in them; its role, what it goes through, its gain and
 * its pan; and its voice's strip and its group's.
 */
export interface Clip {
  readonly channels: Channels
  readonly sampleRate: number
  /** The sound's name, the line's voice or the nest's, for tests and for whoever reads a mix. */
  readonly name: string
  readonly startFrame: number
  readonly role: Role
  /**
   * The second of the film its filters' points count from, where it starts unless it says: the
   * placement's own start.
   */
  readonly origin?: number | undefined
  readonly filters: ReadonlyArray<Filter>
  readonly gain: number | Curve
  readonly pan?: number | Curve | undefined
  /** Its voice's strip, a line's, when it changes what it's given. */
  readonly voice?: Bus | undefined
  /** The group it goes through, which goes out as `role`. */
  readonly group?: Bus | undefined
  /**
   * What `Mix.listen` tells it by, in the cut it's from: its placement in the timing's sounds, a
   * line's voice by its key, or the placement of a nest whose stem it is.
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
  /** Where the master limiter had to turn the mix down most, in film time. */
  readonly trigger?: Trigger | undefined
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
const wetOf = (channels: Channels, insert: Insert, at: number, convolve?: Convolve) => {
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
    channels: insert.filters.reduce<Channels>(
      (sound, filter) => through(sound, filter, first, insert.start, convolve),
      taken,
    ),
  }
}

// A clip, its first sample sample `at` of the film, through an insert: what it takes in through its
// filters, the rest by them.
const inserted = (channels: Channels, insert: Insert, at: number, convolve?: Convolve): Channels => {
  const wet = wetOf(channels, insert, at, convolve)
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
const stripped = (
  channels: Channels,
  { filters = [], inserts, gain, pan }: Strip,
  at: number,
  convolve?: Convolve,
): Channels => {
  const own = filters.reduce((sound, filter) => through(sound, filter, at, 0, convolve), channels)
  const filtered = inserts.reduce((sound, insert) => inserted(sound, insert, at, convolve), own)
  return pannedAt(gain === undefined ? filtered : turned(filtered, gain, at), pan, at)
}

// A clip, its first sample sample `at` of the film, through its own way into the mix: its filters,
// its gain and its pan.
const stage = (
  channels: Channels,
  { origin, filters, gain, pan }: Pick<Clip, "origin" | "filters" | "gain" | "pan">,
  at: number,
  convolve?: Convolve,
): Channels => {
  const from = origin ?? at / sampleRate
  const filtered = filters.reduce((sound, filter) => through(sound, filter, at, from, convolve), channels)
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
const through = (channels: Channels, filter: Filter, at: number, origin: number, convolve?: Convolve): Channels => {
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
        convolve,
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

const blockPeak = (channels: Channels, count: number) => {
  let peak = 0
  for (const samples of channels) {
    for (let i = 0; i < count; i++) {
      const level = Math.abs(samples[i] ?? 0)
      if (level > peak) peak = level
    }
  }
  return peak
}

export type AddSamples = (target: Float32Array, samples: Float32Array, gain: number) => void

const add: AddSamples = (target, samples, gain) => {
  for (let i = 0; i < target.length; i++) target[i] = (target[i] ?? 0) + (samples[i] ?? 0) * gain
}

// Adds what of `channels`, placed from sample `at` and turned by `gain`, falls in the block from
// `start`, `count` long, into `bus`.
const addInto = (
  bus: Channels,
  channels: Channels,
  at: number,
  gain: number,
  start: number,
  count: number,
  accumulate: AddSamples = add,
) => {
  const from = Math.max(start, at)
  for (const [channel, target] of bus.entries()) {
    const samples = channels[channel]
    if (samples === undefined) continue
    const to = Math.min(start + count, at + samples.length)
    if (to > from) accumulate(target.subarray(from - start, to - start), samples.subarray(from - at, to - at), gain)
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
  readonly name: string
  readonly at: number
  readonly channels: Channels
  readonly gain: number
}

/** A sound on its way into the mix: its voice's strip and its group's, when it still goes through them. */
interface Going extends Placed {
  readonly role: Role
  readonly voice?: Bus | undefined
  readonly group?: Bus | undefined
}

/**
 * `sounds` summed on `bus`, through its strip: two channels, as a role's, so its pan goes by one law
 * whatever it's given, and a line panned on its own doesn't move its voice's others. With filters of
 * its own, from the start of the mix, so a tremolo swings where it would have.
 */
const onBus = (sounds: ReadonlyArray<Going>, bus: Bus, convolve?: Convolve): Placed => {
  const first = sounds.reduce((earliest, sound) => Math.min(earliest, sound.at), Number.POSITIVE_INFINITY)
  const own = (bus.strip.filters ?? []).length > 0
  const at = own ? Math.min(first, 0) : first
  const end = sounds.reduce((last, sound) => Math.max(last, sound.at + longest(sound.channels)), at)
  const sum: Channels = [new Float32Array(end - at), new Float32Array(end - at)]
  for (const sound of sounds) {
    addInto(sum, stereo(sound.channels), sound.at, sound.gain, at, end - at)
  }
  const channels = stripped(sum, bus.strip, at, convolve)
  const stop = bus.stop
  return {
    name: sounds.length === 1 && sounds[0] !== undefined ? sounds[0].name : bus.name,
    at,
    channels: stop === undefined ? channels : channels.map((channel) => channel.subarray(0, Math.max(0, stop - at))),
    gain: 1,
  }
}

// A stop separates two sums even when a new source starts on the very sample of the cut.
// Keep their voice processing separate too, so an old echo cannot feed the next group.
const groupKey = (group: Bus) => `${group.stop ?? ""}:${group.name}`
const voiceKey = (sound: Pick<Going, "voice" | "group">) =>
  `${sound.voice?.name ?? ""}|${sound.group === undefined ? "" : groupKey(sound.group)}`

/**
 * Sounds through their voices' strips and their groups': a voice's lines through one group summed on its strip, then what goes through a group summed on its
 * own, which goes out as its role.
 */
const throughBuses = (sounds: ReadonlyArray<Going>, convolve?: Convolve): ReadonlyArray<Going> => {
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
    // In the order of their names, so what's summed after them is summed in the same order whatever
    // of a nest's mix is made.
    const ordered = [...onEach.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    for (const [, { bus, sounds: on }] of ordered) {
      const [first] = on
      if (first !== undefined) out.push({ ...first, ...onBus(on, bus, convolve), voice: undefined })
    }
    return out
  }
  const voiced = summed(sounds, (sound) => sound.voice, voiceKey)
  return summed(
    voiced,
    (sound) => sound.group,
    (_, bus) => groupKey(bus),
  ).map((sound) => ({ ...sound, group: undefined }))
}

// Parts that start on the same sample, summed: two channels, as long as the longest.
const summedTogether = (parts: ReadonlyArray<Channels>): Channels => {
  const length = parts.reduce((longest, part) => Math.max(longest, part[0]?.length ?? 0, part[1]?.length ?? 0), 0)
  const sum = [new Float32Array(length), new Float32Array(length)]
  for (const part of parts) addInto(sum, stereo(part), 0, 1, 0, length)
  return sum
}

/**
 * Parts that start on the same sample, back from what was made of their sum, `sum`, as `wet`, from
 * its sample `wetAt` on, `taken` the share of the sum it took in at each: each part keeps what it
 * gave, plus a share of what changed as large as its share of the loudness there, over the last
 * twentieth of a second. What changes nothing leaves every part as it was. Before any part is heard,
 * what changed is no part's: filters make nothing of silence but rounding, and so a part that's
 * silent all along, or isn't there, changes no other's share. Two channels each.
 */
const sharedOut = (
  parts: ReadonlyArray<Channels>,
  sum: Channels,
  wet: Channels,
  wetAt: number,
  taken: (index: number) => number,
): ReadonlyArray<Channels> => {
  const smoothing = Math.exp(-1 / (0.05 * sampleRate))
  const length = Math.max(longest(sum), wetAt + longest(wet))
  const energies = parts.map(() => 0)
  let shares = parts.map(() => 0)
  const outs = parts.map(() => [new Float32Array(length), new Float32Array(length)])
  for (let index = 0; index < length; index++) {
    for (const [which, part] of parts.entries()) {
      const [left, right] = [part[0]?.[index] ?? 0, part[1]?.[index] ?? part[0]?.[index] ?? 0]
      energies[which] = smoothing * (energies[which] ?? 0) + (1 - smoothing) * (left * left + right * right)
    }
    const total = energies.reduce((all, energy) => all + energy, 0)
    // In silence, the shares stay as they were last heard.
    if (total > 1e-12) shares = energies.map((energy) => energy / total)
    // What changed of the sum, shared out; what each part gave stays its own.
    const into = index - wetAt
    for (const channel of [0, 1]) {
      const added = into >= 0 ? (wet[channel]?.[into] ?? 0) : 0
      const difference = added - (sum[channel]?.[index] ?? 0) * taken(index)
      for (const [which, part] of parts.entries()) {
        const out = outs[which]?.[channel]
        const own = part[channel]?.[index] ?? part[0]?.[index] ?? 0
        if (out !== undefined) out[index] = own + difference * (shares[which] ?? 0)
      }
    }
  }
  return outs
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
const wetsOf = (
  strip: Strip | undefined,
  summed: (start: number, count: number) => Channels,
  convolve?: Convolve,
): ReadonlyArray<Wet> => {
  const wets: Array<Wet> = []
  for (const insert of strip?.inserts ?? []) {
    const { from, to } = windowOf(insert)
    if (to <= from) continue
    const sum = summed(from, to - from)
    throughStrip(sum, from, to - from, { inserts: [] }, wets)
    const wet = wetOf(sum, insert, from, convolve)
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
// strip and its group's, summed with the others on them.
const byRoleOf = (clips: ReadonlyArray<Clip>, samplesAt: (frame: number) => number, convolve?: Convolve) => {
  const byRole = new Map<Role, Array<Placed>>(roles.map((role) => [role, []]))
  const sounds: Array<Going> = []
  // A nest placement's stems with filters go through them together, as one recording's sound.
  const stems = new Map<number, Array<Clip>>()
  for (const clip of clips) {
    const placement = clip.source?.nest
    if (placement === undefined || clip.filters.length === 0) continue
    stems.set(placement, [...(stems.get(placement) ?? []), clip])
  }
  for (const together of stems.values()) sounds.push(...filteredTogether(together, samplesAt, convolve))
  for (const clip of clips) {
    if (clip.source?.nest !== undefined && clip.filters.length > 0) continue
    const at = samplesAt(clip.startFrame)
    const atRate = clip.sampleRate === sampleRate ? clip.channels : resample(clip.channels, clip.sampleRate, sampleRate)
    // A gain that doesn't move, with nothing after it but its pan, is applied as the clip is summed:
    // the same products, without a copy of the clip.
    const steady = typeof clip.gain === "number" ? clip.gain : 1
    const own = stage(
      sourceOf(atRate),
      { origin: clip.origin, filters: clip.filters, gain: steady === 1 ? clip.gain : 1, pan: clip.pan },
      at,
      convolve,
    )
    sounds.push({
      name: clip.name,
      at,
      channels: own,
      gain: steady,
      role: clip.role,
      voice: clip.voice,
      group: clip.group,
    })
  }
  for (const {
    name,
    at,
    channels: [left, right],
    gain,
    role,
  } of throughBuses(sounds, convolve)) {
    // Never panned, one channel is heard as much in each ear, as the middle of the pan law has it.
    byRole.get(role)?.push({ name, at, channels: left === undefined ? [] : [left, right ?? left], gain })
  }
  return byRole
}

/**
 * One placement's clips, a nest's stems, through its filters together, as one recording's sound goes
 * through them: their sum filtered, each stem back with its share of what they changed, then through
 * its gain and pan.
 */
const filteredTogether = (
  clips: ReadonlyArray<Clip>,
  samplesAt: (frame: number) => number,
  convolve?: Convolve,
): ReadonlyArray<Going> => {
  const placed = clips.map((clip) => ({
    clip,
    at: samplesAt(clip.startFrame),
    channels: sourceOf(
      clip.sampleRate === sampleRate ? clip.channels : resample(clip.channels, clip.sampleRate, sampleRate),
    ),
  }))
  const [first] = placed
  if (first === undefined) return []
  const at = placed.reduce((earliest, part) => Math.min(earliest, part.at), first.at)
  // Each from the same sample, so they're summed and shared out sample for sample.
  const parts = placed.map(({ at: from, channels }) => {
    const length = from - at + longest(channels)
    const part: Channels = [new Float32Array(length), new Float32Array(length)]
    addInto(part, stereo(channels), from, 1, at, length)
    return part
  })
  const sum = summedTogether(parts)
  const origin = first.clip.origin ?? at / sampleRate
  const wet = stereo(first.clip.filters.reduce((sound, filter) => through(sound, filter, at, origin, convolve), sum))
  return sharedOut(parts, sum, wet, 0, () => 1).flatMap((channels, index) => {
    const clip = placed[index]?.clip
    if (clip === undefined) return []
    const steady = typeof clip.gain === "number" ? clip.gain : 1
    const own = stage(channels, { filters: [], gain: steady === 1 ? clip.gain : 1, pan: clip.pan }, at)
    return [{ name: clip.name, at, channels: own, gain: steady, role: clip.role, voice: clip.voice, group: clip.group }]
  })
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
 * voices and the master and its ceiling take the sum. What `Mix.listen` hears of a role, group, voice or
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

/** Samples of the mix from `start` to `end`, counted from the start of what's mixed. */
export interface Span {
  readonly start: number
  readonly end: number
}

/** Spans in order, those that overlap or touch joined into one, none empty. */
export const joined = (spans: Iterable<Span>): ReadonlyArray<Span> => {
  const out: Array<Span> = []
  const sorted = [...spans].filter((span) => span.end > span.start).sort((a, b) => a.start - b.start)
  for (const span of sorted) {
    const last = out.at(-1)
    if (last !== undefined && span.start <= last.end) {
      out[out.length - 1] = { ...last, end: Math.max(last.end, span.end) }
    } else out.push(span)
  }
  return out
}

/**
 * What of `spans`, in order and apart as `joined` gives them, falls from `start` to `end`: found by
 * halving, so asking it of each of many clips doesn't go through every span each time.
 */
export const within = (spans: ReadonlyArray<Span>, start: number, end: number): ReadonlyArray<Span> => {
  const out: Array<Span> = []
  for (let index = firstEndingAfter(spans, start); index < spans.length; index++) {
    const span = spans[index]
    if (span === undefined || span.start >= end) break
    const [from, to] = [Math.max(span.start, start), Math.min(span.end, end)]
    if (to > from) out.push({ start: from, end: to })
  }
  return out
}

/** The first of `spans`, in order and apart, that ends after `at`; their count when none does. */
const firstEndingAfter = (spans: ReadonlyArray<Span>, at: number): number => {
  let [low, high] = [0, spans.length]
  while (low < high) {
    const middle = (low + high) >>> 1
    if ((spans[middle]?.end ?? Number.POSITIVE_INFINITY) <= at) low = middle + 1
    else high = middle
  }
  return low
}

const everything: ReadonlyArray<Span> = [{ start: Number.NEGATIVE_INFINITY, end: Number.POSITIVE_INFINITY }]

/**
 * How many samples longer `filters` give a sound back than they take it, at most: a reverb's tail, an
 * echo's repeats, a chorus's latest copy. The others give back as many as they take.
 */
export const ringOf = (filters: ReadonlyArray<Filter>): number =>
  filters.reduce((ring, filter) => {
    if (filter._tag === "Reverb") return ring + Math.ceil(Duration.toSeconds(filter.tail) * sampleRate) + 1
    if (filter._tag === "Echo") return ring + 4 * (Math.ceil(Duration.toSeconds(filter.delay) * sampleRate) + 1)
    if (filter._tag === "Chorus") return ring + chorusTail(sampleRate)
    return ring
  }, 0)

/**
 * What of a strip's sum its inserts need, for `heard` of what comes out of it, and which of them do:
 * an insert whose filters ring into what's heard takes in what's summed over its whole window, as its
 * filters run from its start. `shared`, as a nest's master shares what it changed out among the
 * roles, by their loudness since it came in: from its start to as far as it's heard too.
 */
const throughInserts = (heard: ReadonlyArray<Span>, inserts: ReadonlyArray<Insert>, shared: boolean) => {
  let spans = heard
  const needed: Array<Insert> = []
  for (const insert of [...inserts].reverse()) {
    const { from, to } = windowOf(insert)
    if (to <= from) continue
    const last = within(spans, from, to + ringOf(insert.filters)).at(-1)
    if (last === undefined) continue
    needed.unshift(insert)
    spans = joined([...spans, { start: from, end: shared ? Math.max(to, last.end) : to }])
  }
  return { spans, needed }
}

/**
 * A clip as the mix plans it before it's made: from sample `at` of the mix, `length` long at the
 * mix's rate, what it goes through and the role it goes out as; none for a nest's, which goes out as
 * each of the nest's roles.
 */
export interface Shape extends Pick<Clip, "filters" | "voice" | "group"> {
  readonly at: number
  readonly length: number
  readonly role?: Role | undefined
}

/**
 * What of each clip `stems` needs to give `spans` of a nest's mix back exactly, as it would make them
 * from every clip whole: what a clip whose way into the mix only turns and pans it plays there, and
 * any clip whole whose filters, or whose voice's or group's, ring into what's needed, as they run from
 * its start, and every clip on such a voice or group; and what each insert that rings into it takes
 * in, on its role or the master. None of a clip nothing of which is needed.
 */
export const reach = (options: {
  readonly shapes: ReadonlyArray<Shape>
  readonly strips?: Strips | undefined
  readonly spans: ReadonlyArray<Span>
  readonly total: number
}): ReadonlyArray<ReadonlyArray<Span>> => {
  const strips = options.strips ?? {}
  const heard = within(joined(options.spans), 0, options.total)
  const beforeMaster = within(throughInserts(heard, strips.master?.inserts ?? [], true).spans, 0, options.total)
  const byRole = new Map(
    roles.map((role) => [role, throughInserts(beforeMaster, strips[role]?.inserts ?? [], false).spans]),
  )
  const anyRole = joined(roles.flatMap((role) => byRole.get(role) ?? []))
  const roleOf = (shape: Shape) => (shape.role === undefined ? anyRole : (byRole.get(shape.role) ?? []))
  const staged = (shape: Shape) => ({ start: shape.at, end: shape.at + shape.length + ringOf(shape.filters) })
  // Where what comes out of each voice and group can be heard, and what's needed of those it goes out as.
  const extents = new Map<string, Span>()
  const widen = (key: string, span: Span) => {
    const known = extents.get(key)
    extents.set(
      key,
      known === undefined ? span : { start: Math.min(known.start, span.start), end: Math.max(known.end, span.end) },
    )
  }
  // What comes out of a voice or group, from what's summed on it, `span`: from the mix's start when it
  // has filters of its own, which run from there, to where they ring; then each insert that takes any
  // of it in gives back over its whole window, to where that ends and rings, whatever it took in.
  const outOf = (bus: Bus, span: Span) => {
    const own = bus.strip.filters ?? []
    const start = own.length > 0 ? Math.min(span.start, 0) : span.start
    const end = bus.strip.inserts.reduce(
      (end, insert) => {
        const { from, to } = windowOf(insert)
        return to > from && from < end && to > start ? Math.max(end, to + ringOf(insert.filters)) : end
      },
      span.end + ringOf(own),
    )
    return { start, end }
  }
  for (const shape of options.shapes) {
    if (shape.voice !== undefined) widen(`voice:${voiceKey(shape)}`, staged(shape))
    else if (shape.group !== undefined) widen(`group:${groupKey(shape.group)}`, staged(shape))
  }
  for (const shape of options.shapes) {
    const voiced = extents.get(`voice:${voiceKey(shape)}`)
    if (shape.voice !== undefined && shape.group !== undefined && voiced !== undefined) {
      widen(`group:${groupKey(shape.group)}`, outOf(shape.voice, voiced))
    }
  }
  // What's asked of each group: what each role it goes out as needs, once for each role.
  const asked = new Map<string, Set<Role | undefined>>()
  for (const shape of options.shapes) {
    if (shape.group === undefined) continue
    const key = `group:${groupKey(shape.group)}`
    asked.set(key, (asked.get(key) ?? new Set()).add(shape.role))
  }
  // A bus that only turns and pans gives back what's asked of it; one with filters or inserts, all
  // it's given, if what comes out of it is heard, and none of it if not.
  const neededOf = (bus: Bus, key: string, wanted: ReadonlyArray<Span>): ReadonlyArray<Span> => {
    if ((bus.strip.filters ?? []).length === 0 && bus.strip.inserts.length === 0) return wanted
    const extent = extents.get(key)
    if (extent === undefined) return []
    const out = outOf(bus, extent)
    return within(wanted, out.start, out.end).length > 0 ? everything : []
  }
  const groups = new Map<string, ReadonlyArray<Span>>()
  const ofGroup = (shape: Shape) => {
    if (shape.group === undefined) return roleOf(shape)
    const key = `group:${groupKey(shape.group)}`
    const known = groups.get(key)
    if (known !== undefined) return known
    const wanted = joined([...(asked.get(key) ?? [])].flatMap((role) => roleOf({ ...shape, role })))
    const needed = neededOf(
      shape.group,
      key,
      shape.group.stop === undefined ? wanted : within(wanted, 0, shape.group.stop),
    )
    groups.set(key, needed)
    return needed
  }
  return options.shapes.map((shape) => {
    const wanted =
      shape.voice === undefined ? ofGroup(shape) : neededOf(shape.voice, `voice:${voiceKey(shape)}`, ofGroup(shape))
    const { start, end } = staged(shape)
    if (shape.filters.length > 0) {
      return within(wanted, start, end).length > 0 ? [{ start: shape.at, end: shape.at + shape.length }] : []
    }
    return within(wanted, shape.at, shape.at + shape.length)
  })
}

/** Part of a stem: its samples from sample `at` of the nest's mix. */
export interface Piece {
  readonly at: number
  readonly channels: Channels
}

/**
 * `clips` mixed alone, a stem for each role they go out as, as a nest's own mix gives them to the
 * film that places it: each role summed through its changes, `strips`; then every role through the
 * master's inserts together, each keeping what it gave and its share of what they changed, by its
 * share of their loudness since the insert came in, and through the master's gain and pan. What the
 * film does to its roles, its ducking and its ceiling, it does to the stems.
 *
 * Only `spans` of `video` are given back, the whole of it unless they're given: a piece of each stem
 * for each span, the same samples as the whole stem has there, from what `reach` says each clip is
 * needed for. Each insert that rings into a span is run over its window, and nothing else outside
 * them is mixed.
 */
export const stems = (options: {
  readonly clips: ReadonlyArray<Clip>
  readonly video: Spec
  readonly strips?: Strips | undefined
  readonly spans?: ReadonlyArray<Span> | undefined
  readonly convolve?: Convolve | undefined
}): ReadonlyArray<readonly [Role, ReadonlyArray<Piece>]> => {
  const { samplesAt, totalSamples } = extent(options.video)
  const strips = options.strips ?? {}
  const heard = within(joined(options.spans ?? [{ start: 0, end: totalSamples }]), 0, totalSamples)
  const master = throughInserts(heard, strips.master?.inserts ?? [], true)
  const beforeMaster = within(master.spans, 0, totalSamples)
  const byRole: Array<readonly [Role, ReadonlyArray<Piece>]> = []
  for (const [role, placed] of byRoleOf(options.clips, samplesAt, options.convolve)) {
    if (placed.length === 0) continue
    const strip = strips[role]
    const { needed } = throughInserts(beforeMaster, strip?.inserts ?? [], false)
    const wets = wetsOf(
      strip === undefined ? undefined : { ...strip, inserts: needed },
      (start, count) => summedOn(placed, start, count),
      options.convolve,
    )
    const pieces = beforeMaster.map(({ start, end }) => {
      const sum = summedOn(placed, start, end - start)
      throughStrip(sum, start, end - start, strip, wets)
      return { at: start, channels: sum }
    })
    byRole.push([role, pieces])
  }
  if (strips.master === undefined || byRole.length === 0) {
    return byRole.map(([role, pieces]) => [role, cut(pieces, heard)])
  }
  for (const insert of master.needed) sharedThrough(byRole, beforeMaster, insert, options.convolve)
  const bare = { ...strips.master, inserts: [] }
  return byRole.map(([role, pieces]) => {
    for (const { at, channels } of pieces) throughStrip(channels, at, longest(channels), bare, [])
    return [role, cut(pieces, heard)] as const
  })
}

// The roles' pieces through an insert on the master, in place: their sum through its filters over
// its window, each role keeping what it gave, plus a share of what the insert changed of the sum as
// large as its share of their loudness since the insert came in, over the last twentieth of a second.
const sharedThrough = (
  byRole: ReadonlyArray<readonly [Role, ReadonlyArray<Piece>]>,
  spans: ReadonlyArray<Span>,
  insert: Insert,
  convolve?: Convolve,
) => {
  const { from, share } = windowOf(insert)
  const span = spans.find(({ start, end }) => start <= from && from < end)
  if (span === undefined) return
  // Each role's piece from where the insert starts, as views, so what's shared out lands in it.
  const parts = byRole.map(([, pieces]) => {
    const piece = pieces.find(({ at }) => at === span.start)
    return (piece?.channels ?? []).map((samples) => samples.subarray(from - span.start))
  })
  const sum = summedTogether(parts)
  const wet = wetOf(sum, insert, from, convolve)
  if (wet === undefined) return
  const length = Math.min(span.end - from, wet.at - from + longest(wet.channels))
  const head = (channels: Channels) => channels.map((samples) => samples.subarray(0, length))
  const out = sharedOut(parts.map(head), head(sum), head(stereo(wet.channels)), wet.at - from, (index) =>
    share(from + index),
  )
  for (const [which, part] of parts.entries()) {
    for (const [channel, samples] of part.entries()) samples.set((out[which]?.[channel] ?? []).slice(0, length))
  }
}

// What of `pieces` each of `spans` holds: each span inside one piece, both in order, walked together.
const cut = (pieces: ReadonlyArray<Piece>, spans: ReadonlyArray<Span>): ReadonlyArray<Piece> => {
  const out: Array<Piece> = []
  let index = 0
  for (const { start, end } of spans) {
    while (index < pieces.length && (pieces[index]?.at ?? 0) + longest(pieces[index]?.channels ?? []) < end) index++
    const piece = pieces[index]
    if (piece === undefined || piece.at > start) continue
    if (piece.at === start && longest(piece.channels) === end - start) {
      out.push(piece)
    } else {
      out.push({
        at: start,
        channels: piece.channels.map((samples) => samples.slice(start - piece.at, end - piece.at)),
      })
    }
  }
  return out
}

interface Trigger {
  readonly frame: number
  readonly name: string
  readonly level: number
}

// For a point between samples, only its 32 taps matter. Use the actual, already
// processed clips and the ducker's gain. A shared insert has one wet output:
// count it once under the strip's name instead of blaming a particular clip.
const firstTap = (quarter: number) => Math.floor(quarter / 4) - before
const triggerOf = (
  quarter: number,
  duck: Float32Array | undefined,
  {
    video,
    totalSamples,
    delivery,
    byRole,
    strips,
    wets,
    masterWets,
  }: {
    readonly video: Spec
    readonly totalSamples: number
    readonly delivery: number
    readonly byRole: ReturnType<typeof byRoleOf>
    readonly strips: Strips
    readonly wets: ReadonlyMap<Role, ReadonlyArray<Wet>>
    readonly masterWets: ReadonlyArray<Wet>
  },
): Trigger | undefined => {
  const start = Math.max(0, firstTap(quarter))
  const count = Math.min(totalSamples, firstTap(quarter) + taps) - start
  const index = Math.floor(quarter / 4) - start
  const phase = quarter % 4
  const levels = new Map<string, Array<number>>()
  const dry = (wet: ReadonlyArray<Wet>) => wet.map((part) => ({ ...part, channels: [] }))
  const master = dry(masterWets)
  const record = (name: string, channels: Channels) => {
    const pair = levels.get(name) ?? [0, 0]
    for (const [ear, samples] of channels.entries()) {
      const value = phase === 0 ? (samples[index] ?? 0) : point(samples, index, phase - 1)
      pair[ear] = (pair[ear] ?? 0) + value * delivery
    }
    levels.set(name, pair)
  }
  const empty = () => [new Float32Array(count), new Float32Array(count)]
  for (const [role, placed] of byRole) {
    const wet = wets.get(role) ?? []
    const direct = dry(wet)
    const part = (name: string, channels: Channels, inserts: ReadonlyArray<Wet>) => {
      throughStrip(channels, start, count, strips[role], inserts)
      if (duck !== undefined && (role === "music" || role === "ambience")) {
        for (const samples of channels) {
          for (let i = 0; i < count; i++) samples[i] = (samples[i] ?? 0) * (duck[i] ?? 1)
        }
      }
      throughStrip(channels, start, count, strips.master, master)
      record(name, channels)
    }
    for (const clip of placed) {
      if (clip.at >= start + count || clip.at + longest(clip.channels) <= start) continue
      part(clip.name, summedOn([clip], start, count), direct)
    }
    if (wet.length > 0) part(`${role} insert`, empty(), wet)
  }
  if (masterWets.length > 0) {
    const channels = empty()
    throughStrip(channels, start, count, strips.master, masterWets)
    record("master insert", channels)
  }
  // Compare contributions on the ear that peaked, preserving polarity. A
  // loud signal cancelling the peak must not be recommended for attenuation.
  const total = [0, 1].map((ear) => [...levels.values()].reduce((sum, pair) => sum + (pair[ear] ?? 0), 0))
  const ear = Math.abs(total[0] ?? 0) >= Math.abs(total[1] ?? 0) ? 0 : 1
  const sign = Math.sign(total[ear] ?? 0)
  let strongest: { name: string; level: number } | undefined
  for (const [name, pair] of levels) {
    const level = sign * (pair[ear] ?? 0)
    if (level > (strongest?.level ?? 0)) strongest = { name, level }
  }
  if (strongest === undefined) return undefined
  const frame = Rate.frameOfSample(quarter, 4 * sampleRate, video.fps)
  return { frame, name: strongest.name, level: 20 * Math.log10(strongest.level) }
}

export const peakMessage = ({ frame, name, level }: Trigger) =>
  `At frame ${frame}, "${name}" contributes the most to the peak (${level.toFixed(1)} dBFS before limiting). Check its gain.`

const run = (
  { clips, video, window, strips = {}, addSamples, convolve }: MixOptions,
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

  const byRole = byRoleOf(clips, samplesAt, convolve)
  const wets = new Map(
    roles.map((role) => [
      role,
      wetsOf(strips[role], (start, count) => summedOn(byRole.get(role) ?? [], start, count), convolve),
    ]),
  )
  const heard = (role: Role) => (byRole.get(role) ?? []).length > 0
  const ducks = heard("dialogue") && (heard("music") || heard("ambience"))
  const master = strips.master
  // The mix before the master, a block at a time, each to `each`: the roles summed, each through its
  // strip, the music and the ambience ducked under the dialogue, the voices on top. Apart, the voices
  // and what's under them are kept as the master's gain and pan turn them; its inserts work on the
  // whole, so not on them.
  const beforeMaster = (
    each: (sum: Channels, start: number, count: number, duck: Float32Array | undefined) => void,
    keepApart: boolean,
  ) => {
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
            addInto(sum, clip.channels, clip.at, clip.gain, start, count, addSamples)
          }
        }
        throughStrip(sum, start, count, strips[role], wets.get(role) ?? [])
      }
      // The ambience goes under the voices with the music.
      addInto(music, ambience, 0, 1, 0, count, addSamples)
      const duck = ducking?.(music, voices, count)
      // Under the voices, everything else; then the voices on top of it.
      addInto(other, music, 0, 1, 0, count, addSamples)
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
      addInto(other, voices, 0, 1, 0, count, addSamples)
      each(other, start, count, duck)
    }
  }
  const meter = metered ? Meter.metering() : undefined
  let limiterStart = 0
  const startLimiter = (offset: number) =>
    limiting(
      sampleRate,
      ceiling,
      {
        channels: 2,
        length: totalSamples - offset,
        watch: { from: Math.max(0, from - offset), to: from + length - offset },
      },
      (out, at, count) => keep(audio, out, at + offset, count),
    )
  // Whole films retain every sample. A cut doesn't keep the lead-in, so
  // stream it through the limiter from the beginning as usual.
  let limit = window === undefined ? undefined : startLimiter(0)
  let peak = 0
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
  const masterWets = wetsOf(
    master,
    (start, count) => {
      const kept = windows.find(({ from, channels }) => from === start && longest(channels) === count)
      return kept === undefined
        ? [new Float32Array(count), new Float32Array(count)]
        : kept.channels.map((samples) => samples.slice())
    },
    convolve,
  )
  // Keep just the gain around a new deepest peak. The previous blocks cover
  // the limiter's look-ahead and a release already in progress at a cut.
  const history = ducks
    ? new Float32Array(block * (2 + Math.ceil((ceiling.release * sampleRate) / 1000 / block)))
    : undefined
  let triggerAt: number | undefined
  let peakDuck: Float32Array | undefined
  const remember = () => {
    const at = limit?.deepestAt()
    if (at === undefined) return
    const quarter = limiterStart * 4 + at
    if (quarter === triggerAt) return
    triggerAt = quarter
    if (history !== undefined) {
      const start = Math.max(0, firstTap(quarter))
      peakDuck = Float32Array.from({ length: taps }, (_, i) => history[(start + i) % history.length] ?? 1)
    }
  }
  beforeMaster((sum, start, count, duck) => {
    if (duck !== undefined && history !== undefined) history.set(duck.subarray(0, count), start % history.length)
    throughStrip(sum, start, count, master, masterWets)
    scaled(sum, count, delivery)
    meter?.push(sum, count)
    if (limit === undefined) {
      // Even a point between samples can't reach the ceiling if the loudest
      // sample times the sum of absolute interpolation weights stays under it.
      peak = Math.max(peak, blockPeak(sum, count))
      if (peak * peakBound <= ceiling.ceiling) {
        keep(audio, sum, start, count)
        return
      }
      // A peak can turn down samples before this block. Replay enough of
      // the quiet prefix to include its entire attack and interpolation.
      const offset = Math.max(0, start - leadIn(sampleRate, ceiling))
      limiterStart = offset
      limit = startLimiter(offset)
      if (start > offset) {
        limit.push(
          audio.map((samples) => samples.subarray(offset, start)),
          start - offset,
        )
      }
    }
    limit.push(sum, count)
    remember()
  }, apart)
  limit?.finish()
  remember()
  const trigger =
    triggerAt === undefined
      ? undefined
      : triggerOf(triggerAt, peakDuck, { video, totalSamples, delivery, byRole, strips, wets, masterWets })
  return {
    trigger,
    audio,
    voice,
    under,
    peak: Math.max(peak, limit?.loudest() ?? 0),
    pulled: -20 * Math.log10(limit?.deepest() ?? 1),
    unlimited: meter?.integrated(),
  }
}

/** What's mixed, for how long, and how loud it's delivered. */
export interface MixOptions {
  readonly convolve?: Convolve | undefined
  /** Optional native addition into a mixer-owned block. */
  readonly addSamples?: AddSamples | undefined
  readonly clips: ReadonlyArray<Clip>
  readonly video: Spec
  readonly window?: Window | undefined
  readonly strips?: Strips | undefined
  /** The integrated loudness, in LUFS, what's given back is brought to; none leaves it as mixed. */
  readonly loudness?: number | undefined
}

// How close to its loudness a delivered mix is brought, and in how many mixes at most. It's measured
// over the whole film, whatever part of it is given back, so a shot sounds as it does in the film.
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

// Keep the measurement already made while finding the whole film's gain for the
// encoder. A selection has that gain, but no programme loudness of its own.
const delivered = (options: MixOptions, apart: boolean): Stems & { readonly measured?: number } => {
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
  if (window !== undefined || apart) return run(options, apart, 10 ** (best.gain / 20))
  const stems = best.gain === last.gain ? last.stems : run(options, false, 10 ** (best.gain / 20))
  return { ...stems, measured: best.measured }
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
export const master = (options: MixOptions) => delivered(options, false)

export const mix = (options: MixOptions): Channels => master(options).audio

/**
 * `clips` mixed as `mix` mixes them, and apart, the dialogue and everything under it, as the master's
 * gain and pan turn them and as loud as it's delivered, before its inserts and the limiter.
 */
export const mixApart = (options: MixOptions): Stems => delivered(options, true)
