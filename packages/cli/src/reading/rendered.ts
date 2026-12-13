import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Film from "@corte/core/Film"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Meter from "@corte/core/internal/loudness"
import * as Rate from "@corte/core/internal/rate"
import * as Moment from "@corte/core/Moment"
import type { Sound } from "@corte/core/Speech"
import type { SpeechError } from "@corte/speech/Speech"
import * as Media from "./media.ts"
import * as Played from "./played.ts"
import * as Position from "./position.ts"

// A rendered video as `corte strip` and `corte listen` read it, when they're given the file and not
// the film: its frames by their place in the file, and the sound it carries. The film it was made
// from isn't needed, so a render of an older version, or anyone's video, reads the same.

/** A name that's a video, not a film's module: what `strip` and `listen` read as a rendered file. */
export const isRendered = (file: string) => /\.(mp4|m4v|mov|webm|mkv|gif)$/i.test(file)

/** Flags that say something of a film, given with a rendered file, which has none of it. */
export class FilmFlagError extends Schema.TaggedError<FilmFlagError>("corte/cli/FilmFlagError")("FilmFlagError", {
  file: Schema.String,
  flags: Schema.Array(Schema.String),
}) {
  override get message(): string {
    const named = this.flags.join(" and ")
    return `${named} ${this.flags.length === 1 ? "is" : "are"} for a film, and ${this.file} is a rendered video: leave ${this.flags.length === 1 ? "it" : "them"} out, or give the film's .ts instead`
  }
}

/** Fails on any of `flags` given, by name, for a rendered file. */
export const filmOnly = (file: string, flags: Readonly<Record<string, Option.Option<unknown>>>) => {
  const given = Object.entries(flags).flatMap(([name, value]) => (Option.isSome(value) ? [name] : []))
  return given.length === 0 ? Effect.void : Effect.fail(new FilmFlagError({ file, flags: given }))
}

/** A rendered video, as its file says it is. */
export interface Rendered {
  readonly file: string
  /** The size it's shown at: an anamorphic video's pixels stretched to their aspect ratio. */
  readonly width: number
  readonly height: number
  /**
   * The rate a timecode counts the file's seconds in: its own, or, when it isn't a rate corte keeps
   * exactly, such as a screen recording's 29.83, the whole number nearest it. Its frames come at
   * their own `times`, which needn't keep to it.
   */
  readonly fps: Moment.FrameRate
  /** Each frame's time, in seconds from the file's start, in the order they're shown. */
  readonly times: ReadonlyArray<number>
  /** When the picture ends, in seconds from the file's start: its last frame's time and as long as it shows. */
  readonly end: number
  /** How many frames it has. */
  readonly frames: number
  /** Its length in seconds, its sound's included. */
  readonly seconds: number
  /**
   * Its sound, when it carries one: when it starts, in seconds from the file's start, which may be
   * after the picture's first frame. Its first sample plays then.
   */
  readonly sound: { readonly start: number } | undefined
}

/** What the file is: its size, when each frame shows, the rate a timecode counts in, and when its sound starts. */
export const open = Effect.fn("Rendered.open")(function* (file: string) {
  const media = yield* Media.probe(file)
  if (media.kind === "image") return yield* new Media.MediaError({ file, reason: "it's a picture, not a video" })
  const exact = media.exactRate ?? 30
  const fps = Moment.FrameRate.make(Rate.snap(exact) ?? Math.max(1, Math.round(exact)))
  const { times, end } = yield* Media.times(file)
  if (times.length === 0) return yield* new Media.MediaError({ file, reason: "it has no frames" })
  const start = media.hasSound ? yield* Media.soundStart(file) : undefined
  const rendered: Rendered = {
    file,
    width: media.shown.width,
    height: media.shown.height,
    fps,
    times,
    end,
    frames: times.length,
    seconds: Math.max(media.seconds ?? 0, end),
    sound: start === undefined ? undefined : { start },
  }
  return rendered
})

// A frame's time and a moment asked for may differ by how each was worked out: under a microsecond.
const hair = 1e-6

/**
 * The frame on screen at `seconds` into the file: the last to start by then, or the first. Once the
 * picture has ended, `frames`, one past the last, as a range's end or a frame the file doesn't have.
 */
export const frameAt = (rendered: Rendered, seconds: number) => {
  if (seconds + hair >= rendered.end) return rendered.times.length
  let low = 0
  let high = rendered.times.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((rendered.times[middle] ?? 0) <= seconds + hair) low = middle
    else high = middle - 1
  }
  return low
}

/** When a frame starts, in seconds into the file; when the picture ends, for the frame past its last. */
export const timeOf = (rendered: Rendered, frame: number) => rendered.times[frame] ?? rendered.end

/**
 * The frame a position is in the file: a frame by its place; seconds, and a timecode as the
 * seconds it counts, by the frame on screen then, at the file's own times.
 */
export const toFrame = (rendered: Rendered, position: Position.Position) => {
  switch (position._tag) {
    case "Frame":
      return Effect.succeed(position.index)
    case "Seconds":
      return Effect.succeed(frameAt(rendered, position.seconds))
    case "Timecode":
      return Effect.map(Position.toFrame(position, rendered.fps), (counted) =>
        frameAt(rendered, counted / rendered.fps),
      )
  }
}

/** A range in the file, as frames: where it starts and how many it lasts. */
export const toSpan = Effect.fnUntraced(function* (
  rendered: Rendered,
  range: { readonly start: Position.Position; readonly end: Position.Position },
) {
  const startFrame = yield* toFrame(rendered, range.start)
  const endFrame = yield* toFrame(rendered, range.end)
  if (endFrame <= startFrame) {
    return yield* new Position.PositionError({
      reason: new Position.ReversedRangeError({
        range: `${Position.print(range.start)}:${Position.print(range.end)}`,
        fps: rendered.fps,
      }),
    })
  }
  return { startFrame, durationInFrames: endFrame - startFrame }
})

/** A moment in the file, in seconds from its start, as a timecode counts it: `00:00:02:00`. */
export const timecodeAt = (rendered: Rendered, seconds: number) => {
  const { fps } = rendered
  const counted = Math.max(0, Math.floor(seconds * fps + hair))
  return Moment.formatTimecode(Moment.fromFrameUnsafe(counted, fps), fps)
}

/** A frame's timecode, from its own time in the file. */
export const timecode = (rendered: Rendered, frame: number) => timecodeAt(rendered, timeOf(rendered, frame))

/** A frame of the file as a person reads it: `00:00:02:00 · frame 48`. */
export const label = (rendered: Rendered, frame: number) => `${timecode(rendered, frame)}  ·  frame ${frame}`

/** A frame that isn't in the file, as a film's sheet says it. */
export const outOfRange = (frame: number, frames: number) =>
  new Film.FrameError({ reason: new Film.FrameOutOfRangeError({ frame, durationInFrames: frames }) })

/** A stretch of the sound, in samples: where it starts, and where it ends, not counting it. */
export interface Stretch {
  readonly from: number
  readonly to: number
}

const blockSeconds = 0.05
/** The shortest quiet that ends a phrase, in seconds. */
const pause = 0.3
/** Phrases closer than this, in seconds, and together no longer than `joined`, are heard as one. */
const close = 0.5
const joined = 12
/** The shortest sound worth hearing, in seconds: a click or a breath is not a phrase. */
const shortest = 0.25
/** The longest stretch a model hears at once, in seconds, and the shortest a longer one is cut into. */
const longest = 25
const least = 5

/**
 * Where a sound says something, as a model that hears is given it: each stretch between its pauses,
 * stretches close together heard together, and one too long to hear at once cut at its quietest
 * moment. A pause is 0.3 s quieter than 18 dB under how loud the sound runs (its 90th percentile, in
 * blocks of 50 ms), or under −55 dBFS: under music with no pauses, the stretches are cut where the
 * music is quietest. A sound that's silent throughout has none.
 */
export const stretchesOf = (mono: Float32Array, sampleRate: number): ReadonlyArray<Stretch> => {
  const block = Math.max(1, Math.round(sampleRate * blockSeconds))
  const count = Math.floor(mono.length / block)
  const levels = Float64Array.from({ length: count }, (_, index) => {
    let sum = 0
    for (let at = index * block; at < (index + 1) * block; at++) sum += (mono[at] ?? 0) ** 2
    return sum > 0 ? 10 * Math.log10(sum / block) : Number.NEGATIVE_INFINITY
  })
  const heard = [...levels].filter(Number.isFinite).sort((one, other) => one - other)
  const loud = heard[Math.floor(heard.length * 0.9)] ?? Number.NEGATIVE_INFINITY
  if (!(loud > -55)) return []
  const quiet = Math.max(-55, loud - 18)

  // Between the pauses: runs of quiet blocks long enough to be one.
  const pauseBlocks = Math.round(pause / blockSeconds)
  const found: Array<{ from: number; to: number }> = []
  let start: number | undefined
  let quietSince: number | undefined
  for (let index = 0; index <= count; index++) {
    const isQuiet = index === count || (levels[index] ?? Number.NEGATIVE_INFINITY) < quiet
    if (isQuiet) {
      quietSince ??= index
      if (start !== undefined && (index === count || index - quietSince + 1 >= pauseBlocks)) {
        found.push({ from: start, to: quietSince })
        start = undefined
      }
    } else {
      quietSince = undefined
      start ??= index
    }
  }

  // Close ones heard together; then each too long cut where it's quietest.
  const together: Array<{ from: number; to: number }> = []
  for (const each of found) {
    const last = together.at(-1)
    if (
      last !== undefined &&
      each.from - last.to <= close / blockSeconds &&
      each.to - last.from <= joined / blockSeconds
    ) {
      together[together.length - 1] = { from: last.from, to: each.to }
    } else together.push(each)
  }
  const cut = (each: { from: number; to: number }): ReadonlyArray<{ from: number; to: number }> => {
    if (each.to - each.from <= longest / blockSeconds) return [each]
    const lo = each.from + least / blockSeconds
    const hi = each.from + longest / blockSeconds
    let at = lo
    for (let index = lo; index < hi; index++) {
      if ((levels[index] ?? 0) < (levels[at] ?? 0)) at = index
    }
    return [{ from: each.from, to: at }, ...cut({ from: at, to: each.to })]
  }
  return together
    .flatMap(cut)
    .flatMap(({ from, to }): ReadonlyArray<Stretch> =>
      to - from < shortest / blockSeconds ? [] : [{ from: from * block, to: Math.min(mono.length, to * block) }],
    )
}

/**
 * A phrase a model heard in the file, from the frame it starts on to the one it ends before, and
 * when it starts, in seconds and as a timecode, from its sound: a frame's number over the rate isn't
 * its time when the frames come unevenly, and a phrase heard after the picture ends is heard over its
 * last frame, `startFrame` and `endFrame` no further than the frames the file has.
 */
export interface Phrase {
  readonly startFrame: number
  readonly endFrame: number
  readonly seconds: number
  readonly timecode: string
  readonly text: string
}

/** What `corte listen` hears of a rendered file. */
export interface Listening {
  readonly loudness: number
  readonly truePeak: number
  /** What a model heard, phrase by phrase, when one was given to hear it. */
  readonly phrases?: ReadonlyArray<Phrase> | undefined
  readonly warnings: ReadonlyArray<Film.Warning>
}

const sampleRate = 48_000

/**
 * Listens to a rendered file's sound, all of it or a span of its frames: its loudness and true
 * peak, as `Movie.listen` measures a mix, and, given `transcribe`, the words a model hears in it,
 * phrase by phrase. A file has no lines to hold them against, nor voices apart from the music, so
 * how far each voice stands over the music isn't heard: only `Movie.listen`, from the film, says.
 */
export const listen = Effect.fn("Rendered.listen")(function* (
  rendered: Rendered,
  {
    span,
    transcribe,
  }: {
    readonly span?: { readonly startFrame: number; readonly durationInFrames: number } | undefined
    readonly transcribe?:
      | ((sounds: ReadonlyArray<Sound>) => Effect.Effect<ReadonlyArray<string>, SpeechError>)
      | undefined
  },
) {
  const startFrame = span?.startFrame ?? 0
  const endFrame = span === undefined ? rendered.frames : span.startFrame + span.durationInFrames
  if (endFrame > rendered.frames) return yield* outOfRange(endFrame - 1, rendered.frames)
  const silent: Listening = {
    loudness: Number.NEGATIVE_INFINITY,
    truePeak: Number.NEGATIVE_INFINITY,
    ...(transcribe === undefined ? {} : { phrases: [] }),
    warnings: [],
  }
  if (rendered.sound === undefined) return silent
  // Its sound as decoded starts where its stream does, which may be after the picture's first frame.
  const { start } = rendered.sound
  const whole = yield* Played.sound(rendered.file, rendered.seconds)
  const length = whole[0]?.length ?? 0
  // From when its first frame starts to when the frame after its last does, at the file's own times,
  // as samples of the sound: none before it starts, none after it ends.
  const sampleAt = (frame: number) =>
    Math.min(length, Math.max(0, Math.round((timeOf(rendered, frame) - start) * sampleRate)))
  const first = span === undefined ? 0 : sampleAt(startFrame)
  const past = span === undefined ? length : sampleAt(endFrame)
  const channels = whole.map((channel) => channel.subarray(first, past))
  const loudness = Meter.integrated(channels.map(Meter.kWeighted))
  const truePeak = Meter.truePeak(channels)

  const phrases =
    transcribe === undefined
      ? undefined
      : yield* Effect.gen(function* () {
          const left = channels[0] ?? new Float32Array(0)
          const right = channels[1] ?? left
          const mono = Float32Array.from(left, (sample, index) => (sample + (right[index] ?? sample)) / 2)
          const stretches = stretchesOf(mono, sampleRate)
          // A little round each one's edges, as a line is heard.
          const margin = Math.round(sampleRate * 0.15)
          const written = yield* transcribe(
            stretches.map(({ from, to }) => ({
              samples: mono.subarray(Math.max(0, from - margin), Math.min(mono.length, to + margin)),
              sampleRate,
            })),
          )
          // When a sample of what's listened to plays, in seconds into the file: a phrase's time is
          // its sound's, which may run on after the picture ends.
          const secondsOf = (sample: number) => start + (first + sample) / sampleRate
          // The frames it's heard over, at the file's own times: after the picture ends, the last
          // frame, which stays on screen, and never one the file doesn't have.
          const last = rendered.frames - 1
          const frameOf = (sample: number) => Math.min(last, frameAt(rendered, secondsOf(sample)))
          return stretches.flatMap(({ from, to }, index): ReadonlyArray<Phrase> => {
            const text = written[index]?.trim() ?? ""
            const startFrame = frameOf(from)
            const seconds = secondsOf(from)
            return text === ""
              ? []
              : [
                  {
                    startFrame,
                    endFrame: Math.min(rendered.frames, Math.max(startFrame + 1, frameAt(rendered, secondsOf(to)))),
                    seconds: Math.round(seconds * 1000) / 1000,
                    timecode: timecodeAt(rendered, seconds),
                    text,
                  },
                ]
          })
        })

  const warnings: Array<Film.Warning> = []
  const opening = Film.FrameIndex.make(startFrame)
  const platform = MovieInternal.platformLoudness
  if (span === undefined && Number.isFinite(loudness) && Math.abs(loudness - platform) > 4) {
    warnings.push({
      frame: opening,
      message:
        `It's ${loudness.toFixed(1)} LUFS; platforms play videos at about ${platform}, ` +
        (loudness > platform ? "so they'll turn it down" : "so it will sound quiet next to others") +
        `: render it with --loudness ${platform}`,
    })
  }
  if (truePeak > -1) {
    warnings.push({
      frame: opening,
      message: `Its true peak is ${truePeak.toFixed(1)} dBTP, over −1: a platform encoding it again may clip it. Turn the loudest sounds down`,
    })
  }
  const listening: Listening = { loudness, truePeak, ...(phrases === undefined ? {} : { phrases }), warnings }
  return listening
})
