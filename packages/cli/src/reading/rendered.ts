import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Composition from "@corte/core/Composition"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Meter from "@corte/core/internal/loudness"
import * as Rate from "@corte/core/internal/rate"
import * as Moment from "@corte/core/Moment"
import type * as Speech from "@corte/core/Speech"
import * as Media from "./media.ts"
import * as Played from "./played.ts"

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
  readonly width: number
  readonly height: number
  /**
   * The rate its frames are counted at, for positions and timecodes: its own, or, when it isn't a
   * rate corte keeps exactly, such as a screen recording's 29.83, the whole number nearest it.
   */
  readonly fps: Moment.FrameRate
  /** How many frames it has. */
  readonly frames: number
  /** Its length in seconds. */
  readonly seconds: number
  /** Whether it carries sound. */
  readonly sounds: boolean
}

/** What the file is: its size, its frames and rate, and whether it carries sound. */
export const open = Effect.fn("Rendered.open")(function* (file: string) {
  const media = yield* Media.probe(file)
  if (media.kind === "image") return yield* new Media.MediaError({ file, reason: "it's a picture, not a video" })
  const exact = media.exactRate ?? 30
  const fps = Moment.FrameRate.make(Rate.snap(exact) ?? Math.max(1, Math.round(exact)))
  const seconds = media.seconds ?? 0
  // The header's count when it gives one, as an MP4's does; counted otherwise, not guessed from
  // the file's length, which its sound may set.
  const frames = media.frames ?? (yield* Media.count(file))
  if (frames < 1) return yield* new Media.MediaError({ file, reason: "it has no frames" })
  const rendered: Rendered = {
    file,
    width: media.width,
    height: media.height,
    fps,
    frames,
    seconds: seconds > 0 ? seconds : frames / exact,
    sounds: yield* Played.sounds(file),
  }
  return rendered
})

/** A frame of the file as a person reads it: `00:00:02:00 · frame 48`. */
export const label = (frame: number, fps: Moment.FrameRate) =>
  `${Moment.formatTimecode(Moment.fromFrameUnsafe(frame, fps), fps)}  ·  frame ${frame}`

/** A frame that isn't in the file, as a composition's sheet says it. */
export const outOfRange = (frame: number, frames: number) =>
  new Composition.FrameError({ reason: new Composition.FrameOutOfRangeError({ frame, durationInFrames: frames }) })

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

/** A phrase a model heard in the file, from the frame it starts on to the one it ends before. */
export interface Phrase {
  readonly startFrame: number
  readonly endFrame: number
  readonly text: string
}

/** What `corte listen` hears of a rendered file. */
export interface Listening {
  readonly loudness: number
  readonly truePeak: number
  /** What a model heard, phrase by phrase, when one was given to hear it. */
  readonly phrases?: ReadonlyArray<Phrase> | undefined
  readonly warnings: ReadonlyArray<Composition.Warning>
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
      | ((sounds: ReadonlyArray<Speech.Sound>) => Effect.Effect<ReadonlyArray<string>, Speech.SpeechError>)
      | undefined
  },
) {
  const { fps } = rendered
  const startFrame = span?.startFrame ?? 0
  const endFrame = span === undefined ? rendered.frames : span.startFrame + span.durationInFrames
  if (endFrame > rendered.frames) return yield* outOfRange(endFrame - 1, rendered.frames)
  const silent: Listening = {
    loudness: Number.NEGATIVE_INFINITY,
    truePeak: Number.NEGATIVE_INFINITY,
    ...(transcribe === undefined ? {} : { phrases: [] }),
    warnings: [],
  }
  if (!rendered.sounds) return silent
  const whole = yield* Played.sound(rendered.file, rendered.seconds)
  const from = Rate.firstSample(startFrame, sampleRate, fps)
  const to = span === undefined ? (whole[0]?.length ?? 0) : Rate.firstSample(endFrame, sampleRate, fps)
  const channels = whole.map((channel) => channel.subarray(from, to))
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
          const frameOf = (sample: number) => startFrame + Math.floor((sample * fps) / sampleRate)
          return stretches.flatMap(({ from, to }, index): ReadonlyArray<Phrase> => {
            const text = written[index]?.trim() ?? ""
            return text === ""
              ? []
              : [{ startFrame: frameOf(from), endFrame: Math.max(frameOf(from) + 1, frameOf(to)), text }]
          })
        })

  const warnings: Array<Composition.Warning> = []
  const first = Composition.FrameIndex.make(startFrame)
  const platform = MovieInternal.platformLoudness
  if (span === undefined && Number.isFinite(loudness) && Math.abs(loudness - platform) > 4) {
    warnings.push({
      frame: first,
      message:
        `It's ${loudness.toFixed(1)} LUFS; platforms play videos at about ${platform}, ` +
        (loudness > platform ? "so they'll turn it down" : "so it will sound quiet next to others") +
        `: render it with --loudness ${platform}`,
    })
  }
  if (truePeak > -1) {
    warnings.push({
      frame: first,
      message: `Its true peak is ${truePeak.toFixed(1)} dBTP, over −1: a platform encoding it again may clip it. Turn the loudest sounds down`,
    })
  }
  const listening: Listening = { loudness, truePeak, ...(phrases === undefined ? {} : { phrases }), warnings }
  return listening
})
