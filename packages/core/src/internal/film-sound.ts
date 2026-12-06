import * as Duration from "effect/Duration"
import type * as Captions from "../captions.ts"
import type * as Film from "../film.ts"
import * as Moment from "../moment.ts"
import * as Rate from "./rate.ts"
import type { Clip, Curve, Stage } from "../render/soundtrack.ts"
import type * as Sound from "../sound.ts"
import { fadeAt, gainRange, isSilent, panRange, type Resolved, type ResolvedFade, valueAt } from "./level.ts"
import type { NestFade, Placed, Role, Spoken, Through, Timing } from "./timeline.ts"
import * as Synth from "./synth.ts"
import { read } from "./wav.ts"

// What a film's timeline plays, as the mix takes it: every placement of a sound rendered on its own,
// from the sample it starts on, its own fades in it; its gain and its role's fades after its filters,
// as a fader's automation comes after a channel's inserts. The mix sums them as clips,
// ducking the music under the dialogue. Sample-exact: a sample is 14,700 flicks at 48 kHz, so a
// placement starts on its own sample, not on the frame before it.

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
const envelope = (fades: ReadonlyArray<NestFade>) => {
  // Each ramp from the value the one before left at its start, worked out once, in order.
  const ramps: Array<{ readonly at: number; readonly from: number; readonly until: number; readonly to: number }> = []
  for (const fade of fades) {
    const at = fade.at.flicks
    const before = ramps.at(-1)
    const from = before === undefined ? 1 : valueOn(before, at)
    ramps.push({ at, from, until: at + Duration.toSeconds(fade.over) * Moment.flicksPerSecond, to: fade.to })
  }
  return (flicks: number): number => {
    // The last ramp that has started, by halves.
    let [low, high] = [0, ramps.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((ramps[middle]?.at ?? 0) <= flicks) low = middle + 1
      else high = middle
    }
    const ramp = ramps[low - 1]
    return ramp === undefined ? 1 : valueOn(ramp, flicks)
  }
}

/** A ramp's value at a moment, in flicks, from its start on. */
const valueOn = (
  ramp: { readonly at: number; readonly from: number; readonly until: number; readonly to: number },
  flicks: number,
) =>
  flicks >= ramp.until || ramp.until === ramp.at
    ? ramp.to
    : ramp.from + ((ramp.to - ramp.from) * (flicks - ramp.at)) / (ramp.until - ramp.at)

/**
 * A role's fades in the film times those of each nest a sound plays in, at a second of the film:
 * nothing when none of them fades, so a sound's gain stays the number it is.
 */
const roleCurve = (
  fades: ReadonlyArray<NestFade>,
  nests: ReadonlyArray<ReadonlyArray<NestFade>> | undefined,
): Curve | undefined => {
  if (fades.length === 0 && (nests ?? []).every((nest) => nest.length === 0)) return undefined
  const gain = withNests(envelope(fades), nests)
  return (second) => gain(second * Moment.flicksPerSecond)
}

/** A role's gain in the film times that of each nest a sound plays in. */
const withNests = (
  gain: (flicks: number) => number,
  nests: ReadonlyArray<ReadonlyArray<NestFade>> | undefined,
): ((flicks: number) => number) => {
  if (nests === undefined || nests.length === 0) return gain
  const envelopes = nests.map(envelope)
  return (flicks) => envelopes.reduce((product, nest) => product * nest(flicks), gain(flicks))
}

const seconds = (moment: Moment.Moment) => moment.flicks / Moment.flicksPerSecond

/** A level at each second of the film, counted from `origin`: a number, or the curve it moves on. */
const levelOf = (level: Resolved | undefined, origin: Moment.Moment, gain: boolean): number | Curve => {
  if (level === undefined) return gain ? 1 : 0
  if (typeof level === "number") return level
  const value = valueAt(level, gain ? gainRange : panRange, gain ? "decibels" : "linear")
  const from = seconds(origin)
  return (at) => value(at - from)
}

/**
 * What a placement's fades leave of it at each second of the film: in from `start` over its fade in,
 * out over its fade out to `out`, where that ends. Nothing when it has neither.
 */
const fadesOf = (
  fadeIn: ResolvedFade | undefined,
  fadeOut: ResolvedFade | undefined,
  start: Moment.Moment,
  out: number,
): Curve | undefined => {
  if (fadeIn === undefined && fadeOut === undefined) return undefined
  const coming = fadeIn === undefined ? () => 1 : fadeAt(fadeIn)
  const going = fadeOut === undefined ? () => 1 : fadeAt(fadeOut)
  const from = seconds(start)
  return (at) => coming(at - from) * going(out - at)
}

/** A nest's clip a sound or a line is heard through, as a stage of its way into the mix. */
const stageOf = (outer: Through, filmEnd: Moment.Moment): Stage => {
  const origin = outer.origin ?? outer.start
  const out = fadesBy(outer, filmEnd)
  return {
    fade: fadesOf(outer.fadeIn, outer.fadeOut, origin, out),
    origin: seconds(origin),
    filters: outer.filters,
    gain: levelOf(outer.gain, origin, true),
    pan: levelOf(outer.pan, origin, false),
  }
}

/**
 * Where a placement's fade out ends, in seconds of the film: where it's heard to, past a stop as far
 * as it rings, or where a nest has it; by the film's end at the latest, so one that plays to the end
 * is heard fading.
 */
const fadesBy = (
  placed: { readonly end: Moment.Moment; readonly ringsTo?: Moment.Moment; readonly fadesBy?: Moment.Moment },
  filmEnd: Moment.Moment,
) => seconds(Moment.min(placed.fadesBy ?? placed.ringsTo ?? placed.end, filmEnd))

/** A level's value at a second of the film. */
const at = (level: number | Curve, second: number) => (typeof level === "number" ? level : level(second))

/**
 * How loud a sound or a line placed in `timing` plays at a moment, in flicks, as the mix plays it:
 * its gain, times its role's fades in the cut, times those of the nests it plays in and their clips'
 * gains.
 */
export const gainOf = (
  timing: Pick<Timing, "fades">,
  placed: Pick<Placed, "start" | "gain"> & {
    readonly role?: Role
    readonly origin?: Moment.Moment
    readonly nestFades?: ReadonlyArray<ReadonlyArray<NestFade>>
    readonly through?: ReadonlyArray<Through>
  },
): ((flicks: number) => number) => {
  const role = withNests(
    envelope(timing.fades.filter((fade) => fade.role === (placed.role ?? "dialogue"))),
    placed.nestFades,
  )
  const own = levelOf(placed.gain, placed.origin ?? placed.start, true)
  const outer = (placed.through ?? []).map((through) => levelOf(through.gain, through.origin ?? through.start, true))
  return (flicks) => {
    const second = flicks / Moment.flicksPerSecond
    return outer.reduce<number>((gain, level) => gain * at(level, second), at(own, second) * role(flicks))
  }
}

/**
 * Where a clip starts: on the frame its first sample falls in, counted in samples, not flicks, since
 * a sample at a rate that doesn't divide a second's flicks, such as 22,000 Hz, starts between two of
 * them; and how many samples of silence it waits there.
 */
const startOf = (first: number, rate: number, fps: Moment.FrameRate) => {
  const startFrame = Rate.frameOfSample(first, rate, fps)
  return { startFrame, lead: Math.max(0, first - Rate.firstSample(startFrame, rate, fps)) }
}

/** The film's sounds and lines as clips for the mix, at `fps` frames a second: none when nothing plays. */
export const soundtrack = (
  { timing, sounds, takes }: Pick<Film.Layout, "timing" | "sounds" | "takes">,
  fps: Moment.FrameRate,
): ReadonlyArray<Clip> => {
  const passes = new Map<string, Pass>()
  const passFor = (sound: Sound.Sound) => {
    const known = passes.get(sound.name)
    if (known !== undefined) return known
    const pass = passOf(sound)
    passes.set(sound.name, pass)
    return pass
  }
  const fadesOfRole = (role: Role) => timing.fades.filter((fade) => fade.role === role)
  const clips: Array<Clip> = []
  for (const placed of timing.sounds) {
    const clip = place(placed, sounds, passFor, roleCurve(fadesOfRole(placed.role), placed.nestFades), timing.end, fps)
    if (clip !== undefined) clips.push(clip)
  }
  for (const line of timing.lines) {
    const clip = say(line, takes, roleCurve(fadesOfRole("dialogue"), line.nestFades), timing.end, fps)
    if (clip !== undefined) clips.push(clip)
  }
  return clips
}

/**
 * A placement's samples as the mix hears them, its own fades in them but not its gain nor its role's
 * fades, from the frame it starts on; and the loudest of them. Nothing when nothing of it is heard.
 */
const samplesOf = (placed: Placed, { rate: own, channels }: Pass, filmEnd: Moment.Moment, fps: Moment.FrameRate) => {
  const length = channels.reduce((longest, channel) => Math.max(longest, channel.length), 0)
  if (length === 0) return undefined
  // Played faster or slower, its samples go by as many times faster: they're written at that rate,
  // which the mix resamples, so its pitch follows, as a tape's does. A WAV's rate is a whole number
  // of samples a second, within one of the clip's: which of its samples each one is comes from
  // the clip's own rate, so each is where the picture is, however long it plays.
  const speed = own * (placed.rate ?? 1)
  const rate = placed.rate === undefined ? own : Math.max(1, Math.round(speed))
  const perSample = Moment.flicksPerSecond / rate
  // How far into its samples it starts, at their own rate.
  const into = Duration.toSeconds(placed.from) * own
  // Where it's heard to: its end, or past a stop as far as it rings; and where its fade out ends,
  // there unless a nest's clip cut it before.
  const out = seconds(placed.ringsTo ?? placed.end)
  const edges = fadesOf(placed.fadeIn, placed.fadeOut, placed.origin ?? placed.start, fadesBy(placed, filmEnd))
  // What's heard of it: from the film's start, or its own, to the film's end, or its own.
  const first = Math.max(0, Math.ceil(placed.start.flicks / perSample))
  const last = Math.min(Moment.toSample(filmEnd, rate), Math.ceil((out * Moment.flicksPerSecond) / perSample))
  if (last <= first) return undefined
  // The clip starts on the frame that sample falls in, and waits the rest in silence.
  const { startFrame, lead } = startOf(first, rate, fps)
  const heard = channels.map(() => new Float32Array(lead + last - first))
  let loudest = 0
  for (let index = first; index < last; index++) {
    const age = Math.round(((index * perSample - placed.start.flicks) / Moment.flicksPerSecond) * speed + into)
    const at = placed.loop ? ((age % length) + length) % length : age
    const gain = edges === undefined ? 1 : edges((index * perSample) / Moment.flicksPerSecond)
    for (const [channel, samples] of channels.entries()) {
      const value = (samples[at] ?? 0) * gain
      const target = heard[channel]
      if (target !== undefined) target[lead + index - first] = value
      loudest = Math.max(loudest, Math.abs(value))
    }
  }
  return { out: heard, rate, startFrame, lead, first, last, loudest }
}

/** Whether a placement is heard at no gain all along, its own or a nest clip's it plays through. */
export const unheard = (placed: Pick<Placed, "gain" | "through">) =>
  isSilent(placed.gain) || (placed.through ?? []).some((outer) => isSilent(outer.gain))

/**
 * A placement's own way into the mix, its gain times its role's fades, `role`, after its filters; and
 * the nests' clips it's heard through.
 */
const mixOf = (
  placed: Pick<Placed, "start" | "gain" | "pan" | "filters" | "origin" | "through">,
  role: Curve | undefined,
  filmEnd: Moment.Moment,
) => {
  const origin = placed.origin ?? placed.start
  const own = levelOf(placed.gain, origin, true)
  return {
    origin: seconds(origin),
    filters: placed.filters,
    gain: role === undefined ? own : (second: number) => at(own, second) * role(second),
    pan: levelOf(placed.pan, origin, false),
    ...(placed.through === undefined || placed.through.length === 0
      ? {}
      : { through: placed.through.map((outer) => stageOf(outer, filmEnd)) }),
  }
}

const place = (
  placed: Placed,
  sounds: ReadonlyMap<string, Sound.Sound>,
  passFor: (sound: Sound.Sound) => Pass,
  role: Curve | undefined,
  filmEnd: Moment.Moment,
  fps: Moment.FrameRate,
): Clip | undefined => {
  const sound = sounds.get(placed.sound)
  if (sound === undefined || unheard(placed)) return undefined
  const heard = samplesOf(placed, passFor(sound), filmEnd, fps)
  if (heard === undefined) return undefined
  return {
    channels: heard.out,
    sampleRate: heard.rate,
    name: placed.sound,
    startFrame: heard.startFrame,
    role: placed.role,
    ...mixOf(placed, role, filmEnd),
  }
}

/**
 * Where a line's take is heard in the mix: its samples from `first` to `last`, at its own rate, in a
 * clip that starts on `startFrame`, `lead` samples before the first.
 */
const heardOf = (
  line: Spoken,
  take: { readonly sampleRate: number; readonly channels: ReadonlyArray<Float32Array> },
  filmEnd: Moment.Moment,
  fps: Moment.FrameRate,
  ringing = false,
) => {
  // A line a nest plays slower or faster is written at that rate, which the mix resamples, as an
  // clip's sound is; one placed from partway through starts that far into its take.
  const own = take.sampleRate
  const speed = line.rate ?? 1
  const rate = line.rate === undefined ? own : Math.max(1, Math.round(own * speed))
  const perSample = Moment.flicksPerSecond / rate
  const into = line.from === undefined ? 0 : Duration.toSeconds(line.from) * own
  const left = Math.max(0, (take.channels[0]?.length ?? 0) - into)
  // Written at `rate`, each output sample is one of the take's: what's left of it is as many.
  const available = Math.floor((left * rate) / (own * speed))
  const first = Math.max(0, Math.ceil(line.start.flicks / perSample))
  // Where it's heard to: its end, or in the mix, stopped sooner, as far as its fade out rings.
  const out = seconds((ringing ? line.ringsTo : undefined) ?? line.end)
  const last = Math.min(
    Math.ceil(Math.min(out * Moment.flicksPerSecond, filmEnd.flicks) / perSample),
    first + available,
  )
  // Which of the take's samples the output's `index` is.
  const sampleAt =
    line.rate === undefined && line.from === undefined
      ? (index: number) => index - first
      : (index: number) =>
          Math.round(((index * perSample - line.start.flicks) / Moment.flicksPerSecond) * own * speed + into)
  return last <= first
    ? undefined
    : { rate, perSample, first, last, available, sampleAt, out, ...startOf(first, rate, fps) }
}

/**
 * Each line the mix plays, where it's heard: from the frame its clip starts on, for the frames its
 * take lasts there, cut where the line stops or the film ends, in the order they start.
 */
export const linesHeard = (
  { timing, takes }: Pick<Film.Layout, "timing" | "takes">,
  fps: Moment.FrameRate,
): ReadonlyArray<{
  readonly line: Spoken
  readonly startFrame: number
  readonly frames: number
  readonly cut: boolean
  /** When it's heard, in seconds of the film, exactly: two lines said back to back share a frame. */
  readonly from: number
  readonly to: number
}> => {
  const heard: Array<{
    readonly line: Spoken
    readonly startFrame: number
    readonly frames: number
    readonly cut: boolean
    readonly from: number
    readonly to: number
  }> = []
  for (const line of timing.lines) {
    const wav = unheard(line) ? undefined : takes.get(line.take)
    const take = wav === undefined ? undefined : read(wav)
    const at = take === undefined ? undefined : heardOf(line, take, timing.end, fps)
    if (at === undefined) continue
    // Stopped before its take ends, or by the film's end.
    const cut = at.last - at.first < at.available - 1
    heard.push({
      line,
      startFrame: at.startFrame,
      frames: Math.max(1, Rate.framesOfSamples(at.lead + at.last - at.first, at.rate, fps)),
      cut,
      from: at.first / at.rate,
      to: at.last / at.rate,
    })
  }
  return heard.sort((a, b) => a.startFrame - b.startFrame)
}

// Quieter than this at its loudest, before its gain, a recording says nothing there: -60 dBFS.
const silent = 0.001

/** The loudest sample of any channel from `start` to `end`. */
const loudestIn = (channels: ReadonlyArray<Float32Array>, start: number, end: number) => {
  let loudest = 0
  for (const channel of channels) {
    for (let index = Math.max(0, start); index < Math.min(channel.length, end); index++) {
      loudest = Math.max(loudest, Math.abs(channel[index] ?? 0))
    }
  }
  return loudest
}

/**
 * Each recording the mix plays as dialogue, a clip of footage or a sound with the dialogue role,
 * where it's heard: from the frame it starts on, for the frames it plays, in the order they start.
 * One that's silent where it plays, a pause or a tail, is left out: that's told from its own
 * samples, whatever its gain and whatever else the dialogue plays over it, within `frames` of the
 * film when it's given, the frames listened to.
 */
export const recordingsHeard = (
  { timing, sounds }: Pick<Film.Layout, "timing" | "sounds">,
  fps: Moment.FrameRate,
  frames?: { readonly start: number; readonly end: number },
): ReadonlyArray<{
  readonly name: string
  readonly startFrame: number
  readonly frames: number
  /** When it's heard, in seconds of the film, exactly. */
  readonly from: number
  readonly to: number
}> =>
  timing.sounds
    .flatMap((placed) => {
      const sound = sounds.get(placed.sound)
      if (sound === undefined || placed.role !== "dialogue" || unheard(placed)) return []
      const heard = samplesOf(placed, passOf(sound), timing.end, fps)
      if (heard === undefined) return []
      const { out, startFrame, lead, first, last, rate } = heard
      // The film's sample `index` is at `lead + index - first` in its clip.
      const loudest =
        frames === undefined
          ? heard.loudest
          : loudestIn(
              out,
              lead - first + Math.max(first, Rate.sampleAtOrAfter(frames.start, rate, fps)),
              lead - first + Math.min(last, Rate.sampleAtOrAfter(frames.end, rate, fps)),
            )
      if (loudest < silent) return []
      return [
        {
          name: placed.sound,
          startFrame,
          frames: Math.max(1, Rate.framesOfSamples(lead + last - first, rate, fps)),
          from: first / rate,
          to: last / rate,
        },
      ]
    })
    .sort((a, b) => a.startFrame - b.startFrame)

/**
 * The captions of a film's lines, as `corte captions` exports them and a film burns them in: each
 * line with a caption, from the frame its clip in the mix starts on, for the frames it's heard and
 * `linger` more, never into the next. No mix is made for them.
 */
export const captionsOf = (
  layout: Pick<Film.Layout, "timing" | "takes">,
  fps: Moment.FrameRate,
  totalFrames: number,
  linger: number,
): ReadonlyArray<Captions.Cue> => {
  const captioned = linesHeard(layout, fps).flatMap(({ line, startFrame, frames }) =>
    line.caption === undefined ? [] : [{ line, text: line.caption, startFrame, frames }],
  )
  return captioned
    .map(({ line, text, startFrame, frames }, index) => ({
      text,
      startFrame,
      endFrame: Math.min(totalFrames, captioned[index + 1]?.startFrame ?? totalFrames, startFrame + frames + linger),
      ...(line.speaker === undefined || line.speaker.length === 0 ? {} : { speaker: line.speaker }),
    }))
    .filter((cue) => cue.endFrame > cue.startFrame)
}

/**
 * A line as a clip: its take from the sample it starts on, at the take's own rate, cut where the line
 * stops or the film ends, its own fades in it and the dialogue's, `role`, after its filters.
 */
const say = (
  line: Spoken,
  takes: ReadonlyMap<string, Uint8Array>,
  role: Curve | undefined,
  filmEnd: Moment.Moment,
  fps: Moment.FrameRate,
): Clip | undefined => {
  const wav = takes.get(line.take)
  const take = wav === undefined ? undefined : read(wav)
  if (take === undefined || unheard(line)) return undefined
  const heard = heardOf(line, take, filmEnd, fps, true)
  if (heard === undefined) return undefined
  const { rate, perSample, first, last, lead, sampleAt } = heard
  const edges = fadesOf(line.fadeIn, line.fadeOut, line.origin ?? line.start, fadesBy(line, filmEnd))
  const channels = take.channels
  const samples = new Float32Array(lead + last - first)
  for (let index = first; index < last; index++) {
    // A take of several channels is heard as one, the mean of them.
    let sum = 0
    for (const channel of channels) sum += channel[sampleAt(index)] ?? 0
    const edge = edges === undefined ? 1 : edges((index * perSample) / Moment.flicksPerSecond)
    samples[lead + index - first] = (sum / channels.length) * edge
  }
  return {
    channels: [samples],
    sampleRate: rate,
    name: line.voice,
    startFrame: heard.startFrame,
    role: "dialogue",
    ...mixOf(line, role, filmEnd),
  }
}
