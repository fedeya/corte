import * as Duration from "effect/Duration"
import type * as Captions from "../captions.ts"
import type * as Film from "../film.ts"
import * as Moment from "../moment.ts"
import * as Rate from "./rate.ts"
import type { Bus, Clip, Curve, Mixing, NestClip, Stage, Strip, Strips } from "../render/soundtrack.ts"
import type * as Sound from "../sound.ts"
import { changesTo, curveOf, rampOf, scalesOf } from "./changes.ts"
import { fadeAt, gainRange, isSilent, panRange, type Resolved, type ResolvedFade, valueAt } from "./level.ts"
import { scaledFilter } from "./mix-filter.ts"
import {
  type Change,
  groupTarget,
  type Placed,
  type Role,
  type Spoken,
  type Strip as OwnStrip,
  type Target,
  targetKey,
  type Through,
  type Timing,
  voiceTarget,
} from "./timeline.ts"
import * as Synth from "./synth.ts"
import { read } from "./wav.ts"

// What a film's timeline plays, as the mix takes it: every placement of a sound rendered on its own,
// from the sample it starts on, its own fades in it, its gain after its filters; and the changes
// made to each role and to the master, which the mix makes to their sums. The mix sums the clips by
// role, ducking the music under the dialogue. Sample-exact: a sample is 14,700 flicks at 48 kHz, so a
// placement starts on its own sample, not on the frame before it.

/** A sound's samples, a channel each, at their rate: a synthesized one's are mono, at 48 kHz. */
interface Pass {
  readonly rate: number
  readonly channels: ReadonlyArray<Float32Array>
}

/** A sound's samples at their own rate: a synthesized one rendered. */
export const passOf = (sound: Sound.Sound): Pass => {
  const { source } = sound
  if (source._tag === "Samples") return { rate: source.sampleRate, channels: source.channels }
  const seconds = Math.max(1 / Synth.sampleRate, Duration.toSeconds(sound.length))
  return { rate: Synth.sampleRate, channels: [Synth.samples(seconds, source.render, source.seed)] }
}

/**
 * `target` as the mix makes it: its own place, a group's or a voice's, its filters as fast as its
 * timing plays, `rate`, and the changes made to it. None when it has none of its own and none was
 * made, or none changes anything.
 */
const stripOf = (changes: ReadonlyArray<Change>, target: Target, own?: OwnStrip, rate = 1): Strip | undefined => {
  const scales = scalesOf(own)
  const steady = (value: number, neutral: number) => (value === neutral ? undefined : () => value)
  const gain =
    curveOf(changesTo(changes, target, "Fade").map(rampOf), scales.Fade).curve ??
    (own === undefined ? undefined : steady(own.gain, 1))
  const pan =
    curveOf(changesTo(changes, target, "Pan").map(rampOf), scales.Pan).curve ??
    (own === undefined ? undefined : steady(own.pan, 0))
  const inserts = changesTo(changes, target, "Insert").flatMap((insert) =>
    insert.filters.length === 0 || !Moment.isGreaterThan(insert.end, insert.start)
      ? []
      : [{ filters: insert.filters, start: seconds(insert.start), end: seconds(insert.end) }],
  )
  const filters = (own?.filters ?? []).map((filter) => (rate === 1 ? filter : scaledFilter(filter, rate)))
  if (gain === undefined && pan === undefined && inserts.length === 0 && filters.length === 0) return undefined
  return {
    ...(filters.length === 0 ? {} : { filters }),
    inserts,
    ...(gain === undefined ? {} : { gain }),
    ...(pan === undefined ? {} : { pan }),
  }
}

/** A timing's groups and voices, each with its own place in the mix, by `targetKey`. */
const ownStrips = (timing: Pick<Timing, "strips">): ReadonlyMap<string, OwnStrip> =>
  new Map(
    (timing.strips ?? []).map((strip) => [
      targetKey(strip._tag === "Group" ? groupTarget(strip.name) : voiceTarget(strip.voice)),
      strip,
    ]),
  )

/**
 * The timing a placement was placed in, as the film's time has it: its changes, how fast it plays,
 * and the second of the film it starts at. The film's own, or the innermost nest's it's heard through.
 */
const timingOf = (timing: Pick<Timing, "changes">, through: ReadonlyArray<Through> | undefined) => {
  const nest = through?.[0]
  if (nest === undefined) return { changes: timing.changes, rate: 1, zero: 0 }
  const rate = nest.rate ?? 1
  const from = nest.from === undefined ? 0 : Duration.toSeconds(nest.from)
  return { changes: nest.changes ?? [], rate, zero: seconds(nest.start) - from / rate }
}

/**
 * What finds a placement's voice's strip and its group's, in the timing it was placed in: a voice's
 * only when it changes what it's given, a group's always, as what goes through it is summed there.
 */
const busesFor = (timing: Pick<Timing, "changes" | "strips">) => {
  const own = ownStrips(timing)
  const made = new Map<string, Bus | undefined>()
  return (placed: {
    readonly voice?: string | undefined
    readonly group?: string | undefined
    readonly through?: ReadonlyArray<Through> | undefined
  }): Pick<Clip, "voice" | "group"> => {
    const chain = (placed.through ?? []).map(({ placement }) => placement).join(" ")
    const bus = (target: Target, always: boolean) => {
      const name = targetKey(target)
      const key = `${chain}|${name}`
      if (made.has(key)) return made.get(key)
      const level = timingOf(timing, placed.through)
      const strip = stripOf(level.changes, target, own.get(name), level.rate)
      const found =
        strip === undefined && !always ? undefined : { name, strip: strip ?? { inserts: [] }, zero: level.zero }
      made.set(key, found)
      return found
    }
    const voice = placed.voice === undefined ? undefined : bus(voiceTarget(placed.voice), false)
    const group = placed.group === undefined ? undefined : bus(groupTarget(placed.group), true)
    return { ...(voice === undefined ? {} : { voice }), ...(group === undefined ? {} : { group }) }
  }
}

/** The changes made in a timing to each role and to the master, as the mix makes them. */
export const stripsOf = (timing: Pick<Timing, "changes">): Strips =>
  Object.fromEntries(
    (["dialogue", "music", "effects", "ambience", "master"] as const).flatMap((target) => {
      const strip = stripOf(timing.changes, target)
      return strip === undefined ? [] : [[target, strip]]
    }),
  )

/** A nest's changes a sound goes out through inside it, as the mix makes them: its role's, and its master's. */
const nestStrips = (changes: ReadonlyArray<Change> | undefined): Pick<Stage, "roleStrip" | "masterStrip"> => {
  if (changes === undefined || changes.length === 0) return {}
  const role = changes.flatMap(({ target }) => (typeof target === "string" && target !== "master" ? [target] : []))[0]
  const [own, master] = [role === undefined ? undefined : stripOf(changes, role), stripOf(changes, "master")]
  return { ...(own === undefined ? {} : { roleStrip: own }), ...(master === undefined ? {} : { masterStrip: master }) }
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
const stageOf = (outer: Through, filmEnd: Moment.Moment): NestClip => {
  const origin = outer.origin ?? outer.start
  const out = fadesBy(outer, filmEnd)
  return {
    placement: outer.placement,
    heard: { from: seconds(outer.start), to: seconds(outer.ringsTo ?? outer.end) },
    ...nestStrips(outer.changes),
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
 * its gain, times those of the nests' clips it plays through and the changes made in them to its
 * role and their master, times the changes made in the film to its role and to the master.
 */
export const gainOf = (
  timing: Pick<Timing, "changes" | "strips">,
  placed: Pick<Placed, "start" | "gain"> & {
    readonly role?: Role
    readonly voice?: string
    readonly group?: string
    readonly origin?: Moment.Moment
    readonly through?: ReadonlyArray<Through>
  },
): ((flicks: number) => number) => {
  const role = placed.role ?? "dialogue"
  const { voice, group } = busesFor(timing)(placed)
  const gains = [voice?.strip, group?.strip, stripOf(timing.changes, role), stripOf(timing.changes, "master")].flatMap(
    (strip) => (strip?.gain === undefined ? [] : [strip.gain]),
  )
  const own = levelOf(placed.gain, placed.origin ?? placed.start, true)
  const outer = (placed.through ?? []).flatMap((through) => [
    levelOf(through.gain, through.origin ?? through.start, true),
    ...Object.values(nestStrips(through.changes)).flatMap((strip) => (strip?.gain === undefined ? [] : [strip.gain])),
  ])
  return (flicks) => {
    const second = flicks / Moment.flicksPerSecond
    const changed = gains.reduce((gain, curve) => gain * curve(second), at(own, second))
    return outer.reduce<number>((gain, level) => gain * at(level, second), changed)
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

/**
 * The film's sounds and lines as clips for the mix, at `fps` frames a second, none when nothing
 * plays; and the changes made to each role and to the master, for the mix to make to their sums.
 */
export const soundtrack = (
  { timing, sounds, takes }: Pick<Film.Layout, "timing" | "sounds" | "takes">,
  fps: Moment.FrameRate,
): Mixing => {
  const passes = new Map<string, Pass>()
  const passFor = (sound: Sound.Sound) => {
    const known = passes.get(sound.name)
    if (known !== undefined) return known
    const pass = passOf(sound)
    passes.set(sound.name, pass)
    return pass
  }
  const clips: Array<Clip> = []
  const buses = busesFor(timing)
  const withBuses = (clip: Clip | undefined, placed: Placed | Spoken, sound?: number) => {
    if (clip === undefined) return
    const source = {
      ...(sound === undefined ? {} : { sound }),
      ...("voice" in placed ? { voice: placed.voice } : {}),
      ...(placed.nest === undefined ? {} : { nest: placed.nest.placement }),
    }
    clips.push({ ...clip, ...buses(placed), source })
  }
  for (const [index, placed] of timing.sounds.entries()) {
    withBuses(place(placed, sounds, passFor, timing.end, fps), placed, index)
  }
  for (const line of timing.lines) withBuses(say(line, takes, timing.end, fps), line)
  // What the nests' clips start past, mixed in their nests before them, before the film's start too.
  for (const placed of timing.fed?.sounds ?? []) {
    withBuses(place(placed, sounds, passFor, timing.end, fps, true), placed)
  }
  for (const line of timing.fed?.lines ?? []) withBuses(say(line, takes, timing.end, fps, true), line)
  return { clips, strips: stripsOf(timing) }
}

/**
 * A placement's samples as the mix hears them, its own fades in them but not its gain nor its role's
 * fades, from the frame it starts on; and the loudest of them. Nothing when nothing of it is heard.
 */
const samplesOf = (
  placed: Placed,
  { rate: own, channels }: Pass,
  filmEnd: Moment.Moment,
  fps: Moment.FrameRate,
  beforeStart = false,
) => {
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
  // What's heard of it: from the film's start, or its own, to the film's end, or its own. Fed to a
  // nest, from its own start, before the film's too.
  const startsOn = Math.ceil(placed.start.flicks / perSample)
  const first = beforeStart ? startsOn : Math.max(0, startsOn)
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

/** A placement's own way into the mix, its gain after its filters; and the nests' clips it's heard through. */
const mixOf = (
  placed: Pick<Placed, "start" | "gain" | "pan" | "filters" | "origin" | "through">,
  filmEnd: Moment.Moment,
) => {
  const origin = placed.origin ?? placed.start
  return {
    origin: seconds(origin),
    filters: placed.filters,
    gain: levelOf(placed.gain, origin, true),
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
  filmEnd: Moment.Moment,
  fps: Moment.FrameRate,
  fed = false,
): Clip | undefined => {
  const sound = sounds.get(placed.sound)
  if (sound === undefined || unheard(placed)) return undefined
  const heard = samplesOf(placed, passFor(sound), filmEnd, fps, fed)
  if (heard === undefined) return undefined
  return {
    channels: heard.out,
    sampleRate: heard.rate,
    name: placed.sound,
    startFrame: heard.startFrame,
    role: placed.role,
    ...mixOf(placed, filmEnd),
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
  beforeStart = false,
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
  const startsOn = Math.ceil(line.start.flicks / perSample)
  const first = beforeStart ? startsOn : Math.max(0, startsOn)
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
 * stops or the film ends, its own fades in it.
 */
const say = (
  line: Spoken,
  takes: ReadonlyMap<string, Uint8Array>,
  filmEnd: Moment.Moment,
  fps: Moment.FrameRate,
  fed = false,
): Clip | undefined => {
  const wav = takes.get(line.take)
  const take = wav === undefined ? undefined : read(wav)
  if (take === undefined || unheard(line)) return undefined
  const heard = heardOf(line, take, filmEnd, fps, true, fed)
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
    ...mixOf(line, filmEnd),
  }
}
