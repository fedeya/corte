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
// to the mix's rate and to stereo, through its filters, turned by its gain and placed on the sample it
// starts on; summed on two buses, the voices and everything under them, the music ducked under the
// voices; and the sum held under a ceiling between samples too. The buses go through the film a block
// at a time, so the mix holds the clips and what it gives back, and not a bus of the whole film.

/**
 * One placement of a sound or a line, as the mix plays it: its samples at their own rate, from the
 * frame it starts on, with its gain, its role and what it goes through before it's mixed.
 */
export interface Clip {
  readonly channels: Channels
  readonly sampleRate: number
  /** The sound's name or the line's voice, for tests and for whoever reads a mix. */
  readonly name: string
  readonly startFrame: number
  readonly gain: number
  readonly role: Role
  readonly filters: ReadonlyArray<Filter>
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

// A clip in stereo. One channel is heard from the middle, 3 dB down in each ear so it's as loud as
// it was alone (the constant-power pan law); of more than two, the front pair is.
const stereo = (channels: Channels): Channels => {
  const [left, right] = channels
  if (left === undefined) return []
  if (right === undefined) {
    const centre = left.map((sample) => sample * Math.SQRT1_2)
    return [centre, centre.slice()]
  }
  return [left, right]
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
    Reverb: ({ tail, wet }) => reverb(channels, sampleRate, { tail: Duration.toSeconds(tail), wet }),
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
    const atRate = clip.sampleRate === sampleRate ? clip.channels : resample(clip.channels, clip.sampleRate, sampleRate)
    return {
      at: samplesAt(clip.startFrame),
      channels: clip.filters.reduce(through, stereo(atRate)),
      gain: clip.gain,
      bus: busOf(clip.role),
    }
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
