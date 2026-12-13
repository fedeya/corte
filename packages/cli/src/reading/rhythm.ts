import type * as Cut from "@corte/core/Cut"
import type * as Film from "@corte/core/Film"
import * as Grid from "@corte/core/internal/grid"
import * as Listening from "@corte/core/internal/listening"
import * as Meter from "@corte/core/internal/loudness"
import * as Moment from "@corte/core/Moment"

// `corte rhythm`: a film's pacing, motion and sound over time, for an agent that can't watch or
// listen. What the film plans comes from the film: its shots and where they cut, and its beats,
// from its tempo, exactly. What came out comes from the render: how much the picture changes from
// frame to frame, and how the sound it carries runs. Nothing here guesses what the film already
// says, so a beat is never a tracker's guess and a cut is never a detector's.

/** A shot as the film plans it: where it starts, how long it lasts, and how it enters. */
export interface Shot {
  /** Its key, as `Film.shot` gave it and `--shot` takes it. */
  readonly key: string
  readonly startFrame: number
  readonly frames: number
  /** The transition it enters with, by name; it cuts in without one. */
  readonly enters?: Transition | undefined
  /** Cut short by the stretch a render covers, at its start or its end: `frames` isn't its length. */
  readonly partial?: true | undefined
}

/** The transition name a shot enters with. */
export type Transition = NonNullable<Cut.Shot["transition"]>["name"]

/** Frames where two shots blend, as a shot entering with a transition does over the cut. */
export interface Blend {
  readonly startFrame: number
  readonly frames: number
}

/** A line of the film's beat grid: the frame it falls in, its time, and whether a bar starts there. */
export interface Beat {
  readonly frame: number
  readonly seconds: number
  readonly downbeat: boolean
}

/** What the film plans, over the frames the render covers, in that stretch's own frames and seconds. */
export interface Plan {
  readonly fps: number
  readonly frames: number
  readonly shots: ReadonlyArray<Shot>
  readonly blends: ReadonlyArray<Blend>
  /** Its beats, from its tempo; none when it has no tempo. */
  readonly beats: ReadonlyArray<Beat>
  /** The tempo in force where it starts, at 0, then each change of it before it ends. */
  readonly tempo: ReadonlyArray<{ readonly seconds: number; readonly bpm: number; readonly beatsPerBar: number }>
}

/** A film as `planFor` reads it: its rate, its shots, its changes of tempo and where its grid runs to. */
export interface Planned {
  readonly fps: Moment.FrameRate
  /** Each shot's frames and how it enters: what a prepared film's `shots` hold, and no more than is read. */
  readonly shots: ReadonlyArray<
    Pick<Cut.Shot, "key" | "startFrame" | "durationInFrames"> & {
      readonly transition?: Pick<NonNullable<Cut.Shot["transition"]>, "name" | "startFrame" | "durationInFrames">
    }
  >
  readonly tempo: Film.Timing["tempo"]
  /** Where the film ends, in flicks: its beat grid runs to it. */
  readonly end: number
}

/**
 * What a film plans over `frames` frames from `start`, the stretch a render of a shot or a range
 * covers, in the stretch's own frames: each shot and blend cut to it, its beats on it, and the tempo
 * in force at its start followed by the changes inside it. A shot or blend reaching into it from
 * before keeps the part inside, and the shot it starts in isn't a cut.
 */
export const planFor = (
  film: Planned,
  { start, frames }: { readonly start: number; readonly frames: number },
): Plan => {
  const { fps } = film
  const end = start + frames
  const clip = (from: number, length: number) => {
    const first = Math.max(start, from)
    const last = Math.min(end, from + length)
    return last > first ? { startFrame: first - start, frames: last - first } : undefined
  }
  const shots = film.shots.flatMap((span): ReadonlyArray<Shot> => {
    const clipped = clip(span.startFrame, span.durationInFrames)
    if (clipped === undefined) return []
    const enters = span.startFrame >= start && span.transition?.durationInFrames ? span.transition.name : undefined
    const partial = clipped.frames < span.durationInFrames
    return [
      { key: span.key, ...clipped, ...(enters === undefined ? {} : { enters }), ...(partial ? { partial: true } : {}) },
    ]
  })
  const blends = film.shots.flatMap((span): ReadonlyArray<Blend> => {
    const blend = span.transition
    const clipped = blend === undefined ? undefined : clip(blend.startFrame, blend.durationInFrames)
    return clipped === undefined ? [] : [clipped]
  })
  const beats = Grid.linesOf(film.tempo, film.end).flatMap((line): ReadonlyArray<Beat> => {
    const frame = Moment.toFrame(Moment.fromFlicksUnsafe(line.flicks), fps)
    return frame >= start && frame < end
      ? [{ frame: frame - start, seconds: (frame - start) / fps, downbeat: line.downbeat }]
      : []
  })
  // The changes in the order they were made: of two at one moment, the last holds.
  const from = Moment.fromFrameUnsafe(start, fps).flicks
  const to = Moment.fromFrameUnsafe(end, fps).flicks
  const changes = [...film.tempo].sort((a, b) => Moment.Order(a.at, b.at))
  let inForce = -1
  for (const [index, change] of changes.entries()) if (change.at.flicks <= from) inForce = index
  const tempo = changes
    .filter((change, index) => index === inForce || (change.at.flicks > from && change.at.flicks < to))
    .map((change) => ({
      // To the microsecond, as `corte timeline` gives times.
      seconds: Number(Math.max(0, (change.at.flicks - from) / Moment.flicksPerSecond).toFixed(6)),
      bpm: change.bpm,
      beatsPerBar: change.beatsPerBar,
    }))
  return { fps, frames, shots: shots.length === 0 ? [{ key: "", startFrame: 0, frames }] : shots, blends, beats, tempo }
}

/** What each frame of the render shows, as the rhythm reads it: in gray, at a small size. */
export interface Picture {
  /** Its mean gray, from 0 (black) to 1 (white). */
  readonly luma: Float32Array
  /** How far it is from the frame before, the mean of each pixel's difference, from 0 to 1: 0 for the first. */
  readonly change: Float32Array
  /**
   * Cutting's visual activity: 1 less the correlation of its pixels with the frame before's, 0 for
   * the first. Films run from 0.01, still, to 0.12, busy.
   */
  readonly activity: Float32Array
  /** The share of its pixels darker than a tenth of white. */
  readonly dark: Float32Array
  /**
   * The share of its pixels that changed from the frame before by more than an encoder's noise,
   * `Played.moving` levels of gray: 0 for the first. A small thing moving slowly moves few pixels,
   * and a still picture none.
   */
  readonly moved: Float32Array
  /**
   * The mean gray of each quarter of the picture, `areas` to a frame: half its width by half its
   * height, at three places across and three down, so a quarter that flashes shows though the
   * whole picture's mean holds, as when its halves swap black and white.
   */
  readonly quarters: Float32Array
}

/** How many quarters of each frame `Picture.quarters` gives. */
export const areas = 9

/** The sound the render carries, at 48 kHz. */
export type Sound = ReadonlyArray<Float32Array>

/** What a flag is about. */
export type FlagCode =
  | "static"
  | "black"
  | "flashing"
  | "jump"
  | "soft_cut"
  | "long_shot"
  | "flash_shot"
  | "off_beat"
  | "silence"
  | "drop"
  | "clip"
  | "true_peak"

/** Something likely worth a look, at the frame it starts on. */
export interface Flag {
  readonly code: FlagCode
  readonly frame: number
  readonly message: string
}

/**
 * How a kind of event falls against a grid, the beats or the onsets: how many fall on the grid's
 * frame and within one of it, against how many would by chance, and how far each is from it.
 */
export interface Alignment {
  readonly count: number
  /** The share on a line's own frame, and the share by chance. */
  readonly on: number
  readonly onByChance: number
  /** The share within a frame of a line, and the share by chance. */
  readonly within1: number
  readonly within1ByChance: number
  /** The median of `offsets`. */
  readonly medianOffset: number
  /** Each event's frames from its nearest line: positive after it. */
  readonly offsets: ReadonlyArray<number>
}

/** One second of the film, as the report's rows give it. */
export interface Second {
  readonly second: number
  /** The picture's mean change, in percent of white. */
  readonly motion: number
  readonly cuts: number
  /** Its mean momentary loudness in LUFS, -70 for silence; none without sound. */
  readonly loudness?: number | undefined
  readonly onsets?: number | undefined
  readonly beats?: number | undefined
  /** The shot on screen at its middle. */
  readonly shot: string
}

/** The sound, measured. */
export interface Measured {
  /** Integrated loudness, in LUFS: −70 for silence. */
  readonly loudness: number
  /** Loudness range, in LU, as EBU Tech 3342 measures it. */
  readonly range: number
  /** True peak, in dBTP: −100 for silence. */
  readonly truePeak: number
  readonly peakFrame: number
  /** The frames its onsets fall in. */
  readonly onsets: ReadonlyArray<number>
  /** Momentary and short-term loudness every 100 ms, from 0.1 s: the 400 ms and 3 s before each. */
  readonly momentary: ReadonlyArray<number>
  readonly shortTerm: ReadonlyArray<number>
}

/** A film's rhythm. */
export interface Report {
  readonly fps: number
  readonly frames: number
  readonly seconds: number
  /** The shots the render shows whole: all of them, if it shows none whole. */
  readonly shots: {
    readonly count: number
    readonly average: number
    readonly median: number
    /** Standard deviation over the average: 0 when every shot lasts as long. */
    readonly variation: number
    readonly shortest: number
    readonly longest: number
  }
  /** The frames the film cuts on: where each shot after the first starts. */
  readonly cuts: ReadonlyArray<number>
  readonly motion: {
    /** The median of each frame's visual activity. */
    readonly activity: number
    /** Frames where the picture moves most, away from the cuts: hits, accents, landings. */
    readonly hits: ReadonlyArray<number>
  }
  readonly tempo: Plan["tempo"]
  /** The sound, measured: none when the render has none, or less than the 400 ms loudness is measured over. */
  readonly sound?: Measured | undefined
  readonly cutsOnBeats?: Alignment | undefined
  readonly hitsOnBeats?: Alignment | undefined
  readonly cutsOnOnsets?: Alignment | undefined
  readonly hitsOnOnsets?: Alignment | undefined
  /** How the picture's motion follows the sound's onsets, and its activity the loudness. */
  readonly pictureAndSound?:
    | {
        readonly together: number
        readonly best: number
        /** The frames the picture's motion lags the onsets by where it follows them best. */
        readonly lag: number
        /** Each second's loudness against its motion: none when either holds still. */
        readonly loudnessAndMotion?: number | undefined
      }
    | undefined
  /**
   * The film's intensity each second, motion, cuts, loudness and onsets together, each against its
   * own run, smoothed over three seconds: from 0, its lowest, to 9, its highest.
   */
  readonly intensity: ReadonlyArray<number>
  /** The second its intensity peaks in. */
  readonly peak: number
  readonly flags: ReadonlyArray<Flag>
  readonly each: ReadonlyArray<Second>
}

// ---------------------------------------------------------------------------
// Numbers.
// ---------------------------------------------------------------------------

const sum = (values: ArrayLike<number>) => {
  let total = 0
  for (let index = 0; index < values.length; index++) total += values[index] ?? 0
  return total
}
const mean = (values: ArrayLike<number>) => (values.length === 0 ? Number.NaN : sum(values) / values.length)
const deviation = (values: ArrayLike<number>) => {
  const average = mean(values)
  let total = 0
  for (let index = 0; index < values.length; index++) total += ((values[index] ?? 0) - average) ** 2
  return values.length === 0 ? Number.NaN : Math.sqrt(total / values.length)
}
/** The `share` quantile, linear between the two values either side, as NumPy's percentile is. */
const quantile = (values: ArrayLike<number>, share: number) => {
  const sorted = Float64Array.from(values).sort()
  if (sorted.length === 0) return Number.NaN
  const at = share * (sorted.length - 1)
  const below = Math.floor(at)
  return (
    (sorted[below] ?? 0) + ((sorted[Math.min(sorted.length - 1, below + 1)] ?? 0) - (sorted[below] ?? 0)) * (at - below)
  )
}
const median = (values: ArrayLike<number>) => quantile(values, 0.5)
/** Pearson's correlation; none when either doesn't vary. */
const correlation = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  const n = Math.min(a.length, b.length)
  if (n < 3) return undefined
  const [ma, mb] = [
    mean(Array.from({ length: n }, (_, i) => a[i] ?? 0)),
    mean(Array.from({ length: n }, (_, i) => b[i] ?? 0)),
  ]
  let [ab, aa, bb] = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    const [x, y] = [(a[i] ?? 0) - ma, (b[i] ?? 0) - mb]
    ab += x * y
    aa += x * x
    bb += y * y
  }
  return aa === 0 || bb === 0 ? undefined : ab / Math.sqrt(aa * bb)
}
/** Each value as standard deviations from the mean: all 0 when they don't vary. */
const standardized = (values: ArrayLike<number>) => {
  const [average, spread] = [mean(values), deviation(values)]
  return Float64Array.from(values, (value) => (spread > 0 ? (value - average) / spread : 0))
}
const rounded = (value: number, places: number) => Number(value.toFixed(places))

/** Values as one digit each, 0 for `low` or under, 9 for `high` or over: the lowest and highest unless given. */
export const digits = (values: ReadonlyArray<number>, low?: number, high?: number) =>
  levels(values, low, high)
    .map((level) => (Number.isFinite(level) ? String(level) : "."))
    .join("")

/** Values as levels from 0 to 9, as `digits` writes them: none where a value isn't a number. */
export const levels = (values: ReadonlyArray<number>, low?: number, high?: number) => {
  const finite = values.filter(Number.isFinite)
  const from = low ?? Math.min(...finite)
  const to = high ?? Math.max(...finite)
  return values.map((value) =>
    Number.isFinite(value) ? Math.round(Math.min(1, Math.max(0, (value - from) / (to - from || 1))) * 9) : Number.NaN,
  )
}

// ---------------------------------------------------------------------------
// The sound.
// ---------------------------------------------------------------------------

const hop = 4800
// A sample this close to full scale clips: −0.1 dBFS.
const clipping = 10 ** (-0.1 / 20)

/** The sound measured: its loudness, every 100 ms and whole, its range and peak, and its onsets. */
export const hear = (sound: Sound, fps: number): Measured => {
  const weighted = sound.map(Meter.kWeighted)
  const levels = Meter.measure(sound, weighted)
  const length = sound[0]?.length ?? 0
  // The power of each 100 ms, summed over the channels.
  const hops = Float64Array.from({ length: Math.ceil(length / hop) }, (_, at) => {
    let total = 0
    for (const channel of weighted) {
      for (let index = at * hop; index < Math.min(length, (at + 1) * hop); index++) total += (channel[index] ?? 0) ** 2
    }
    return total / hop
  })
  const over = (count: number) =>
    Array.from({ length: hops.length }, (_, at) => {
      // Over what there is of the window, at the start.
      const from = Math.max(0, at + 1 - count)
      return Math.max(-70, Meter.lufs(sum(hops.subarray(from, at + 1)) / (at + 1 - from)))
    })
  const momentary = over(4)
  const shortTerm = over(30)
  // EBU Tech 3342: short-term loudness gated at −70 LUFS, then 20 LU under the mean of what's left;
  // the range from its 10th percentile to its 95th.
  const heard = shortTerm.slice(29).filter((value) => value > -70)
  const gate = Meter.lufs(mean(heard.map((value) => 10 ** ((value + 0.691) / 10)))) - 20
  const kept = heard.filter((value) => value > gate)
  return {
    loudness: Math.max(-70, levels.loudness),
    range: kept.length < 2 ? 0 : quantile(kept, 0.95) - quantile(kept, 0.1),
    truePeak: Math.max(-100, levels.truePeak),
    peakFrame: Math.floor(levels.peakSeconds * fps),
    onsets: Listening.onsetsOf(sound).map((seconds) => Math.floor(seconds * fps + 1e-6)),
    momentary,
    shortTerm,
  }
}

/** The 100 ms windows whose loudest sample clips, in order. */
const clipped = (sound: Sound) => {
  const windows: Array<number> = []
  const length = sound[0]?.length ?? 0
  for (let at = 0; at * hop < length; at++) {
    let loudest = 0
    for (const channel of sound) {
      for (let index = at * hop; index < Math.min(length, (at + 1) * hop); index++) {
        loudest = Math.max(loudest, Math.abs(channel[index] ?? 0))
      }
    }
    if (loudest >= clipping) windows.push(at)
  }
  return windows
}

// ---------------------------------------------------------------------------
// The picture.
// ---------------------------------------------------------------------------

// A frame where fewer than this share of pixels moved shows nothing moving: a few pixels in ten
// thousand, under a slow ball's edge at the size the picture is read at.
const still = 0.0005
// Held this long, a still picture is flagged.
const staticSeconds = 1.5
// Black: a frame whose pixels are nearly all darker than a tenth of white, held a quarter second.
const blackShare = 0.98
const blackSeconds = 0.25
// A planned cut shows when its frame changes at least this much, or this many times the frames before.
const hardCut = 0.04
// A jump inside a shot: the picture changes this much at once, and this many times the frames round it.
const jumpChange = 0.08
const jumpOver = 4
// WCAG 2.3.1: no more than three flashes in any second. A flash is a pair of opposite changes of
// brightness of a tenth or more.
const flashStep = 0.1

/** The frames two shots blend over, as a shot enters with a transition. */
const blended = (plan: Plan) => {
  const frames = new Set<number>()
  for (const blend of plan.blends) {
    for (let frame = blend.startFrame; frame < blend.startFrame + blend.frames; frame++) frames.add(frame)
  }
  return frames
}

/** The frames where the picture changes most, away from the cuts: peaks of change over its neighbours. */
const hitsOf = (change: Float32Array, cuts: ReadonlyArray<number>, fps: number) => {
  const top = quantile(change, 0.99) || 1
  const level = Float64Array.from(change, (value) => value / top)
  const wait = Math.max(1, Math.round(fps / 6))
  const hits: Array<number> = []
  for (let frame = 1; frame < level.length; frame++) {
    const value = level[frame] ?? 0
    let peak = true
    for (let near = Math.max(0, frame - 3); near <= Math.min(level.length - 1, frame + 3) && peak; near++) {
      if ((level[near] ?? 0) > value) peak = false
    }
    if (!peak) continue
    const around = level.subarray(Math.max(0, frame - 15), Math.min(level.length, frame + 16))
    if (value < mean(around) + 0.15) continue
    const last = hits.at(-1)
    if (last !== undefined && frame - last < wait) continue
    if (cuts.some((cut) => Math.abs(cut - frame) <= 2)) continue
    hits.push(frame)
  }
  return hits
}

/**
 * How `events` fall against `lines`, frames both, in a stretch of `frames`: none without either. By
 * chance is the share of the stretch's frames as close to a line.
 */
export const align = (
  events: ReadonlyArray<number>,
  lines: ReadonlyArray<number>,
  frames: number,
): Alignment | undefined => {
  if (events.length === 0 || lines.length === 0) return undefined
  const sorted = [...lines].sort((a, b) => a - b)
  // The line nearest a frame, of the two either side of where it would sort; the earlier on a tie.
  const nearest = (frame: number) => {
    let [low, high] = [0, sorted.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((sorted[middle] ?? 0) < frame) low = middle + 1
      else high = middle
    }
    const [before, after] = [sorted[low - 1], sorted[low]]
    const closest =
      before === undefined ? (after ?? 0) : after === undefined || frame - before <= after - frame ? before : after
    return frame - closest
  }
  const offsets = events.map(nearest)
  const share = (test: (offset: number) => boolean) => offsets.filter(test).length / offsets.length
  // By chance: the share of the frames an event could fall on that are that close to a line, as
  // the lines lie, bunched or spread: the frames `within` of one, counted once where two reach.
  const byChance = (within: number) => {
    let covered = 0
    let reached = -1
    for (const line of sorted) {
      const [from, to] = [Math.max(reached + 1, line - within, 0), Math.min(line + within, frames - 1)]
      if (to >= from) covered += to - from + 1
      reached = Math.max(reached, to)
    }
    return covered / Math.max(1, frames)
  }
  return {
    count: offsets.length,
    on: share((offset) => offset === 0),
    onByChance: byChance(0),
    within1: share((offset) => Math.abs(offset) <= 1),
    within1ByChance: byChance(1),
    medianOffset: median(offsets),
    offsets,
  }
}

const at = (frame: number, fps: number) => `${(frame / fps).toFixed(2)}s`

/** A film's rhythm, from what it plans and what its render shows and plays. */
export const report = (plan: Plan, picture: Picture, sound: Sound | undefined): Report => {
  const { fps, frames } = plan
  const seconds = frames / fps
  // The shots it shows whole: one cut short by a shot or a range lasts longer than it shows.
  const whole = plan.shots.filter((shot) => shot.partial !== true)
  const lengths = (whole.length === 0 ? plan.shots : whole).map((shot) => shot.frames / fps)
  const cuts = plan.shots.slice(1).map((shot) => shot.startFrame)
  const inBlend = blended(plan)
  const flags: Array<Flag> = []
  const flag = (code: FlagCode, frame: number, message: string) => flags.push({ code, frame, message })

  // Each shot's length against the rest.
  const typical = median(lengths)
  for (const shot of whole) {
    const length = shot.frames / fps
    if (lengths.length > 1 && length > Math.max(4, 2.5 * typical)) {
      flag(
        "long_shot",
        shot.startFrame,
        `LONG SHOT ${shot.key} holds ${length.toFixed(1)}s from ${at(shot.startFrame, fps)} (the median shot is ${typical.toFixed(1)}s)`,
      )
    }
    if (shot.frames < 4) {
      flag(
        "flash_shot",
        shot.startFrame,
        `FLASH SHOT ${shot.key} lasts ${shot.frames} frame${shot.frames === 1 ? "" : "s"} at ${at(shot.startFrame, fps)}`,
      )
    }
  }

  // The cuts the film plans, as the picture shows them: one between two framings of a set hardly changes it.
  for (const shot of plan.shots.slice(1)) {
    if (shot.enters !== undefined) continue
    const frame = shot.startFrame
    const before = median(picture.change.subarray(Math.max(1, frame - 10), frame))
    const jump = picture.change[frame] ?? 0
    if (jump < hardCut && !(jump > 4 * before && jump > 0.01)) {
      flag(
        "soft_cut",
        frame,
        `SOFT CUT into ${shot.key} at ${at(frame, fps)}: the frames either side differ by ${(jump * 100).toFixed(1)}%, as two framings of one set do. Look at them if it should hit harder`,
      )
    }
  }

  // Jumps the film doesn't plan: the picture changing all at once inside a shot, off the beat and
  // off the sound's onsets, where a flash or a hit is meant.
  // Loudness is measured over 400 ms: a shorter sound has none to give.
  const heard = sound === undefined || (sound[0]?.length ?? 0) < 4 * hop ? undefined : hear(sound, fps)
  const beatFrames = plan.beats.map((beat) => beat.frame)
  const meant = [...cuts, ...beatFrames, ...(heard?.onsets ?? [])]
  for (let frame = 1; frame < picture.change.length; frame++) {
    const change = picture.change[frame] ?? 0
    if (change < jumpChange || inBlend.has(frame) || meant.some((at) => Math.abs(at - frame) <= 1)) continue
    const around = [
      ...picture.change.subarray(Math.max(1, frame - 5), frame),
      ...picture.change.subarray(frame + 1, frame + 6),
    ]
    if (change < jumpOver * median(around)) continue
    const shot = shotAt(plan, frame)
    flag(
      "jump",
      frame,
      `JUMP at frame ${frame} (${at(frame, fps)})${shot === "" ? "" : ` inside ${shot}`}: the picture changes ${(change * 100).toFixed(0)}% at once where the film doesn't cut. A cut in footage, or something that pops`,
    )
  }

  // Stretches where nothing moves, and black ones.
  const runs = (test: (frame: number) => boolean) => {
    const found: Array<readonly [number, number]> = []
    let start: number | undefined
    for (let frame = 0; frame <= frames; frame++) {
      const on = frame < frames && test(frame)
      if (on && start === undefined) start = frame
      if (!on && start !== undefined) {
        found.push([start, frame])
        start = undefined
      }
    }
    return found
  }
  for (const [start, end] of runs((frame) => frame > 0 && (picture.moved[frame] ?? 0) < still)) {
    // The frame before the run is the first that shows the still picture.
    if ((end - start + 1) / fps >= staticSeconds) {
      flag(
        "static",
        start - 1,
        `STATIC ${((end - start + 1) / fps).toFixed(1)}s with no visible change, ${at(start - 1, fps)}–${at(end, fps)}`,
      )
    }
  }
  for (const [start, end] of runs((frame) => (picture.dark[frame] ?? 0) >= blackShare)) {
    if ((end - start) / fps >= blackSeconds && start > 0 && end < frames) {
      flag("black", start, `BLACK ${((end - start) / fps).toFixed(2)}s at ${at(start, fps)}`)
    }
  }

  // Flashing: pairs of opposite jumps in brightness, more than three in a second, over the whole
  // picture or a quarter of it.
  const flashesOf = (brightness: (frame: number) => number) => {
    const steps: Array<{ readonly frame: number; readonly up: boolean }> = []
    for (let frame = 1; frame < frames; frame++) {
      const step = brightness(frame) - brightness(frame - 1)
      if (Math.abs(step) >= flashStep) steps.push({ frame, up: step > 0 })
    }
    // Each change pairs with the next opposite one, and a pair is one flash, from where it starts:
    // a pulse up and back down is one, not two that share its middle.
    const flashes: Array<number> = []
    let opened: (typeof steps)[number] | undefined
    for (const step of steps) {
      if (opened !== undefined && opened.up !== step.up) {
        flashes.push(opened.frame)
        opened = undefined
      } else {
        opened = step
      }
    }
    return flashes
  }
  const flashing = [
    flashesOf((frame) => picture.luma[frame] ?? 0),
    ...Array.from({ length: areas }, (_, area) => flashesOf((frame) => picture.quarters[frame * areas + area] ?? 0)),
  ]
  // The flashes in the second from `frame`, where the most are: the whole picture, or a quarter.
  const inSecond = (frame: number) =>
    Math.max(...flashing.map((flashes) => flashes.filter((other) => other >= frame && other < frame + fps).length))
  const starts = [...new Set(flashing.flat())].sort((a, b) => a - b)
  for (let index = 0, last = -Infinity; index < starts.length; index++) {
    const frame = starts[index] ?? 0
    const within = inSecond(frame)
    if (within > 3 && frame >= last + fps) {
      const where = (flashing[0] ?? []).filter((other) => other >= frame && other < frame + fps).length === within
      flag(
        "flashing",
        frame,
        `FLASHING ${within} flashes in the second from ${at(frame, fps)}${where ? "" : " in a quarter of the picture"}: more than three a second can trigger seizures (WCAG 2.3.1)`,
      )
      last = frame
    }
  }

  const hits = hitsOf(picture.change, cuts, fps)
  const cutsOnBeats = align(cuts, beatFrames, frames)
  // A film cut on the beat, with some cuts off it.
  if (cutsOnBeats !== undefined && cutsOnBeats.on >= 0.5 && cutsOnBeats.on > 2 * cutsOnBeats.onByChance) {
    for (const [index, offset] of cutsOnBeats.offsets.entries()) {
      const cut = cuts[index] ?? 0
      if (offset !== 0) {
        flag(
          "off_beat",
          cut,
          `OFF-BEAT CUT into ${plan.shots[index + 1]?.key ?? "a shot"} at ${at(cut, fps)}, ${offset > 0 ? "+" : ""}${offset} frame${Math.abs(offset) === 1 ? "" : "s"} from the beat, in a film cut on the beat`,
        )
      }
    }
  }

  // Each second's numbers.
  const secondCount = Math.ceil(seconds - 1e-9)
  const framesOf = (second: number) => ({
    from: Math.round(second * fps),
    to: Math.min(frames, Math.round((second + 1) * fps)),
  })
  const cap = quantile(picture.change.subarray(1), 0.98)
  const motionPerSecond = Array.from({ length: secondCount }, (_, second) => {
    const { from, to } = framesOf(second)
    const values = Array.from(picture.change.subarray(Math.max(1, from), to), (value) => Math.min(value, cap))
    return values.length === 0 ? 0 : 100 * mean(values)
  })
  const cutsPerSecond = Array.from({ length: secondCount }, (_, second) => {
    const { from, to } = framesOf(second)
    return cuts.filter((cut) => cut >= from && cut < to).length
  })
  const beatsPerSecond = Array.from({ length: secondCount }, (_, second) => {
    const { from, to } = framesOf(second)
    return beatFrames.filter((beat) => beat >= from && beat < to).length
  })

  let sounding: Pick<Report, "sound" | "cutsOnOnsets" | "hitsOnOnsets" | "pictureAndSound"> = {}
  let loudnessPerSecond: Array<number> | undefined
  let onsetsPerSecond: Array<number> | undefined
  if (sound !== undefined && heard !== undefined) {
    // Momentary loudness is every 100 ms, from the one ending at 0.1 s.
    loudnessPerSecond = Array.from({ length: secondCount }, (_, second) => {
      const window = heard.momentary.slice(second * 10, second * 10 + 10)
      return window.length === 0 ? -70 : mean(window)
    })
    onsetsPerSecond = Array.from({ length: secondCount }, (_, second) => {
      const { from, to } = framesOf(second)
      return heard.onsets.filter((onset) => onset >= from && onset < to).length
    })
    // Silences, past the first half second.
    const quiet = runs((frame) => {
      const window = Math.floor((frame / fps) * 10)
      return (heard.momentary[window] ?? -70) < -50
    })
    for (const [start, end] of quiet) {
      if ((end - start) / fps >= 0.7 && start / fps > 0.5) {
        flag("silence", start, `SILENCE ${((end - start) / fps).toFixed(1)}s at ${at(start, fps)}`)
      }
    }
    // Drops: short-term loudness falling 12 LU or more within a second, from over −30.
    for (let index = 10, last = -Infinity; index < heard.shortTerm.length; index++) {
      const from = heard.shortTerm[index - 10] ?? -70
      const to = heard.shortTerm[index] ?? -70
      if (from > -30 && from - to >= 12 && index - last > 10) {
        // Where it falls: between the two 400 ms the momentary loudness falls most across, in the
        // three seconds the short-term loudness reads, so the flag is where the sound stops and not
        // where the window it stopped in ends.
        const fallAt = (at: number) => (heard.momentary[at - 4] ?? -70) - (heard.momentary[at] ?? -70)
        let fall = index
        for (let at = Math.max(4, index - 29); at <= index; at++) if (fallAt(at) > fallAt(fall)) fall = at
        // Momentary loudness `at` is of the 400 ms ending at (at + 1) / 10 s.
        const frame = Math.min(frames - 1, Math.max(0, Math.round(((fall - 3) / 10) * fps)))
        flag("drop", frame, `DROP the loudness falls ${(from - to).toFixed(0)} LU at ${at(frame, fps)}`)
        last = index
      }
    }
    const clips = clipped(sound)
    if (clips.length > 0) {
      const frame = Math.floor(((clips[0] ?? 0) / 10) * fps)
      flag(
        "clip",
        frame,
        `CLIP samples at full scale in ${clips.length} stretch${clips.length === 1 ? "" : "es"} of 100 ms, the first at ${at(frame, fps)}`,
      )
    }
    if (heard.truePeak > Meter.peakLimit) {
      flag(
        "true_peak",
        Math.min(heard.peakFrame, frames - 1),
        `TRUE PEAK ${heard.truePeak.toFixed(1)} dBTP, over −1. Lower the loudest sounds and check the encoded track again`,
      )
    }
    // How the picture follows the sound: motion against onsets, frame by frame, at lags of up to half a second.
    const onsetTrain = new Float64Array(frames)
    for (const onset of heard.onsets) if (onset >= 0 && onset < frames) onsetTrain[onset] = 1
    const smoothed = Float64Array.from(
      onsetTrain,
      (_, frame) => ((onsetTrain[frame - 1] ?? 0) + 2 * (onsetTrain[frame] ?? 0) + (onsetTrain[frame + 1] ?? 0)) / 4,
    )
    const motion = Float64Array.from(picture.change, (value) => Math.min(value, cap))
    // Pearson's correlation over the frames the two overlap at each lag: none where either holds still.
    const reach = Math.round(fps / 2)
    const lagged = Array.from({ length: 2 * reach + 1 }, (_, index) => {
      const lag = index - reach
      const [first, last] = [Math.max(0, -lag), frames - Math.max(0, lag)]
      return { lag, r: correlation(smoothed.subarray(first, last), motion.subarray(first + lag, last + lag)) }
    }).flatMap(({ lag, r }) => (r === undefined ? [] : [{ lag, r }]))
    const together = lagged.find(({ lag }) => lag === 0)
    const best = lagged.reduce<(typeof lagged)[number] | undefined>(
      (found, each) => (found === undefined || each.r > found.r ? each : found),
      undefined,
    )
    const paired = loudnessPerSecond.flatMap((loudness, second) =>
      Number.isFinite(loudness) ? [[loudness, motionPerSecond[second] ?? 0] as const] : [],
    )
    const loudnessAndMotion = correlation(
      paired.map(([loudness]) => loudness),
      paired.map(([, motion]) => motion),
    )
    sounding = {
      sound: heard,
      cutsOnOnsets: align(cuts, heard.onsets, frames),
      hitsOnOnsets: align(hits, heard.onsets, frames),
      ...(best === undefined
        ? {}
        : {
            pictureAndSound: {
              together: rounded(together?.r ?? 0, 3),
              best: rounded(best.r, 3),
              lag: best.lag,
              ...(loudnessAndMotion === undefined ? {} : { loudnessAndMotion: rounded(loudnessAndMotion, 3) }),
            },
          }),
    }
  }

  // Intensity: motion, loudness, onsets and cuts each second, each against its own run, together;
  // smoothed over three seconds.
  const parts = [
    standardized(motionPerSecond),
    standardized(cutsPerSecond),
    ...(loudnessPerSecond === undefined ? [] : [standardized(loudnessPerSecond.map((value) => Math.max(-60, value)))]),
    ...(onsetsPerSecond === undefined ? [] : [standardized(onsetsPerSecond)]),
  ]
  const raw = Array.from({ length: secondCount }, (_, second) => mean(parts.map((part) => part[second] ?? 0)))
  const intensity = raw.map((_, second) => mean(raw.slice(Math.max(0, second - 1), second + 2)))
  const peak = intensity.reduce((best, value, second) => (value > (intensity[best] ?? -Infinity) ? second : best), 0)

  const each = Array.from({ length: secondCount }, (_, second): Second => ({
    second,
    motion: rounded(motionPerSecond[second] ?? 0, 2),
    cuts: cutsPerSecond[second] ?? 0,
    ...(loudnessPerSecond === undefined ? {} : { loudness: rounded(loudnessPerSecond[second] ?? -70, 1) }),
    ...(onsetsPerSecond === undefined ? {} : { onsets: onsetsPerSecond[second] ?? 0 }),
    ...(plan.beats.length === 0 ? {} : { beats: beatsPerSecond[second] ?? 0 }),
    shot: shotAt(plan, Math.min(frames - 1, Math.round((second + 0.5) * fps))),
  }))

  return {
    fps,
    frames,
    seconds: rounded(seconds, 3),
    shots: {
      count: lengths.length,
      average: rounded(mean(lengths), 2),
      median: rounded(typical, 2),
      variation: rounded(lengths.length < 2 ? 0 : deviation(lengths) / mean(lengths), 2),
      shortest: rounded(Math.min(...lengths), 2),
      longest: rounded(Math.max(...lengths), 2),
    },
    cuts,
    // A single frame has no frame before it to differ from.
    motion: { activity: frames < 2 ? 0 : rounded(median(picture.activity.subarray(1)), 4), hits },
    tempo: plan.tempo,
    ...sounding,
    ...(plan.beats.length === 0 ? {} : { cutsOnBeats, hitsOnBeats: align(hits, beatFrames, frames) }),
    intensity: levels(intensity),
    peak,
    flags: flags.sort((a, b) => a.frame - b.frame),
    each,
  }
}

/** The name of the shot on screen at `frame`: the one that starts last at or before it. */
export const shotAt = (plan: Pick<Plan, "shots">, frame: number) => {
  let name = ""
  for (const shot of plan.shots) if (shot.startFrame <= frame) name = shot.key
  return name
}
