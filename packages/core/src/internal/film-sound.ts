import * as Duration from "effect/Duration"
import type * as Audio from "../audio.ts"
import * as Moment from "../moment.ts"
import type * as Sound from "../sound.ts"
import type { Fade, Placed, Role, Spoken, Timing } from "./timeline.ts"
import * as Synth from "./synth.ts"
import { mono16, read } from "./wav.ts"

// What a film's timeline plays, heard through the composition's audio: every placement of a sound
// rendered on its own, from the sample it starts on, with its gain and its role's fades in it. The
// mix sums them as clips, ducking the music under the dialogue. Sample-exact: a sample is 14,700
// flicks at 48 kHz, so a placement starts on its own sample, not on the frame before it.

const sampleRate = Synth.sampleRate
const flicksPerSample = Moment.flicksPerSecond / sampleRate

/** The samples of one pass of a sound, from its start. */
const render = (sound: Sound.Sound<string>): Float32Array =>
  Synth.samples(Math.max(1 / sampleRate, Duration.toSeconds(sound.length)), sound.render, sound.seed)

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

/**
 * The film's sounds and lines as the composition's audio, at `fps` frames a second: `undefined` when
 * nothing plays.
 */
export const soundtrack = (
  timing: Timing,
  sounds: ReadonlyMap<string, Sound.Sound<string>>,
  takes: ReadonlyMap<string, Uint8Array>,
  fps: number,
): Audio.TimelineInput | undefined => {
  const passes = new Map<string, Float32Array>()
  const passOf = (sound: Sound.Sound<string>) => {
    const known = passes.get(sound.name)
    if (known !== undefined) return known
    const samples = render(sound)
    passes.set(sound.name, samples)
    return samples
  }
  const roles = new Map<Role, (flicks: number) => number>()
  const gainOf = (role: Role) => {
    const known = roles.get(role)
    if (known !== undefined) return known
    const gain = envelope(timing.fades.filter((fade) => fade.role === role))
    roles.set(role, gain)
    return gain
  }
  const end = Moment.toSample(timing.end, sampleRate)
  const clips: Array<typeof Audio.Clip.Encoded> = []
  for (const placed of timing.sounds) {
    const clip = place(placed, sounds, passOf, gainOf, end, fps)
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
  sounds: ReadonlyMap<string, Sound.Sound<string>>,
  passOf: (sound: Sound.Sound<string>) => Float32Array,
  gainOf: (role: Role) => (flicks: number) => number,
  end: number,
  fps: number,
): typeof Audio.Clip.Encoded | undefined => {
  const sound = sounds.get(placed.sound)
  if (sound === undefined || placed.gain === 0) return undefined
  // What's heard of it: from the film's start, or its own, to the film's end, or its own.
  const first = Math.max(0, Math.ceil(placed.start.flicks / flicksPerSample))
  const last = Math.min(end, Math.ceil(placed.end.flicks / flicksPerSample))
  if (last <= first) return undefined
  // The clip starts on the frame that sample falls in, and waits the rest in silence.
  const startFrame = Moment.toFrame(Moment.fromFlicksUnsafe(first * flicksPerSample), fps)
  const lead = Math.max(0, first - Math.round((startFrame * sampleRate) / fps))
  const pass = passOf(sound)
  const into = Duration.toSeconds(placed.from) * sampleRate
  const fade = gainOf(placed.role)
  const samples = new Float32Array(lead + last - first)
  let loudest = 0
  for (let index = first; index < last; index++) {
    const age = Math.round(index - placed.start.flicks / flicksPerSample + into)
    const at = placed.loop ? ((age % pass.length) + pass.length) % pass.length : age
    const value = (pass[at] ?? 0) * fade(index * flicksPerSample)
    samples[lead + index - first] = value
    loudest = Math.max(loudest, Math.abs(value))
  }
  // A WAV holds -1 to 1: a fade above full is taken out of the samples and given as the clip's gain.
  const above = Math.max(1, loudest)
  if (above > 1) for (let index = 0; index < samples.length; index++) samples[index] = (samples[index] ?? 0) / above
  const role = bus(placed.role)
  return {
    source: {
      kind: "wav",
      bytes: mono16(samples, sampleRate),
      ...(placed.sound.length === 0 ? {} : { name: placed.sound }),
    },
    startFrame,
    gain: placed.gain * above,
    ...(role === undefined ? {} : { role }),
  }
}

/**
 * A line as a voice clip: its take from the sample it starts on, at the take's own rate, cut where
 * the line stops or the film ends, with the dialogue's fades in it, its caption, who says it, and
 * what it says, for `corte listen`.
 */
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
  const rate = take.sampleRate
  const perSample = Moment.flicksPerSecond / rate
  const channels = take.channels
  const first = Math.max(0, Math.ceil(line.start.flicks / perSample))
  const last = Math.min(Math.ceil(Moment.min(line.end, filmEnd).flicks / perSample), first + (channels[0]?.length ?? 0))
  if (last <= first) return undefined
  // Counted in samples, not flicks: a sample at a rate that doesn't divide a second's flicks, such
  // as 22,000 Hz, starts between two of them.
  const startFrame = Math.floor((first * fps) / rate)
  const lead = Math.max(0, first - Math.round((startFrame * rate) / fps))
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
  const above = Math.max(1, loudest)
  if (above > 1) for (let index = 0; index < samples.length; index++) samples[index] = (samples[index] ?? 0) / above
  return {
    source: { kind: "wav", bytes: mono16(samples, rate), name: line.voice },
    startFrame,
    gain: line.gain * above,
    role: "voice",
    ...(line.caption === undefined ? {} : { caption: line.caption }),
    ...(line.speaker === undefined || line.speaker.length === 0 ? {} : { speaker: line.speaker }),
    script: { text: line.text, ...(line.language === undefined ? {} : { language: line.language }) },
  }
}
