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
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { linesHeard, recordingsHeard, soundtrack as clipsOf } from "../internal/film-sound.ts"
import { FfmpegUnavailableError } from "../internal/ffmpeg.ts"
import * as Loudness from "../internal/loudness.ts"
import { findScene } from "../internal/scenes.ts"
import { read as readWav } from "../internal/wav.ts"
import * as Words from "../internal/words.ts"
import type { Sound, SpeechError } from "../speech/synthesizer.ts"
import * as Composition from "../composition.ts"
import type { Spec } from "../composition.ts"
import * as Output from "./output.ts"
import { Rasterizer } from "./rasterizer.ts"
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
 * The frame stream ended early, or ran past the composition's length.
 *
 * @category errors
 */
export class WrongFrameCountError extends Schema.TaggedError<WrongFrameCountError>("corte/Movie/WrongFrameCountError")(
  "WrongFrameCountError",
  { received: Schema.Int, expected: Schema.Int },
) {
  override get message(): string {
    return this.received > this.expected
      ? `The frame stream exceeds ${this.expected} frames`
      : `FFmpeg received ${this.received} of ${this.expected} frames`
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

const videoArgs = (format: Format): ReadonlyArray<string> => {
  switch (format) {
    case "mp4":
      return [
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
      return ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-vendor", "apl0", "-f", "mov"]
    case "webm":
      return [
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

/**
 * What `Movie.write` writes a movie from: its format, the path, the RGBA frames in order, its sound
 * and its title.
 *
 * @category rendering
 */
export interface WriteOptions<E> {
  readonly video: Spec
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
 * Fails with the frame stream's own error when it stops early, and with an `EncoderError` when
 * FFmpeg does.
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
  const { width, height, fps, durationInFrames } = video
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
      const samples = Math.round((durationInFrames * sampleRate) / fps)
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
      const frameFailure = yield* Ref.make(Option.none<E | EncoderError>())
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
        // The process API takes only PlatformError on stdin; keep the original to report it unchanged.
        Stream.tapError((cause) => Ref.set(frameFailure, Option.some(cause))),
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
          String(fps),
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
      if (Option.isSome(stopped)) return yield* Effect.fail(stopped.value)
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
export const select = Effect.fnUntraced(function* <E>(
  prepared: Composition.Prepared<E>,
  { scene, span }: { readonly scene?: string | undefined; readonly span?: Span | undefined },
) {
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
export const join = Effect.fn("Movie.join")(function* ({
  parts,
  output,
  soundtrack: sound,
  title,
}: {
  readonly parts: readonly [string, ...Array<string>]
  readonly output: string
  readonly soundtrack?: string | undefined
  readonly title?: string | undefined
}) {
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
 * A film's mixed soundtrack as a 48 kHz WAV, as its movie would carry it: every sound and line it
 * plays, from the sample each starts on, the music ducked under the voices. Nothing, and `false`,
 * when it plays none, as a composition drawn frame by frame doesn't.
 *
 * @category rendering
 */
export const soundtrack = Effect.fn("Movie.soundtrack")(function* <E>({
  prepared,
  output,
  scene,
  span,
}: {
  readonly prepared: Composition.Prepared<E>
  readonly output: string
  /** Only the sound under this scene, or under these frames of it, as a movie of them would carry it. */
  readonly scene?: string
  readonly span?: Span
}) {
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
 * Renders a prepared composition to a movie, in the format `output`'s extension asks for: each
 * frame built and rasterized, `concurrency` at once and in order, through the `Rasterizer` to the
 * `Encoder`, with its mixed sound. `scene` and `span` render part of it. Returns how long each
 * stage took.
 *
 * @category rendering
 */
export const render = Effect.fn("Movie.render")(function* <E>({
  prepared,
  output,
  onProgress,
  title,
  scene,
  span,
  audio: withAudio = true,
  concurrency,
}: {
  readonly prepared: Composition.Prepared<E>
  readonly output: string
  readonly title?: string
  readonly scene?: string
  /** Only these frames: of the composition, or of `scene` when one is named. */
  readonly span?: Span
  /** `false` leaves the sound out, for parts whose soundtrack is laid under them when they're joined. */
  readonly audio?: boolean
  /** Frames in flight at once; one per core by default. */
  readonly concurrency?: number
  readonly onProgress: (completed: number, total: number) => Effect.Effect<void>
}) {
  const rasterizer = yield* Rasterizer
  const encoder = yield* Encoder
  const parallel = yield* decodeConcurrency(concurrency ?? (yield* defaultConcurrency))
  const format = formatOf(output)
  if (format === undefined) return yield* encoderError(new UnsupportedFormatError({ output }))
  const segment = yield* select(prepared, { scene, span })
  const canvas = yield* rasterizer.prepare(prepared.assets)
  const { sceneAt } = prepared
  const { video } = windowOf(prepared, segment)
  const startFrame = segment?.startFrame ?? 0
  const background = transparent(format) ? {} : { background: "#000000" }
  // Stage times add up across concurrent frames, so they can exceed the wall time.
  const stages = yield* Ref.make({ sceneMs: 0, rasterMs: 0 })
  const completed = yield* Ref.make(0)
  const renderFrame = Effect.fnUntraced(function* (index: number) {
    const at = Composition.FrameIndex.make(startFrame + index)
    const [sceneTime, frame] = yield* Effect.timed(sceneAt(at))
    const [rasterTime, pixels] = yield* Effect.timed(
      canvas
        .rgba(frame, background)
        .pipe(Effect.catchTag("OutOfReachError", (error) => Effect.fail(error.inFrame(at)))),
    )
    yield* Ref.update(stages, ({ sceneMs, rasterMs }) => ({
      sceneMs: sceneMs + Duration.toMillis(sceneTime),
      rasterMs: rasterMs + Duration.toMillis(rasterTime),
    }))
    yield* onProgress(yield* Ref.updateAndGet(completed, (count) => count + 1), video.durationInFrames)
    return pixels
  })

  // Ordered concurrency keeps at most `parallel` frames in flight behind FFmpeg's stdin backpressure.
  const frames = Stream.range(0, video.durationInFrames - 1, 1).pipe(
    Stream.mapEffect(renderFrame, { concurrency: parallel }),
  )
  // The sound is mixed first, into a WAV the encoder lays under the picture: the wall time counts both.
  const [wallTime, timings] = yield* Effect.timed(
    Effect.flatMap(withAudio && format !== "gif" ? encoder.mix(prepared, segment) : Effect.succeedNone, (sound) =>
      encoder.write({ video, output, frames, soundtrack: Option.getOrUndefined(sound), title }),
    ),
  )
  return {
    ...(yield* Ref.get(stages)),
    wallMs: Duration.toMillis(wallTime),
    encoder: timings,
    backend: rasterizer.backend,
    concurrency: parallel,
  }
}, Effect.scoped)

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

// Quieter than this, in LUFS before its gain, a recording says nothing there.
const silence = -40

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
export const listen = Effect.fn("Movie.listen")(function* <E>({
  prepared,
  scene,
  span,
  transcribe,
}: {
  readonly prepared: Composition.Prepared<E>
  readonly scene?: string
  readonly span?: Span
  readonly transcribe?: (sounds: ReadonlyArray<Sound>) => Effect.Effect<ReadonlyArray<string>, SpeechError>
}) {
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
  const samplesPerFrame = sampleRate / fps

  // Each line, and each recording played as dialogue, from the frame it's heard on, in the frames
  // of what's listened to.
  const within = (startFrame: number, frames: number) => {
    const start = startFrame - offset
    return { start: Math.max(0, start), end: Math.min(video.durationInFrames, start + frames) }
  }
  const spoken = [
    ...linesHeard(layout, fps).map(({ line, startFrame, frames, cut, from, to }) => ({
      line: { text: line.text, speaker: line.speaker, language: line.language, recording: undefined, cut },
      gain: 1,
      heard: { from, to },
      ...within(startFrame, frames),
    })),
    ...recordingsHeard(layout, fps).map(({ name, startFrame, frames, from, to, gain }) => ({
      line: { text: "", speaker: undefined, language: undefined, recording: name, cut: false },
      gain,
      heard: { from, to },
      ...within(startFrame, frames),
    })),
  ].sort((a, b) => a.start - b.start)
  const placed = spoken.filter(({ start, end }) => end > start && start < video.durationInFrames)
  const measured = placed.flatMap(({ line, gain, heard, start, end }) => {
    const { voice: loud, under: quiet } = Loudness.over(
      weighted.voice,
      weighted.under,
      Math.round(start * samplesPerFrame),
      Math.round(end * samplesPerFrame),
    )
    // Where a recording says nothing, a pause or its tail, there's nothing to hear. Turned down in
    // the mix, it still says what it says: that's measured before its gain.
    if (line.recording !== undefined && !(loud - 20 * Math.log10(gain) > silence)) return []
    return [
      {
        line,
        heard,
        start,
        end,
        voice: loud,
        under: quiet,
        // Nothing under it at all is as clear as a line gets.
        margin: Number.isFinite(quiet) ? loud - quiet : Number.POSITIVE_INFINITY,
      },
    ]
  })

  // What a model makes of each line, from the finished mix, a little round its edges.
  const sounds = measured.map(({ line, start, end }): Sound => {
    const from = Math.max(0, Math.round((start - fps * 0.25) * samplesPerFrame))
    const to = Math.min(mix[0]?.length ?? 0, Math.round((end + fps * 0.35) * samplesPerFrame))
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
        message: `${who(line)} stands only ${line.margin.toFixed(1)} dB over what plays under it: it may be hard to make out`,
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
