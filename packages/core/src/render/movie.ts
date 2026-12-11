import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as PlatformError from "effect/PlatformError"
import * as Ref from "effect/Ref"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Duration from "effect/Duration"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { linesHeard, recordingsHeard, soundtrack as clipsOf } from "../internal/film-sound.ts"
import { heardOf } from "../internal/heard.ts"
import type { Timing } from "../internal/timeline.ts"
import * as Encoding from "../internal/encoding.ts"
import {
  EncoderError,
  encoderError,
  EncoderRequiresMp4Error,
  decodeOutput,
  FfmpegFailedError,
  Format,
  H264Encoder,
  OddDimensionsError,
  UnsupportedFormatError,
  WrongFrameCountError,
  WrongFrameSizeError,
} from "../internal/encoding.ts"
import { FfmpegUnavailableError } from "../internal/ffmpeg.ts"
import * as Meter from "../internal/loudness.ts"
import * as Measure from "../internal/measure.ts"
import { clearMargin, defaultConcurrency, formatOf, platformLoudness, select } from "../internal/movie.ts"
import * as Rate from "../internal/rate.ts"
import { pcm16 } from "../internal/wav.ts"
import * as Yuv from "../internal/yuv.ts"
import * as Words from "../internal/words.ts"
import type { Sound, SpeechError } from "../speech/synthesizer.ts"
import * as Film from "../internal/film-value.ts"
import * as Moment from "../moment.ts"
import * as Scene from "../scene.ts"
import * as Output from "./output.ts"
import { type DrawError, Rasterizer } from "./rasterizer.ts"
import * as Soundtrack from "./soundtrack.ts"

export {
  EncoderError,
  EncoderRequiresMp4Error,
  FfmpegFailedError,
  FfmpegUnavailableError,
  Format,
  H264Encoder,
  OddDimensionsError,
  UnsupportedFormatError,
  WrongFrameCountError,
  WrongFrameSizeError,
}

/**
 * Which frames of the film a mix is of, or all of them, and how loud it's delivered.
 */
interface MixOptions extends Delivery {
  readonly segment?: Span | undefined
}

const decodeSpec = Schema.decodeUnknownEffect(Film.Spec)

// Frames converting to YUV at once. One takes under a millisecond at 1080p, so two keep ahead of
// any encoder, and each one more would only hold another frame's pixels.
const framesConverting = 2

const describe = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/**
 * What `Movie.write` writes a movie from: its format, the path, the RGBA frames in order, its sound
 * and its title.
 *
 * @category rendering
 */
export interface WriteOptions<E> {
  /**
   * Its size, frame rate and length: a prepared film's `video`, or one written as numbers,
   * `{ width: 1920, height: 1080, fps: 30000 / 1001, durationInFrames: 90 }`, decoded here.
   */
  readonly video: typeof Film.Spec.Encoded
  readonly output: string
  /** Each `width × height × 4` bytes of straight RGBA, as `Canvas.rgba` draws them. */
  readonly frames: Stream.Stream<Uint8Array, E>
  /**
   * A WAV laid under the picture, such as `Movie.soundtrack` writes: cut to the picture's length, or
   * padded with silence to it. Without one the movie is silent, as a GIF always is.
   */
  readonly soundtrack?: string | undefined
  readonly title?: string | undefined
  /** H.264 encoder for MP4 output (`libx264` by default). Leave it out for other formats. */
  readonly encoder?: H264Encoder | undefined
}

/**
 * Writes a movie from frames of pixels a program has, whatever drew them: frames no film's view
 * drew, such as scene IR drawn with the `Rasterizer`, or another program's. A film is rendered
 * with `Movie.render`, which draws and encodes its frames without their pixels passing through
 * the program.
 *
 * Fails with the frame stream's own error when it stops early, with an `EncoderError` when FFmpeg
 * does or the frames aren't the movie's, and with a `SchemaError` for a `video` that doesn't
 * decode, such as `fps: 29.97`.
 *
 * @category rendering
 */
export const write = Effect.fn("Movie.write")(function* <E>({
  video,
  output,
  frames,
  soundtrack: sound,
  title,
  encoder: requested,
}: WriteOptions<E>) {
  const { format, encoder = "libx264" } = yield* decodeOutput(output, requested)
  const { width, height, fps, durationInFrames } = yield* decodeSpec(video)
  if ((format === "mp4" || format === "webm") && (width % 2 !== 0 || height % 2 !== 0)) {
    return yield* encoderError(new OddDimensionsError({ format, width, height }))
  }
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  yield* Output.publish(
    output,
    Effect.fnUntraced(function* (temporary) {
      const path = yield* Path.Path
      const frameBytes = width * height * 4
      // An MP4's frames go to FFmpeg as YUV 4:2:0, converted here, off the main thread where the
      // native module is installed, so FFmpeg's one thread that converts doesn't hold back the
      // ones that encode.
      const toYuv =
        format === "mp4"
          ? Option.some(Option.getOrElse(yield* Yuv.toYuv420, () => Yuv.convert))
          : Option.none<Yuv.ToYuv420>()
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
        (checked) =>
          Option.match(toYuv, {
            onNone: () => checked,
            onSome: (convert) =>
              checked.pipe(Stream.mapEffect((rgba) => convert(rgba, width, height), { concurrency: framesConverting })),
          }),
        // The process API takes only PlatformError on stdin; keep the original to report it unchanged.
        Stream.tapCause((cause) => Ref.set(frameFailure, Option.some(cause))),
        Stream.mapError((cause) =>
          PlatformError.systemError({
            _tag: "Unknown",
            module: "Movie",
            method: "write",
            description: describe(cause),
            cause,
          }),
        ),
      )
      const [program, ...args] = Encoding.commandOf({
        video: { width, height, fps },
        frames: durationInFrames,
        format,
        encoder,
        threads: yield* defaultConcurrency,
        file: temporary,
        sound: sound === undefined ? undefined : path.resolve(sound),
        title,
        whole: true,
      })
      const child = yield* spawner
        .spawn(ChildProcess.make(program, args, { stdin, stdout: "ignore", forceKillAfter: "2 seconds" }))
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
      const log = Encoding.logOf(stderr)
      if (Exit.isFailure(status)) {
        return yield* encoderError(new FfmpegFailedError({ log, cause: Cause.squash(status.cause) }))
      }
      if (status.value !== 0) return yield* encoderError(new FfmpegFailedError({ exitCode: status.value, log }))
      const received = yield* Ref.get(supplied)
      if (received !== durationInFrames) {
        return yield* encoderError(new WrongFrameCountError({ received, expected: durationInFrames }))
      }
    }, Effect.scoped),
  )
})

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
 * Movies rendered from consecutive parts of one film, joined end to end without encoding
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
              ...(format === "webm"
                ? ["-c:a", "libopus", "-b:a", "160k"]
                : // Preserve sample-accurate audio duration in the MP4 and MOV edit lists.
                  ["-c:a", "aac", "-b:a", "192k", "-movie_timescale", String(sampleRate)]),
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

const { sampleRate } = Soundtrack
// What a prepared film plays, as clips for the mix, and the changes made to its roles and its master.
const clipsOfPrepared = <E>(prepared: Film.Prepared<E>): Soundtrack.Mixing =>
  clipsOf(prepared.layout, prepared.video.fps)

// The video a segment of a prepared film is, and where it is in the whole.
const windowOf = <E>(prepared: Film.Prepared<E>, segment: Span | undefined) => ({
  video: segment === undefined ? prepared.video : { ...prepared.video, durationInFrames: segment.durationInFrames },
  window:
    segment === undefined
      ? undefined
      : { startFrame: Film.FrameIndex.make(segment.startFrame), totalFrames: prepared.video.durationInFrames },
})

// Mixes clips into a 16-bit WAV at `file`, as long as the segment and as loud as it's delivered.
const mixInto = Effect.fnUntraced(function* <E>(
  file: string,
  prepared: Film.Prepared<E>,
  { clips, strips }: Soundtrack.Mixing,
  { segment, loudness }: MixOptions,
) {
  const audio = Soundtrack.mix({ clips, strips, loudness, ...windowOf(prepared, segment) })
  yield* (yield* FileSystem.FileSystem).writeFile(file, pcm16(audio, Soundtrack.sampleRate))
})

/**
 * The loudness a film's sound can be delivered at, in LUFS: −14 as video platforms play it, −16 for
 * podcasts, −23 for broadcast (EBU R 128). From −70, under which BS.1770 hears silence, to 0.
 *
 * @category rendering
 */
export const Loudness = Schema.Finite.check(
  Schema.isBetween(Meter.range, {
    message: `A loudness is from ${Meter.range.minimum} to ${Meter.range.maximum} LUFS, such as -14 as video platforms play it`,
  }),
)
const decodeLoudness = (loudness: number | undefined) =>
  loudness === undefined ? Effect.undefined : Schema.decodeEffect(Loudness)(loudness)

/**
 * How loud a film's sound is delivered: `loudness`, the integrated loudness in LUFS the whole film's
 * mix is brought to, as platforms measure it. A shot or a span rendered alone gets the film's gain,
 * so it sounds as it does in the film. The mix is turned by one gain after the master's own changes
 * and before its limiter, so no peak passes the limiter's ceiling and the voices stand as far over
 * the music, and `Movie.listen` with the same `loudness` measures what's delivered. It's turned up
 * no further than where the limiter would pull its peaks down more than 3 dB: a mix with loud peaks
 * over quiet parts stays short of its loudness, and `Movie.listen` says by how much. Without it,
 * the mix is delivered as it's mixed.
 *
 * Where it's delivered is the render's to say: the same film goes out at −14 for the web and −23
 * for broadcast. A `Mix.loudness` on the master instead is the film's own level, which every
 * delivery starts from.
 *
 * @category rendering
 */
export interface Delivery {
  readonly loudness?: number | undefined
}

/**
 * Where `Movie.soundtrack` writes the WAV, which part of the film's sound, a shot's or a span's
 * only, as a movie of them would carry it, or all of it, and how loud.
 *
 * @category rendering
 */
export interface SoundtrackOptions extends Selection, Delivery {
  readonly output: string
}

/**
 * A film's mixed soundtrack as a 48 kHz WAV, as its movie would carry it: every sound and line it
 * plays, from the sample each starts on, the music ducked under the voices. Nothing, and `false`,
 * when it plays none.
 *
 * @category rendering
 */
export const soundtrack = Effect.fn("Movie.soundtrack")(function* <E>(
  prepared: Film.Prepared<E>,
  { output, shot, span, loudness }: SoundtrackOptions,
) {
  const delivered = yield* decodeLoudness(loudness)
  const segment = yield* select(prepared, { shot, span })
  const mixing = clipsOfPrepared(prepared)
  if (mixing.clips.length === 0) return false
  return yield* Output.publish(output, (temporary) =>
    Effect.as(mixInto(temporary, prepared, mixing, { segment, loudness: delivered }), true),
  )
})

// A prepared film's sound mixed into a WAV in a directory of its own, for as long as the Scope.
const mixed = Effect.fnUntraced(function* <E>(prepared: Film.Prepared<E>, options: MixOptions = {}) {
  const mixing = clipsOfPrepared(prepared)
  if (mixing.clips.length === 0) return Option.none<string>()
  const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({ prefix: "corte-mix-" })
  const file = (yield* Path.Path).join(directory, "soundtrack.wav")
  yield* mixInto(file, prepared, mixing, options)
  return Option.some(file)
})

// Rendering: a prepared film, through the Rasterizer and the Encoder, to a movie.

/**
 * How many frames are built and rasterized at once. Frames still reach the encoder in order.
 *
 * @category rendering
 */
export const Concurrency = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }))
const decodeConcurrency = Schema.decodeUnknownEffect(Concurrency)

/**
 * The part of a film a render covers, in its own frames: a shot's, a span of the
 * film's or of that shot's, or all of it.
 *
 * @category rendering
 */
export interface Selection {
  /** Only this shot, by its key: its view's name unless `Film.shot` gave it one. */
  readonly shot?: string | undefined
  /** Only these frames: of the film, or of `shot` when one is named. */
  readonly span?: Span | undefined
}

/**
 * One frame of a render: where it is in the film, and among the frames drawn, for a progress
 * bar; its RGBA pixels, `width × height × 4` bytes, transparent where nothing draws or over black;
 * and how long it took to build its Scene IR and to rasterize it.
 *
 * @category rendering
 */
export interface Frame {
  /** Its frame in the film. */
  readonly frame: Film.FrameIndex
  /** Its place among the frames drawn, from 0. */
  readonly index: number
  /** How many frames are drawn. */
  readonly count: number
  readonly rgba: Uint8Array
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
 * A prepared composition's frames as pixels, built and rasterized by the `Rasterizer`,
 * `concurrency` at once and in order: all of them, or a `shot`'s or a `span`'s. For a program
 * that wants the pixels, to look at them or send them elsewhere; `Movie.render` writes a movie
 * without them passing through the program.
 *
 * ```ts
 * import { Effect, Stream } from "effect"
 * import { Film, Movie } from "corte-video"
 *
 * declare const prepared: Film.Prepared<never>
 *
 * // How much of each frame is drawn on, from its pixels' alpha.
 * const covered = Movie.frames(prepared, { transparent: true }).pipe(
 *   Stream.map(({ frame, rgba }) => {
 *     let drawn = 0
 *     for (let at = 3; at < rgba.length; at += 4) if (rgba[at] !== 0) drawn++
 *     return { frame, covered: drawn / (rgba.length / 4) }
 *   }),
 *   Stream.runCollect,
 * )
 * ```
 *
 * @category rendering
 */
export const frames = <E>(
  prepared: Film.Prepared<E>,
  options: FramesOptions = {},
): Stream.Stream<Frame, E | DrawError | Film.FrameError | Schema.SchemaError, Rasterizer> =>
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
        const frame = Film.FrameIndex.make(startFrame + index)
        const [sceneTime, scene] = yield* Effect.timed(prepared.sceneAt(frame))
        const [rasterTime, rgba] = yield* Effect.timed(
          canvas
            .rgba(scene, background)
            .pipe(Effect.catchTag("TextWithoutFontError", (error) => Effect.fail(error.inFrame(frame)))),
        )
        const drawn: Frame = {
          frame,
          index,
          count,
          rgba,
          sceneMs: Duration.toMillis(sceneTime),
          rasterMs: Duration.toMillis(rasterTime),
        }
        return drawn
      })
      // Each frame in a span of its own, which what draws it reports to.
      const traced = (index: number) =>
        draw(index).pipe(Effect.withSpan(Measure.frame, { attributes: { frame: startFrame + index } }))
      // Ordered concurrency keeps at most `parallel` frames in flight, behind whoever pulls them.
      return Stream.range(0, count - 1, 1).pipe(Stream.mapEffect(traced, { concurrency: parallel }))
    }),
  ).pipe(Stream.withSpan("Movie.frames"))

/**
 * How `Movie.render` renders: where, in the format the extension asks for, which part of the
 * composition, and whether with sound, and how loud.
 *
 * @category rendering
 */
export interface RenderOptions extends Selection, Delivery {
  readonly output: string
  readonly title?: string | undefined
  /** `false` leaves the sound out, for parts whose soundtrack is laid under them when they're joined. */
  readonly audio?: boolean | undefined
  /** H.264 encoder for MP4 output (`libx264` by default). Leave it out for other formats. */
  readonly encoder?: H264Encoder | undefined
  /**
   * Frames in the works at once, being drawn or encoded: one per core by default, up to 16. A
   * render in the background, or beside another, takes fewer.
   */
  readonly concurrency?: number | undefined
}

const Thumbnail = Schema.Struct({ width: Schema.Int, height: Schema.Int, rgba: Schema.Uint8Array })

/**
 * What a render says as it goes, each a fact: `SoundMixed` once its sound is mixed, when it has
 * any; `Drawn` for each frame, drawn and on its way to its encoder, in no order, the last of them
 * with `done` at `count`; and `Written`, the last, once the movie is there.
 *
 * @category rendering
 */
export const Progress = Schema.TaggedUnion({
  SoundMixed: {},
  Drawn: {
    /** Its frame in the composition. */
    frame: Film.FrameIndex,
    /** Its place among the frames drawn, from 0, as they play. */
    index: Schema.Int,
    /** How many are drawn, this one included, of how many. */
    done: Schema.Int,
    count: Schema.Int,
    /** How long building its scene took, and drawing it. */
    sceneMs: Schema.Finite,
    rasterMs: Schema.Finite,
    /** Its average colour, over black. */
    color: Scene.Color,
    /** A small picture of it, straight RGBA, a few times a second. */
    thumbnail: Schema.Option(Thumbnail),
  },
  Written: {
    output: Schema.String,
    /** How many frames were in the works at once: `concurrency`, or what was chosen without it. */
    concurrency: Schema.Int,
    wallMs: Schema.Finite,
    /** Added up over the frames, which are drawn several at once: they can exceed `wallMs`. */
    sceneMs: Schema.Finite,
    rasterMs: Schema.Finite,
    /**
     * What encoding took: the CPU FFmpeg says its processes used, added up, and how long they ran,
     * from the first starting to the last ending, their waits for frames included.
     */
    encoder: Schema.Struct({ cpuMs: Schema.Finite, wallMs: Schema.Finite }),
  },
})
export type Progress = typeof Progress.Type

/**
 * A render's last word: the movie, how many frames were in the works at once, how long it took,
 * how long its frames did, added up, and what encoding took.
 *
 * @category rendering
 */
export type Written = typeof Progress.cases.Written.Type

// A film's cuts for its pieces: each from a second to four long, cut where a shot starts when
// that leaves it a second. They depend on the film alone, so every machine writes the same movie.
const piecesOf = (count: number, starts: ReadonlySet<number>, fps: number): ReadonlyArray<number> => {
  const least = Math.max(1, Math.round(fps))
  const most = Math.max(2, Math.round(4 * fps))
  const cuts = [0]
  let last = 0
  for (let frame = 1; frame < count; frame++) {
    const length = frame - last
    // The end keeps a piece of its own only when it's a second long.
    if (count - frame < least) break
    if ((starts.has(frame) && length >= least) || length >= most) {
      cuts.push(frame)
      last = frame
    }
  }
  return cuts
}

/**
 * Renders a prepared composition to a movie, as `Movie.render` does, and says what it does as it
 * goes: running the stream is the render. Its frames are described here and drawn and encoded
 * where the `Rasterizer` records, several pieces of the film at once, each by an FFmpeg of its
 * own, then joined over the sound, mixed once.
 *
 * ```ts
 * import { Effect, Stream } from "effect"
 * import { Film, Movie } from "corte-video"
 *
 * declare const prepared: Film.Prepared<never>
 *
 * const film = Movie.streamRender(prepared, { output: "film.mp4" }).pipe(
 *   Stream.runForEach((said) =>
 *     said._tag === "Drawn" && said.done % 100 === 0 ? Effect.log(`${said.done} of ${said.count}`) : Effect.void,
 *   ),
 * )
 * ```
 *
 * @category rendering
 */
export const streamRender = <E>(
  prepared: Film.Prepared<E>,
  options: RenderOptions,
): Stream.Stream<
  Progress,
  E | DrawError | EncoderError | Film.FrameError | Schema.SchemaError | PlatformError.PlatformError,
  Rasterizer | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const { output, title, audio = true } = options
      const { format, encoder = "libx264" } = yield* decodeOutput(output, options.encoder)
      const parallel = yield* decodeConcurrency(options.concurrency ?? (yield* defaultConcurrency))
      const loudness = yield* decodeLoudness(options.loudness)
      const segment = yield* select(prepared, options)
      const { width, height, fps } = prepared.video
      if ((format === "mp4" || format === "webm") && (width % 2 !== 0 || height % 2 !== 0)) {
        return yield* encoderError(new OddDimensionsError({ format, width, height }))
      }
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const rasterizer = yield* Rasterizer
      const canvas = yield* rasterizer.prepare(prepared.assets)
      const startFrame = segment?.startFrame ?? 0
      const count = segment?.durationInFrames ?? prepared.video.durationInFrames
      const started = yield* Clock.currentTimeMillis
      // The sound first, mixed once into a WAV: the wall time counts it.
      const sound = audio && format !== "gif" ? yield* mixed(prepared, { segment, loudness }) : Option.none<string>()
      // A GIF's palette comes from all its frames, and a hardware encoder takes few sessions: those
      // are written whole, as is a film of one piece. The others in pieces, joined over the sound.
      const starts = new Set(prepared.shots.map((shot) => shot.startFrame - startFrame))
      const cuts = format === "gif" || encoder !== "libx264" ? [0] : piecesOf(count, starts, fps)
      const whole = cuts.length === 1
      const target = path.resolve(output)
      yield* fs.makeDirectory(path.dirname(target), { recursive: true })
      // Beside the movie, so the last step is a move: a failed or interrupted render leaves nothing.
      const staging = yield* fs.makeTempDirectoryScoped({ directory: path.dirname(target), prefix: ".video-" })
      const fileOf = (at: number) =>
        whole
          ? path.join(staging, path.basename(target))
          : path.join(staging, `piece-${String(at).padStart(5, "0")}.${format}`)
      const pieces = cuts.map((from, at) => ({
        startFrame: startFrame + from,
        durationInFrames: (cuts[at + 1] ?? count) - from,
        file: fileOf(at),
      }))
      const [first, ...rest] = pieces
      if (first === undefined) return yield* Effect.die("a render has at least one piece")
      const sums = { done: 0, sceneMs: 0, rasterMs: 0, cpuMs: 0 }
      const recording = yield* Clock.currentTimeMillis
      const drawn = Encoding.record(prepared, canvas, {
        format,
        encoder,
        pieces: [first, ...rest],
        concurrency: parallel,
        ...(whole ? { whole: { soundtrack: Option.getOrUndefined(sound), title } } : {}),
      }).pipe(
        Stream.map((said) => {
          if (said._tag === "Encoded") {
            sums.cpuMs += said.timings?.cpuMs ?? 0
            return Option.none<Progress>()
          }
          sums.done += 1
          sums.sceneMs += said.sceneMs
          sums.rasterMs += said.rasterMs
          return Option.some<Progress>(
            Progress.cases.Drawn.make({
              frame: said.frame,
              index: said.frame - startFrame,
              done: sums.done,
              count,
              sceneMs: said.sceneMs,
              rasterMs: said.rasterMs,
              color: said.color,
              thumbnail: said.thumbnail,
            }),
          )
        }),
        Stream.filter(Option.isSome),
        Stream.map(({ value }) => value),
      )
      const written = Effect.gen(function* () {
        const encoded = yield* Clock.currentTimeMillis
        if (whole) yield* fs.rename(first.file, target)
        else {
          yield* join([first.file, ...rest.map(({ file }) => file)], {
            output,
            soundtrack: Option.getOrUndefined(sound),
            title,
          })
        }
        return Progress.cases.Written.make({
          output,
          concurrency: parallel,
          wallMs: (yield* Clock.currentTimeMillis) - started,
          sceneMs: sums.sceneMs,
          rasterMs: sums.rasterMs,
          encoder: { cpuMs: sums.cpuMs, wallMs: encoded - recording },
        })
      })
      return Stream.make<Array<Progress>>(...(Option.isSome(sound) ? [Progress.cases.SoundMixed.make({})] : [])).pipe(
        Stream.concat(drawn),
        Stream.concat(Stream.fromEffect(written)),
      )
    }),
  ).pipe(Stream.withSpan("Movie.streamRender"))

/**
 * Renders a prepared composition to a movie, in the format `output`'s extension asks for, with its
 * mixed sound: all of it, or a `shot`'s or a `span`'s. It's `Movie.streamRender` run to its last
 * word, which it returns: how long the render took, its frames and its encoding. `corte render` is
 * this.
 *
 * ```ts
 * import { BunServices } from "@effect/platform-bun"
 * import { Effect } from "effect"
 * import { Film, Movie, Skia } from "corte-video"
 *
 * declare const prepared: Film.Prepared<never>
 *
 * const film = Movie.render(prepared, { output: "film.mp4" }).pipe(
 *   Effect.provide(Skia.layerAuto),
 *   Effect.provide(BunServices.layer),
 * )
 * ```
 *
 * @category rendering
 */
export const render = Effect.fn("Movie.render")(function* <E>(prepared: Film.Prepared<E>, options: RenderOptions) {
  const last = yield* Stream.runLast(streamRender(prepared, options))
  if (Option.isSome(last) && last.value._tag === "Written") return last.value
  return yield* Effect.die("a render ends with its movie written")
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
 * A film's sound, measured: the whole mix, every voice line, and what's likely wrong.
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
  /** What the film, and each nest, listens to with `Mix.listen`, as their views read it. */
  readonly listened: ReadonlyArray<Listened>
  readonly warnings: ReadonlyArray<Film.Warning>
}

/**
 * Something a film listens to with `Mix.listen`, as its views read it with `Cut.level` and
 * `Cut.onset`: how loud it runs, for a view to map with `Animation.interpolate`, and the frames its
 * onsets fall in.
 *
 * @category listening
 */
export interface Listened {
  /**
   * The listening's id: `"mix"`, a role, `"voice <key>"`, `"<sound> #<placement>"` or
   * `"<nest> #<placement>"`, then its range, `" 30–150 Hz"`, when it hears one, all led by the
   * nest's name, `"intro: "`, when a nest listens to it.
   */
  readonly id: string
  /** The nest that listens to it, whose own frames `onsets` counts; none for the film. */
  readonly nest?: string
  /**
   * How loud it runs, in dBFS as `Cut.level` reads it: the 10th and the 90th percentile of the
   * levels of all the frames it's heard in, its quiet and its loud, whatever span is listened to:
   * what `Cut.level`'s `relative` reads as 0 and 1, and a range for a view that maps dBFS with
   * `Animation.interpolate`. Silence reads −120, so a view gets that between them too.
   */
  readonly quiet: number
  readonly loud: number
  /** The frames its onsets fall in, as `Cut.onset` finds them, in the frames of what was listened to. */
  readonly onsets: ReadonlyArray<number>
}

/**
 * What `Movie.listen` listens to, a shot's or a span's mix or all of it, as loud as it would be
 * delivered, and who writes down what each line says, such as `Speech.Transcriber`'s `transcribe`.
 *
 * @category listening
 */
export interface ListenOptions extends Selection, Delivery {
  readonly transcribe?:
    | ((sounds: ReadonlyArray<Sound>) => Effect.Effect<ReadonlyArray<string>, SpeechError>)
    | undefined
}

// What the film and its nests listen to: the film's over the frames listened to, a nest's over its own.
const listenedOf = (
  layout: NonNullable<Film.Prepared<unknown>["layout"]>,
  fps: Moment.FrameRate,
  segment: Span | undefined,
): ReadonlyArray<Listened> => {
  const { sounds, takes, nests } = layout
  const of = (timing: Timing, window: { readonly start: number; readonly end: number }, nest?: string) => {
    const heard = heardOf({ timing, sounds, takes, nests }, fps)
    return timing.listenings.flatMap(({ id }): ReadonlyArray<Listened> => {
      const own = heard[id]
      if (own === undefined) return []
      // The range a view's `relative` reads, over all it hears, whatever span is listened to.
      const { quiet, loud } = own.level
      const onsets = own.onsets.flatMap((onset) => {
        const frame = Moment.toFrame(onset, fps)
        return frame >= window.start && frame < window.end ? [frame - window.start] : []
      })
      return [{ id, ...(nest === undefined ? {} : { nest }), quiet, loud, onsets }]
    })
  }
  const start = segment?.startFrame ?? 0
  const end = segment === undefined ? Number.POSITIVE_INFINITY : start + segment.durationInFrames
  return [
    ...of(layout.timing, { start, end }),
    ...[...layout.nests].flatMap(([name, { timing }]) => of(timing, { start: 0, end: Number.POSITIVE_INFINITY }, name)),
  ]
}

/**
 * Listens to a film's mix, or a shot's, or a span's, as a movie of it would carry it. Measures its
 * loudness, and how far every line stands over the music and sounds under it, from the voices and
 * the rest mixed apart, the music ducked as it is in the mix. With `transcribe`, such as
 * `Speech.Transcriber`'s, a model that hears writes down each line from the finished mix, and
 * `understood` says how much of what the line says came through. A recording played as dialogue is
 * heard too, as a `HeardRecording`, unless it says nothing there. Voices are measured together, so a
 * line said over another voice stands over the music and sounds alone: what the model hears of it
 * is what shows the clash. The warnings say which lines are buried or misheard, and when the mix is
 * far from what platforms play at. What the film listens to with `Mix.listen` is in `listened`: how
 * loud each runs, in dBFS, and where its onsets fall, for a view that reads them to be checked.
 *
 * @category listening
 */
export const listen = Effect.fn("Movie.listen")(function* <E>(
  prepared: Film.Prepared<E>,
  { shot, span, transcribe, loudness: asked }: ListenOptions = {},
) {
  const delivery = yield* decodeLoudness(asked)
  const segment = yield* select(prepared, { shot, span })
  const { layout } = prepared
  const { clips, strips } = clipsOfPrepared(prepared)
  const listened = listenedOf(layout, prepared.video.fps, segment)
  const silent: Listening = {
    loudness: Number.NEGATIVE_INFINITY,
    truePeak: Number.NEGATIVE_INFINITY,
    lines: [],
    listened,
    warnings: [],
  }
  if (clips.length === 0) return silent
  const { fps } = prepared.video
  const { video, window } = windowOf(prepared, segment)
  const offset = segment?.startFrame ?? 0
  const {
    audio: mix,
    voice,
    under,
    pulled: squeezed,
  } = Soundtrack.mixApart({ clips, strips, video, window, loudness: delivery })
  const weighted = {
    mix: mix.map(Meter.kWeighted),
    voice: voice.map(Meter.kWeighted),
    under: under.map(Meter.kWeighted),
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
    const { voice: loud, under: quiet } = Meter.over(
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
  // How each language the lines speak says numbers, loaded once a language.
  const languages = transcripts === undefined ? [] : [...new Set(measured.map(({ line }) => line.language))]
  const spellers = new Map(
    yield* Effect.forEach(languages, (language) =>
      Effect.map(Words.speller(language), (speller) => [language, speller] as const),
    ),
  )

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
            : {
                transcript,
                understood: Words.understood(line.text, transcript, spellers.get(line.language), line.language),
              }),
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
  const loudness = Meter.integrated(weighted.mix)
  const warnings: Array<Film.Warning> = []
  const who = (line: Heard) =>
    line._tag === "Line"
      ? `${line.speaker === undefined ? "" : `${line.speaker} `}("${line.text.split("\n")[0] ?? line.text}")`
      : `The recording "${line.name}"`
  // A line already playing when what was listened to starts is warned about on its first frame.
  const onFrame = (line: Heard) => Film.FrameIndex.make(Math.max(0, line.startFrame))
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
  if (delivery === undefined && Number.isFinite(loudness) && Math.abs(loudness - platformLoudness) > 4) {
    warnings.push({
      frame: Film.FrameIndex.make(0),
      message:
        `The mix is ${loudness.toFixed(1)} LUFS; platforms play videos at about ${platformLoudness}, ` +
        (loudness > platformLoudness ? "so they'll turn it down" : "so it will sound quiet next to others") +
        `: deliver it with loudness ${platformLoudness} (corte render --loudness ${platformLoudness}), and listen with it too`,
    })
  }
  // Turned up no further than its peaks let it be, the mix stays short of where it's delivered. Over
  // a shot or a span, the film's gain plays it as loud as it is in the film, so only the whole is held to it.
  if (delivery !== undefined && segment === undefined && Number.isFinite(loudness) && delivery - loudness > 0.5) {
    warnings.push({
      frame: Film.FrameIndex.make(0),
      message: `Delivered at ${delivery} LUFS, the mix reaches only ${loudness.toFixed(1)}: any louder and the limiter would pull its peaks down more than ${Meter.squashing} dB. Turn the loudest sounds down`,
    })
  }
  const truePeak = Meter.truePeak(mix)
  // How far the limiter pulls what's listened to down at most, its release from a peak before it
  // included, to the 0.1 dB it's said in: as far as a delivery turns a mix up, and no further, isn't
  // worth a word.
  const pulled = Math.round(10 * squeezed) / 10
  if (pulled > Meter.squashing) {
    warnings.push({
      frame: Film.FrameIndex.make(0),
      message: `The limiter pulls the mix's peaks down ${pulled.toFixed(1)} dB: it may sound squashed. Turn the loudest sounds down`,
    })
  }
  if (truePeak > -1) {
    warnings.push({
      frame: Film.FrameIndex.make(0),
      message: `The mix's true peak is ${truePeak.toFixed(1)} dBTP, over −1: an encoder may clip it. Turn the loudest sounds down`,
    })
  }
  return {
    loudness,
    truePeak,
    lines,
    listened,
    warnings: warnings.sort((a, b) => a.frame - b.frame),
  } satisfies Listening
}, Effect.scoped)
