import FFT from "fft.js"
import * as Schema from "effect/Schema"
import * as Moment from "../moment.ts"
import { type Channels, highpass, lowpass } from "./dsp/filters.ts"
import * as Rate from "../time/rate.ts"

// What a film's sound sounds like, frame by frame, for a picture to read: a listening's loudness, its
// spectrum and its waveform, and where its onsets are. Worked out once, when the film is prepared,
// from the sound as the mix has it, and kept in the cut as bytes, so a frame drawn alone reads the
// same numbers as one drawn in a render.

/** The handle a cut and the mix report share with a view. */
export const Listening = Schema.String.pipe(Schema.brand("corte/Mix/Listening"))
export type Listening = typeof Listening.Type

/** The rate what's listened to is analysed at: the mix's. */
export const sampleRate = 48_000

/** The quietest a reading gives, in dBFS: silence. */
export const floor = -120

// Decibels kept in a byte, in steps of 0.6 from the floor: −120 to +33 dBFS, so a role summed before
// the limiter, four full-scale sounds in phase at +12, keeps its level, and 0 is a step.
const step = 0.6
const toByte = (db: number) => Math.max(0, Math.min(255, Math.round((db - floor) / step)))
export const fromByte = (byte: number) => byte * step + floor

// A power, as the mean square of both ears together, in dBFS: a full-scale sine, whose mean square
// is ½, reads 0 wherever it's panned, as AES17 measures one channel.
const decibels = (power: number) => (power > 0 ? Math.max(floor, 10 * Math.log10(power / 0.5)) : floor)
export const toPower = (db: number) => (db <= floor ? 0 : 0.5 * 10 ** (db / 10))

// A sample of the waveform in a byte, −1 to 1 in 127ths either side of 128, which is silence.
const sampleToByte = (sample: number) => 128 + Math.max(-127, Math.min(127, Math.round(sample * 127)))
export const sampleFromByte = (byte: number) => (byte - 128) / 127

/** How many bands the cut keeps of each frame's spectrum, spaced evenly in pitch. */
export const bands = 64

/** Where a full spectrum goes from and to, in hertz. */
export const audible = { from: 20, to: 20_000 } as const

/** The waveform's slices: a millisecond each. */
export const slicesPerSecond = 1000

// The spectrum is read over 2048 samples, 43 ms, Hann-windowed, centred on the frame; onsets every
// 10 ms over the same window.
const size = 2048
const hop = sampleRate / 100
const hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))
const windowPower = hann.reduce((sum, w) => sum + w * w, 0)
// One side of a windowed transform as a mean square, by Parseval's theorem.
const powerScale = 2 / (size * windowPower)
const binWidth = sampleRate / size

/**
 * A range of frequencies, in hertz: from 20 to 20,000, `from` below `to`.
 *
 * @category models
 */
export const Hz = Schema.Struct({
  from: Schema.Finite.check(Schema.isBetween({ minimum: 20, maximum: 20_000 })),
  to: Schema.Finite.check(Schema.isBetween({ minimum: 20, maximum: 20_000 })),
}).check(Schema.makeFilter(({ from, to }) => from < to || `a range from ${from} Hz to ${to} Hz: from is below to`))
export type Hz = typeof Hz.Type

/**
 * What a cut has of something it listens to, frame by frame, for `Cut.level`, `Cut.spectrum`,
 * `Cut.waveform` and `Cut.onset` to read. The film makes it from its sound; read it with those.
 *
 * @category models
 */
export const Heard = Schema.Struct({
  /** Each frame's loudness, a byte of 0.6 dB steps from −120 dBFS. */
  levels: Schema.Uint8Array,
  /** Each frame's spectrum: `bands` bytes a frame, on the levels' scale, low first. */
  spectrum: Schema.Uint8Array,
  /** The frequencies the spectrum spans, in hertz. */
  low: Schema.Finite,
  high: Schema.Finite,
  /** The waveform: each millisecond's lowest and highest sample, a byte each, −1 to 1. */
  waveform: Schema.Uint8Array,
  /** Its onsets, in order, to 10 ms. */
  onsets: Schema.Array(Moment.Moment),
  /** How loud its frames run where it's heard, in dBFS: the 10th and 90th percentile. */
  level: Schema.Struct({ quiet: Schema.Finite, loud: Schema.Finite }),
}).check(
  Schema.makeFilter(
    ({ levels, spectrum, waveform }) =>
      (spectrum.length === levels.length * bands && waveform.length % 2 === 0) ||
      `what the film heard, as it analysed it: ${bands} spectrum bytes a frame and two waveform bytes a millisecond`,
  ),
)
export type Heard = typeof Heard.Type

/** A quiet and a loud, in dBFS, that a reading relative to them maps to 0 and 1. */
export interface Range {
  readonly quiet: number
  readonly loud: number
}

/** The 10th and 90th percentile of levels in dBFS, those at the floor left out: silence isn't quiet. */
export const rangeOf = (levels: Iterable<number>): Range => {
  const heard = [...levels].filter((level) => level > floor).sort((a, b) => a - b)
  const at = (share: number) => heard[Math.min(heard.length - 1, Math.floor(share * heard.length))] ?? floor
  return { quiet: at(0.1), loud: at(0.9) }
}

/** A level in dBFS relative to a range: 0 at its quiet or below, 1 at its loud or above. */
export const relative = (level: number, { quiet, loud }: Range) => {
  if (level <= floor) return 0
  if (loud - quiet < 0.5) return level >= quiet ? 1 : 0
  return Math.max(0, Math.min(1, (level - quiet) / (loud - quiet)))
}

/** What a cut hears, by the id of each listening. */
export const HeardById = Schema.Record(Schema.String, Heard)
export type HeardById = typeof HeardById.Type

/** `channels` with only `hz` heard: four poles at each edge, 24 dB an octave. */
export const bandOf = (channels: Channels, hz: Hz): Channels => {
  const above =
    hz.from <= audible.from ? channels : highpass(highpass(channels, sampleRate, hz.from), sampleRate, hz.from)
  return hz.to >= audible.to ? above : lowpass(lowpass(above, sampleRate, hz.to), sampleRate, hz.to)
}

// The band edges `count` bands spaced evenly in pitch from `low` to `high` have.
const edgesOf = (low: number, high: number, count: number) =>
  Array.from({ length: count + 1 }, (_, index) => low * (high / low) ** (index / count))

// How much of each bin's power each band takes: a bin is `binWidth` wide around its frequency, and a
// band takes the part of it that falls in the band, so a band narrower than a bin shares it and the
// bands' power adds up to the whole range's.
const shares = (edges: ReadonlyArray<number>) =>
  edges.slice(0, -1).map((from, band) => {
    const to = edges[band + 1] ?? from
    const first = Math.max(1, Math.floor(from / binWidth))
    const last = Math.min(size / 2, Math.ceil(to / binWidth))
    const parts: Array<readonly [bin: number, part: number]> = []
    for (let bin = first; bin <= last; bin++) {
      const overlap = Math.min(to, (bin + 0.5) * binWidth) - Math.max(from, (bin - 0.5) * binWidth)
      if (overlap > 0) parts.push([bin, overlap / binWidth])
    }
    return parts
  })

const fft = new FFT(size)
const input = new Float64Array(size)
const output = new Float64Array(size * 2)

// The power in each bin of both ears around `centre`, a sample of the signal, as mean squares.
const binsAt = (channels: Channels, centre: number, into: Float64Array) => {
  into.fill(0)
  const from = centre - size / 2
  for (const samples of channels) {
    for (let index = 0; index < size; index++) input[index] = (samples[from + index] ?? 0) * (hann[index] ?? 0)
    fft.realTransform(output, input)
    for (let bin = 0; bin <= size / 2; bin++) {
      const re = output[2 * bin] ?? 0
      const im = output[2 * bin + 1] ?? 0
      into[bin] = (into[bin] ?? 0) + (re * re + im * im) * powerScale
    }
  }
  return into
}

// Onsets, in log amplitude: −80 dB is silence. A rise of 0.05 averaged over the bands is 1 dB.
const silent = -4
const rises = 0.05
// A hit more than 20 dB under the loudest of the second around it is lost in it, as a hat's spill
// into a kick's lows is.
const masked = 1
const around = 100

/**
 * Onsets in `channels`, in seconds from their first sample: SuperFlux (Böck and Widmer, "Maximum
 * Filter Vibrato Suppression for Onset Detection", 2013). Every 10 ms, the spectrum in 24 bands an
 * octave over `hz`, in log amplitude floored at −80 dB, so a hit reads the same rise however loud
 * the passage around it; the rise against the frame two back, the louder of each band's neighbours
 * there, averaged over the bands; a peak of it within 30 ms, 1 dB over the mean of the 100 ms before
 * and 70 ms after, 30 ms after the last one, and no more than 20 dB under the loudest of the second
 * around it. Nothing in it is measured against the whole sound, so what's added more than a second
 * away moves no onset.
 */
export const onsetsOf = (channels: Channels, hz: Hz = audible): ReadonlyArray<number> => {
  const length = channels.reduce((longest, samples) => Math.max(longest, samples.length), 0)
  const frames = Math.floor(length / hop) + 1
  const parts = shares(edgesOf(hz.from, hz.to, Math.max(1, Math.round(24 * Math.log2(hz.to / hz.from))))).filter(
    (band) => band.length > 0,
  )
  if (parts.length === 0) return []
  const bins = new Float64Array(size / 2 + 1)
  const spectra = Array.from({ length: frames }, (_, frame) => {
    binsAt(channels, frame * hop, bins)
    return Float64Array.from(parts, (band) => {
      let power = 0
      for (const [bin, part] of band) power += (bins[bin] ?? 0) * part
      return Math.max(silent, Math.log10(Math.sqrt(power / 0.5)))
    })
  })
  // How loud each frame is over the bands, in log amplitude, and the rise into it.
  const loudness = spectra.map(
    (amplitudes) => Math.log10(amplitudes.reduce((sum, band) => sum + 10 ** (2 * band), 0) / amplitudes.length) / 2,
  )
  // Before the signal starts it's silent, so what starts with it rises from silence.
  const quiet = new Float64Array(parts.length).fill(silent)
  const flux = new Float64Array(frames)
  for (let frame = 0; frame < frames; frame++) {
    const now = spectra[frame]
    const before = spectra[frame - 2] ?? quiet
    if (now === undefined) continue
    let rise = 0
    for (let band = 0; band < now.length; band++) {
      const was = Math.max(before[band - 1] ?? silent, before[band] ?? silent, before[band + 1] ?? silent)
      rise += Math.max(0, (now[band] ?? silent) - was)
    }
    flux[frame] = rise / now.length
  }
  const found: Array<number> = []
  for (let frame = 0; frame < frames; frame++) {
    const value = flux[frame] ?? 0
    if (value <= 0) continue
    let peak = true
    for (let near = -3; near <= 3 && peak; near++) if ((flux[frame + near] ?? 0) > value) peak = false
    if (!peak) continue
    let sum = 0
    let count = 0
    for (let near = -10; near <= 7; near++) {
      const nearby = flux[frame + near]
      if (nearby === undefined) continue
      sum += nearby
      count++
    }
    if (value < sum / count + rises) continue
    let loudest = -Infinity
    for (let near = -around; near <= around; near++) loudest = Math.max(loudest, loudness[frame + near] ?? -Infinity)
    // As loud as it gets once it's in, which a short hit is before it dies away.
    const loud = Math.max(
      loudness[frame] ?? -Infinity,
      loudness[frame + 1] ?? -Infinity,
      loudness[frame + 2] ?? -Infinity,
    )
    if (loud < loudest - masked) continue
    const second = (frame * hop) / sampleRate
    const last = found.at(-1)
    if (last !== undefined && second - last < 0.03) continue
    found.push(second)
  }
  return found
}

/**
 * What a cut keeps of `channels`, the sound from the film's start at the mix's rate, over `frames`
 * frames at `fps`: each frame's level and spectrum over `hz`, the waveform, and the onsets.
 */
export const hear = (
  channels: Channels,
  options: { readonly frames: number; readonly fps: Moment.FrameRate; readonly hz?: Hz | undefined },
): Heard => {
  const { frames, fps } = options
  const hz = options.hz ?? audible
  const sampleAt = (frame: number) => Rate.firstSample(frame, sampleRate, fps)
  const levels = new Uint8Array(frames)
  const spectrum = new Uint8Array(frames * bands)
  const parts = shares(edgesOf(hz.from, hz.to, bands))
  // Windows a quarter apart on a grid of the whole sound, each transformed once and shared by the
  // frames it overlaps: Hann windows that overlap so weigh every sample alike, 1.5 times, so a hit
  // reads the same wherever it falls in a frame.
  const hop = size / 4
  const transformed = new Map<number, Float64Array>()
  const windowAt = (index: number) => {
    const known = transformed.get(index)
    if (known !== undefined) return known
    const made = binsAt(channels, index * hop, new Float64Array(size / 2 + 1))
    transformed.set(index, made)
    return made
  }
  const frameBins = new Float64Array(size / 2 + 1)
  for (let frame = 0; frame < frames; frame++) {
    const first = sampleAt(frame)
    const last = sampleAt(frame + 1)
    let sum = 0
    for (const samples of channels) {
      for (let index = first; index < last; index++) sum += (samples[index] ?? 0) ** 2
    }
    levels[frame] = toByte(decibels(sum / Math.max(1, last - first)))
    // The windows that reach into the frame, averaged: a steady sound reads its power exactly, and
    // every sample in the frame weighs alike in them, so a hit reads the same anywhere in it.
    const from = Math.floor((first - size / 2) / hop) + 1
    const to = Math.ceil((last + size / 2) / hop) - 1
    const scale = 1 / Math.max(1, to - from + 1)
    frameBins.fill(0)
    for (let index = from; index <= to; index++) {
      const bins = windowAt(index)
      for (let bin = 0; bin < bins.length; bin++) frameBins[bin] = (frameBins[bin] ?? 0) + (bins[bin] ?? 0) * scale
    }
    for (const index of transformed.keys()) if (index < from) transformed.delete(index)
    for (const [band, shared] of parts.entries()) {
      let power = 0
      for (const [bin, part] of shared) power += (frameBins[bin] ?? 0) * part
      spectrum[frame * bands + band] = toByte(decibels(power))
    }
  }
  // The middle of both ears, so a sound in the middle is as it is: each millisecond's extremes.
  const samples = sampleAt(frames)
  const perSlice = sampleRate / slicesPerSecond
  const slices = Math.ceil(samples / perSlice)
  const waveform = new Uint8Array(slices * 2)
  const [left, right] = channels
  for (let slice = 0; slice < slices; slice++) {
    // From its own samples alone: a slice of a plateau at 0.5 is 0.5 to 0.5, not 0 to 0.5.
    let min = Infinity
    let max = -Infinity
    for (let index = slice * perSlice; index < Math.min(samples, (slice + 1) * perSlice); index++) {
      const l = left?.[index] ?? 0
      const middle = right === undefined ? l : (l + (right[index] ?? 0)) * Math.SQRT1_2
      min = Math.min(min, middle)
      max = Math.max(max, middle)
    }
    waveform[2 * slice] = sampleToByte(Number.isFinite(min) ? min : 0)
    waveform[2 * slice + 1] = sampleToByte(Number.isFinite(max) ? max : 0)
  }
  const end = Moment.fromFrameUnsafe(frames, fps).flicks
  const onsets = onsetsOf(channels, hz)
    .map((second) => Moment.fromFlicksUnsafe(Math.round(second * Moment.flicksPerSecond)))
    .filter((moment) => moment.flicks < end)
  return { levels, spectrum, low: hz.from, high: hz.to, waveform, onsets, level: rangeOf(Array.from(levels, fromByte)) }
}

/** The bands of a frame's spectrum merged into `count`, spaced evenly in pitch, each in dBFS. */
export const merged = (heard: Heard, frame: number, count: number): ReadonlyArray<number> => {
  const { low, high } = heard
  const stored = edgesOf(low, high, bands)
  const wanted = edgesOf(low, high, count)
  const pitch = (frequency: number) => Math.log2(frequency)
  return wanted.slice(0, -1).map((from, band) => {
    const to = wanted[band + 1] ?? from
    let power = 0
    for (let kept = 0; kept < bands; kept++) {
      const keptFrom = stored[kept] ?? 0
      const keptTo = stored[kept + 1] ?? 0
      const overlap = Math.min(pitch(to), pitch(keptTo)) - Math.max(pitch(from), pitch(keptFrom))
      if (overlap <= 0) continue
      power +=
        toPower(fromByte(heard.spectrum[frame * bands + kept] ?? 0)) * (overlap / (pitch(keptTo) - pitch(keptFrom)))
    }
    return decibels(power)
  })
}
