import * as Origins from "./origins.ts"
import type { Path, Playback, Signal, Span } from "./origins.ts"
import * as PlaybackId from "../film/playback-id.ts"
import { add, type AddSamples, sampleRate } from "@corte/audio/Signal"
import * as Duration from "effect/Duration"
import type { FrameIndex, Spec } from "../film/value.ts"
import * as Inserts from "@corte/audio/Inserts"
import { ducker } from "@corte/audio/Compressor"
import { gate, loudness } from "@corte/audio/Dynamics"
import {
  type Channels,
  equalizer,
  highpass,
  lowpass,
  paramAt,
  type Param,
  shelf,
  tremolo,
  width,
} from "@corte/audio/Filters"
import { leadIn, limiting } from "@corte/audio/Limiter"
import * as Meter from "@corte/audio/Loudness"
import { chorus, chorusTail, phaser } from "@corte/audio/Modulation"
import { before, peakBound, point, taps } from "@corte/audio/Oversample"
import { panned, panSample } from "@corte/audio/Pan"
import { pitch } from "@corte/audio/Pitch"
import { resample } from "@corte/runtime/Resample"
import { type Convolve, tailSamples } from "@corte/audio/Reverb"
import { cutEdgeGain, cutEdgeSeconds, type Resolved, valueAt } from "./level.ts"
import { type Knob, keptRange, knobs, sidechainKnobs } from "./mix-filter.ts"
import * as Rate from "../time/rate.ts"
import { Filter, type Listened, type Role, type Sidechain, targetKey } from "../film/timing.ts"

// The film's sound, mixed: each sound and line as a clip, rendered ahead with its fades in it, taken
// to the mix's rate, through its filters, turned by its gain and set left to right by its pan; a
// line summed with its voice's others through the voice's strip, and what goes through a group
// summed with the group's others through the group's, out as the group's role; a nest's stems, mixed
// apart and only where they're played, are clips too; placed on the sample it starts on; summed by
// role, each role through the changes made to it,
// its inserts, its gain and its pan; all of it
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
  readonly filters: ReadonlyArray<Filter | Sidechain>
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
  /** Shared by all pieces and stems of the same placement in the cut. */
  readonly source?: Playback | undefined
  /** The source intervals in film samples, before this clip's own filters. */
  readonly signal?: Signal | undefined
  /** This clip apart: what of it `path` makes and the rest, over a span of the film at least. */
  readonly separate?: Separate<Sampled> | undefined
}

/** Samples of a clip at their own rate, from the frame they start on, as a clip's are. */
export type Sampled = Pick<Clip, "channels" | "sampleRate" | "startFrame">

type Pair<T> = { readonly own: T; readonly rest: T }
type Shared = { readonly stage: string }
export type Separate<T> = (path: Path, span: Span) => Pair<T> | Shared

/** Part of a film: `video.durationInFrames` of its `totalFrames`, from `startFrame`. */
export interface Window {
  readonly startFrame: FrameIndex
  readonly totalFrames: number
}

/** A mixed soundtrack: the mix, and apart, the voices and everything under them, as the mix has them. */
export interface Stems {
  readonly balance?: ((path: Path, role: Role, from: number, to: number) => Balance) | undefined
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

const gainOnly = (insert: Insert) => {
  const [filter] = insert.filters
  return insert.filters.length === 1 && filter?._tag === "Sidechain" ? filter : undefined
}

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
const wetOf = (
  channels: Channels,
  insert: Insert,
  at: number,
  signal: Signal,
  convolve?: Convolve,
  detect?: Detector,
): Wet | undefined => {
  const { from, to, share } = windowOf(insert)
  // Over the insert's whole window, silence before and after what it takes in included, as the
  // film's own strips feed theirs: what moves in time, a tremolo's swing or a phaser's sweep, is
  // where it would be had it heard everything since, and a filter that holds what it heard, a
  // low-pass or a phaser, rings out to the insert's end, wherever the sound plays.
  const [first, last] = [from, to]
  if (Math.min(at + longest(channels), to) <= Math.max(at, from)) return undefined
  const only = gainOnly(insert)
  // A sidechain alone is a gain on each contribution. Keep it separate so the limiter can
  // attribute a peak to the playback that made it, even under compression.
  if (only !== undefined) {
    return detect === undefined
      ? undefined
      : { insert, at: first, channels: [], signal: [], gain: detect(only, first, last - first) }
  }
  const taken = channels.map((samples) => {
    const part = new Float32Array(last - first)
    for (let index = first; index < last; index++) part[index - first] = (samples[index - at] ?? 0) * share(index)
    return part
  })
  const output = insert.filters.reduce<SignalBlock>(
    (sound, filter) => {
      if (filter._tag !== "Sidechain") return through(sound, filter, first, insert.start, convolve)
      if (detect === undefined) return sound
      // The detector controls gain. Its audio never enters the return.
      const gain = detect(filter, first, longest(sound.channels))
      return {
        signal: sound.signal,
        channels: sound.channels.map((channel) => channel.map((sample, i) => sample * (gain[i] ?? 1))),
      }
    },
    { channels: taken, signal: Origins.between(signal, from, to) },
  )
  return { insert, at: first, ...output }
}

// The same fader for the whole bus and for a contribution to it.
const busFader = (channels: Channels, { gain, pan }: Strip, at: number) =>
  pannedAt(gain === undefined ? channels : turned(channels, gain, at), pan, at)

const fadeBusEdge = (channels: Channels, from: number, declick: ((sample: number) => number) | undefined): Channels =>
  declick === undefined
    ? channels
    : channels.map((channel) => {
        const out = channel.slice()
        for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * declick(from + i)
        return out
      })

// Channels can include leading silence or space reserved for an effect.
// Track the intervals occupied by the inputs independently of that storage.
interface SignalBlock {
  readonly channels: Channels
  readonly signal: Signal
}

// A clip through its own filters, gain and pan.
const stage = (
  input: SignalBlock,
  { origin, filters, gain, pan }: Pick<Clip, "origin" | "filters" | "gain" | "pan">,
  at: number,
  convolve?: Convolve,
): SignalBlock => {
  const from = origin ?? at / sampleRate
  const { channels: filtered, signal } = filters.reduce(
    (sound, filter) => through(sound, filter, at, from, convolve),
    input,
  )
  const louder =
    typeof gain === "number" ? (gain === 1 ? filtered : turned(filtered, () => gain, at)) : turned(filtered, gain, at)
  return { channels: pannedAt(louder, pan, at), signal }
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

// A clip through one of its filters, at the mix's rate, its first sample sample `at` of the film and
// its knobs' points counted from `origin`, a second of the film.
const through = (
  { channels, signal }: SignalBlock,
  filter: Filter,
  at: number,
  origin: number,
  convolve?: Convolve,
): SignalBlock => {
  // The entire input determines the return, even for a selection that hears
  // only part of it. Record its support where the filter actually runs.
  const origins = [...Origins.inputs(signal)]
  const spans = joined(signal)
  const output = (samples: Channels, intervals: ReadonlyArray<Span>): SignalBlock => ({
    channels: samples,
    signal: origins.length === 0 ? [] : intervals.map((span) => ({ ...span, origins })),
  })
  const same = (samples: Channels) => output(samples, spans)
  const ringing = (samples: Channels) => {
    const tail = longest(samples) - longest(channels)
    return output(samples, joined(spans.map((span) => ({ start: span.start, end: span.end + tail }))))
  }
  // Recursive filters can retain state across gaps. The stretcher also reads ahead.
  const held = (samples: Channels, start = spans[0]?.start ?? at) =>
    output(samples, [{ start, end: at + longest(samples) }])

  const knob = (level: Resolved, which: Knob) => knobAt(level, which, at, origin)
  return Filter.match(filter, {
    Highpass: ({ frequency }) => held(highpass(channels, sampleRate, knob(frequency, knobs.Highpass.frequency))),
    Lowpass: ({ frequency }) => held(lowpass(channels, sampleRate, knob(frequency, knobs.Lowpass.frequency))),
    Eq: ({ frequency, gain, width: octaves }) =>
      held(
        equalizer(channels, sampleRate, {
          frequency: knob(frequency, knobs.Eq.frequency),
          gain: knob(gain, knobs.Eq.gain),
          octaves: knob(octaves, knobs.Eq.width),
        }),
      ),
    LowShelf: ({ frequency, gain }) =>
      held(
        shelf(channels, sampleRate, {
          frequency: knob(frequency, knobs.LowShelf.frequency),
          gain: knob(gain, knobs.LowShelf.gain),
          high: false,
        }),
      ),
    HighShelf: ({ frequency, gain }) =>
      held(
        shelf(channels, sampleRate, {
          frequency: knob(frequency, knobs.HighShelf.frequency),
          gain: knob(gain, knobs.HighShelf.gain),
          high: true,
        }),
      ),
    Crush: ({ bits, sampleRate: rate }) =>
      held(Inserts.crush(channels, knob(bits, knobs.Crush.bits), knob(rate, knobs.Crush.sampleRate))),
    Compress: ({ amount }) => same(Inserts.compress(channels, knob(amount, knobs.Compress.amount))),
    Gate: ({ threshold, release }) =>
      same(
        gate(channels, sampleRate, {
          threshold: knob(threshold, knobs.Gate.threshold),
          release: Duration.toSeconds(release),
        }),
      ),
    Limit: ({ ceiling }) => same(Inserts.limit(channels, knob(ceiling, knobs.Limit.ceiling))),
    Loudness: ({ lufs }) => same(loudness(channels, lufs)),
    Chorus: ({ depth, frequency, wet }) =>
      ringing(
        chorus(channels, sampleRate, {
          depth: knob(depth, knobs.Chorus.depth),
          frequency: knob(frequency, knobs.Chorus.frequency),
          wet: knob(wet, knobs.Chorus.wet),
        }),
      ),
    Phaser: ({ depth, frequency }) =>
      held(
        phaser(channels, sampleRate, {
          depth: knob(depth, knobs.Phaser.depth),
          frequency: knob(frequency, knobs.Phaser.frequency),
        }),
      ),
    Width: ({ amount }) => same(width(channels, knob(amount, knobs.Width.amount))),
    Reverb: ({ tail, wet }) =>
      ringing(Inserts.reverb(channels, Duration.toSeconds(tail), knob(wet, knobs.Reverb.wet), convolve)),
    Pitch: ({ semitones }) => held(pitch(channels, knob(semitones, knobs.Pitch.semitones), sampleRate), at),
    Tremolo: ({ frequency, depth }) =>
      same(
        tremolo(channels, sampleRate, {
          frequency: knob(frequency, knobs.Tremolo.frequency),
          depth: knob(depth, knobs.Tremolo.depth),
        }),
      ),
    Drive: ({ amount }) => same(Inserts.drive(channels, knob(amount, knobs.Drive.amount))),
    Echo: ({ delay, decay, spread }) => {
      const offsets = Inserts.echoOffsets(Duration.toSeconds(delay))
      const copies = offsets.flatMap((offset) =>
        spans.map((span) => ({ start: span.start + offset, end: span.end + offset })),
      )
      return output(
        Inserts.echo(channels, {
          delay: Duration.toSeconds(delay),
          decay: knob(decay, knobs.Echo.decay),
          spread: knob(spread, knobs.Echo.spread),
        }),
        joined(copies),
      )
    },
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

const stereoBlock = (size: number): Channels => [new Float32Array(size), new Float32Array(size)]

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

type Contributor = Playback | { readonly _tag: "Bus" | "Insert"; readonly name: string }

/** A clip or a bus from sample `at` of the film, turned by `gain` as it's summed. */
interface Placed extends SignalBlock {
  readonly separate?: Separate<Pick<Piece, "at" | "channels">> | undefined
  readonly source:
    | Contributor
    | {
        readonly _tag: "Sum"
        readonly inputs: ReadonlyArray<Placed>
        readonly bus: Bus
        readonly wets: ReadonlyArray<Wet>
        readonly declick?: ((sample: number) => number) | undefined
        /** The strip's own filters, when it has any. */
        readonly chain?: Chain | undefined
      }
  readonly at: number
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
const onBus = (sounds: ReadonlyArray<Going>, bus: Bus, convolve?: Convolve, detect?: Detector): Placed => {
  const first = sounds.reduce((earliest, sound) => Math.min(earliest, sound.at), Number.POSITIVE_INFINITY)
  const own = (bus.strip.filters ?? []).length > 0
  const at = own ? Math.min(first, 0) : first
  const end = sounds.reduce((last, sound) => Math.max(last, sound.at + longest(sound.channels)), at)
  const sum = summedOn(sounds, at, end - at)
  const initial = (bus.strip.filters ?? []).reduce<SignalBlock>(
    (sound, filter) => through(sound, filter, at, 0, convolve),
    { channels: sum, signal: sounds.flatMap((sound) => sound.signal) },
  )
  let filtered = initial.channels
  const signal = [...initial.signal]
  const wets: Array<Wet> = []
  for (const insert of bus.strip.inserts) {
    const wet = wetOf(filtered, insert, at, signal, convolve, detect)
    if (wet === undefined) continue
    wets.push(wet)
    for (const interval of wet.signal) signal.push(interval)
    // The bus owns its sum. Only a tail past the end needs a longer buffer.
    const endOfWet = wet.at - at + longest(wet.channels)
    if (wet.gain === undefined && endOfWet > longest(filtered)) {
      filtered = filtered.map((samples) => {
        const extended = new Float32Array(endOfWet)
        extended.set(samples)
        return extended
      })
    }
    insertInto(filtered, at, longest(filtered), wet)
  }
  const channels = busFader(filtered, bus.strip, at)
  const stop = bus.stop
  const cutAt = stop === undefined ? undefined : Math.max(0, stop - at)
  const edge =
    cutAt !== undefined && cutAt > 0 && cutAt < longest(channels)
      ? cutEdgeGain(sampleRate, cutAt, false, true)
      : undefined
  const declick = edge === undefined ? undefined : (sample: number) => edge(sample - at)
  const single = sounds.length === 1 ? sounds[0]?.source : undefined
  const chain = own ? chainOf(bus.strip.filters ?? [], sounds, at, end - at, convolve) : undefined
  const source: Placed["source"] =
    single !== undefined && single._tag !== "Sum"
      ? single
      : {
          _tag: "Sum",
          inputs: sounds,
          bus,
          wets,
          ...(declick === undefined ? {} : { declick }),
          ...(chain === undefined ? {} : { chain }),
        }
  return {
    source,
    at,
    signal: stop === undefined ? signal : Origins.between(signal, at, stop),
    channels:
      cutAt === undefined
        ? channels
        : edge === undefined
          ? channels.map((channel) => channel.subarray(0, cutAt))
          : channels.map((channel) => {
              const sliced = channel.slice(0, Math.min(cutAt, channel.length))
              const rampStart = Math.max(0, cutAt - Math.round(cutEdgeSeconds * sampleRate))
              for (let i = rampStart; i < sliced.length; i++) {
                sliced[i] = (sliced[i] ?? 0) * edge(i)
              }
              return sliced
            }),
    gain: 1,
  }
}

/**
 * A strip's own filters, as the mix ran them over the strip's sum from sample `at` of the film, so
 * one sound on the strip can be followed through them as it was heard among the others.
 */
interface Chain {
  readonly filters: ReadonlyArray<Filter>
  readonly at: number
  /** The strip's sum before each filter and after the last, from `at`: made the first time it's asked for. */
  readonly stages: () => ReadonlyArray<Channels>
  /** `channels`, the first sample of which is sample `from` of the film, through filter `index` alone. */
  readonly through: (channels: Channels, index: number, from: number) => Channels
}

const chainOf = (
  filters: ReadonlyArray<Filter>,
  sounds: ReadonlyArray<Placed>,
  at: number,
  count: number,
  convolve?: Convolve,
): Chain => {
  const step = (channels: Channels, index: number, from: number) => {
    const filter = filters[index]
    return filter === undefined
      ? channels
      : stereo(through({ channels, signal: [] }, filter, from, 0, convolve).channels)
  }
  let stages: ReadonlyArray<Channels> | undefined
  return {
    filters,
    at,
    through: step,
    stages: () => {
      if (stages !== undefined) return stages
      const made: Array<Channels> = [summedOn(sounds, at, count)]
      for (let index = 0; index < filters.length; index++) made.push(step(made[index] ?? [], index, at))
      stages = made
      return made
    },
  }
}

// Filters that give a sum what they'd give each of its sounds alone, summed: a sound can be run
// through them by itself. Dynamics, distortion and the pitch shifter hear everything in them at
// once, so a sound is followed through those only while it's alone in them.
const linear = (filter: Filter) => {
  switch (filter._tag) {
    case "Compress":
    case "Gate":
    case "Limit":
    case "Loudness":
    case "Crush":
    case "Drive":
    case "Pitch":
      return false
    default:
      return true
  }
}

// Filters whose sweep counts from the first sample they're given: a sound through them alone is
// started where the strip starts, so it's swept where the mix swept it.
const clocked = (filter: Filter) => filter._tag === "Tremolo" || filter._tag === "Phaser" || filter._tag === "Chorus"

// What a nonlinear filter made of `channels` while they were all that went through it, from the
// first sample they have: what it made of the whole there, so what it still held of earlier sounds,
// a compressor's gain coming back up, is heard as the mix heard it. None when anything else went
// through it with them.
const aloneThrough = (channels: Channels, before: Channels, after: Channels, offset: number): Channels | undefined => {
  const count = longest(channels)
  let first = count
  for (const samples of channels) {
    const at = samples.findIndex((sample) => sample !== 0)
    if (at !== -1) first = Math.min(first, at)
  }
  let whole = 0
  let others = 0
  for (const [channel, samples] of before.entries()) {
    const own = channels[channel]
    for (let index = first; index < count; index++) {
      const sample = samples[offset + index] ?? 0
      whole = Math.max(whole, Math.abs(sample))
      others = Math.max(others, Math.abs(sample - (own?.[index] ?? 0)))
    }
  }
  // Within rounding, -80 dB under the whole: nothing else was there.
  if (others > whole * 1e-4) return undefined
  return after.map((samples) => {
    const out = new Float32Array(count)
    out.set(samples.subarray(offset + first, offset + count), first)
    return out
  })
}

/**
 * What `path` gives a strip with filters of its own, from `from` to `to`, and what the rest gives it,
 * each through the strip's filters as the mix heard it: its inputs split from where `path` first
 * enters, so the filters hear the sound's own history; a linear filter run on it alone, a nonlinear
 * one followed while the sound was alone in it, and the rest what's left of the whole. Both sides
 * start at `from`.
 */
const soloed = (
  chain: Chain,
  layer: Layer,
  path: Path,
  from: number,
  to: number,
  name: string,
  combine: boolean,
): Pair<{ readonly channels: Channels; readonly wets: ReadonlyArray<Wet> }> | Shared => {
  const entering = layer.placed.reduce(
    (first, input) => (Origins.side(input.signal, path) === "rest" ? first : Math.min(first, input.at)),
    from,
  )
  const start = chain.filters.some(clocked) ? chain.at : Math.max(chain.at, entering)
  const count = to - start
  const split = splitLayer(layer, path, start, count, name, combine)
  if ("stage" in split) return split
  const stages = chain.stages()
  const offset = start - chain.at
  let own = summedOn(split.own.placed, start, count)
  for (const [index, filter] of chain.filters.entries()) {
    const before = stages[index] ?? []
    const after = stages[index + 1] ?? []
    if (linear(filter)) own = chain.through(own, index, start).map((samples) => samples.subarray(0, count))
    else {
      const alone = aloneThrough(own, before, after, offset)
      if (alone === undefined) return { stage: name }
      own = alone
    }
  }
  const whole = stages[chain.filters.length] ?? []
  const skip = from - start
  const length = to - from
  const ownPart = own.map((samples) => samples.slice(skip, skip + length))
  const restPart = whole.map((samples, channel) => {
    const out = new Float32Array(length)
    const mine = ownPart[channel]
    for (let index = 0; index < length; index++) {
      out[index] = (samples[offset + skip + index] ?? 0) - (mine?.[index] ?? 0)
    }
    return out
  })
  return { own: { channels: ownPart, wets: split.own.wets }, rest: { channels: restPart, wets: split.rest.wets } }
}

// A stop separates two sums even when a new source starts on the very sample of the cut.
// Keep their voice processing separate too, so an old echo cannot feed the next group.
const groupKey = (group: Bus) => `${group.stop ?? ""}:${group.name}`
const voiceKey = (sound: Pick<Going, "voice" | "group">) =>
  JSON.stringify([sound.voice?.name, sound.group === undefined ? undefined : groupKey(sound.group)])

/**
 * Sounds through their voices' strips and their groups': a voice's lines through one group summed on its strip, then what goes through a group summed on its
 * own, which goes out as its role.
 */
const throughBuses = (
  sounds: ReadonlyArray<Going>,
  convolve?: Convolve,
  detect?: Detector,
  voicesOnly = false,
): ReadonlyArray<Going> => {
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
      if (first !== undefined) out.push({ ...first, ...onBus(on, bus, convolve, detect), voice: undefined })
    }
    return out
  }
  const voiced = summed(sounds, (sound) => sound.voice, voiceKey)
  if (voicesOnly) return voiced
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
interface Wet extends SignalBlock {
  readonly gain?: Float32Array
  readonly insert: Insert
  readonly at: number
}

const insertInto = (sum: Channels, start: number, count: number, wet: Wet) => {
  const { from, to, share } = windowOf(wet.insert)
  for (const [channel, samples] of sum.entries()) {
    for (let index = Math.max(0, from - start); index < Math.min(count, to - start); index++) {
      const taken = share(start + index)
      const gain = wet.gain?.[start + index - wet.at] ?? 0
      samples[index] = (samples[index] ?? 0) * (1 - taken + taken * gain)
    }
    const channelWet = wet.channels[channel] ?? wet.channels[0]
    if (channelWet !== undefined) addInto([samples], [channelWet], wet.at, 1, start, count)
  }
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
  for (const wet of wets) insertInto(sum, start, count, wet)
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
  inputs: ReadonlyArray<{ readonly signal: Signal }>,
  summed: (start: number, count: number) => Channels,
  convolve?: Convolve,
  detect?: Detector,
): ReadonlyArray<Wet> => {
  if (!strip?.inserts.length) return []
  const signal = inputs.flatMap((input) => input.signal)
  const wets: Array<Wet> = []
  for (const insert of strip.inserts) {
    const { from, to } = windowOf(insert)
    if (to <= from) continue
    const only = gainOnly(insert)
    if (only !== undefined) {
      if (detect !== undefined) {
        wets.push({ insert, at: from, gain: detect(only, from, to - from), channels: [], signal: [] })
      }
      continue
    }
    const sum = summed(from, to - from)
    throughStrip(sum, from, to - from, { inserts: [] }, wets)
    const wet = wetOf(sum, insert, from, signal, convolve, detect)
    if (wet !== undefined) {
      wets.push({ ...wet, channels: stereo(wet.channels) })
      for (const interval of wet.signal) signal.push(interval)
    }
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
const stagedClips = (clips: ReadonlyArray<Clip>, samplesAt: (frame: number) => number, convolve?: Convolve) => {
  const sounds: Array<Going> = []
  // A nest placement's stems with filters go through them together, as one recording's sound.
  const stems = new Map<Playback, Array<Clip>>()
  for (const clip of clips) {
    const placement = clip.source
    if (placement?._tag !== "Nest" || clip.filters.length === 0) continue
    stems.set(placement, [...(stems.get(placement) ?? []), clip])
  }
  for (const [source, together] of stems) sounds.push(...filteredTogether(source, together, samplesAt, convolve))
  for (const [index, clip] of clips.entries()) {
    if (clip.source?._tag === "Nest" && clip.filters.length > 0) continue
    const at = samplesAt(clip.startFrame)
    const steady = typeof clip.gain === "number" ? clip.gain : 1
    const source = clip.source ?? { ...PlaybackId.Sound.make({ index }), name: clip.name, startFrame: clip.startFrame }
    const render = (channels: Channels, rate: number, from: number, input?: Signal) => {
      const atRate = rate === sampleRate ? channels : resample(channels, rate, sampleRate)
      const signal = input ?? Origins.placed(source, from, from + longest(atRate))
      return stage(
        { channels: sourceOf(atRate), signal },
        { ...clip, gain: steady === 1 ? clip.gain : 1 },
        from,
        convolve,
      )
    }
    // A part of the clip from the frame it starts on, through what the clip goes through.
    const part = ({ channels, sampleRate: rate, startFrame }: Sampled) => {
      const from = samplesAt(startFrame)
      return { at: from, channels: render(channels, rate, from, []).channels }
    }
    const separate = clip.separate
    sounds.push({
      source,
      at,
      ...render(clip.channels, clip.sampleRate, at, clip.signal),
      separate:
        separate === undefined
          ? undefined
          : (path, span) => {
              const pair = separate(path, span)
              return "stage" in pair ? pair : { own: part(pair.own), rest: part(pair.rest) }
            },
      gain: steady,
      role: clip.role,
      voice: clip.voice,
      group: clip.group,
    })
  }
  return sounds
}

/**
 * One placement's clips, a nest's stems, through its filters together, as one recording's sound goes
 * through them: their sum filtered, each stem back with its share of what they changed, then through
 * its gain and pan.
 */
const filteredTogether = (
  source: Playback,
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
  const processed = first.clip.filters.reduce<SignalBlock>(
    (sound, filter) => through(sound, filter, at, origin, convolve),
    {
      channels: sum,
      signal: placed.flatMap(
        (part) => part.clip.signal ?? Origins.placed(source, part.at, part.at + longest(part.channels)),
      ),
    },
  )
  const wet = stereo(processed.channels)
  return sharedOut(parts, sum, wet, 0, () => 1).flatMap((channels, index) => {
    const clip = placed[index]?.clip
    if (clip === undefined) return []
    const steady = typeof clip.gain === "number" ? clip.gain : 1
    const own = stage(
      { channels, signal: processed.signal },
      { filters: [], gain: steady === 1 ? clip.gain : 1, pan: clip.pan },
      at,
    )
    const separate =
      clips.length === 1 && clip.separate === undefined ? undefined : () => ({ stage: `nest ${source.name}` })
    return [{ source, at, ...own, gain: steady, separate, role: clip.role, voice: clip.voice, group: clip.group }]
  })
}

// What's summed on a role, from a sample of the film for so many.
const summedOn = (
  placed: ReadonlyArray<Placed>,
  start: number,
  count: number,
  sum = stereoBlock(count),
  addSamples?: AddSamples,
): Channels => {
  for (const clip of placed) {
    if (clip.at < start + count && clip.at + longest(clip.channels) > start) {
      addInto(sum, stereo(clip.channels), clip.at, clip.gain, start, count, addSamples)
    }
  }
  return sum
}

// Mix.listen and sidechain detectors select the same inputs before summing a strip.
export const feeds = (of: Exclude<Listened["of"], "master">): ((clip: Clip | Going) => boolean) => {
  if (typeof of === "string") return (clip) => clip.role === of
  switch (of._tag) {
    case "Group": {
      const group = targetKey(of)
      return (clip) => clip.group?.name === group
    }
    case "Voice":
      return (clip) => clip.source?._tag === "Line" && clip.source.name === of.voice
    case "Sound":
      return (clip) => clip.source?._tag === "Sound" && clip.source.index === of.index
    case "Nest":
      return (clip) => clip.source?._tag === "Nest" && clip.source.index === of.placement
  }
}

type Detector = (filter: Sidechain, start: number, count: number) => Float32Array

// Read each key after its own fader, before downstream buses. Detector reads bypass all
// sidechains in this cut, so reciprocal keys never depend on evaluation order or feed back.
const detectors = (staged: () => ReadonlyArray<Going>, strips: Strips, convolve?: Convolve): Detector => {
  const sources = new Map<string, (at: number, count: number) => Channels>()
  const sourceOfKey = (key: Sidechain["sidechain"]) => {
    const name = targetKey(key)
    const known = sources.get(name)
    if (known !== undefined) return known
    const strip = typeof key === "string" ? strips[key] : undefined
    const voice = typeof key !== "string" && key._tag === "Voice"
    const inputs = staged().filter(feeds(key))
    const placed = throughBuses(inputs, convolve, undefined, voice)
    const sum = (at: number, count: number) => summedOn(placed, at, count)
    const wets = wetsOf(strip, placed, sum, convolve)
    const read = (at: number, count: number) => {
      const channels = sum(at, count)
      throughStrip(channels, at, count, strip, wets)
      return channels
    }
    sources.set(name, read)
    return read
  }
  return (filter, start, count) => {
    const read = sourceOfKey(filter.sidechain)
    const knob = (field: keyof typeof sidechainKnobs) =>
      knobAt(filter[field], sidechainKnobs[field], start, start / sampleRate)
    const threshold = knob("threshold")
    const ratio = knob("ratio")
    const knee = knob("knee")
    const active = typeof threshold !== "number" || typeof ratio !== "number" || typeof knee !== "number"
    const db = paramAt(threshold)
    const factor = paramAt(ratio)
    const widthAt = paramAt(knee)
    const settings = (i: number) => ({ threshold: db(i), ratio: factor(i), knee: widthAt(i), makeup: 0 })
    const follow = ducker(
      {
        sampleRate,
        attack: Duration.toMillis(filter.attack),
        release: Duration.toMillis(filter.release),
        ...settings(0),
      },
      2,
      active ? settings : undefined,
    )
    const gain = new Float32Array(count)
    for (let i = 0; i < count; i += block) {
      const n = Math.min(block, count - i)
      gain.set(follow(read(start + i, n), n).subarray(0, n), i)
    }
    return gain
  }
}

const prepareMix = (
  clips: ReadonlyArray<Clip>,
  samplesAt: (frame: number) => number,
  strips: Strips,
  convolve?: Convolve,
  keys = clips,
) => {
  const sounds = stagedClips(clips, samplesAt, convolve)
  let staged = keys === clips ? sounds : undefined
  const detect = detectors(() => (staged ??= stagedClips(keys, samplesAt, convolve)), strips, convolve)
  const byRole = new Map<Role, Array<Placed>>(roles.map((role) => [role, []]))
  for (const sound of throughBuses(sounds, convolve, detect)) byRole.get(sound.role)?.push(sound)
  return { byRole, detect }
}

/**
 * `clips` as they go into the mix, for the whole of `video`, as though they played alone: each role
 * they go out as through its changes, `strips`, listening to the cut's sidechains, before the master.
 * What `Mix.listen` hears of a role, group, voice or placement.
 */
export const summed = (options: {
  readonly keys?: ReadonlyArray<Clip>
  readonly clips: ReadonlyArray<Clip>
  readonly video: Spec
  readonly strips?: Strips | undefined
}): Channels => {
  const { samplesAt, totalSamples } = extent(options.video)
  const strips = options.strips ?? {}
  const sum = [new Float32Array(totalSamples), new Float32Array(totalSamples)]
  const { byRole, detect } = prepareMix(options.clips, samplesAt, strips, undefined, options.keys)
  for (const [role, placed] of byRole) {
    if (placed.length === 0) continue
    const wets = wetsOf(strips[role], placed, (start, count) => summedOn(placed, start, count), undefined, detect)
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
export type { Span } from "./origins.ts"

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
export const ringOf = (filters: Insert["filters"]): number =>
  filters.reduce((ring, filter) => {
    if (filter._tag === "Reverb") return ring + tailSamples(Duration.toSeconds(filter.tail), sampleRate)
    if (filter._tag === "Echo") return ring + Inserts.echoTail(Duration.toSeconds(filter.delay))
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
export const reach = (options: ReachOptions): ReadonlyArray<ReadonlyArray<Span>> => {
  // A compressor can still be releasing when a clip is trimmed into the middle of a nest.
  // Request its detector's history from the insert's start. Detector reads bypass sidechains
  // so no further dependencies are possible, even for reciprocal routes.
  const keys = new Map<string, Array<Span>>()
  const seen = new Set<Insert>()
  const ask = (inserts: ReadonlyArray<Insert>) => {
    for (const insert of inserts) {
      if (seen.has(insert)) continue
      seen.add(insert)
      for (const filter of insert.filters) {
        if (filter._tag !== "Sidechain") continue
        const key = targetKey(filter.sidechain)
        const { from, to } = windowOf(insert)
        const spans = keys.get(key) ?? []
        spans.push({ start: from, end: to + ringOf(insert.filters) })
        keys.set(key, spans)
      }
    }
  }
  const main = dependencies(options, new Map(), ask)
  return keys.size === 0 ? main : dependencies(options, keys)
}

interface ReachOptions {
  readonly shapes: ReadonlyArray<Shape>
  readonly strips?: Strips | undefined
  readonly spans: ReadonlyArray<Span>
  readonly total: number
}

const dependencies = (
  options: ReachOptions,
  keys: ReadonlyMap<string, ReadonlyArray<Span>>,
  ask?: (inserts: ReadonlyArray<Insert>) => void,
) => {
  const withKey = (name: string, spans: ReadonlyArray<Span>) => {
    const key = keys.get(name)
    return key === undefined ? spans : joined([...spans, ...key])
  }
  const strips = options.strips ?? {}
  const heard = within(joined(options.spans), 0, options.total)
  const master = throughInserts(heard, strips.master?.inserts ?? [], true)
  ask?.(master.needed)
  const beforeMaster = within(master.spans, 0, options.total)
  const byRole = new Map(
    roles.map((role) => {
      const inputs = throughInserts(withKey(role, beforeMaster), strips[role]?.inserts ?? [], false)
      ask?.(inputs.needed)
      return [role, inputs.spans] as const
    }),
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
    if (within(wanted, out.start, out.end).length === 0) return []
    ask?.(bus.strip.inserts)
    return everything
  }
  const groups = new Map<string, ReadonlyArray<Span>>()
  const ofGroup = (shape: Shape) => {
    if (shape.group === undefined) return roleOf(shape)
    const key = `group:${groupKey(shape.group)}`
    const known = groups.get(key)
    if (known !== undefined) return known
    const wanted = withKey(
      shape.group.name,
      joined([...(asked.get(key) ?? [])].flatMap((role) => roleOf({ ...shape, role }))),
    )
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
      shape.voice === undefined
        ? ofGroup(shape)
        : neededOf(shape.voice, `voice:${voiceKey(shape)}`, withKey(shape.voice.name, ofGroup(shape)))
    const { start, end } = staged(shape)
    if (shape.filters.length > 0) {
      return within(wanted, start, end).length > 0 ? [{ start: shape.at, end: shape.at + shape.length }] : []
    }
    return within(wanted, shape.at, shape.at + shape.length)
  })
}

/** Part of a stem: its samples from sample `at` of the nest's mix. */
export interface Piece {
  readonly signal?: Signal | undefined
  readonly at: number
  readonly channels: Channels
}

export type Traces = Map<ReadonlyArray<Piece>, Separate<ReadonlyArray<Piece>>>

/**
 * `clips` mixed alone, a stem for each role they go out as, as a nest's own mix gives them to the
 * film that places it: each role summed through its changes, `strips`; then every role through the
 * master's inserts together, each keeping what it gave and its share of what they changed, by its
 * share of their loudness since the insert came in, and through the master's gain and pan. What the
 * film does to its roles, its inserts and its ceiling, it does to the stems.
 *
 * Only `spans` of `video` are given back, the whole of it unless they're given: a piece of each stem
 * for each span, the same samples as the whole stem has there, from what `reach` says each clip is
 * needed for. Each insert that rings into a span is run over its window, and nothing else outside
 * them is mixed.
 */
export const stems = (options: {
  readonly traces?: Traces | undefined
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
  const layers = new Map<Role, Layer>()
  const { byRole: inputs, detect } = prepareMix(options.clips, samplesAt, strips, options.convolve)
  for (const [role, placed] of inputs) {
    if (placed.length === 0) continue
    const strip = strips[role]
    const { needed } = throughInserts(beforeMaster, strip?.inserts ?? [], false)
    const wets = wetsOf(
      strip === undefined ? undefined : { ...strip, inserts: needed },
      placed,
      (start, count) => summedOn(placed, start, count),
      options.convolve,
      detect,
    )
    layers.set(role, { placed, wets })
    const pieces = beforeMaster.map(({ start, end }) => {
      const sum = summedOn(placed, start, end - start)
      throughStrip(sum, start, end - start, strip, wets)
      return { at: start, channels: sum }
    })
    byRole.push([role, pieces])
  }
  const masterWets: Array<Wet> = []
  const signal = [...layers.values()].flatMap(({ placed, wets }) =>
    [...placed, ...wets].flatMap((input) => input.signal),
  )
  for (const insert of master.needed) {
    const wet = sharedThrough(byRole, beforeMaster, insert, signal, detect, options.convolve)
    if (wet !== undefined) {
      masterWets.push(wet)
      for (const interval of wet.signal) signal.push(interval)
    }
  }
  return byRole.map(([role, pieces]) => {
    for (const { at, channels } of pieces) throughStrip(channels, at, longest(channels), strips.master, [])
    const layer = layers.get(role)
    const inputs = layer === undefined ? [] : [...layer.placed, ...layer.wets].flatMap((part) => part.signal)
    const origins = Origins.inputs(inputs)
    // Master returns are distributed across the stems that fed them.
    const returns = masterWets.filter(
      (wet) => wet.gain || wet.signal.some((part) => part.origins.some((origin) => origins.has(origin))),
    )
    const output = [...inputs, ...returns.flatMap((wet) => wet.signal)]
    const stem = cut(pieces, heard).map((piece) => ({
      ...piece,
      signal: Origins.between(output, piece.at, piece.at + longest(piece.channels)),
    }))
    // Only listen keeps the route back through a nest. Most stems are already one playback.
    if (
      options.traces &&
      layer &&
      ((byRole.length > 1 && returns.some((wet) => !wet.gain)) ||
        layer.placed.length > 1 ||
        layer.placed[0]?.source._tag === "Sum" ||
        layer.placed[0]?.separate)
    ) {
      options.traces.set(stem, (path, span) => {
        const own: Array<Piece> = []
        const rest: Array<Piece> = []
        for (const { start, end } of within(heard, span.start, span.end)) {
          const count = end - start
          const split = splitLayer(layer, path, start, count, role)
          if ("stage" in split) return split
          const masterSplit = splitReturns(returns, path, start, count, "nest master")
          if ("stage" in masterSplit) return masterSplit
          const render = (side: Layer, wets: ReadonlyArray<Wet>) => {
            const channels = summedOn(side.placed, start, count)
            throughStrip(channels, start, count, strips[role], side.wets)
            throughStrip(channels, start, count, strips.master, wets)
            return { at: start, channels }
          }
          own.push(render(split.own, masterSplit.own))
          rest.push(render(split.rest, masterSplit.rest))
        }
        return { own, rest }
      })
    }
    return [role, stem] as const
  })
}

// The roles' pieces through an insert on the master, in place: their sum through its filters over
// its window, each role keeping what it gave, plus a share of what the insert changed of the sum as
// large as its share of their loudness since the insert came in, over the last twentieth of a second.
const sharedThrough = (
  byRole: ReadonlyArray<readonly [Role, ReadonlyArray<Piece>]>,
  spans: ReadonlyArray<Span>,
  insert: Insert,
  signal: Signal,
  detect: Detector,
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
  const wet = wetOf(sum, insert, from, signal, convolve, detect)
  if (wet === undefined) return
  if (wet.gain !== undefined) {
    for (const part of parts) insertInto(part, from, longest(part), wet)
    return wet
  }
  const length = Math.min(span.end - from, wet.at - from + longest(wet.channels))
  const head = (channels: Channels) => channels.map((samples) => samples.subarray(0, length))
  const out = sharedOut(parts.map(head), head(sum), head(stereo(wet.channels)), wet.at - from, (index) =>
    share(from + index),
  )
  for (const [which, part] of parts.entries()) {
    for (const [channel, samples] of part.entries()) samples.set((out[which]?.[channel] ?? []).slice(0, length))
  }
  return wet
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

type Trigger = Contributor & { readonly frame: number; readonly level: number }

interface Layer {
  readonly placed: ReadonlyArray<Placed>
  readonly wets: ReadonlyArray<Wet>
}

type Layers = ReadonlyMap<Role, Layer>

// Run the same block for the film and for each contribution to its loudest
// point.
const mixer = (size: number, strips: Strips, addSamples?: AddSamples) => {
  const blocks = {
    dialogue: stereoBlock(size),
    music: stereoBlock(size),
    effects: stereoBlock(size),
    ambience: stereoBlock(size),
  }
  return (start: number, count: number, layers: Layers, apart?: (under: Channels, voice: Channels) => void) => {
    for (const role of roles) {
      const sum = blocks[role]
      for (const channel of sum) channel.fill(0)
      const layer = layers.get(role)
      if (layer === undefined) continue
      summedOn(layer.placed, start, count, sum, addSamples)
      throughStrip(sum, start, count, strips[role], layer.wets)
    }
    const { dialogue, music, effects, ambience } = blocks
    addInto(music, ambience, 0, 1, 0, count, addSamples)
    addInto(effects, music, 0, 1, 0, count, addSamples)
    apart?.(effects, dialogue)
    addInto(effects, dialogue, 0, 1, 0, count, addSamples)
    return effects
  }
}

const masterBlock = (
  sum: Channels,
  start: number,
  count: number,
  master: Strip | undefined,
  wets: ReadonlyArray<Wet>,
  delivery: number,
) => {
  throughStrip(sum, start, count, master, wets)
  scaled(sum, count, delivery)
}

// The dry path still loses what each insert took. Count the processed
// signal once, including tails and the effect of any later inserts.
const dry = (wets: ReadonlyArray<Wet>) => wets.map((wet) => ({ ...wet, channels: [] }))

// At the limiter's taps, add each return to its playback's signed contribution.
// Keep the strip's crossfades and gain envelopes in order on every pass.
const returnsAt = (
  wets: ReadonlyArray<Wet>,
  start: number,
  count: number,
  shared: Contributor,
  each: (source: Contributor, returns: ReadonlyArray<Wet>) => void,
) => {
  const sources = new Map<Wet, Contributor>()
  for (const wet of wets) {
    if (wet.signal.some((part) => part.start < start + count && part.end > start)) {
      sources.set(wet, Origins.sole(wet.signal) ?? shared)
    }
  }
  for (const source of new Set(sources.values())) {
    each(
      source,
      wets.map((wet) => (sources.get(wet) === source ? wet : { ...wet, channels: [] })),
    )
  }
}

const contributions = (
  placed: ReadonlyArray<Placed>,
  start: number,
  count: number,
  each: (source: Contributor, part: Placed) => void,
) => {
  for (const part of placed) {
    const { source, at, channels } = part
    const from = Math.max(start, at)
    const to = Math.min(start + count, at + longest(channels))
    if (to <= from) continue
    if (source._tag !== "Sum") {
      each(source, part)
      continue
    }
    const { bus, inputs, wets, declick } = source
    if (bus.strip.filters?.length) {
      each(Origins.sole(part.signal) ?? { _tag: "Bus", name: bus.name }, part)
      continue
    }
    const direct = dry(wets)
    const send = (target: Contributor, sum: Channels, inserts: ReadonlyArray<Wet>) => {
      for (const wet of inserts) insertInto(sum, from, to - from, wet)
      each(target, {
        source: target,
        signal: part.signal,
        channels: fadeBusEdge(busFader(sum, bus.strip, from), from, declick),
        at: from,
        gain: 1,
      })
    }
    contributions(inputs, from, to - from, (target, input) => {
      send(target, summedOn([input], from, to - from), direct)
    })
    returnsAt(wets, from, to - from, { _tag: "Bus", name: bus.name }, (target, returns) =>
      send(target, stereoBlock(to - from), returns),
    )
  }
}

// Partition returns using the dependencies recorded when the effect ran, before
// any selection or separation of its PCM. Muting a return keeps its dry crossfade.
const splitReturns = (
  wets: ReadonlyArray<Wet>,
  path: Path,
  start: number,
  count: number,
  name: string,
  combine = false,
): Pair<ReadonlyArray<Wet>> | Shared => {
  const own: Array<Wet> = []
  const rest: Array<Wet> = []
  for (const wet of wets) {
    const side = Origins.side(wet.signal, path)
    const shared = side === "shared" && wet.signal.some((part) => part.start < start + count && part.end > start)
    if (shared && !combine) return { stage: name }
    const muted = { ...wet, channels: [] }
    // Measured together, a shared return goes with this playback.
    own.push(side === "own" || shared ? wet : muted)
    rest.push(side === "rest" ? wet : muted)
  }
  return { own, rest }
}

// With `combine`, a stage that can't be separated goes whole with this playback instead of stopping
// the split: what shares it is measured together with it.
const splitLayer = (
  layer: Layer,
  path: Path,
  start: number,
  count: number,
  name: string,
  combine = false,
): Pair<Layer> | Shared => {
  const own: Array<Placed> = []
  const rest: Array<Placed> = []
  // Reuse a whole signal whenever possible. Only a sum with inputs on
  // both sides needs its samples separated for the requested window.
  for (const part of layer.placed) {
    const side = Origins.side(part.signal, path)
    if (side !== "shared") {
      if (side === "own") own.push(part)
      else rest.push(part)
      continue
    }
    const { source, separate } = part
    if (source._tag === "Sum") {
      const { inputs, bus, wets, declick, chain } = source
      const from = Math.max(start, part.at)
      const to = Math.min(start + count, part.at + longest(part.channels))
      if (to <= from) continue
      const send = (sum: Channels, sent: ReadonlyArray<Wet>) => {
        for (const wet of sent) insertInto(sum, from, to - from, wet)
        return { ...part, channels: fadeBusEdge(busFader(sum, bus.strip, from), from, declick), at: from }
      }
      if (chain === undefined) {
        const split = splitLayer({ placed: inputs, wets }, path, from, to - from, bus.name, combine)
        if ("stage" in split) return split
        own.push(send(summedOn(split.own.placed, from, to - from), split.own.wets))
        rest.push(send(summedOn(split.rest.placed, from, to - from), split.rest.wets))
        continue
      }
      const split = soloed(chain, { placed: inputs, wets }, path, from, to, bus.name, combine)
      if ("stage" in split) {
        if (!combine) return split
        own.push(part)
        continue
      }
      own.push(send(split.own.channels, split.own.wets))
      rest.push(send(split.rest.channels, split.rest.wets))
    } else if (separate !== undefined) {
      const pair = separate({ ...path, through: path.through.slice(1) }, { start, end: start + count })
      if ("stage" in pair) {
        if (!combine) return pair
        own.push(part)
        continue
      }
      own.push({ ...part, ...pair.own })
      rest.push({ ...part, ...pair.rest })
    } else {
      // Cached stems without a route back into the mix cannot be separated.
      if (!combine) return { stage: source.name }
      own.push(part)
    }
  }
  const returns = splitReturns(layer.wets, path, start, count, name, combine)
  if ("stage" in returns) return returns
  return { own: { placed: own, wets: returns.own }, rest: { placed: rest, wets: returns.rest } }
}

type Measured = { readonly _tag: "Measured"; readonly level: number; readonly rest: number; readonly margin: number }

/**
 * A playback against the rest of the mix. When it shares a stage that can't be separated with what
 * plays with it, `together` measures it with everything that shares that stage.
 */
type Balance =
  | Measured
  | { readonly _tag: "Shared"; readonly stage: string; readonly together?: Measured | undefined }
  | { readonly _tag: "BelowGate" }

const balanceOf = (
  path: Path,
  role: Role,
  start: number,
  count: number,
  layers: Layers,
  strips: Strips,
  masterWets: ReadonlyArray<Wet>,
  delivery: number,
  gains: Float32Array,
): Balance => {
  const layer = layers.get(role)
  if (layer === undefined) return { _tag: "BelowGate" }
  const apart = measuredApart(path, role, start, count, layers, layer, strips, masterWets, delivery, gains, false)
  if (!("stage" in apart)) return apart
  const together = measuredApart(path, role, start, count, layers, layer, strips, masterWets, delivery, gains, true)
  return {
    _tag: "Shared",
    stage: apart.stage,
    ...("stage" in together || together._tag !== "Measured" ? {} : { together }),
  }
}

const measuredApart = (
  path: Path,
  role: Role,
  start: number,
  count: number,
  layers: Layers,
  layer: Layer,
  strips: Strips,
  masterWets: ReadonlyArray<Wet>,
  delivery: number,
  gains: Float32Array,
  combine: boolean,
): Measured | { readonly _tag: "BelowGate" } | Shared => {
  const split = splitLayer(layer, path, start, count, role, combine)
  if ("stage" in split) return split
  const own = new Map([[role, split.own]])
  const rest = new Map(layers).set(role, split.rest)
  const alone = [...rest.values()].every(({ placed }) => placed.length === 0)
  const returns = splitReturns(masterWets, path, start, count, "master", combine)
  if ("stage" in returns) return returns
  const mix = mixer(block, strips)
  const windows = (inputs: Layers, wets: ReadonlyArray<Wet>) => {
    const meter = Meter.metering()
    for (let at = 0; at < count; at += block) {
      const size = Math.min(block, count - at)
      const sum = mix(start + at, size, inputs)
      masterBlock(sum, start + at, size, strips.master, wets, delivery)
      for (const samples of sum) {
        for (let i = 0; i < size; i++) samples[i] = (samples[i] ?? 0) * (gains[at + i] ?? 1)
      }
      meter.push(sum, size)
    }
    return meter.windows()
  }
  const levels = Meter.overWindows(windows(own, returns.own), alone ? [] : windows(rest, returns.rest))
  return Number.isFinite(levels.voice)
    ? { _tag: "Measured", level: levels.voice, rest: levels.under, margin: levels.margin }
    : { _tag: "BelowGate" }
}

// Only the interpolation taps around the limiter's point matter.
const firstTap = (quarter: number) => Math.floor(quarter / 4) - before
const triggerOf = (
  quarter: number,
  {
    video,
    totalSamples,
    delivery,
    layers,
    strips,
    masterWets,
    addSamples,
  }: {
    readonly video: Spec
    readonly totalSamples: number
    readonly delivery: number
    readonly layers: Layers
    readonly strips: Strips
    readonly masterWets: ReadonlyArray<Wet>
    readonly addSamples: AddSamples | undefined
  },
): Trigger | undefined => {
  const start = Math.max(0, firstTap(quarter))
  const count = Math.min(totalSamples, firstTap(quarter) + taps) - start
  const index = Math.floor(quarter / 4) - start
  const phase = quarter % 4
  const mix = mixer(count, strips, addSamples)
  const measure = (inputs: Layers, wets: ReadonlyArray<Wet>) => {
    const sum = mix(start, count, inputs)
    masterBlock(sum, start, count, strips.master, wets, delivery)
    return sum.map((samples) => (phase === 0 ? (samples[index] ?? 0) : point(samples, index, phase - 1)))
  }
  // Choose the channel and polarity on the complete mix. A loud signal
  // cancelling the peak must not be recommended for attenuation.
  const [left = 0, right = 0] = measure(layers, masterWets)
  const ear = Math.abs(left) >= Math.abs(right) ? 0 : 1
  const sign = Math.sign(ear === 0 ? left : right)
  const levels = new Map<Contributor, number>()
  const master = dry(masterWets)
  const record = (source: Contributor, inputs: Layers, wets: ReadonlyArray<Wet>) => {
    const level = sign * (measure(inputs, wets)[ear] ?? 0)
    levels.set(source, (levels.get(source) ?? 0) + level)
  }
  for (const [role, { placed, wets }] of layers) {
    const direct = dry(wets)
    contributions(placed, start, count, (source, part) => {
      record(source, new Map([[role, { placed: [part], wets: direct }]]), master)
    })
    returnsAt(wets, start, count, { _tag: "Insert", name: `${role} insert` }, (source, returns) =>
      record(source, new Map([[role, { placed: [], wets: returns }]]), master),
    )
  }
  returnsAt(masterWets, start, count, { _tag: "Insert", name: "master insert" }, (source, returns) =>
    record(source, new Map(), returns),
  )
  let strongest: { source: Contributor; level: number } | undefined
  for (const [source, level] of levels) {
    if (level > (strongest?.level ?? 0)) strongest = { source, level }
  }
  if (strongest === undefined) return undefined
  const frame = Rate.frameOfSample(quarter, 4 * sampleRate, video.fps)
  return { frame, ...strongest.source, level: 20 * Math.log10(strongest.level) }
}

export const peakMessage = (trigger: Trigger) => {
  const playback =
    "index" in trigger
      ? ` (${trigger._tag.toLowerCase()} #${trigger.index + 1}, starting at frame ${trigger.startFrame})`
      : ""
  return `At frame ${trigger.frame}, "${trigger.name}"${playback} contributes the most to the peak (${trigger.level.toFixed(1)} dBFS before limiting). Check its gain.`
}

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

  const { byRole, detect } = prepareMix(clips, samplesAt, strips, convolve)
  const layers = new Map<Role, Layer>()
  for (const [role, placed] of byRole) {
    const wets =
      placed.length === 0
        ? []
        : wetsOf(strips[role], placed, (start, count) => summedOn(placed, start, count), convolve, detect)
    layers.set(role, { placed, wets })
  }
  const master = strips.master
  // The mix before the master, a block at a time, each to `each`: the roles summed, each through its
  // strip, the voices on top. Apart, the voices
  // and what's under them are kept as the master's gain and pan turn them; its inserts work on the
  // whole, so not on them.
  const beforeMaster = (each: (sum: Channels, start: number, count: number) => void, keepApart: boolean) => {
    const mix = mixer(block, strips, addSamples)
    const bare = master === undefined ? undefined : { inserts: [], gain: master.gain, pan: master.pan }
    for (let start = 0; start < totalSamples; start += block) {
      const count = Math.min(block, totalSamples - start)
      const separate = (other: Channels, voices: Channels) => {
        for (const [stem, sum] of [
          [under, other],
          [voice, voices],
        ] as const) {
          const copy = sum.map((samples) => samples.slice(0, count))
          masterBlock(copy, start, count, bare, [], delivery)
          keep(stem, copy, start, count)
        }
      }
      each(mix(start, count, layers, keepApart ? separate : undefined), start, count)
    }
  }
  const meter = metered ? Meter.metering() : undefined
  let limiterStart = 0
  const gains = apart ? new Float32Array(length).fill(1) : undefined
  const startLimiter = (offset: number) =>
    limiting(
      sampleRate,
      ceiling,
      {
        channels: 2,
        length: totalSamples - offset,
        gains: gains?.subarray(Math.max(0, offset - from)),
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
  const windows = (master?.inserts ?? [])
    .filter((insert) => !gainOnly(insert))
    .map((insert) => {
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
    [...layers.values()].flatMap(({ placed, wets }) => [...placed, ...wets]),
    (start, count) => {
      const kept = windows.find(({ from, channels }) => from === start && longest(channels) === count)
      return kept === undefined
        ? [new Float32Array(count), new Float32Array(count)]
        : kept.channels.map((samples) => samples.slice())
    },
    convolve,
    detect,
  )
  beforeMaster((sum, start, count) => {
    masterBlock(sum, start, count, master, masterWets, delivery)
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
  }, apart)
  limit?.finish()
  const deepest = limit?.deepestAt()
  const triggerAt = deepest === undefined ? undefined : limiterStart * 4 + deepest
  const trigger =
    triggerAt === undefined
      ? undefined
      : triggerOf(triggerAt, { video, totalSamples, delivery, layers, strips, masterWets, addSamples })
  return {
    balance:
      gains === undefined
        ? undefined
        : (path, role, start, end) =>
            balanceOf(
              path,
              role,
              from + start,
              end - start,
              layers,
              strips,
              masterWets,
              delivery,
              gains.subarray(start, end),
            ),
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
    const measured = Meter.integrated(stems.audio)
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
 * through the changes made to them, `strips`. The whole film is mixed either way, so
 * the inserts and limiter keep their history at a cut. With `loudness`, what's given back is turned before the
 * limiter until it measures that.
 */
export const master = (options: MixOptions) => delivered(options, false)

export const mix = (options: MixOptions): Channels => master(options).audio

/**
 * `clips` mixed as `mix` mixes them, and apart, the dialogue and everything under it, as the master's
 * gain and pan turn them and as loud as it's delivered, before its inserts and the limiter.
 */
export const mixApart = (options: MixOptions) => {
  const stems = delivered(options, true)
  if (stems.balance === undefined) throw new Error("Missing playback meter on the final mix")
  return { ...stems, balance: stems.balance }
}
