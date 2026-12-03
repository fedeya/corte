import * as Duration from "effect/Duration"
import type * as Audio from "../audio.ts"
import type * as Captions from "../captions.ts"
import * as Moment from "../moment.ts"
import type * as Sound from "../sound.ts"
import { type Fade, Filter, type Placed, type Role, type Spoken, type Timing } from "./timeline.ts"
import * as Synth from "./synth.ts"
import { mono16, pcm16, read } from "./wav.ts"

// What a film's timeline plays, heard through the composition's audio: every placement of a sound
// rendered on its own, from the sample it starts on, with its gain and its role's fades in it. The
// mix sums them as clips, ducking the music under the dialogue. Sample-exact: a sample is 14,700
// flicks at 48 kHz, so a placement starts on its own sample, not on the frame before it.

/** A sound's samples, a channel each, at their rate: a synthesized one's are mono, at 48 kHz. */
interface Pass {
  readonly rate: number
  readonly channels: ReadonlyArray<Float32Array>
}

const passOf = (sound: Sound.Sound): Pass => {
  const { source } = sound
  if (source._tag === "Samples") return { rate: source.sampleRate, channels: source.channels }
  const seconds = Math.max(1 / Synth.sampleRate, Duration.toSeconds(sound.length))
  return { rate: Synth.sampleRate, channels: [Synth.samples(seconds, source.render, source.seed)] }
}

/** A role's gain at a moment, in flicks: 1 until its first fade, then each fade from where the last left it. */
const envelope = (fades: ReadonlyArray<Fade>) => {
  const ramps = fades.map((fade) => ({
    at: fade.at.flicks,
    to: fade.to,
    over: Duration.toSeconds(fade.over) * Moment.flicksPerSecond,
  }))
  return (flicks: number): number => {
    let from = { at: Number.NEGATIVE_INFINITY, value: 1 }
    let to = { at: Number.NEGATIVE_INFINITY, value: 1 }
    const valueAt = (at: number) =>
      at >= to.at || to.at === from.at
        ? to.value
        : from.value + ((to.value - from.value) * (at - from.at)) / (to.at - from.at)
    for (const ramp of ramps) {
      if (ramp.at > flicks) break
      from = { at: ramp.at, value: valueAt(ramp.at) }
      to = { at: ramp.at + ramp.over, value: ramp.to }
    }
    return valueAt(flicks)
  }
}

const bus = (role: Role): Audio.Clip["role"] =>
  role === "dialogue" ? "voice" : role === "music" || role === "ambience" ? "music" : undefined

/** A film's filter as the mix takes it. */
const clipFilter = (filter: Filter): Audio.Filter =>
  Filter.match(filter, {
    Highpass: ({ frequency }): Audio.Filter => ({ kind: "highpass", frequency }),
    Lowpass: ({ frequency }): Audio.Filter => ({ kind: "lowpass", frequency }),
    Drive: ({ amount }): Audio.Filter => ({ kind: "drive", amount }),
    Echo: ({ delay, decay }): Audio.Filter => ({ kind: "echo", delay: Duration.toSeconds(delay), decay }),
  })

const filtersOf = (filters: ReadonlyArray<Filter>) => (filters.length === 0 ? {} : { filters: filters.map(clipFilter) })

/**
 * Where a clip starts: on the frame its first sample falls in, counted in samples, not flicks, since
 * a sample at a rate that doesn't divide a second's flicks, such as 22,000 Hz, starts between two of
 * them; and how many samples of silence it waits there.
 */
const startOf = (first: number, rate: number, fps: number) => {
  const startFrame = Math.floor((first * fps) / rate)
  return { startFrame, lead: Math.max(0, first - Math.round((startFrame * rate) / fps)) }
}

/** Samples scaled into -1 to 1, a WAV's range: what's above full is given back as the clip's gain. */
const fit = (channels: ReadonlyArray<Float32Array>, loudest: number) => {
  const above = Math.max(1, loudest)
  if (above === 1) return above
  for (const channel of channels) {
    for (let index = 0; index < channel.length; index++) channel[index] = (channel[index] ?? 0) / above
  }
  return above
}

/**
 * The film's sounds and lines as the composition's audio, at `fps` frames a second: `undefined` when
 * nothing plays.
 */
export const soundtrack = (
  timing: Timing,
  sounds: ReadonlyMap<string, Sound.Sound>,
  takes: ReadonlyMap<string, Uint8Array>,
  fps: number,
): Audio.TimelineInput | undefined => {
  const passes = new Map<string, Pass>()
  const passFor = (sound: Sound.Sound) => {
    const known = passes.get(sound.name)
    if (known !== undefined) return known
    const pass = passOf(sound)
    passes.set(sound.name, pass)
    return pass
  }
  const roles = new Map<Role, (flicks: number) => number>()
  const gainOf = (role: Role) => {
    const known = roles.get(role)
    if (known !== undefined) return known
    const gain = envelope(timing.fades.filter((fade) => fade.role === role))
    roles.set(role, gain)
    return gain
  }
  const clips: Array<typeof Audio.Clip.Encoded> = []
  for (const placed of timing.sounds) {
    const clip = place(placed, sounds, passFor, gainOf, timing.end, fps)
    if (clip !== undefined) clips.push(clip)
  }
  for (const line of timing.lines) {
    const clip = say(line, takes, gainOf("dialogue"), timing.end, fps)
    if (clip !== undefined) clips.push(clip)
  }
  return clips.length === 0 ? undefined : { clips, duckMusic: true }
}

const place = (
  placed: Placed,
  sounds: ReadonlyMap<string, Sound.Sound>,
  passFor: (sound: Sound.Sound) => Pass,
  gainOf: (role: Role) => (flicks: number) => number,
  filmEnd: Moment.Moment,
  fps: number,
): typeof Audio.Clip.Encoded | undefined => {
  const sound = sounds.get(placed.sound)
  if (sound === undefined || placed.gain === 0) return undefined
  const { rate, channels } = passFor(sound)
  const length = channels.reduce((longest, channel) => Math.max(longest, channel.length), 0)
  if (length === 0) return undefined
  const perSample = Moment.flicksPerSecond / rate
  // What's heard of it: from the film's start, or its own, to the film's end, or its own.
  const first = Math.max(0, Math.ceil(placed.start.flicks / perSample))
  const last = Math.min(Moment.toSample(filmEnd, rate), Math.ceil(placed.end.flicks / perSample))
  if (last <= first) return undefined
  // The clip starts on the frame that sample falls in, and waits the rest in silence.
  const { startFrame, lead } = startOf(first, rate, fps)
  const into = Duration.toSeconds(placed.from) * rate
  const fade = gainOf(placed.role)
  const out = channels.map(() => new Float32Array(lead + last - first))
  let loudest = 0
  for (let index = first; index < last; index++) {
    const age = Math.round(index - placed.start.flicks / perSample + into)
    const at = placed.loop ? ((age % length) + length) % length : age
    const gain = fade(index * perSample)
    for (const [channel, samples] of channels.entries()) {
      const value = (samples[at] ?? 0) * gain
      const target = out[channel]
      if (target !== undefined) target[lead + index - first] = value
      loudest = Math.max(loudest, Math.abs(value))
    }
  }
  // A WAV holds -1 to 1: a fade above full is taken out of the samples and given as the clip's gain.
  const above = fit(out, loudest)
  const role = bus(placed.role)
  return {
    source: { kind: "wav", bytes: pcm16(out, rate), ...(placed.sound.length === 0 ? {} : { name: placed.sound }) },
    startFrame,
    gain: placed.gain * above,
    ...(role === undefined ? {} : { role }),
    ...filtersOf(placed.filters),
  }
}

/**
 * A line as a voice clip: its take from the sample it starts on, at the take's own rate, cut where
 * the line stops or the film ends, with the dialogue's fades in it, its caption, who says it, and
 * what it says, for `corte listen`.
 */
/**
 * Where a line's take is heard in the mix: its samples from `first` to `last`, at its own rate, in a
 * clip that starts on `startFrame`, `lead` samples before the first.
 */
const heardOf = (
  line: Spoken,
  take: { readonly sampleRate: number; readonly channels: ReadonlyArray<Float32Array> },
  filmEnd: Moment.Moment,
  fps: number,
) => {
  const rate = take.sampleRate
  const perSample = Moment.flicksPerSecond / rate
  const first = Math.max(0, Math.ceil(line.start.flicks / perSample))
  const last = Math.min(
    Math.ceil(Moment.min(line.end, filmEnd).flicks / perSample),
    first + (take.channels[0]?.length ?? 0),
  )
  return last <= first ? undefined : { rate, perSample, first, last, ...startOf(first, rate, fps) }
}

/**
 * The captions of a film's lines, as `corte captions` exports them and a film burns them in: each
 * line with a caption, from the frame its clip in the mix starts on, for the frames it's heard and
 * `linger` more, never into the next. No mix is made for them.
 */
export const captionsOf = (
  timing: Timing,
  takes: ReadonlyMap<string, Uint8Array>,
  fps: number,
  totalFrames: number,
  linger: number,
): ReadonlyArray<Captions.Cue> => {
  const timed: Array<{
    readonly line: Spoken
    readonly text: string
    readonly startFrame: number
    readonly frames: number
  }> = []
  for (const line of timing.lines) {
    const wav = line.caption === undefined || line.gain === 0 ? undefined : takes.get(line.take)
    const take = wav === undefined ? undefined : read(wav)
    const heard = take === undefined ? undefined : heardOf(line, take, timing.end, fps)
    if (heard === undefined || line.caption === undefined) continue
    const seconds = (heard.lead + heard.last - heard.first) / heard.rate
    timed.push({
      line,
      text: line.caption,
      startFrame: heard.startFrame,
      frames: Math.max(1, Math.ceil(seconds * fps)),
    })
  }
  const ordered = timed.sort((a, b) => a.startFrame - b.startFrame)
  return ordered
    .map(({ line, text, startFrame, frames }, index) => ({
      text,
      startFrame,
      endFrame: Math.min(totalFrames, ordered[index + 1]?.startFrame ?? totalFrames, startFrame + frames + linger),
      ...(line.speaker === undefined || line.speaker.length === 0 ? {} : { speaker: line.speaker }),
    }))
    .filter((cue) => cue.endFrame > cue.startFrame)
}

const say = (
  line: Spoken,
  takes: ReadonlyMap<string, Uint8Array>,
  fade: (flicks: number) => number,
  filmEnd: Moment.Moment,
  fps: number,
): typeof Audio.Clip.Encoded | undefined => {
  const wav = takes.get(line.take)
  const take = wav === undefined ? undefined : read(wav)
  if (take === undefined || line.gain === 0) return undefined
  const heard = heardOf(line, take, filmEnd, fps)
  if (heard === undefined) return undefined
  const { rate, perSample, first, last, startFrame, lead } = heard
  const channels = take.channels
  const samples = new Float32Array(lead + last - first)
  let loudest = 0
  for (let index = first; index < last; index++) {
    // A take of several channels is heard as one, the mean of them.
    let sum = 0
    for (const channel of channels) sum += channel[index - first] ?? 0
    const value = (sum / channels.length) * fade(index * perSample)
    samples[lead + index - first] = value
    loudest = Math.max(loudest, Math.abs(value))
  }
  const above = fit([samples], loudest)
  return {
    source: { kind: "wav", bytes: mono16(samples, rate), name: line.voice },
    startFrame,
    gain: line.gain * above,
    role: "voice",
    ...(line.caption === undefined ? {} : { caption: line.caption }),
    ...(line.speaker === undefined || line.speaker.length === 0 ? {} : { speaker: line.speaker }),
    script: { text: line.text, ...(line.language === undefined ? {} : { language: line.language }) },
    ...filtersOf(line.filters),
  }
}
