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
import { chorus, phaser } from "../internal/dsp/modulation.ts"
import { panned } from "../internal/dsp/pan.ts"
import { pitch } from "../internal/dsp/pitch.ts"
import { resample } from "../internal/dsp/resample.ts"
import { reverb } from "../internal/dsp/reverb.ts"
import { type Resolved, valueAt } from "../internal/level.ts"
import { type Knob, keptRange, knobs } from "../internal/mix-filter.ts"
import * as Rate from "../internal/rate.ts"
import { Filter, type Role } from "../internal/timeline.ts"

// The film's sound, mixed: each sound and line as a clip, rendered ahead with its fades in it, taken
// to the mix's rate, through its filters, turned by its gain and set left to right by its pan, then
// through the clips of the nests it plays in, each the same way, and placed on the sample it starts
// on; summed on two buses, the voices and everything under them, the music ducked under the voices;
// and the sum held under a ceiling between samples too. The buses go through the film a block at a
// time, so the mix holds the clips and what it gives back, and not a bus of the whole film.

/** A number over time, at a second of the film. */
export type Curve = (seconds: number) => number

/** A clip's way into the mix after its own: a nest's clip, faded at its edges, filtered, turned and panned. */
export interface Stage {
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
 * One placement of a sound or a line, as the mix plays it: its samples at their own rate, from the
 * frame it starts on, its fades in them; its role, what it goes through, its gain and its pan; and
 * the nests' clips it's heard through, innermost first.
 */
export interface Clip extends Stage {
  readonly channels: Channels
  readonly sampleRate: number
  /** The sound's name or the line's voice, for tests and for whoever reads a mix. */
  readonly name: string
  readonly startFrame: number
  readonly role: Role
  readonly through?: ReadonlyArray<Stage> | undefined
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

// A clip through one stage of the way into the mix: its fades, its filters, its gain and its pan.
const stage = (
  channels: Channels,
  { fade, origin, filters, gain, pan }: Stage,
  at: number,
  start: number,
): Channels => {
  const faded = fade === undefined ? channels : turned(channels, fade, at)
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

// The bus a role is mixed on: the voices; the music and the ambience, ducked under them; the rest.
type Bus = "voices" | "music" | "other"
const busOf = (role: Role): Bus =>
  role === "dialogue" ? "voices" : role === "music" || role === "ambience" ? "music" : "other"

const run = (
  {
    clips,
    video,
    window,
  }: { readonly clips: ReadonlyArray<Clip>; readonly video: Spec; readonly window?: Window | undefined },
  apart: boolean,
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

  const placed = clips.map((clip) => {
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
    const [left, right] = (clip.through ?? []).reduce((channels, outer) => stage(channels, outer, at, at), own)
    // Never panned, one channel is heard as much in each ear, as the middle of the pan law has it.
    const channels = left === undefined ? [] : [left, right ?? left]
    return { at, channels, gain: steady, bus: busOf(clip.role) }
  })
  const voices = stereoBlock()
  const music = stereoBlock()
  const other = stereoBlock()
  const buses = { voices, music, other }
  // The music ducked under the voices: turned down while they speak, by as much as they're loud.
  const ducking =
    placed.some(({ bus }) => bus === "voices") && placed.some(({ bus }) => bus === "music")
      ? ducker({ sampleRate, threshold: -22.5, ratio: 3, knee: 9, attack: 8, release: 150 }, 2)
      : undefined
  const limit = limiting(sampleRate, ceiling, { channels: 2, length: totalSamples }, (out, at, count) =>
    keep(audio, out, at, count),
  )
  for (let start = 0; start < totalSamples; start += block) {
    const count = Math.min(block, totalSamples - start)
    for (const bus of [voices, music, other]) for (const channel of bus) channel.fill(0)
    for (const clip of placed) {
      if (clip.at < start + count && clip.at + (clip.channels[0]?.length ?? 0) > start) {
        addInto(buses[clip.bus], clip.channels, clip.at, clip.gain, start, count)
      }
    }
    ducking?.(music, voices, count)
    // Under the voices, everything else; then the voices on top of it.
    for (const [channel, samples] of other.entries()) {
      const ducked = music[channel]
      for (let index = 0; index < count; index++) samples[index] = (samples[index] ?? 0) + (ducked?.[index] ?? 0)
    }
    if (apart) {
      keep(under, other, start, count)
      keep(voice, voices, start, count)
    }
    for (const [channel, samples] of other.entries()) {
      const spoken = voices[channel]
      for (let index = 0; index < count; index++) samples[index] = (samples[index] ?? 0) + (spoken?.[index] ?? 0)
    }
    limit.push(other, count)
  }
  limit.finish()
  return { audio, voice, under }
}

/**
 * `clips` mixed for `video`, or for the part of the film `window` says. The whole film is mixed either
 * way, so the ducking and the limiter keep their history at a cut.
 */
export const mix = (options: {
  readonly clips: ReadonlyArray<Clip>
  readonly video: Spec
  readonly window?: Window | undefined
}): Channels => run(options, false).audio

/** `clips` mixed as `mix` mixes them, and apart, the voices and everything under them, as the mix has them. */
export const mixApart = (options: {
  readonly clips: ReadonlyArray<Clip>
  readonly video: Spec
  readonly window?: Window | undefined
}): Stems => run(options, true)
