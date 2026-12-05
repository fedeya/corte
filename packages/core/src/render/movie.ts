import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as PlatformError from "effect/PlatformError"
import * as Ref from "effect/Ref"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Sink from "effect/Sink"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { linesHeard, recordingsHeard, soundtrack as clipsOf } from "../internal/film-sound.ts"
import { FfmpegUnavailableError } from "../internal/ffmpeg.ts"
import * as Loudness from "../internal/loudness.ts"
import { findScene } from "../internal/scenes.ts"
import * as Rate from "../internal/rate.ts"
import { read as readWav } from "../internal/wav.ts"
import * as Words from "../internal/words.ts"
import type { Sound, SpeechError } from "../speech/synthesizer.ts"
import * as Composition from "../composition.ts"
import * as Output from "./output.ts"
import { type DrawError, Rasterizer } from "./rasterizer.ts"
import * as Soundtrack from "./soundtrack.ts"

/**
 * What a movie is written as, from its file's extension: H.264 MP4, ProRes 4444 MOV and VP9 WebM
 * (both keep transparency, for overlays), or an animated GIF.
 *
 * @category rendering
 */
export const Format = Schema.Literals(["mp4", "mov", "webm", "gif"])
export type Format = typeof Format.Type

/**
 * The format an output path asks for, by its extension; `undefined` for one corte can't write.
 *
 * @category rendering
 */
export const formatOf = (output: string): Format | undefined => {
  const extension = /\.([a-z0-9]+)$/i.exec(output)?.[1]?.toLowerCase()
  return extension === "mp4" || extension === "mov" || extension === "webm" || extension === "gif"
    ? extension
    : undefined
}

/**
 * Formats that carry an alpha channel: their frames are rasterized over transparency, not black.
 *
 * @category rendering
 */
export const transparent = (format: Format) => format === "mov" || format === "webm"

// Why FFmpeg didn't write the movie.

/**
 * The output's extension isn't `.mp4`, `.mov`, `.webm` or `.gif`.
 *
 * @category errors
 */
export class UnsupportedFormatError extends Schema.TaggedError<UnsupportedFormatError>(
  "corte/Movie/UnsupportedFormatError",
)("UnsupportedFormatError", { output: Schema.String }) {
  override get message(): string {
    return `Cannot tell the format of ${this.output}: use .mp4, .mov, .webm or .gif`
  }
}

/**
 * The format needs an even width and height, and the composition's aren't.
 *
 * @category errors
 */
export class OddDimensionsError extends Schema.TaggedError<OddDimensionsError>("corte/Movie/OddDimensionsError")(
  "OddDimensionsError",
  { format: Format, width: Schema.Int, height: Schema.Int },
) {
  override get message(): string {
    return `${this.format.toUpperCase()} needs even dimensions; got ${this.width}×${this.height}`
  }
}

export { FfmpegUnavailableError }

/**
 * FFmpeg exited with an error, or stopped taking frames: `log` holds the end of what it printed.
 *
 * @category errors
 */
export class FfmpegFailedError extends Schema.TaggedError<FfmpegFailedError>("corte/Movie/FfmpegFailedError")(
  "FfmpegFailedError",
  {
    exitCode: Schema.optionalKey(Schema.Int),
    /** The end of FFmpeg's log. */
    log: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.exitCode === undefined
      ? `FFmpeg did not finish: ${this.log}`
      : `FFmpeg exited with code ${this.exitCode}.\n${this.log}`
  }
}

/**
 * A frame's pixels aren't `width` by `height` of RGBA.
 *
 * @category errors
 */
export class WrongFrameSizeError extends Schema.TaggedError<WrongFrameSizeError>("corte/Movie/WrongFrameSizeError")(
  "WrongFrameSizeError",
  { frame: Schema.Int, bytes: Schema.Int, expected: Schema.Int },
) {
  override get message(): string {
    return `Frame ${this.frame} has ${this.bytes} bytes; expected ${this.expected} bytes of RGBA`
  }
}

/**
 * The frame stream ended early, or ran past the movie's length.
 *
 * @category errors
 */
export class WrongFrameCountError extends Schema.TaggedError<WrongFrameCountError>("corte/Movie/WrongFrameCountError")(
  "WrongFrameCountError",
  { received: Schema.Int, expected: Schema.Int },
) {
  override get message(): string {
    const given = this.received > this.expected ? "ran past them" : `ended after ${this.received}`
    return `The movie has ${this.expected} frames, and its frame stream ${given}: draw the frames of the scene and span it's written for`
  }
}

/**
 * A frame given to `Movie.sink` isn't the one it writes next: `Movie.frames` drew another scene or
 * span than the sink was given.
 *
 * @category errors
 */
export class UnexpectedFrameError extends Schema.TaggedError<UnexpectedFrameError>("corte/Movie/UnexpectedFrameError")(
  "UnexpectedFrameError",
  { expected: Schema.Int, received: Schema.Int },
) {
  override get message(): string {
    return `Movie.sink writes frame ${this.expected} next and was given frame ${this.received}: give Movie.frames the scene and span you give Movie.sink`
  }
}

/**
 * A frame given to `Movie.sink` was drawn for another format: over black for a MOV or a WebM, which
 * keep what nothing draws on transparent, or transparent for an MP4 or a GIF, which can't.
 *
 * @category errors
 */
export class WrongTransparencyError extends Schema.TaggedError<WrongTransparencyError>(
  "corte/Movie/WrongTransparencyError",
)("WrongTransparencyError", { output: Schema.String, frame: Schema.Int, transparent: Schema.Boolean }) {
  override get message(): string {
    return this.transparent
      ? `${this.output} can't keep transparency, and frame ${this.frame} was drawn transparent: leave transparent out of Movie.frames`
      : `${this.output} keeps transparency, and frame ${this.frame} was drawn over black: give Movie.frames { transparent: true }`
  }
}

/**
 * The movie couldn't be written: its format, its size, FFmpeg, or the frames it was given. `reason`
 * says which.
 *
 * @category errors
 */
export class EncoderError extends Schema.TaggedError<EncoderError>("corte/Movie/EncoderError")("EncoderError", {
  reason: Schema.Union([
    UnsupportedFormatError,
    OddDimensionsError,
    FfmpegUnavailableError,
    FfmpegFailedError,
    WrongFrameSizeError,
    WrongFrameCountError,
    UnexpectedFrameError,
    WrongTransparencyError,
  ]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

const encoderError = (reason: EncoderError["reason"]) => new EncoderError({ reason })

const timings = (stderr: string) => {
  const match = /bench:\s+utime=([\d.]+)s stime=([\d.]+)s rtime=([\d.]+)s/.exec(stderr)
  if (match === null) return undefined
  const [, user, system, wall] = match
  return { cpuSeconds: Number(user) + Number(system), wallSeconds: Number(wall) }
}

const describe = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

// Frames are sRGB. FFmpeg turns RGB into YUV with BT.601's matrix unless told otherwise and marks
// no colour space, so a player that takes an HD film for BT.709, as most do, showed #FF0000 as
// (255, 24, 0), and Apple's players lifted a mid grey of 128 to 138 under BT.709's transfer curve.
// Convert with BT.709's matrix into the limited range, and mark the primaries as BT.709 and the
// curve as sRGB's, which the samples still follow. The marks go on the frames: there, they win over
// FFmpeg's own -color_* options.
const bt709 = [
  "-vf",
  "setparams=color_primaries=bt709:color_trc=iec61966-2-1,scale=out_color_matrix=bt709:out_range=tv",
]

const videoArgs = (format: Format): ReadonlyArray<string> => {
  switch (format) {
    case "mp4":
      return [
        ...bt709,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
      ]
    case "mov":
      return [
        ...bt709,
        "-c:v",
        "prores_ks",
        "-profile:v",
        "4444",
        "-pix_fmt",
        "yuva444p10le",
        "-vendor",
        "apl0",
        "-f",
        "mov",
      ]
    case "webm":
      return [
        ...bt709,
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-crf",
        "28",
        "-b:v",
        "0",
        "-row-mt",
        "1",
        "-deadline",
        "good",
        "-cpu-used",
        "4",
        "-auto-alt-ref",
        "0",
        "-f",
        "webm",
      ]
    case "gif":
      return ["-f", "gif"]
  }
}

const decodeSpec = Schema.decodeUnknownEffect(Composition.Spec)

/**
 * What `Movie.write` writes a movie from: its format, the path, the RGBA frames in order, its sound
 * and its title.
 *
 * @category rendering
 */
export interface WriteOptions<E> {
  /**
   * Its format and length: a prepared composition's `video`, or one written as numbers,
   * `{ width: 1920, height: 1080, fps: 30000 / 1001, durationInFrames: 90 }`, decoded here.
   */
  readonly video: typeof Composition.Spec.Encoded
  readonly output: string
  readonly frames: Stream.Stream<Uint8Array, E>
  /**
   * A WAV laid under the picture, such as `Movie.soundtrack` writes: cut to the picture's length, or
   * padded with silence to it. Without one the movie is silent, as a GIF always is.
   */
  readonly soundtrack?: string | undefined
  readonly title?: string | undefined
}

/**
 * Fails with the frame stream's own error when it stops early, with an `EncoderError` when FFmpeg
 * does, and with a `SchemaError` for a `video` that doesn't decode, such as `fps: 29.97`.
 *
 * @category rendering
 */
export const write = Effect.fn("Movie.write")(function* <E>({
  video,
  output,
  frames,
  soundtrack,
  title,
}: WriteOptions<E>) {
  const { width, height, fps, durationInFrames } = yield* decodeSpec(video)
  const format = formatOf(output)
  if (format === undefined) return yield* encoderError(new UnsupportedFormatError({ output }))
  if ((format === "mp4" || format === "webm") && (width % 2 !== 0 || height % 2 !== 0)) {
    return yield* encoderError(new OddDimensionsError({ format, width, height }))
  }

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* Output.publish(
    output,
    Effect.fnUntraced(function* (temporary) {
      const path = yield* Path.Path
      // GIFs have no sound; the others take the soundtrack in their own codec, as long as the picture.
      const samples = Rate.firstSample(durationInFrames, sampleRate, fps)
      const sound =
        format === "gif" || soundtrack === undefined
          ? { inputs: [], output: ["-an"] }
          : {
              inputs: ["-i", path.resolve(soundtrack)],
              output: [
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-af",
                `aresample=${sampleRate},apad=whole_len=${samples},atrim=end_sample=${samples}`,
                ...(format === "webm"
                  ? ["-c:a", "libopus", "-b:a", "160k"]
                  : // Preserve sample-accurate audio duration in the MP4 and MOV edit lists.
                    ["-c:a", "aac", "-b:a", "192k", "-movie_timescale", String(sampleRate)]),
              ],
            }
      const frameBytes = width * height * 4
      const supplied = yield* Ref.make(0)
      const frameFailure = yield* Ref.make(Option.none<Cause.Cause<E | EncoderError>>())
      const stdin = frames.pipe(
        Stream.mapEffect(
          Effect.fnUntraced(function* (bytes) {
            const index = yield* Ref.get(supplied)
            if (bytes.byteLength !== frameBytes) {
              return yield* encoderError(
                new WrongFrameSizeError({ frame: index, bytes: bytes.byteLength, expected: frameBytes }),
              )
            }
            if (index === durationInFrames) {
              return yield* encoderError(new WrongFrameCountError({ received: index + 1, expected: durationInFrames }))
            }
            yield* Ref.set(supplied, index + 1)
            return bytes
          }),
        ),
        // The process API takes only PlatformError on stdin; keep the original to report it unchanged,
        // whole: a failure of a stream run into a Sink reaches here as a defect that Stream.run restores.
        Stream.tapCause((cause) => Ref.set(frameFailure, Option.some(cause))),
        Stream.mapError((cause) =>
          PlatformError.systemError({
            _tag: "Unknown",
            module: "Movie",
            method: "feedFrames",
            description: describe(cause),
            cause,
          }),
        ),
      )

      // A GIF needs a palette made from all its frames, so FFmpeg holds them until the end.
      const picture =
        format === "gif"
          ? [
              "-filter_complex",
              "[0:v]split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
            ]
          : []
      const command = ChildProcess.make(
        "ffmpeg",
        [
          "-hide_banner",
          "-loglevel",
          "info",
          "-nostats",
          "-benchmark",
          "-nostdin",
          "-y",
          ...(sound.inputs.length === 0 ? [] : ["-xerror"]),
          "-f",
          "rawvideo",
          "-pixel_format",
          "rgba",
          "-video_size",
          `${width}x${height}`,
          "-framerate",
          // The rate as a ratio, `30000/1001`, so FFmpeg keeps it exactly.
          Rate.ratio(fps),
          "-i",
          "pipe:0",
          ...sound.inputs,
          ...picture,
          ...sound.output,
          ...(title === undefined ? [] : ["-metadata", `title=${title}`]),
          "-threads",
          "4",
          ...videoArgs(format),
          temporary,
        ],
        { stdin, stdout: "ignore", forceKillAfter: "2 seconds" },
      )

      const child = yield* spawner
        .spawn(command)
        .pipe(Effect.mapError((cause) => encoderError(new FfmpegUnavailableError({ tool: "ffmpeg", cause }))))
      const [status, stderr] = yield* Effect.all(
        [
          Effect.exit(child.exitCode),
          child.stderr.pipe(
            Stream.decodeText(),
            Stream.runFold(
              () => "",
              (tail, part) => (tail + part).slice(-8192),
            ),
          ),
        ],
        { concurrency: 2 },
      )
      const stopped = yield* Ref.get(frameFailure)
      if (Option.isSome(stopped)) return yield* Effect.failCause(stopped.value)
      const log = stderr.trim().split("\n").slice(-8).join("\n")
      if (Exit.isFailure(status)) {
        return yield* encoderError(new FfmpegFailedError({ log, cause: Cause.squash(status.cause) }))
      }
      if (status.value !== 0) return yield* encoderError(new FfmpegFailedError({ exitCode: status.value, log }))
      const received = yield* Ref.get(supplied)
      if (received !== durationInFrames) {
        return yield* encoderError(new WrongFrameCountError({ received, expected: durationInFrames }))
      }
      return timings(stderr)
    }, Effect.scoped),
  )
})

type Written = ReturnType<typeof write<never>>

type Mixed = ReturnType<typeof mixed<never>>

/**
 * What a movie goes through FFmpeg for: `mix` mixes a film's sound into a WAV, which lasts as long
 * as the Scope, or gives none when it plays nothing, and `write` encodes an RGBA frame stream with
 * that soundtrack under it.
 *
 * `write` fails as its frame stream does, cause and all. In `Movie.sink`, that stream's failure
 * arrives as a defect that `Stream.run` turns back into the failure it was, so an `Encoder` of your
 * own passes the stream's causes on unchanged rather than catching its defects.
 *
 * @category services
 */
export class Encoder extends Context.Service<
  Encoder,
  {
    readonly write: <E>(options: WriteOptions<E>) => Effect.Effect<Effect.Success<Written>, E | Effect.Error<Written>>
    readonly mix: <E>(
      prepared: Composition.Prepared<E>,
      segment?: Span,
    ) => Effect.Effect<Effect.Success<Mixed>, Effect.Error<Mixed>, Scope.Scope>
  }
>()("corte/Movie/Encoder") {
  static readonly layer = Layer.effect(
    Encoder,
    Effect.gen(function* () {
      const platform = yield* Effect.context<
        ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
      >()
      return Encoder.of({
        write: <E>(options: WriteOptions<E>) => write(options).pipe(Effect.provideContext(platform)),
        mix: <E>(prepared: Composition.Prepared<E>, segment?: Span) =>
          mixed(prepared, segment).pipe(Effect.provideContext(platform)),
      })
    }),
  )
}

/**
 * A stretch of frames: `durationInFrames` of them from `startFrame`.
 *
 * @category rendering
 */
export interface Span {
  readonly startFrame: number
  readonly durationInFrames: number
}

/**
 * The frames a render or a soundtrack covers, in the composition's own: a scene's, a span of the
 * composition's or of that scene's, or all of them (`undefined`). A span that runs outside fails
 * with the frame that's out of range.
 *
 * @category rendering
 */
export const select = Effect.fnUntraced(function* <E>(prepared: Composition.Prepared<E>, { scene, span }: Selection) {
  const named = scene === undefined ? undefined : yield* findScene(prepared.scenes, scene)
  if (span === undefined) return named
  const base = named ?? {
    startFrame: Composition.FrameIndex.make(0),
    durationInFrames: prepared.video.durationInFrames,
  }
  const outside =
    span.startFrame < 0 || !Number.isInteger(span.startFrame)
      ? span.startFrame
      : span.durationInFrames < 1 || !Number.isInteger(span.durationInFrames)
        ? span.startFrame
        : span.startFrame + span.durationInFrames > base.durationInFrames
          ? span.startFrame + span.durationInFrames - 1
          : undefined
  if (outside !== undefined) {
    return yield* new Composition.FrameError({
      reason: new Composition.FrameOutOfRangeError({ frame: outside, durationInFrames: base.durationInFrames }),
    })
  }
  return {
    startFrame: Composition.FrameIndex.make(base.startFrame + span.startFrame),
    durationInFrames: span.durationInFrames,
  }
})

/**
 * Movies rendered from consecutive parts of one composition, joined end to end without encoding
 * the picture again, with `soundtrack`, a WAV such as `soundtrack` writes, laid under them. It's how
 * `corte render --processes` puts together what its processes render. MP4, MOV and WebM; a GIF's
 * palette comes from all of its frames, so it renders in one piece.
 *
 * @category rendering
 */
export const join = Effect.fn("Movie.join")(function* (
  parts: readonly [string, ...Array<string>],
  {
    output,
    soundtrack: sound,
    title,
  }: { readonly output: string; readonly soundtrack?: string | undefined; readonly title?: string | undefined },
) {
  const format = formatOf(output)
  if (format === undefined || format === "gif") return yield* encoderError(new UnsupportedFormatError({ output }))
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  return yield* Output.publish(
    output,
    Effect.fnUntraced(function* (temporary) {
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-join-" })
      const list = path.join(directory, "parts.txt")
      // The concat demuxer's own quoting: a quote inside a path closes, escapes and reopens.
      yield* fs.writeFileString(
        list,
        parts.map((part) => `file '${path.resolve(part).replaceAll("'", String.raw`'\''`)}'\n`).join(""),
      )
      const audio =
        sound === undefined
          ? ["-an"]
          : [
              "-map",
              "1:a:0",
              ...(format === "webm" ? ["-c:a", "libopus", "-b:a", "160k"] : ["-c:a", "aac", "-b:a", "192k"]),
            ]
      const command = ChildProcess.make(
        "ffmpeg",
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          "-y",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          list,
          ...(sound === undefined ? [] : ["-i", path.resolve(sound)]),
          "-map",
          "0:v:0",
          "-c:v",
          "copy",
          ...audio,
          ...(format === "mp4" ? ["-movflags", "+faststart"] : []),
          ...(title === undefined ? [] : ["-metadata", `title=${title}`]),
          "-f",
          format,
          temporary,
        ],
        { stdout: "ignore" },
      )
      const child = yield* spawner
        .spawn(command)
        .pipe(Effect.mapError((cause) => encoderError(new FfmpegUnavailableError({ tool: "ffmpeg", cause }))))
      const [code, stderr] = yield* Effect.all(
        [
          child.exitCode.pipe(
            Effect.mapError((cause) => encoderError(new FfmpegUnavailableError({ tool: "ffmpeg", cause }))),
          ),
          child.stderr.pipe(
            Stream.decodeText(),
            Stream.runFold(
              () => "",
              (tail, part) => (tail + part).slice(-8192),
            ),
            Effect.orElseSucceed(() => ""),
          ),
        ],
        { concurrency: 2 },
      )
      if (code !== 0) {
        return yield* encoderError(
          new FfmpegFailedError({ exitCode: code, log: stderr.trim().split("\n").slice(-8).join("\n") }),
        )
      }
    }, Effect.scoped),
  )
})

const sampleRate = 48_000
// What a prepared film plays, as clips for the mix: nothing for a composition drawn frame by frame.
const clipsOfPrepared = <E>(prepared: Composition.Prepared<E>): ReadonlyArray<Soundtrack.Clip> =>
  prepared.layout === undefined ? [] : clipsOf(prepared.layout, prepared.video.fps)

// The video a segment of a prepared composition is, and where it is in the whole.
const windowOf = <E>(prepared: Composition.Prepared<E>, segment: Span | undefined) => ({
  video: segment === undefined ? prepared.video : { ...prepared.video, durationInFrames: segment.durationInFrames },
  window:
    segment === undefined
      ? undefined
      : { startFrame: Composition.FrameIndex.make(segment.startFrame), totalFrames: prepared.video.durationInFrames },
})

// Mixes clips into a 16-bit WAV at `file`, as long as the segment.
const mixInto = Effect.fnUntraced(function* <E>(
  file: string,
  prepared: Composition.Prepared<E>,
  clips: ReadonlyArray<Soundtrack.Clip>,
  segment: Span | undefined,
) {
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const { inputs, filters } = yield* Soundtrack.ffmpegArgs({
    clips,
    directory: path.dirname(file),
    ...windowOf(prepared, segment),
  })
  // The mix numbers its clips from input 1, after the picture; a silent source stands in for it.
  const command = ChildProcess.make(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `anullsrc=r=${sampleRate}:cl=stereo`,
      ...inputs,
      ...filters,
      "-map",
      "[audio]",
      "-c:a",
      "pcm_s16le",
      "-f",
      "wav",
      file,
    ],
    { stdout: "ignore", stderr: "ignore" },
  )
  const code = yield* spawner
    .exitCode(command)
    .pipe(Effect.mapError((cause) => encoderError(new FfmpegUnavailableError({ tool: "ffmpeg", cause }))))
  if (code !== 0) {
    return yield* encoderError(new FfmpegFailedError({ exitCode: code, log: "while mixing the soundtrack" }))
  }
}, Effect.scoped)

/**
 * Where `Movie.soundtrack` writes the WAV, and which part of the film's sound: a scene's or a span's
 * only, as a movie of them would carry it, or all of it.
 *
 * @category rendering
 */
export interface SoundtrackOptions extends Selection {
  readonly output: string
}

/**
 * A film's mixed soundtrack as a 48 kHz WAV, as its movie would carry it: every sound and line it
 * plays, from the sample each starts on, the music ducked under the voices. Nothing, and `false`,
 * when it plays none, as a composition drawn frame by frame doesn't.
 *
 * @category rendering
 */
export const soundtrack = Effect.fn("Movie.soundtrack")(function* <E>(
  prepared: Composition.Prepared<E>,
  { output, scene, span }: SoundtrackOptions,
) {
  const segment = yield* select(prepared, { scene, span })
  const clips = clipsOfPrepared(prepared)
  if (clips.length === 0) return false
  return yield* Output.publish(output, (temporary) => Effect.as(mixInto(temporary, prepared, clips, segment), true))
})

// A prepared film's sound mixed into a WAV in a directory of its own, for as long as the Scope.
const mixed = Effect.fnUntraced(function* <E>(prepared: Composition.Prepared<E>, segment?: Span) {
  const clips = clipsOfPrepared(prepared)
  if (clips.length === 0) return Option.none<string>()
  const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({ prefix: "corte-mix-" })
  const file = (yield* Path.Path).join(directory, "soundtrack.wav")
  yield* mixInto(file, prepared, clips, segment)
  return Option.some(file)
})

// Rendering: a prepared composition, through the Rasterizer and the Encoder, to a movie.

/**
 * How many frames are built and rasterized at once. Frames still reach the encoder in order.
 *
 * @category rendering
 */
export const Concurrency = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }))
const decodeConcurrency = Schema.decodeUnknownEffect(Concurrency)

/**
 * One frame in flight per core, up to 16.
 *
 * @category rendering
 */
export const defaultConcurrency = Effect.sync(() =>
  Math.max(1, Math.min(16, globalThis.navigator?.hardwareConcurrency ?? 4)),
)

/**
 * The part of a composition a render covers, in its own frames: a scene's, a span of the
 * composition's or of that scene's, or all of it.
 *
 * @category rendering
 */
export interface Selection {
  readonly scene?: string | undefined
  /** Only these frames: of the composition, or of `scene` when one is named. */
  readonly span?: Span | undefined
}

/**
 * One frame of a render: where it is in the composition, and among the frames drawn, for a progress
 * bar; its RGBA pixels, `width × height × 4` bytes, transparent where nothing draws or over black;
 * and how long it took to build its Scene IR and to rasterize it.
 *
 * @category rendering
 */
export interface Frame {
  /** Its frame in the composition. */
  readonly frame: Composition.FrameIndex
  /** Its place among the frames drawn, from 0. */
  readonly index: number
  /** How many frames are drawn. */
  readonly count: number
  readonly rgba: Uint8Array
  /** Whether what nothing draws is left transparent, as `Movie.frames`' `transparent` asks. */
  readonly transparent: boolean
  readonly sceneMs: number
  readonly rasterMs: number
}

/**
 * How `Movie.frames` draws.
 *
 * @category rendering
 */
export interface FramesOptions extends Selection {
  /** Frames in flight at once; one per core by default. They still come out in order. */
  readonly concurrency?: number | undefined
  /**
   * Leaves what nothing draws on transparent, for a MOV or a WebM to keep. Without it, frames are
   * drawn over black, as an MP4 or a GIF shows them.
   */
  readonly transparent?: boolean | undefined
}

/**
 * A prepared composition's frames, built and rasterized by the `Rasterizer`, `concurrency` at once
 * and in order: all of them, or a `scene`'s or a `span`'s. Pipe them into `Movie.sink` to write a
 * movie, through whatever watches or changes them on the way, such as a progress bar's
 * `Stream.tap`; `Movie.render` does both at once.
 *
 * ```ts
 * import { Effect, Stream } from "effect"
 * import { Composition, Movie } from "corte"
 *
 * declare const prepared: Composition.Prepared<never>
 *
 * const film = Movie.frames(prepared).pipe(
 *   Stream.tap(({ frame }) => Effect.log(`frame ${frame}`)),
 *   Stream.run(Movie.sink(prepared, { output: "film.mp4" })),
 * )
 * ```
 *
 * @category rendering
 */
export const frames = <E>(
  prepared: Composition.Prepared<E>,
  options: FramesOptions = {},
): Stream.Stream<Frame, E | DrawError | Composition.FrameError | Schema.SchemaError, Rasterizer> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const rasterizer = yield* Rasterizer
      const parallel = yield* decodeConcurrency(options.concurrency ?? (yield* defaultConcurrency))
      const segment = yield* select(prepared, options)
      const canvas = yield* rasterizer.prepare(prepared.assets)
      const startFrame = segment?.startFrame ?? 0
      const count = segment?.durationInFrames ?? prepared.video.durationInFrames
      const transparent = options.transparent === true
      const background = transparent ? {} : { background: "#000000" }
      const draw = Effect.fnUntraced(function* (index: number) {
        const frame = Composition.FrameIndex.make(startFrame + index)
        const [sceneTime, scene] = yield* Effect.timed(prepared.sceneAt(frame))
        const [rasterTime, rgba] = yield* Effect.timed(
          canvas
            .rgba(scene, background)
            .pipe(
              Effect.catchTag(["OutOfReachError", "TextWithoutFontError"], (error) =>
                Effect.fail(error.inFrame(frame)),
              ),
            ),
        )
        const drawn: Frame = {
          frame,
          index,
          count,
          rgba,
          transparent,
          sceneMs: Duration.toMillis(sceneTime),
          rasterMs: Duration.toMillis(rasterTime),
        }
        return drawn
      })
      // Ordered concurrency keeps at most `parallel` frames in flight, behind whoever pulls them.
      return Stream.range(0, count - 1, 1).pipe(Stream.mapEffect(draw, { concurrency: parallel }))
    }),
  ).pipe(Stream.withSpan("Movie.frames"))

/**
 * How `Movie.sink` writes: where, in the format the extension asks for, which part of the
 * composition its frames are, and whether with sound.
 *
 * @category rendering
 */
export interface SinkOptions extends Selection {
  readonly output: string
  readonly title?: string | undefined
  /** `false` leaves the sound out, for parts whose soundtrack is laid under them when they're joined. */
  readonly audio?: boolean | undefined
}

/**
 * What FFmpeg reports it took to encode a movie, when it does.
 *
 * @category rendering
 */
export type EncoderTimings = Effect.Success<Written>

/**
 * Writes the frames it's given as a movie of a prepared composition, with its mixed sound under
 * them, through the `Encoder`: the frames of the part of it `scene` and `span` select, in order and
 * drawn for its format, as `Movie.frames` gives them for the same selection, transparent for a MOV
 * or a WebM. A frame out of place fails with `UnexpectedFrameError`, one drawn for another format
 * with `WrongTransparencyError`, and too few or too many with `WrongFrameCountError`. Ends with what
 * FFmpeg reports it took.
 *
 * @category rendering
 */
export const sink = <E>(
  prepared: Composition.Prepared<E>,
  options: SinkOptions,
): Sink.Sink<
  EncoderTimings,
  Pick<Frame, "frame" | "rgba" | "transparent">,
  never,
  EncoderError | Composition.FrameError | Effect.Error<Written>,
  Encoder
> =>
  Sink.fromTransform((upstream) =>
    Effect.gen(function* () {
      const encoder = yield* Encoder
      const { output, title, audio = true } = options
      const format = formatOf(output)
      if (format === undefined) return yield* encoderError(new UnsupportedFormatError({ output }))
      const segment = yield* select(prepared, options)
      const { video } = windowOf(prepared, segment)
      const sound = audio && format !== "gif" ? yield* encoder.mix(prepared, segment) : Option.none<string>()
      const startFrame = segment?.startFrame ?? 0
      const kept = transparent(format)
      const given = yield* Ref.make(0)
      // Each frame is the one the movie has next, drawn for its format, and they're all there.
      const pictures = Stream.fromPull(Effect.succeed(upstream)).pipe(
        Stream.mapEffect(({ frame, rgba, transparent: drawn }) =>
          Effect.flatMap(
            Ref.getAndUpdate(given, (count) => count + 1),
            (index) =>
              index === video.durationInFrames
                ? Effect.fail(
                    encoderError(new WrongFrameCountError({ received: index + 1, expected: video.durationInFrames })),
                  )
                : frame !== startFrame + index
                  ? Effect.fail(
                      encoderError(new UnexpectedFrameError({ expected: startFrame + index, received: frame })),
                    )
                  : drawn !== kept
                    ? Effect.fail(encoderError(new WrongTransparencyError({ output, frame, transparent: drawn })))
                    : Effect.succeed(rgba),
          ),
        ),
        Stream.concat(
          Stream.unwrap(
            Effect.map(Ref.get(given), (received) =>
              received === video.durationInFrames
                ? Stream.empty
                : Stream.fail(encoderError(new WrongFrameCountError({ received, expected: video.durationInFrames }))),
            ),
          ),
        ),
      )
      const timings = yield* encoder.write({
        video,
        output,
        frames: pictures,
        soundtrack: Option.getOrUndefined(sound),
        title,
      })
      const end: Sink.End<EncoderTimings> = [timings]
      return end
    }).pipe(Effect.scoped),
  )

/**
 * How `Movie.render` renders: `Movie.sink`'s options and `Movie.frames`' concurrency.
 *
 * @category rendering
 */
export interface RenderOptions extends SinkOptions {
  /** Frames in flight at once; one per core by default. */
  readonly concurrency?: number | undefined
}

/**
 * Renders a prepared composition to a movie, in the format `output`'s extension asks for: its
 * frames, as `Movie.frames` draws them, written by `Movie.sink` with its mixed sound. `scene` and
 * `span` render part of it. Returns how long each stage took.
 *
 * @category rendering
 */
export const render = Effect.fn("Movie.render")(function* <E>(
  prepared: Composition.Prepared<E>,
  options: RenderOptions,
) {
  const rasterizer = yield* Rasterizer
  const format = formatOf(options.output)
  if (format === undefined) return yield* encoderError(new UnsupportedFormatError({ output: options.output }))
  const parallel = yield* decodeConcurrency(options.concurrency ?? (yield* defaultConcurrency))
  // Stage times add up across concurrent frames, so they can exceed the wall time.
  const stages = yield* Ref.make({ sceneMs: 0, rasterMs: 0 })
  const drawn = frames(prepared, { ...options, concurrency: parallel, transparent: transparent(format) }).pipe(
    Stream.tap(({ sceneMs, rasterMs }) =>
      Ref.update(stages, (sum) => ({ sceneMs: sum.sceneMs + sceneMs, rasterMs: sum.rasterMs + rasterMs })),
    ),
  )
  // The sound is mixed first, into a WAV the encoder lays under the picture: the wall time counts both.
  const [wallTime, timings] = yield* Effect.timed(Stream.run(drawn, sink(prepared, options)))
  return {
    ...(yield* Ref.get(stages)),
    wallMs: Duration.toMillis(wallTime),
    encoder: timings,
    backend: rasterizer.backend,
    concurrency: parallel,
  }
})

// Listening: the mix measured as platforms and ears take it.

/**
 * What a voice line and a recording heard as dialogue share: where they play, how far they stand over
 * what's under them, and what a model wrote down of them.
 *
 * @category listening
 */
export interface Audible {
  /** Where it plays, in the frames of what was listened to. */
  readonly startFrame: number
  readonly endFrame: number
  /** Its loudness, and that of everything under it while it speaks, in LUFS. */
  readonly voice: number
  readonly under: number
  /** How far the voice stands over what's under it, in dB: under 6 it's hard to make out. */
  readonly margin: number
  /** What a model that hears wrote down from the finished mix, when one listened. */
  readonly transcript?: string
}

/**
 * A voice line, as the finished mix lets it be heard.
 *
 * @category listening
 */
export interface HeardLine extends Audible {
  readonly _tag: "Line"
  readonly speaker?: string
  /** What it says. */
  readonly text: string
  /** The share of the line's words the model got, from 0 to 1, when one listened. */
  readonly understood?: number
}

/**
 * A recording played as dialogue, footage's sound or a sound with the dialogue role, as the finished
 * mix lets it be heard: measured as a line is. Its words aren't known, so what a model hears of it is
 * written down and not compared.
 *
 * @category listening
 */
export interface HeardRecording extends Audible {
  readonly _tag: "Recording"
  /** The sound's name, or the video's for footage. */
  readonly name: string
}

/**
 * What `listen` hears as dialogue: a voice line or a recording, told apart by `_tag`.
 *
 * @category listening
 */
export type Heard = HeardLine | HeardRecording

/**
 * A composition's sound, measured: the whole mix, every voice line, and what's likely wrong.
 *
 * @category listening
 */
export interface Listening {
  /** Integrated loudness of the mix, in LUFS, as platforms measure it before they turn videos up or down. */
  readonly loudness: number
  /**
   * Its true peak, in dBTP: the loudest point between samples too, as BS.1770 measures it, which an
   * encoder can reach. Over −1, a platform's AAC may clip it.
   */
  readonly truePeak: number
  readonly lines: ReadonlyArray<Heard>
  readonly warnings: ReadonlyArray<Composition.Warning>
}

/**
 * Under this many dB over what plays under it, a line is hard to make out.
 *
 * @category listening
 */
export const clearMargin = 6
/**
 * Platforms play videos at about this loudness, in LUFS.
 *
 * @category listening
 */
export const platformLoudness = -14

/**
 * What `Movie.listen` listens to, a scene's or a span's mix or all of it, and who writes down what
 * each line says, such as `Speech.Transcriber`'s `transcribe`.
 *
 * @category listening
 */
export interface ListenOptions extends Selection {
  readonly transcribe?:
    | ((sounds: ReadonlyArray<Sound>) => Effect.Effect<ReadonlyArray<string>, SpeechError>)
    | undefined
}

/**
 * Listens to a film's mix, or a scene's, or a span's, as a movie of it would carry it. Measures its
 * loudness, and how far every line stands over the music and sounds under it, from the voices and
 * the rest mixed apart, the music ducked as it is in the mix. With `transcribe`, such as
 * `Speech.Transcriber`'s, a model that hears writes down each line from the finished mix, and
 * `understood` says how much of what the line says came through. A recording played as dialogue is
 * heard too, as a `HeardRecording`, unless it says nothing there. Voices are measured together, so a
 * line said over another voice stands over the music and sounds alone: what the model hears of it
 * is what shows the clash. The warnings say which lines are buried or misheard, and when the mix is
 * far from what platforms play at.
 *
 * @category listening
 */
export const listen = Effect.fn("Movie.listen")(function* <E>(
  prepared: Composition.Prepared<E>,
  { scene, span, transcribe }: ListenOptions = {},
) {
  const segment = yield* select(prepared, { scene, span })
  const { layout } = prepared
  const clips = clipsOfPrepared(prepared)
  const silent: Listening = {
    loudness: Number.NEGATIVE_INFINITY,
    truePeak: Number.NEGATIVE_INFINITY,
    lines: [],
    warnings: [],
  }
  if (layout === undefined || clips.length === 0) return silent
  const { fps } = prepared.video
  const { video, window } = windowOf(prepared, segment)
  const offset = segment?.startFrame ?? 0
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-listen-" })
  const { inputs, filters } = yield* Soundtrack.ffmpegArgs({ clips, video, window, directory, stems: true })
  const stems = ["audio", "voice", "under"] as const
  const files = {
    audio: path.join(directory, "audio.wav"),
    voice: path.join(directory, "voice.wav"),
    under: path.join(directory, "under.wav"),
  }
  const command = ChildProcess.make(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `anullsrc=r=${sampleRate}:cl=stereo`,
      ...inputs,
      ...filters,
      ...stems.flatMap((stem) => ["-map", `[${stem}]`, "-c:a", "pcm_f32le", "-f", "wav", files[stem]]),
    ],
    { stdout: "ignore", stderr: "ignore" },
  )
  const code = yield* spawner
    .exitCode(command)
    .pipe(Effect.mapError((cause) => encoderError(new FfmpegUnavailableError({ tool: "ffmpeg", cause }))))
  if (code !== 0) {
    return yield* encoderError(
      new FfmpegFailedError({ exitCode: code, log: "while mixing the voices and the rest apart" }),
    )
  }
  const [mix, voice, under] = yield* Effect.forEach(stems, (stem) =>
    fs.readFile(files[stem]).pipe(
      Effect.flatMap((bytes) => {
        const wav = readWav(bytes)
        return wav === undefined
          ? Effect.fail(encoderError(new FfmpegFailedError({ log: `FFmpeg wrote a ${stem} track corte can't read` })))
          : Effect.succeed(wav.channels)
      }),
    ),
  )
  if (mix === undefined || voice === undefined || under === undefined) return silent
  const weighted = {
    mix: mix.map(Loudness.kWeighted),
    voice: voice.map(Loudness.kWeighted),
    under: under.map(Loudness.kWeighted),
  }

  // Each line, and each recording played as dialogue, from the frame it's heard on, in the frames
  // of what's listened to.
  const within = (startFrame: number, frames: number) => {
    const start = startFrame - offset
    return { start: Math.max(0, start), end: Math.min(video.durationInFrames, start + frames) }
  }
  const spoken = [
    ...linesHeard(layout, fps).map(({ line, startFrame, frames, cut, from, to }) => ({
      line: { text: line.text, speaker: line.speaker, language: line.language, recording: undefined, cut },
      heard: { from, to },
      ...within(startFrame, frames),
    })),
    ...recordingsHeard(layout, fps, { start: offset, end: offset + video.durationInFrames }).map(
      ({ name, startFrame, frames, from, to }) => ({
        line: { text: "", speaker: undefined, language: undefined, recording: name, cut: false },
        heard: { from, to },
        ...within(startFrame, frames),
      }),
    ),
  ].sort((a, b) => a.start - b.start)
  const placed = spoken.filter(({ start, end }) => end > start && start < video.durationInFrames)
  const measured = placed.map(({ line, heard, start, end }) => {
    const { voice: loud, under: quiet } = Loudness.over(
      weighted.voice,
      weighted.under,
      Rate.firstSample(start, sampleRate, fps),
      Rate.firstSample(end, sampleRate, fps),
    )
    return {
      line,
      heard,
      start,
      end,
      voice: loud,
      under: quiet,
      // Too quiet to measure at all, it can't be made out; nothing under it is as clear as it gets.
      margin: !Number.isFinite(loud)
        ? Number.NEGATIVE_INFINITY
        : Number.isFinite(quiet)
          ? loud - quiet
          : Number.POSITIVE_INFINITY,
    }
  })

  // What a model makes of each line, from the finished mix, a little round its edges.
  const sounds = measured.map(({ line, start, end }): Sound => {
    const from = Math.max(0, Rate.firstSample(start, sampleRate, fps) - Math.round(sampleRate * 0.25))
    const to = Math.min(mix[0]?.length ?? 0, Rate.firstSample(end, sampleRate, fps) + Math.round(sampleRate * 0.35))
    const left = mix[0] ?? new Float32Array(0)
    const right = mix[1] ?? left
    const samples = Float32Array.from(
      { length: Math.max(0, to - from) },
      (_, index) => ((left[from + index] ?? 0) + (right[from + index] ?? 0)) / 2,
    )
    return { samples, sampleRate, language: line.language }
  })
  const transcripts = transcribe === undefined ? undefined : yield* transcribe(sounds)

  const lines = measured.map(({ line, start, end, voice: loud, under: quiet, margin }, index): Heard => {
    const transcript = transcripts?.[index]
    const audible = { startFrame: start, endFrame: end, voice: loud, under: quiet, margin }
    return line.recording === undefined
      ? {
          _tag: "Line",
          ...audible,
          ...(line.speaker === undefined || line.speaker.length === 0 ? {} : { speaker: line.speaker }),
          text: line.text,
          ...(transcript === undefined
            ? {}
            : { transcript, understood: Words.understood(line.text, transcript, line.language) }),
        }
      : { _tag: "Recording", ...audible, name: line.recording, ...(transcript === undefined ? {} : { transcript }) }
  })
  // A line stopped before its end, or said over another line, is heard so on purpose: what a model
  // writes down of it can't be held against its text. Said over a recording, it's heard as the mix
  // carries it. Lines said back to back share a frame, so this goes by their exact times.
  const unclear = measured.map(
    ({ line, heard }, index) =>
      !line.cut &&
      !measured.some(
        (other, at) =>
          at !== index &&
          other.line.recording === undefined &&
          other.heard.from < heard.to &&
          heard.from < other.heard.to,
      ),
  )
  const loudness = Loudness.integrated(weighted.mix)
  const warnings: Array<Composition.Warning> = []
  const who = (line: Heard) =>
    line._tag === "Line"
      ? `${line.speaker === undefined ? "" : `${line.speaker} `}("${line.text.split("\n")[0] ?? line.text}")`
      : `The recording "${line.name}"`
  // A line already playing when what was listened to starts is warned about on its first frame.
  const onFrame = (line: Heard) => Composition.FrameIndex.make(Math.max(0, line.startFrame))
  for (const [index, line] of lines.entries()) {
    if (line.margin < clearMargin) {
      warnings.push({
        frame: onFrame(line),
        message: Number.isFinite(line.margin)
          ? `${who(line)} stands only ${line.margin.toFixed(1)} dB over what plays under it: it may be hard to make out`
          : `${who(line)} is too quiet in the mix to be heard: turn it up`,
      })
    }
    if (line._tag === "Line" && line.understood !== undefined && line.understood < 0.75 && unclear[index] === true) {
      // Over a clear mix, what's misheard is how the voice says it, not what plays under it.
      const why = line.margin >= clearMargin ? ", over a clear mix: the voice itself may say it unclearly" : ""
      warnings.push({ frame: onFrame(line), message: `${who(line)} is heard as "${line.transcript ?? ""}"${why}` })
    }
  }
  if (Number.isFinite(loudness) && Math.abs(loudness - platformLoudness) > 4) {
    warnings.push({
      frame: Composition.FrameIndex.make(0),
      message:
        `The mix is ${loudness.toFixed(1)} LUFS; platforms play videos at about ${platformLoudness}, ` +
        (loudness > platformLoudness ? "so they'll turn it down" : "so it will sound quiet next to others"),
    })
  }
  const truePeak = Loudness.truePeak(mix)
  // The voices and the rest, before the limiter: how far it pulls the peaks down.
  const unlimited = Loudness.truePeak(
    voice.map((channel, index) => {
      const rest = under[index]
      return rest === undefined ? channel : channel.map((sample, at) => sample + (rest[at] ?? 0))
    }),
  )
  if (unlimited - truePeak > 3) {
    warnings.push({
      frame: Composition.FrameIndex.make(0),
      message: `The limiter pulls the mix's peaks down ${(unlimited - truePeak).toFixed(1)} dB: it may sound squashed. Turn the loudest sounds down`,
    })
  }
  if (truePeak > -1) {
    warnings.push({
      frame: Composition.FrameIndex.make(0),
      message: `The mix's true peak is ${truePeak.toFixed(1)} dBTP, over −1: an encoder may clip it. Turn the loudest sounds down`,
    })
  }
  return { loudness, truePeak, lines, warnings: warnings.sort((a, b) => a.frame - b.frame) } satisfies Listening
}, Effect.scoped)
