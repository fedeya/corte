import * as Duration from "effect/Duration"
import type { FrameIndex, Spec } from "../composition.ts"
import { compress, ducker } from "../internal/dsp/compressor.ts"
import { type Channels, crush, drive, echo, equalizer, highpass, lowpass, tremolo } from "../internal/dsp/filters.ts"
import { limiting } from "../internal/dsp/limiter.ts"
import { pitch } from "../internal/dsp/pitch.ts"
import { resample } from "../internal/dsp/resample.ts"
import { reverb } from "../internal/dsp/reverb.ts"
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
// sample `at` of the film. One channel, 3 dB down, goes by the constant-power pan law: all of it in
// one ear at a side, as much in each in the middle. Two go by the W3C's StereoPannerNode: in the
// middle as they are, toward a side the other ear's channel folded into that one's, by the same law.
const panned = (channels: Channels, pan: number | Curve | undefined, at: number): Channels => {
  const [left, right] = channels
  if (left === undefined) return []
  // Unpanned, one channel stays one, so a pan further on, a nest's, still pans it by its own law.
  if (pan === undefined || pan === 0) return channels
  const panAt = typeof pan === "number" ? () => pan : (index: number) => pan((at + index) / sampleRate)
  const length = Math.max(left.length, right?.length ?? 0)
  const [toLeft, toRight] = [new Float32Array(length), new Float32Array(length)]
  for (let index = 0; index < length; index++) {
    const p = Math.min(1, Math.max(-1, panAt(index)))
    if (right === undefined) {
      const angle = ((p + 1) * Math.PI) / 4
      const sample = (left[index] ?? 0) * Math.SQRT2
      toLeft[index] = sample * Math.cos(angle)
      toRight[index] = sample * Math.sin(angle)
      continue
    }
    const angle = ((p <= 0 ? p + 1 : p) * Math.PI) / 2
    const [l, r] = [left[index] ?? 0, right[index] ?? 0]
    if (p <= 0) {
      toLeft[index] = l + r * Math.cos(angle)
      toRight[index] = r * Math.sin(angle)
    } else {
      toLeft[index] = l * Math.cos(angle)
      toRight[index] = r + l * Math.sin(angle)
    }
  }
  return [toLeft, toRight]
}

// A clip turned by `curve` at each of its samples, the first of which is sample `at` of the film.
const turned = (channels: Channels, curve: Curve, at: number): Channels =>
  channels.map((samples) => samples.map((sample, index) => sample * curve((at + index) / sampleRate)))

// A clip through one stage of the way into the mix: its fades, its filters, its gain and its pan.
const stage = (channels: Channels, { fade, filters, gain, pan }: Stage, at: number): Channels => {
  const faded = fade === undefined ? channels : turned(channels, fade, at)
  const filtered = filters.reduce(through, faded)
  const louder =
    typeof gain === "number" ? (gain === 1 ? filtered : turned(filtered, () => gain, at)) : turned(filtered, gain, at)
  return panned(louder, pan, at)
}

// The ceiling the mix is held under, -1.5 dB, with room left for an encoder; its look-ahead and
// release, quick enough not to be heard pumping.
const ceiling = { ceiling: 0.84, attack: 4, release: 65 }

// A clip through one of its filters, at the mix's rate.
const through = (channels: Channels, filter: Filter): Channels =>
  Filter.match(filter, {
    Highpass: ({ frequency }) => highpass(channels, sampleRate, frequency),
    Lowpass: ({ frequency }) => lowpass(channels, sampleRate, frequency),
    Eq: ({ frequency, gain, width }) => equalizer(channels, sampleRate, { frequency, gain, octaves: width }),
    // Held for as many of the mix's samples as one of the kept rate's lasts.
    Crush: ({ bits, sampleRate: kept }) =>
      crush(channels, { bits, hold: Math.max(1, Math.min(250, sampleRate / kept)) }),
    // From a threshold of -6 dB at a ratio of 1, untouched, to -30 dB at 10, made up by up to 12 dB.
    Compress: ({ amount }) =>
      compress(channels, {
        sampleRate,
        threshold: -(6 + 24 * amount),
        ratio: 1 + 9 * amount,
        knee: 9,
        attack: 5,
        release: 80,
        makeup: 12 * amount,
      }),
    // A room is heard in both ears, each its own: one channel rings in both.
    Reverb: ({ tail, wet }) =>
      reverb(
        channels.length === 1 ? [channels[0] ?? new Float32Array(0), channels[0] ?? new Float32Array(0)] : channels,
        sampleRate,
        { tail: Duration.toSeconds(tail), wet },
      ),
    Pitch: ({ semitones }) => pitch(channels, semitones, sampleRate),
    Tremolo: ({ frequency, depth }) => tremolo(channels, sampleRate, { frequency, depth }),
    // Pushed into a soft clipper, then brought back down near its own level.
    Drive: ({ amount }) => drive(channels, { gain: 1 + 15 * amount, makeup: 1 / Math.sqrt(1 + 15 * amount) }),
    // Four repeats, with room after the clip for them to ring out.
    Echo: ({ delay, decay }) =>
      echo(channels, sampleRate, { delay: Duration.toSeconds(delay), decay, repeats: 4, level: 0.9 }),
  })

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
      { filters: clip.filters, gain: steady === 1 ? clip.gain : 1, pan: clip.pan },
      at,
    )
    const [left, right] = (clip.through ?? []).reduce((channels, outer) => stage(channels, outer, at), own)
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
