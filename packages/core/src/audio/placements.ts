import * as PlaybackId from "../film/playback-id.ts"
import { sampleRate as mixRate } from "@corte/audio/Signal"
import * as Duration from "effect/Duration"
import type * as Captions from "../captions.ts"
import type { Spec } from "../film/value.ts"
import * as Moment from "../moment.ts"
import * as Rate from "../time/rate.ts"
import type { Convolve } from "@corte/audio/Reverb"
import type { Channels } from "@corte/audio/Filters"
import { reachOf, resamplePart, resampledSpans, resamplesInParts } from "@corte/runtime/Resample"
import type { Bus, Clip, Curve, Mixing, Strip, Strips } from "./soundtrack.ts"
import * as Origins from "./origins.ts"
import * as Soundtrack from "./soundtrack.ts"
import type * as Sound from "../sound.ts"
import { changesTo, curveOf, rampOf, scalesOf } from "./changes.ts"
import { FrameIndex } from "../time/frame-index.ts"
import { framesBefore } from "../time/frames.ts"
import {
  cutEdgeGain,
  fadeAt,
  gainRange,
  isSilent,
  panRange,
  type Resolved,
  type ResolvedFade,
  valueAt,
} from "./level.ts"
import * as Nests from "../film/nest-placements.ts"
import {
  type Change,
  groupTarget,
  type Placed,
  type PlacedNest,
  type Problem,
  type Role,
  type Spoken,
  type Strip as OwnStrip,
  type Target,
  targetKey,
  type Layout,
  type Timing,
  voiceTarget,
} from "../film/timing.ts"
import * as Synth from "@corte/audio/Synth"
import { read } from "@corte/runtime/Wav"

// What a film's timeline plays, as the mix takes it: every placement of a sound rendered on its own,
// from the sample it starts on, its own fades in it, its gain after its filters; and the changes
// made to each role and to the master, which the mix makes to their sums. The mix sums the clips by
// role, through its changes. Sample-exact: a sample is 14,700 flicks at 48 kHz, so a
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
  const seconds = Math.max(1 / mixRate, Duration.toSeconds(sound.length))
  return { rate: mixRate, channels: [Synth.samples(seconds, source.render, source.seed)] }
}

/**
 * `target` as the mix makes it: its own place, a group's or a voice's, and the changes made to it.
 * None when it has none of its own and none was made, or none changes anything.
 */
const stripOf = (changes: ReadonlyArray<Change>, target: Target, own?: OwnStrip): Strip | undefined => {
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
  const filters = own?.filters ?? []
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
 * What finds a placement's voice's strip and its group's, in the cut it was placed in: a voice's
 * only when it changes what it's given, a group's always, as what goes through it is summed there.
 */
const busesFor = (timing: Pick<Timing, "changes" | "strips">) => {
  const own = ownStrips(timing)
  const keys = new Set(
    timing.changes.flatMap((change) =>
      change._tag === "Insert"
        ? change.filters.flatMap((filter) => (filter._tag === "Sidechain" ? [targetKey(filter.sidechain)] : []))
        : [],
    ),
  )
  const made = new Map<string, Bus | undefined>()
  return (placed: {
    readonly voice?: string | undefined
    readonly group?: string | undefined
    readonly groupStop?: Placed["groupStop"]
  }): Pick<Clip, "voice" | "group"> => {
    const bus = (target: Target, always: boolean) => {
      const name = targetKey(target)
      if (made.has(name)) return made.get(name)
      const strip = stripOf(timing.changes, target, own.get(name))
      const found =
        strip === undefined && !always && !keys.has(name) ? undefined : { name, strip: strip ?? { inserts: [] } }
      made.set(name, found)
      return found
    }
    const voice = placed.voice === undefined ? undefined : bus(voiceTarget(placed.voice), false)
    const routed = placed.group === undefined ? undefined : bus(groupTarget(placed.group), true)
    const group =
      routed === undefined || placed.groupStop === undefined
        ? routed
        : { ...routed, stop: Moment.toSample(placed.groupStop.at, mixRate) }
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
  const coming = fadeIn === undefined ? () => 1 : fadeAt(fadeIn, "in")
  const going = fadeOut === undefined ? () => 1 : fadeAt(fadeOut, "out")
  const from = seconds(start)
  const leave = fadeOut === undefined ? out : out - Duration.toSeconds(fadeOut.over)
  return (at) => coming(at - from) * going(at - leave)
}

/**
 * Where a placement's fade out ends, in seconds of the cut: where it's heard to, past a stop as far
 * as it rings; by the cut's end at the latest, so one that plays to the end is heard fading.
 */
const placementFades = (placed: Placed | Spoken, filmEnd: Moment.Moment) => {
  const edge = placed.groupStop === undefined ? sourceEnd(placed) : placed.groupStop.fadesBy
  return fadesOf(
    placed.fadeIn,
    edge === undefined ? undefined : placed.fadeOut,
    placed.start,
    seconds(Moment.min(edge ?? filmEnd, filmEnd)),
  )
}

/** Whether an authored fade out already reaches silence at the placement's heard end. */
const hasFadeOutAtEnd = (placed: Placed | Spoken) =>
  placed.fadeOut !== undefined &&
  (placed.groupStop === undefined ||
    (placed.groupStop.fadesBy !== undefined && !Moment.isGreaterThan(placed.groupStop.fadesBy, sourceEnd(placed))))

/** A level's value at a second of the film. */
const at = (level: number | Curve, second: number) => (typeof level === "number" ? level : level(second))

/**
 * How loud a sound, a line or a nest's clip placed in `timing` plays at a moment, in flicks, as the
 * mix plays it: its gain, times the changes made in the cut to its voice, its group, its role and the
 * master. A nest's clip goes out as each of the nest's roles: `role` is the one asked about.
 */
const gainOf = (
  timing: Pick<Timing, "changes" | "strips">,
  placed: Pick<Placed, "start" | "gain"> & { readonly role?: Role; readonly voice?: string; readonly group?: string },
): ((flicks: number) => number) => {
  const role = placed.role ?? "dialogue"
  const { voice, group } = busesFor(timing)(placed)
  const gains = [voice?.strip, group?.strip, stripOf(timing.changes, role), stripOf(timing.changes, "master")].flatMap(
    (strip) => (strip?.gain === undefined ? [] : [strip.gain]),
  )
  const own = levelOf(placed.gain, placed.start, true)
  return (flicks) => {
    const second = flicks / Moment.flicksPerSecond
    return gains.reduce((gain, curve) => gain * curve(second), at(own, second))
  }
}

// A stop can leave a fade playing. Only the source span extends here, before any filter tails.
const sourceEnd = (placed: Placed | Spoken) => placed.ringsTo ?? placed.end

// The mix and its readers share the placements, before any samples are made. Keep the original
// index for listening to a single sound even when an earlier placement was muted or cut away.
const inputsOf = (timing: Timing) => {
  const input = (placed: Placed | Spoken, index: number) => {
    const role = "role" in placed ? placed.role : "dialogue"
    const start = Moment.max(Moment.zero, placed.start)
    const end = Moment.min(timing.end, sourceEnd(placed))
    const playback: PlaybackId.Id =
      "sound" in placed ? PlaybackId.Sound.make({ index }) : PlaybackId.Line.make({ index })
    return { placed, playback, role, start, end, timing }
  }
  return [...timing.sounds.map(input), ...timing.lines.map(input)].filter(
    ({ placed, start, end }) => !unheard(placed) && Moment.isLessThan(start, end),
  )
}

/** The placements the mixer reads, in film time, through each cut's in point, rate and stop.
 * These are source spans, not a measurement of silence or of tails added by processing. */
export const inputs = ({ timing, nests }: Pick<Played, "timing" | "nests">) =>
  Nests.heardIn(timing, nests, inputsOf, (placed) => !unheard(placed))

/** Gain along a placement's path, evaluated in each cut's own time. */
export const gainThrough = ({
  placed,
  timing,
  role,
  through = [],
}: Nests.Found<{ readonly placed: Placed | Spoken; readonly timing: Timing; readonly role: Role }>) => {
  const own = gainOf(timing, placed)
  if (through.length === 0) return own
  const chain = through.map((step) => ({ placed: step.placed, gain: gainOf(step.cut, { ...step.placed, role }) }))
  return (flicks: number) => {
    let point = Moment.fromFlicksUnsafe(Math.round(flicks))
    let level = 1
    for (const step of chain) {
      level *= step.gain(point.flicks)
      point = Nests.toNest(step.placed, point)
    }
    return level * own(point.flicks)
  }
}

type Released = Extract<Problem, { _tag: "MuteReleased" }>

// An upper bound, not a claim that the samples are loud. Use the same tail lengths and
// processing order as the mixer, up to the fader being checked. A group's reverb can
// outlast its input, but it cannot make an earlier change to the voice audible.
const ringing = (until: Moment.Moment, filters: Soundtrack.Insert["filters"]) =>
  filters.length === 0 ? until : Moment.add(until, Duration.seconds(Soundtrack.ringOf(filters) / mixRate))

const throughStrip = (start: Moment.Moment, end: Moment.Moment, strip: Strip | undefined) => {
  if (strip === undefined) return end
  let out = ringing(end, strip.filters ?? [])
  for (const insert of strip.inserts) {
    if (insert.start < seconds(out) && insert.end > seconds(start)) {
      const last = Moment.min(out, Moment.makeUnsafe(Duration.seconds(insert.end)))
      out = Moment.max(out, ringing(last, insert.filters))
    }
  }
  return out
}

const routedSources = (cut: Timing) => {
  const buses = busesFor(cut)
  const strips = stripsOf(cut)
  return inputsOf(cut).map(({ placed, role, playback: source }) => {
    const { voice, group } = buses(placed)
    const { start, groupStop } = placed
    const cutAtStop = (end: Moment.Moment) => (groupStop === undefined ? end : Moment.min(end, groupStop.at))
    const own = ringing(sourceEnd(placed), placed.filters)
    const voiceEnd = cutAtStop(throughStrip(start, own, voice?.strip))
    const groupEnd = cutAtStop(throughStrip(start, voiceEnd, group?.strip))
    const roleEnd = throughStrip(start, groupEnd, strips[role])
    const end = throughStrip(start, roleEnd, strips.master)
    const on = (target: Target) => {
      if (typeof target === "string") return target === "master" ? end : target === role ? roleEnd : undefined
      if (target._tag === "Group") return placed.group === target.name ? groupEnd : undefined
      return "voice" in placed && placed.voice === target.voice ? voiceEnd : undefined
    }
    return { start, end, placed, role, source, timing: cut, on }
  })
}

/** A change nothing reaches, or a mute that abruptly hands back to a source still playing. */
export const mixProblems = (timing: Timing, nests: Nests.NestTimings): Array<Problem> => {
  const changes = timing.changes.filter((change) => Moment.isGreaterThan(change.end, change.start))
  if (changes.length === 0) return []
  const own = routedSources(timing)
  const problems: Array<Problem> = []
  for (const change of changes) {
    const { target, start } = change
    if (typeof target === "string") continue
    const until = change._tag === "Insert" ? change.end : Moment.add(change.end, change.release.over)
    if (
      !own.some((source) => {
        const end = source.on(target)
        return end !== undefined && Moment.isLessThan(source.start, until) && Moment.isGreaterThan(end, start)
      })
    ) {
      problems.push({
        _tag: "ChangeChangesNothing",
        target,
        at: start,
        change: change._tag,
        because: "nothingGoesThrough",
      })
    }
  }
  const releases = changes.filter(
    (change) =>
      change._tag === "Fade" &&
      change.to === 0 &&
      Duration.isZero(change.release.over) &&
      Moment.isLessThan(Moment.add(change.start, change.over), change.end) &&
      Moment.isLessThan(change.end, timing.end),
  )
  if (releases.length === 0) return problems
  const sources = Nests.heardIn(
    timing,
    nests,
    (cut) => (cut === timing ? own : routedSources(cut)),
    (placed) => !unheard(placed),
  )
  const strips = ownStrips(timing)
  const warnings = new Map<string, Released>()
  for (const { target, start, end: at } of releases) {
    const key = targetKey(target)
    const gain = stripOf(timing.changes, target, strips.get(key))?.gain
    if (gain === undefined || gain(seconds(at) - 1 / Moment.flicksPerSecond) !== 0 || gain(seconds(at)) === 0) continue
    for (const found of sources) {
      const { role, through = [] } = found
      const outer = through[0]
      const end =
        outer === undefined ? found.on(target) : target === "master" || target === role ? found.end : undefined
      if (end === undefined || !Moment.isLessThan(found.start, at) || !Moment.isGreaterThan(end, at)) continue
      if (gainThrough(found)(at.flicks) === 0) continue
      const source: Released["source"] = outer?.playback ?? found.source
      // One warning per placement, even when several of a nest's sources return together.
      const id = `${key}:${at.flicks}:${source._tag}:${source.index}`
      const until = Moment.min(end, timing.end)
      const prior = warnings.get(id)
      if (prior === undefined || Moment.isLessThan(prior.until, until)) {
        warnings.set(id, { _tag: "MuteReleased", target, start, at, source, until })
      }
    }
  }
  return [...problems, ...warnings.values()]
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

/** What a cut's mix reads: its timing, the sounds and takes it names, and the film's nests, each a cut of its own. */
export type Played = Pick<Layout, "timing" | "sounds" | "takes" | "nests">

/**
 * A cut's sounds, lines and nests as clips for the mix, at `fps` frames a second, none when nothing
 * plays; and the changes made to each role and to the master, for the mix to make to their sums. A
 * nest it places is mixed once, alone, in its own time, a stem for each role, and each placement of
 * it plays those stems as a clip of footage plays a video's sound: from its in point, at its rate,
 * through its fades, filters, gain and pan, each stem out as its role. Only what its placements play
 * of it is mixed, and what rings into that, so a long nest played briefly costs what it plays.
 */
export const soundtrack = (played: Played, fps: Moment.FrameRate, convolve?: Convolve): Mixing =>
  soundtrackAt(played, fps, convolve, Nests.hasCycle(played.timing, played.nests) ? [played.timing] : undefined)

// Playback metering keeps the routes into each stem only for this call. Cached audio
// stays independent of the source buffers and detector envelopes used to make it.
interface Observations {
  readonly stems: Soundtrack.Traces
  readonly readings: Map<Placed, Reading>
}

export const listeningMix = (played: Played, fps: Moment.FrameRate, start: number, end: number) => {
  const traces: Observations = { stems: new Map(), readings: new Map() }
  const mix = soundtrackAt(played, fps, undefined, [played.timing], undefined, traces)
  const recordings = withNests(
    played,
    fps,
    ({ timing }, window) => ownRecordings(timing, traces.readings, fps, window),
    { from: Moment.fromFrameUnsafe(start, fps).flicks, to: Moment.fromFrameUnsafe(end, fps).flicks },
  )
  return { ...mix, recordings }
}

/** What of a nest's mix is asked for: `spans` of its samples, of the `total` it runs to. */
interface Asked {
  readonly spans: ReadonlyArray<Soundtrack.Span>
  readonly total: number
}

/** A clip before its samples are made: how they're read, and what it is in the mix. */
interface Planned {
  readonly reading: Reading
  readonly separate?: Soundtrack.Separate<ReadonlyArray<Soundtrack.Piece>> | undefined
  readonly clip: Omit<Clip, "channels" | "sampleRate" | "startFrame">
}

/**
 * A cut's clips and strips, as `soundtrack` gives them; for a nest, only those `asked` needs, each
 * made only where it's needed, unless it's needed whole: a part of one at the mix's rate, from the
 * sample it starts on. Each nest it places is asked for what its placements play here. `around`
 * tracks the path when a layout contains a cycle, so those mixes are never cached across paths.
 */
const soundtrackAt = (
  { timing, sounds, takes, nests }: Played,
  fps: Moment.FrameRate,
  convolve: Convolve | undefined,
  around: ReadonlyArray<Timing> | undefined,
  asked?: Asked,
  traces?: Observations,
): Mixing => {
  const passes = new Map<string, Source>()
  const passFor = (sound: Sound.Sound) => {
    const known = passes.get(sound.name)
    if (known !== undefined) return known
    const pass = whole(passOf(sound))
    passes.set(sound.name, pass)
    return pass
  }
  const samplesAt = (frame: number) => Rate.firstSample(frame, mixRate, fps)
  // Alignment silence carries no input, but interpolation can reach across it.
  // Keep the resampler's output inside this clip before placing it in film time.
  const outputOf = (reading: Reading, start: number, end: number) => {
    const at = samplesAt(reading.startFrame)
    return resampledSpans(reading.rate, mixRate, reading.length, { start, end }).map((span) => ({
      start: at + span.start,
      end: at + span.end,
    }))
  }
  const strips = stripsOf(timing)
  const buses = busesFor(timing)
  const planned: Array<Planned> = []
  for (const { playback, placed, role } of inputsOf(timing)) {
    const sound = "sound" in placed ? sounds.get(placed.sound) : undefined
    const reading =
      "voice" in placed
        ? lineReading(placed, takes, timing.end, fps)
        : sound === undefined
          ? undefined
          : readingOf(placed, passFor(sound), timing.end, fps)
    if (reading === undefined) continue
    if ("sound" in placed) traces?.readings.set(placed, reading)
    const name = "sound" in placed ? placed.sound : placed.voice
    const source = { ...playback, name, startFrame: reading.startFrame }
    const clip: Planned["clip"] = {
      name,
      role,
      ...mixOf(placed),
      ...buses(placed),
      source,
      signal: outputOf(reading, reading.lead, reading.length).flatMap(({ start, end }) =>
        Origins.placed(source, start, end),
      ),
    }
    planned.push({ reading, clip })
  }
  // Each placement of a nest, read from a stem the length of the nest's mix, before it's made.
  const placements = timing.nests.flatMap((placed, index) => {
    const nest = nests.get(placed.nest)
    if (nest === undefined || around?.includes(nest.timing) || unheard(placed)) return []
    const { nest: name, ...clip } = placed
    const asSound = (role: Role): Placed => ({ ...clip, sound: name, role, loop: false })
    const { video, total } = nestVideo(nest.timing, fps)
    const stem = (pieces: ReadonlyArray<Soundtrack.Piece>) => ({ rate: mixRate, length: total, pieces })
    const reading = readingOf(asSound("dialogue"), stem([]), timing.end, fps)
    if (reading === undefined) return []
    // Every piece of every stem belongs to this one playback of the nest.
    const source: Clip["source"] = { ...PlaybackId.Nest.make({ index }), name, startFrame: reading.startFrame }
    return [{ source, name, nest, video, asSound, stem, reading, filters: placed.filters }]
  })
  const shapeOf = ({ reading }: { readonly reading: Reading }) => ({
    at: samplesAt(reading.startFrame),
    length: sizeOf(reading),
  })
  // What of each is needed: everything, for the film; for a nest, what `asked` reaches.
  const needs =
    asked === undefined
      ? undefined
      : Soundtrack.reach({
          shapes: [
            ...planned.map((item) => ({ ...shapeOf(item), ...item.clip })),
            // A nest's clip goes out as each of the nest's roles, which aren't known before it's mixed.
            ...placements.map((placement) => ({ ...shapeOf(placement), filters: placement.filters })),
          ],
          strips,
          spans: asked.spans,
          total: asked.total,
        })
  const neededOf = (at: number) => needs?.[at]
  // Each nest asked for what its placements read of it, all of them together, and mixed once.
  const readOf = new Map<string, Array<Soundtrack.Span>>()
  for (const [at, { name, reading }] of placements.entries()) {
    const spans = neededOf(planned.length + at)
    const ranges =
      spans === undefined
        ? [{ start: 0, end: reading.length }]
        : spans.flatMap((span) => inputOf(reading, span, samplesAt))
    const read = readOf.get(name) ?? []
    readOf.set(name, read)
    for (const { start, end } of ranges) {
      const ages = reading.ages(start, end)
      if (ages !== undefined) read.push(ages)
    }
  }
  const mixed = new Map<string, ReadonlyArray<readonly [Role, ReadonlyArray<Soundtrack.Piece>]>>()
  const nested = placements.flatMap(({ source, name, nest, video, asSound, stem }, at) => {
    const stems =
      mixed.get(name) ??
      stemsOf({ timing: nest.timing, sounds, takes, nests }, video, around, readOf.get(name) ?? [], convolve, traces)
    mixed.set(name, stems)
    return stems.flatMap(([role, pieces]): ReadonlyArray<readonly [Planned, number]> => {
      // Each stem as a recording of the nest, out as its role.
      const reading = readingOf(asSound(role), stem(pieces), timing.end, fps)
      if (reading === undefined) return []
      const signal = Origins.nested(
        source,
        pieces.flatMap((piece) => piece.signal ?? []),
        ({ start, end }) => outputOf(reading, reading.offsetOf(start), reading.offsetOf(end)),
      )
      return [
        [
          {
            reading,
            separate: traces?.stems.get(pieces),
            clip: { name, role, ...mixOf(asSound(role)), source, signal },
          },
          planned.length + at,
        ],
      ]
    })
  })
  const clips: Array<Clip> = []
  for (const [item, at] of [...planned.map((item, at) => [item, at] as const), ...nested]) {
    const spans = neededOf(at)
    const shape = shapeOf(item)
    const made =
      spans === undefined ||
      (spans.length === 1 && spans[0]?.start === shape.at && spans[0]?.end === shape.at + shape.length)
        ? undefined
        : partsOf(item, spans, samplesAt, fps)
    const parts = made ?? [wholeOf(item)]
    const { separate, reading } = item
    if (separate === undefined) {
      clips.push(...parts)
      continue
    }
    for (const [index, clip] of parts.entries()) {
      clips.push({
        ...clip,
        separate: (path, span) => {
          const [input] = inputOf(reading, span, samplesAt)
          const ages = input === undefined ? undefined : reading.ages(input.start, input.end)
          if (ages === undefined) return { own: { ...clip, channels: [] }, rest: clip }
          const split = separate(path, ages)
          if ("stage" in split) return split
          const read = (pieces: ReadonlyArray<Soundtrack.Piece>): Soundtrack.Sampled => {
            const part = {
              ...item,
              reading: { ...reading, fill: (from: number, to: number) => reading.fill(from, to, pieces) },
            }
            // Without filters of its own, a clip apart is needed only over the span measured: one
            // made whole would read the whole nest again for each playback measured in it.
            const only = item.clip.filters.length === 0 ? partsOf(part, [span], samplesAt, fps) : undefined
            if (only !== undefined) return only[0] ?? { ...clip, channels: [] }
            if (made === undefined || spans === undefined) return wholeOf(part)
            return partsOf(part, spans, samplesAt, fps)?.[index] ?? { ...clip, channels: [] }
          }
          return { own: read(split.own), rest: read(split.rest) }
        },
      })
    }
  }
  return { clips, strips }
}

/** A nest's mix as a film of its own: two pixels, as long as the nest, at `fps`; and how many samples it runs to. */
const nestVideo = (timing: Timing, fps: Moment.FrameRate) => {
  const video = { width: 2, height: 2, fps, durationInFrames: Math.max(1, framesBefore(timing.end, fps)) }
  return { video, total: Soundtrack.extent(video).totalSamples }
}

/** How many samples of the mix's rate a clip lasts, resampled to it as the mix resamples it. */
const sizeOf = (reading: Reading) =>
  reading.rate === mixRate ? reading.length : Math.round((reading.length * mixRate) / reading.rate)

/** A clip made whole, at its own rate, from the frame it starts on: as the film's own are. */
const wholeOf = ({ reading, clip }: Planned): Clip => ({
  ...clip,
  channels: reading.fill(0, reading.length),
  sampleRate: reading.rate,
  startFrame: reading.startFrame,
})

/**
 * What of a clip, at its own rate, makes `span` of the mix: the samples that resample to it, and
 * the resampler's reach around them. None when it plays none of it.
 */
const inputOf = (reading: Reading, span: Soundtrack.Span, samplesAt: (frame: number) => number) => {
  const at = samplesAt(reading.startFrame)
  const [start, end] = [Math.max(0, span.start - at), Math.min(sizeOf(reading), span.end - at)]
  if (end <= start) return []
  if (reading.rate === mixRate) return [{ start, end, output: { start, end } }]
  const reach = reachOf(reading.rate, mixRate) + 2
  const ratio = reading.rate / mixRate
  return [
    {
      start: Math.max(0, Math.floor(start * ratio) - reach),
      end: Math.min(reading.length, Math.ceil(end * ratio) + reach),
      output: { start, end },
    },
  ]
}

/**
 * A clip made only where `spans` of the mix need it, a clip at the mix's rate for each, from the
 * sample it starts on, the same samples the whole clip gives the mix there: none when none of it is
 * needed. None of them when it's heard at a rate whose parts aren't resampled exactly, and it's
 * needed at all: it's made whole instead.
 */
const partsOf = (
  { reading, clip }: Planned,
  spans: ReadonlyArray<Soundtrack.Span>,
  samplesAt: (frame: number) => number,
  fps: Moment.FrameRate,
): ReadonlyArray<Clip> | undefined => {
  if (spans.length === 0) return []
  if (!resamplesInParts(reading.rate, mixRate)) return undefined
  const at = samplesAt(reading.startFrame)
  return spans.flatMap((span) =>
    inputOf(reading, span, samplesAt).flatMap(({ start, end, output }) => {
      const channels =
        reading.rate === mixRate
          ? reading.fill(start, end)
          : resamplePart(reading.fill(start, end), reading.rate, mixRate, {
              at: start,
              start: output.start,
              count: output.end - output.start,
            })
      if (channels === undefined) return []
      // From the frame its first sample falls in, the rest of the frame in silence.
      const first = at + output.start
      const startFrame = Rate.frameOfSample(first, mixRate, fps)
      const lead = first - samplesAt(startFrame)
      const led = channels.map((samples) => {
        const out = new Float32Array(lead + samples.length)
        out.set(samples, lead)
        return out
      })
      const signal = clip.signal && Origins.between(clip.signal, first, at + output.end)
      return [{ ...clip, channels: led, sampleRate: mixRate, startFrame, signal }]
    }),
  )
}

// Each nest's stems, by its timing, at the frame rate they were mixed at, with the sounds and takes
// they read, and the spans of it they hold: a nest placed many times is mixed once, for all of them.
const mixedNests = new WeakMap<
  Timing,
  Pick<Played, "sounds" | "takes" | "nests"> & {
    readonly fps: Moment.FrameRate
    readonly spans: ReadonlyArray<Soundtrack.Span>
    readonly stems: ReadonlyArray<readonly [Role, ReadonlyArray<Soundtrack.Piece>]>
  }
>()

/**
 * A nest's own mix, alone, in its own time, a stem for each role it gives out: its sounds, lines and
 * nests through its voices, groups and roles and its master's changes, as its own film would mix
 * them, before what the cut that places it does to every role. Only `read` of
 * it is made, the samples its placements play, and what rings into them.
 */
const stemsOf = (
  played: Played,
  video: Spec,
  around: ReadonlyArray<Timing> | undefined,
  read: ReadonlyArray<Soundtrack.Span>,
  convolve: Convolve | undefined,
  traces?: Observations,
): ReadonlyArray<readonly [Role, ReadonlyArray<Soundtrack.Piece>]> => {
  const { totalSamples } = Soundtrack.extent(video)
  const spans = Soundtrack.within(Soundtrack.joined(read), 0, totalSamples)
  // Nothing of it played: nothing of it, its takes and its nests, is read.
  if (spans.length === 0) return []
  const known = around === undefined ? mixedNests.get(played.timing) : undefined
  const same =
    known !== undefined &&
    known.fps === video.fps &&
    known.sounds === played.sounds &&
    known.takes === played.takes &&
    known.nests === played.nests
  if (
    same &&
    spans.every((span) =>
      Soundtrack.within(known.spans, span.start, span.end).some(
        (held) => held.start === span.start && held.end === span.end,
      ),
    )
  ) {
    return known.stems
  }
  const asked = { spans: same ? Soundtrack.joined([...known.spans, ...spans]) : spans, total: totalSamples }
  const path = around === undefined ? undefined : [...around, played.timing]
  const { clips, strips } = soundtrackAt(played, video.fps, convolve, path, asked, traces)
  const stems =
    clips.length === 0
      ? []
      : Soundtrack.stems({ clips, video, strips, spans: asked.spans, convolve, traces: traces?.stems })
  if (around === undefined) mixedNests.set(played.timing, { ...played, fps: video.fps, spans: asked.spans, stems })
  return stems
}

/** What a clip is read from: a sound's samples at their rate, in pieces, each from a sample of it. */
interface Source {
  readonly rate: number
  readonly length: number
  readonly pieces: ReadonlyArray<Soundtrack.Piece>
}

const whole = ({ rate, channels }: Pass): Source => ({
  rate,
  length: channels.reduce((longest, channel) => Math.max(longest, channel.length), 0),
  pieces: [{ at: 0, channels }],
})

/**
 * A clip before it's made: at its own rate, from the frame it starts on, `length` samples long, `lead`
 * of them silence before the cut's sample `first`, and its samples from one to another; for a
 * placement, the samples of its source they read.
 */
interface Reading {
  readonly rate: number
  readonly startFrame: number
  readonly lead: number
  readonly first: number
  readonly last: number
  readonly length: number
  readonly fill: (from: number, to: number, source?: ReadonlyArray<Soundtrack.Piece>) => Channels
  readonly ages: (from: number, to: number) => Soundtrack.Span | undefined
}

/**
 * How a placement's samples are read as the mix hears them, its own fades in them but not its gain
 * nor its role's fades, from the frame it starts on. Nothing when nothing of it is heard.
 */
const readingOf = (
  placed: Placed,
  { rate: own, length, pieces }: Source,
  filmEnd: Moment.Moment,
  fps: Moment.FrameRate,
): (Reading & { readonly offsetOf: (age: number) => number }) | undefined => {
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
  // Where it's heard to: its end, or past a stop as far as it rings.
  const out = seconds(sourceEnd(placed))
  const edges = placementFades(placed, filmEnd)
  // What's heard of it: from the film's start, or its own, to the film's end, or its own.
  const first = Math.max(0, Math.ceil(placed.start.flicks / perSample))
  const last = Math.min(Moment.toSample(filmEnd, rate), Math.ceil((out * Moment.flicksPerSecond) / perSample))
  if (last <= first) return undefined
  const nextAge = Math.round(((last * perSample - placed.start.flicks) / Moment.flicksPerSecond) * speed + into)
  const cutIn =
    Moment.isLessThan(placed.start, Moment.zero) ||
    (Duration.isGreaterThan(placed.from, Duration.zero) && placed.fadeIn === undefined)
  const cutOut = !hasFadeOutAtEnd(placed) && (placed.loop || nextAge < length)
  const declick = cutEdgeGain(rate, last - first, cutIn, cutOut)
  // The clip starts on the frame that sample falls in, and waits the rest in silence.
  const { startFrame, lead } = startOf(first, rate, fps)
  // A loop goes back to where it started in its source at its out point, or round the whole of it.
  // Its out point is the one asked for, a picture's, even past the end of its sound: what's missing
  // is silence, so a video whose sound is shorter than its picture goes round with its picture.
  const loopFrom = placed.to === undefined ? 0 : Math.round(into)
  const loopTo = placed.to === undefined ? length : Math.round(Duration.toSeconds(placed.to) * own)
  const span = Math.max(1, loopTo - loopFrom)
  const wrap = (age: number) => (placed.loop ? loopFrom + ((((age - loopFrom) % span) + span) % span) : age)
  const ageOf = (index: number) =>
    wrap(Math.round(((index * perSample - placed.start.flicks) / Moment.flicksPerSecond) * speed + into))
  // The cut's samples a clip's from `from` to `to` are, those of them heard.
  const heard = (from: number, to: number) =>
    [Math.max(first, first - lead + from), Math.min(last, first - lead + to)] as const
  const count = pieces[0]?.channels.length ?? 0
  const fill = (from: number, to: number, source = pieces): Channels => {
    const out = Array.from({ length: count }, () => new Float32Array(Math.max(0, to - from)))
    const [start, end] = heard(from, to)
    // Where the cut's sample `index` lands in what's made.
    const shift = lead - first - from
    // The piece the last sample was read from, while the next is in it too.
    let offset = 0
    let until = 0
    let channels: Channels = []
    for (let index = start; index < end; index++) {
      const age = Math.round(((index * perSample - placed.start.flicks) / Moment.flicksPerSecond) * speed + into)
      const at = wrap(age)
      if (at < offset || at >= until) {
        const piece = source[pieceAt(source, at)]
        offset = piece?.at ?? 0
        channels = piece?.channels ?? []
        until = offset + (channels[0]?.length ?? 0)
      }
      const fade = edges === undefined ? 1 : edges((index * perSample) / Moment.flicksPerSecond)
      const gain = declick === undefined ? fade : fade * declick(index - first)
      for (let channel = 0; channel < count; channel++) {
        const target = out[channel]
        if (target !== undefined) target[shift + index] = (channels[channel]?.[at - offset] ?? 0) * gain
      }
    }
    return out
  }
  const ages = (from: number, to: number) => {
    const [start, end] = heard(from, to)
    return end <= start ? undefined : { start: ageOf(start), end: ageOf(end - 1) + 1 }
  }
  // Only nests need the inverse. Their source advances monotonically, including
  // at a fractional speed where adjacent samples can repeat or skip an age.
  const offsetOf = (age: number) => {
    let low = first
    let high = last
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (ageOf(middle) < age) low = middle + 1
      else high = middle
    }
    return lead + low - first
  }
  return { rate, startFrame, lead, first, last, length: lead + last - first, fill, ages, offsetOf }
}

/** Which of `pieces`, in order, holds sample `at`: the last before it when none does, the first when none is. */
const pieceAt = (pieces: ReadonlyArray<Soundtrack.Piece>, at: number): number => {
  let [low, high] = [0, pieces.length - 1]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((pieces[middle]?.at ?? 0) <= at) low = middle
    else high = middle - 1
  }
  return low
}

/** Whether a placement is heard at no gain all along. */
export const unheard = (placed: Pick<Placed, "gain">) => isSilent(placed.gain)

/** A placement's own way into the mix, its gain after its filters, its levels from its start. */
const mixOf = (placed: Pick<Placed, "start" | "gain" | "pan" | "filters">) => ({
  origin: seconds(placed.start),
  filters: placed.filters,
  gain: levelOf(placed.gain, placed.start, true),
  pan: levelOf(placed.pan, placed.start, false),
})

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
  const rate = take.sampleRate
  const perSample = Moment.flicksPerSecond / rate
  const available = take.channels[0]?.length ?? 0
  const first = Math.max(0, Math.ceil(line.start.flicks / perSample))
  // Where it's heard to: its end, or in the mix, stopped sooner, as far as its fade out rings.
  const out = seconds(ringing ? sourceEnd(line) : line.end)
  const last = Math.min(
    Math.ceil(Math.min(out * Moment.flicksPerSecond, filmEnd.flicks) / perSample),
    first + available,
  )
  // Which of the take's samples the output's `index` is.
  const sampleAt = (index: number) => index - first
  return last <= first
    ? undefined
    : { rate, perSample, first, last, available, sampleAt, out, ...startOf(first, rate, fps) }
}

/** Something a cut hears, from the frame it starts on, for so many frames, and exactly when, in seconds of the cut. */
interface Heard<Leaf extends PlaybackId.Id = PlaybackId.Id> {
  readonly playback: PlaybackId.Path<Leaf>
  readonly startFrame: number
  readonly frames: number
  readonly from: number
  readonly to: number
  /** Cut short: stopped, or played only in part. */
  readonly cut: boolean
}

// What of something heard in a nest a placement of it plays, in seconds of the cut that places it.
const heardThrough = (placed: PlacedNest, heard: Heard, cutEnd: Moment.Moment) => {
  const moment = (second: number) => Moment.fromFlicksUnsafe(Math.round(second * Moment.flicksPerSecond))
  const at = Nests.playedThrough(placed, moment(heard.from), moment(heard.to), cutEnd)
  return at === undefined ? undefined : { from: seconds(at.start), to: seconds(at.end), cut: heard.cut || at.cut }
}

/** A span of a cut's own time, in flicks, unbounded either way when infinite. */
interface Window {
  readonly from: number
  readonly to: number
}

const always: Window = { from: Number.NEGATIVE_INFINITY, to: Number.POSITIVE_INFINITY }

/**
 * What a cut hears, `own`, of itself and of each nest it places, at any depth, where each placement
 * plays it, in the order they start: none through a placement heard at no gain. `own` is given the
 * span of the cut's own time that's heard, `window` at the top, and in a nest what its placement
 * plays of the span around it.
 */
const withNests = <H extends Heard>(
  played: Played,
  fps: Moment.FrameRate,
  own: (cut: Played, window: Window) => ReadonlyArray<H>,
  window: Window = always,
  around: ReadonlyArray<Timing> = [played.timing],
): ReadonlyArray<H> => {
  const cutEnd = played.timing.end
  const nested = played.timing.nests.flatMap((placed, index) => {
    const nest = played.nests.get(placed.nest)
    if (nest === undefined || around.includes(nest.timing) || unheard(placed)) return []
    const within = Nests.heardWindow(placed, window.from, window.to, cutEnd)
    if (within === undefined) return []
    return withNests({ ...played, timing: nest.timing }, fps, own, within, [...around, nest.timing]).flatMap(
      (heard): ReadonlyArray<H> => {
        const at = heardThrough(placed, heard, cutEnd)
        if (at === undefined) return []
        const startFrame = Math.floor(at.from * fps + 1e-6)
        return [
          {
            ...heard,
            ...at,
            playback: { ...heard.playback, through: [PlaybackId.Nest.make({ index }), ...heard.playback.through] },
            startFrame,
            frames: Math.max(1, Math.ceil(at.to * fps - 1e-6) - startFrame),
          },
        ]
      },
    )
  })
  return [...own(played, window), ...nested].sort((a, b) => a.startFrame - b.startFrame)
}

/**
 * Each line the mix plays, its own and its nests', where it's heard: from the frame its clip starts
 * on, for the frames its take lasts there, cut where the line stops, where a nest's placement stops
 * playing it, or where the cut ends, in the order they start.
 */
export const linesHeard = (
  played: Pick<Layout, "timing" | "takes" | "nests">,
  fps: Moment.FrameRate,
): ReadonlyArray<Heard<typeof PlaybackId.Line.Type> & { readonly line: Spoken }> =>
  withNests({ ...played, sounds: new Map() }, fps, ({ timing, takes }) => ownLines(timing, takes, fps))

const ownLines = (timing: Timing, takes: ReadonlyMap<string, Uint8Array>, fps: Moment.FrameRate) => {
  const heard: Array<Heard<typeof PlaybackId.Line.Type> & { readonly line: Spoken }> = []
  for (const [index, line] of timing.lines.entries()) {
    const wav = unheard(line) ? undefined : takes.get(line.take)
    const take = wav === undefined ? undefined : read(wav)
    const at = take === undefined ? undefined : heardOf(line, take, timing.end, fps)
    if (at === undefined) continue
    // Stopped before its take ends, or by the film's end.
    const cut = at.last - at.first < at.available - 1
    heard.push({
      playback: { ...PlaybackId.Line.make({ index }), through: [] },
      line,
      startFrame: at.startFrame,
      frames: Math.max(1, Rate.framesOfSamples(at.lead + at.last - at.first, at.rate, fps)),
      cut,
      from: at.first / at.rate,
      to: at.last / at.rate,
    })
  }
  return heard
}

// Quieter than this at its loudest, before its gain, a recording says nothing there: -60 dBFS.
const silent = 0.001

// Only dialogue needs a check for silent pauses before sending a recording for transcription.
// Reuse the mixer's read plan, including fades, without synthesizing the source a second time.
const ownRecordings = (
  timing: Timing,
  readings: ReadonlyMap<Placed, Reading>,
  fps: Moment.FrameRate,
  window: Window,
): ReadonlyArray<Heard<typeof PlaybackId.Sound.Type> & { readonly name: string; readonly role: Role }> =>
  timing.sounds.flatMap((placed, index) => {
    const reading = readings.get(placed)
    if (reading === undefined) return []
    const { startFrame, lead, first, last, rate } = reading
    if (placed.role === "dialogue") {
      const sampleAt = (flicks: number) => Math.ceil((flicks * rate) / Moment.flicksPerSecond - 1e-9)
      const from = lead - first + Math.max(first, sampleAt(window.from))
      const to = lead - first + Math.min(last, sampleAt(window.to))
      if (
        from >= to ||
        !reading.fill(from, to).some((channel) => channel.some((sample) => Math.abs(sample) >= silent))
      ) {
        return []
      }
    }
    return [
      {
        playback: { ...PlaybackId.Sound.make({ index }), through: [] },
        name: placed.sound,
        role: placed.role,
        startFrame,
        frames: Math.max(1, Rate.framesOfSamples(lead + last - first, rate, fps)),
        from: first / rate,
        to: last / rate,
        cut: false,
      },
    ]
  })

/**
 * The captions of a cut's lines, its nests' included where it plays them, as `corte captions`
 * exports them and a film burns them in: each line with a caption, from the frame its clip in the
 * mix starts on, for the frames it's heard and `linger` more, never into the next. No mix is made
 * for them.
 */
export const captionsOf = (
  layout: Pick<Layout, "timing" | "takes" | "nests">,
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
      startFrame: FrameIndex.make(startFrame),
      endFrame: FrameIndex.make(
        Math.min(totalFrames, captioned[index + 1]?.startFrame ?? totalFrames, startFrame + frames + linger),
      ),
      ...(line.speaker === undefined || line.speaker.length === 0 ? {} : { speaker: line.speaker }),
    }))
    .filter((cue) => cue.endFrame > cue.startFrame)
}

/**
 * How a line is read as a clip: its take from the sample it starts on, at the take's own rate, cut
 * where the line stops or the film ends, its own fades in it.
 */
const lineReading = (
  line: Spoken,
  takes: ReadonlyMap<string, Uint8Array>,
  filmEnd: Moment.Moment,
  fps: Moment.FrameRate,
): Reading | undefined => {
  const wav = takes.get(line.take)
  const take = wav === undefined ? undefined : read(wav)
  if (take === undefined) return undefined
  const heard = heardOf(line, take, filmEnd, fps, true)
  if (heard === undefined) return undefined
  const { rate, perSample, first, last, lead, available, sampleAt, startFrame } = heard
  const edges = placementFades(line, filmEnd)
  const cutIn = Moment.isLessThan(line.start, Moment.zero)
  const cutOut = !hasFadeOutAtEnd(line) && last - first < available
  const declick = cutEdgeGain(rate, last - first, cutIn, cutOut)
  const channels = take.channels
  const span = (from: number, to: number) =>
    [Math.max(first, first - lead + from), Math.min(last, first - lead + to)] as const
  const fill = (from: number, to: number): Channels => {
    const samples = new Float32Array(Math.max(0, to - from))
    const [start, end] = span(from, to)
    for (let index = start; index < end; index++) {
      // A take of several channels is heard as one, the mean of them.
      let sum = 0
      for (const channel of channels) sum += channel[sampleAt(index)] ?? 0
      const fade = edges === undefined ? 1 : edges((index * perSample) / Moment.flicksPerSecond)
      const edge = declick === undefined ? fade : fade * declick(index - first)
      samples[lead + index - first - from] = (sum / channels.length) * edge
    }
    return [samples]
  }
  const ages = (from: number, to: number) => {
    const [start, end] = span(from, to)
    return end <= start ? undefined : { start: sampleAt(start), end: sampleAt(end - 1) + 1 }
  }
  return { rate, startFrame, lead, first, last, length: lead + last - first, fill, ages }
}
