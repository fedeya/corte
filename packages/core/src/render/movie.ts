import type * as PlaybackId from "../film/playback-id.ts"
import type * as Config from "effect/Config"
import * as Cause from "effect/Cause"
import * as Engine from "./engine.ts"
import * as Reuse from "./reuse.ts"
import * as Process from "./workers/process.ts"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import type * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as PlatformError from "effect/PlatformError"
import * as Ref from "effect/Ref"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Duration from "effect/Duration"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { linesHeard, listeningMix } from "../audio/placements.ts"
import { heardOf } from "../audio/heard.ts"
import type { Timing } from "../film/timing.ts"
import * as Encoding from "./encoding/encode.ts"
import {
  Bitrate,
  CrfOutOfRangeError,
  EncoderError,
  encoderError,
  EncoderRequiresMp4Error,
  type EncodingOptions,
  decodeOutput,
  FfmpegFailedError,
  Format,
  H264Encoder,
  OddDimensionsError,
  UnsupportedEncodingOptionError,
  UnsupportedFormatError,
  WrongFrameCountError,
  WrongFrameSizeError,
} from "./encoding/encode.ts"
import { diagnostics, FfmpegUnavailableError } from "@corte/runtime/Ffmpeg"
import { sampleRate } from "@corte/audio/Signal"
import * as Meter from "@corte/audio/Loudness"
import * as Measure from "@corte/runtime/Measure"
import {
  automatic,
  clearMargin,
  Concurrency,
  defaultConcurrency,
  platformLoudness,
  select,
  transcribeBatch,
} from "./plan.ts"
import * as Rate from "../time/rate.ts"
import * as Parts from "./encoding/parts.ts"
import * as Yuv from "./encoding/yuv.ts"
import * as Words from "../speech/words.ts"
import type { Sound } from "../speech/speech.ts"
import * as Film from "../film/value.ts"
import type * as Mix from "../mix.ts"
import * as Moment from "../moment.ts"
import * as Scene from "../scene.ts"
import * as Drawings from "./drawings.ts"
import type { InspectedNode, InspectedView } from "../layout/inspect.ts"
import type { Finding as LayoutFinding } from "../layout/layout.ts"
import type * as Layout from "../layout/layout.ts"
import * as Output from "./output.ts"
import { type DrawError, Rasterizer } from "./rasterizer.ts"
import * as Soundtrack from "../audio/soundtrack.ts"

export { Concurrency }
export { open, OpenError, EntryError } from "./source.ts"
export { RenderError } from "./workers/process.ts"

export {
  Bitrate,
  CrfOutOfRangeError,
  EncoderError,
  EncoderRequiresMp4Error,
  type EncodingOptions,
  FfmpegFailedError,
  FfmpegUnavailableError,
  Format,
  H264Encoder,
  OddDimensionsError,
  UnsupportedEncodingOptionError,
  UnsupportedFormatError,
  WrongFrameCountError,
  WrongFrameSizeError,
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
export type WriteOptions<E> = {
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
} & EncodingOptions

/**
 * Writes a movie from frames of pixels a program has, whatever drew them: frames no film's view
 * drew, such as scene IR drawn with the `Rasterizer`, or another program's. A film is rendered
 * with `Movie.render`, which draws and encodes its frames without their pixels passing through
 * the program.
 *
 * Fails with the frame stream's own error when it stops early, with an `EncoderError` when FFmpeg
 * does, the frames aren't the movie's, or `crf`/`maxBitrate` don't fit the format, and with a
 * `SchemaError` for a `video` or `maxBitrate` that doesn't decode, such as `fps: 29.97`.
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
  crf: requestedCrf,
  maxBitrate: requestedMaxBitrate,
}: WriteOptions<E>) {
  const {
    format,
    encoder = "libx264",
    crf,
    maxBitrate,
  } = yield* decodeOutput(output, { encoder: requested, crf: requestedCrf, maxBitrate: requestedMaxBitrate })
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
        crf,
        maxBitrate,
        threads: yield* defaultConcurrency,
        file: temporary,
        sound: sound === undefined ? undefined : path.resolve(sound),
        title,
        whole: true,
      })
      const child = yield* spawner
        .spawn(ChildProcess.make(program, args, { stdin, stdout: "ignore", forceKillAfter: "2 seconds" }))
        .pipe(Effect.mapError((cause) => encoderError(new FfmpegUnavailableError({ tool: "ffmpeg", cause }))))
      const [status, stderr] = yield* Effect.all([Effect.exit(child.exitCode), diagnostics(child)], { concurrency: 2 })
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
  options: { readonly output: string; readonly soundtrack?: string | undefined; readonly title?: string | undefined },
) {
  yield* Parts.join(parts, options)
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
 * mix aims for. A shot or span keeps the whole film's mix gain. The gain goes after the master's
 * own changes and before the limiter. It stops where the limiter would pull peaks down more than
 * 3 dB. Without a target the mix keeps its own gain. `Movie.listen` measures this mix.
 *
 * AAC and Opus can raise peaks. `Movie.render` checks the encoded track, including for a selection,
 * and turns it down if needed to keep its true peak at or below −1 dBTP. `Written.audio` reports
 * what the file plays and how much this last step turned it down.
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
 * only or all of it, and how loud before encoding.
 *
 * @category rendering
 */
export interface SoundtrackOptions extends Selection, Delivery {
  readonly output: string
}

/**
 * A film's mix as a 48 kHz WAV before any gain reduction for AAC or Opus. Every sound and line it
 * plays, from the sample each starts on, through the timeline’s mix changes. Nothing, and `false`,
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
  return (yield* Parts.writeWav(prepared, { output, segment, loudness: delivered })) !== undefined
})

export { check, type CheckOptions, type CheckReport, type CheckError, type CheckWarning, SafeArea } from "./check.ts"

export type { InspectedNode, InspectedText, InspectedView } from "../layout/inspect.ts"
export { Finding as LayoutFinding } from "../layout/layout.ts"

/**
 * One frame as the renderer lays it out. All boxes are in frame pixels unless
 * the node belongs to a texture, which has its own coordinates.
 *
 * @category inspection
 */
export interface Inspection {
  /** The requested frame in the prepared film, counted from zero. */
  readonly frame: Film.FrameIndex
  /** The start of that frame in seconds. */
  readonly time: number
  /** The scene before layout, as returned by `prepared.sceneAt(frame)`. */
  readonly scene: Scene.Frame
  /** Nodes in drawing order. Include the texture when identifying a node inside one. */
  readonly layout: ReadonlyArray<InspectedNode>
  /** Each painted view instance in the frame, excluding those inside textures. */
  readonly views: ReadonlyArray<InspectedView>
  /** Everything that prevents layout. If any errors are present, the layout is partial. */
  readonly errors: ReadonlyArray<Layout.FrameLayoutError & { readonly frame: Film.FrameIndex }>
  /** Layout warnings, such as a line cut by `maxLines`. */
  readonly findings: ReadonlyArray<LayoutFinding>
}

/**
 * Inspect a prepared frame as `corte frame` does, without drawing pixels.
 * For a spatial volume, `layout[].optics[].volume.density` identifies the grid's frame and
 * its transform into the object before placement. The grid bounds do not measure clipping.
 * An out-of-range frame or a failure to build its scene fails the Effect.
 * A scene that cannot be laid out still gives you its layout errors to examine together.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Movie } from "corte-video"
 *
 * export const titleFitsWidth = Effect.fn(function* <E>(prepared: Film.Prepared<E>) {
 *   const frame = yield* Movie.inspect(prepared, Film.FrameIndex.make(30))
 *   const title = frame.layout.find((node) => node.id === "title" && node.texture === undefined)
 *   return frame.errors.length === 0 && title?.text?.fits === true
 * })
 * ```
 *
 * @category inspection
 */
export const inspect = Effect.fn("Movie.inspect")(function* <E>(
  prepared: Film.Prepared<E>,
  frame: Film.FrameIndex,
): Effect.fn.Return<Inspection, E | Film.FrameError> {
  const { scene, layout, views, errors, findings } = yield* Drawings.inspect(prepared, frame)
  return {
    frame,
    time: frame / prepared.video.fps,
    scene,
    layout,
    views,
    errors: errors.map((error) => error.inFrame(frame)),
    findings,
  }
})

// Rendering: a prepared film, through the Rasterizer and the Encoder, to a movie.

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
  /**
   * Frames in flight at once (1–64). By default the frame size, available memory and CPU count
   * set the limit. Frames arrive in order.
   */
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
      const parallel = yield* decodeConcurrency(options.concurrency ?? (yield* automatic(prepared.video, "frames")))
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
export type RenderOptions = Selection &
  Delivery & {
    /** Reuse unchanged encoded stretches and drawn frames. Sound is always mixed afresh.
     * The renderer supplies its device identity for the cache. */
    readonly incremental?: boolean | undefined
    /** Split the selection across this many processes (1–64). Each has its own encoder.
     * With Movie.open and Skia each can also build scenes in a separate runtime.
     * Workers share recorded takes when Film.provide receives only direct Voice.toLayer casts.
     * Other services and films prepared in memory keep scene functions in the owner.
     * A GIF always uses one process. */
    readonly processes?: number | undefined
    readonly output: string
    readonly title?: string | undefined
    /** `false` leaves the sound out, for parts whose soundtrack is laid under them when they're joined. */
    readonly audio?: boolean | undefined
    /**
     * Parallelism per process (1–64). By default the processes share up to 16 cores, with at least
     * one slot each. Larger frames, incremental caching and low available memory reduce the default.
     * This controls how many pieces run together. CPU count sets the encoder threads per piece.
     * The chosen frame parallelism is reported in `Written.concurrency`.
     */
    readonly concurrency?: number | undefined
  } & EncodingOptions

const Thumbnail = Schema.Struct({ width: Schema.Int, height: Schema.Int, rgba: Schema.Uint8Array })

/**
 * What a render says as it goes, each a fact: `SoundMixed` once its sound is mixed, when it has
 * any; `Drawn` for each completed frame, including reused ones, in no order, the last of them
 * with `done` at `count`; and `Written`, the last, once the movie is there.
 *
 * @category rendering
 */
export const Progress = Schema.TaggedUnion({
  SoundMixed: {},
  Drawn: {
    /** Zero-based process among those rendering the selection. */
    lane: Schema.Int,
    /** Newly drawn, read from cached pixels or already in an encoded segment. */
    origin: Process.Origin,
    worker: Schema.optionalKey(Process.Work),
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
    /** Measurements of the encoded track. Absent when the movie carries no audio. */
    audio: Schema.optionalKey(
      Schema.Struct({
        /** Integrated LUFS, null when nothing passes the loudness gate. */
        loudness: Schema.NullOr(Schema.Finite),
        /** True peak in dBTP, null for silence. */
        truePeak: Schema.NullOr(Schema.Finite.check(Schema.isLessThanOrEqualTo(Meter.peakLimit))),
        /** Extra gain reduction in dB to keep the encoded track at or below −1 dBTP. */
        attenuationDb: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
        /** Requested LUFS for a whole film. A selection has no target of its own. */
        target: Schema.optionalKey(
          Schema.Struct({
            loudness: Loudness,
            /** Why the track missed its target by more than 0.5 LU or couldn't be measured. */
            warning: Schema.optionalKey(Schema.String),
          }),
        ),
      }).check(
        Schema.makeFilter(
          ({ truePeak, loudness }) => truePeak !== null || loudness === null || "Silence has no measurable loudness",
        ),
        Schema.makeFilter(
          ({ target, loudness }) =>
            target === undefined ||
            Meter.missed(loudness, target.loudness) === (target.warning !== undefined) ||
            "A missed loudness target needs a warning",
        ),
      ),
    ),
    /** Number of shares used, capped at the number of frames. */
    processes: Concurrency,
    /** How many runtimes built scenes, including a single runtime for an in-memory film. */
    sceneProcesses: Concurrency,
    /** The cache's work and size after pruning, present for incremental renders. */
    incremental: Schema.optionalKey(Reuse.Incremental),
    output: Schema.String,
    /** Size of the written file in bytes. */
    bytes: Schema.optionalKey(Schema.Int),
    /** Overall file bitrate in kilobits per second (video, audio, and container). */
    bitrateKbps: Schema.optionalKey(Schema.Int),
    /** The frame parallelism budget per process, whether given or chosen automatically. */
    concurrency: Concurrency,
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
 * A render reports the movie, the frame parallelism budget per process, how long it took,
 * how long its frames did, added up, what encoding took and the levels of its encoded audio.
 *
 * @category rendering
 */
export type Written = typeof Progress.cases.Written.Type

/**
 * Renders a prepared composition to a movie, as `Movie.render` does, and says what it does as it
 * goes: running the stream is the render. Its frames are described here and drawn and encoded
 * where the `Rasterizer` records, several pieces of the film at once, each by an FFmpeg of its
 * own, then joined over the sound, mixed once. The `origin` of a completed frame tells
 * whether it was drawn, read from cached pixels (`"frame"`) or part of a reused encoded
 * stretch (`"segment"`).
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
  | E
  | DrawError
  | EncoderError
  | Film.FrameError
  | Schema.SchemaError
  | PlatformError.PlatformError
  | Process.RenderError
  | Config.ConfigError
  | PlatformError.BadArgument,
  Rasterizer | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Stream.unwrap(
    Effect.map(decodeLoudness(options.loudness), (loudness) => Engine.render(prepared, { ...options, loudness })),
  ).pipe(Stream.withSpan("Movie.streamRender"))

/**
 * Renders a prepared composition to a movie, in the format `output`'s extension asks for, with its
 * mixed sound: all of it, or a `shot`'s or a `span`'s. It's `Movie.streamRender` run to its last
 * word, which reports the render time and the measured levels of the encoded track in `audio`.
 *
 * ```ts
 * import { BunServices } from "@effect/platform-bun"
 * import { Effect } from "effect"
 * import { Film, Movie, Skia } from "corte-video"
 *
 * declare const prepared: Film.Prepared<never>
 *
 * const film = Movie.render(prepared, { output: "film.mp4", incremental: true, processes: 4 }).pipe(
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
 * One playback against everything else, including simultaneous voices. Measured over its
 * active blocks within the selected source interval, with the mix's sidechain and limiter gains.
 * Blocks span 400 ms (or the entire interval if shorter), with a 100 ms step. Only blocks
 * above −70 LUFS and within 15 LU of this playback's loudest block count.
 * A shared effect can prevent separation. Silence describes the final mix, while BelowGate
 * means the playback didn't reach the meter's −70 LUFS gate in a non-silent mix.
 *
 * @category listening
 */
export type Balance =
  | {
      readonly _tag: "Measured"
      /** This playback in LUFS. */
      readonly level: number
      /** The rest in LUFS over the same blocks, −Infinity when silent. */
      readonly rest: number
      /** This playback above the rest in dB, +Infinity when alone. */
      readonly margin: number
    }
  | { readonly _tag: "Shared"; readonly stage: string }
  | { readonly _tag: "Silent" }
  | { readonly _tag: "BelowGate" }

interface Interval {
  /** The exact interval measured, relative to the selection. The end is exclusive. */
  readonly window: { readonly start: Moment.Moment; readonly end: Moment.Moment }
  /** Frames touched by the interval, relative to the selection. The end is exclusive. */
  readonly startFrame: number
  readonly endFrame: number
  /** This playback against the rest of the mix, including other voices. */
  readonly balance: Balance
}

/**
 * A music, effects or ambience placement in the selection. Its interval ends with the
 * source, before any added effect tail. A quiet sound can be intentional.
 *
 * @category listening
 */
export interface HeardSound extends Interval {
  readonly _tag: "Sound"
  /** Zero-based placement in its cut, reached through nest placements outermost first. */
  readonly playback: PlaybackId.Path<typeof PlaybackId.Sound.Type>
  readonly name: string
  readonly role: Exclude<Mix.Role, "dialogue">
}

/**
 * A voice line or dialogue recording. Use `balance` for this playback and
 * `dialogue` for all dialogue together in its interval. Only recognized speech has a transcript.
 *
 * @category listening
 */
export type Audible = Interval &
  (WithWords | WithoutWords) & {
    /**
     * The placement in the prepared cut. Follow `through` into each enclosing nest, outermost
     * first. Indices are zero-based in each cut's nests, then lines or sounds according to `_tag`.
     */
    readonly playback: PlaybackId.Path<typeof PlaybackId.Line.Type | typeof PlaybackId.Sound.Type>
    /** Dialogue against non-dialogue, before shared master inserts and limiting. */
    readonly dialogue: {
      /**
       * Dialogue during this interval, including overlapping voices, in LUFS. The balance uses
       * the separate stems before shared master inserts and limiting. A silent final mix or
       * dialogue below the meter gate gives −Infinity.
       */
      readonly voice: number
      /** Mean background during active speech in LUFS. −Infinity if the background is silent or no speech passes the gate. */
      readonly under: number
      /**
       * Dialogue above background in dB. Below 6 it can be hard to hear.
       * +Infinity means silent background during speech. −Infinity means no dialogue passed the gate.
       */
      readonly margin: number
    }
  }

type WithoutWords = { readonly recognition: "silent" | "unrequested" | "noWords"; readonly transcript?: never }
type WithWords = { readonly recognition: "recognized"; readonly transcript: string }

/**
 * A voice line, as the finished mix lets it be heard.
 *
 * @category listening
 */
export type HeardLine = Audible & {
  readonly _tag: "Line"
  readonly playback: PlaybackId.Path<typeof PlaybackId.Line.Type>
  readonly speaker?: string
  /** What it says. */
  readonly text: string
} & (
    | (WithoutWords & { readonly understood?: never; readonly misheard?: never })
    | (WithWords & {
        /** The share of the line's words the model got, from 0 to 1. */
        readonly understood: number
        /**
         * The words a `Speech.word` or a lexicon pronounces in it that the model didn't write down
         * as written, when it has any: a pronunciation to check by ear.
         */
        readonly misheard?: ReadonlyArray<string>
      })
  )

/**
 * A recording played as dialogue, footage's sound or a sound with the dialogue role, as the finished
 * mix lets it be heard: measured as a line is. Its words aren't known, so what a model hears of it is
 * written down and not compared.
 *
 * @category listening
 */
export type HeardRecording = Audible & {
  readonly _tag: "Recording"
  readonly playback: PlaybackId.Path<typeof PlaybackId.Sound.Type>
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
  /** Add this whole-film frame to a playback frame to compare it with a warning. */
  readonly selectionStart: Film.FrameIndex
  /** Integrated loudness of the mix, in LUFS, as platforms measure it before they turn videos up or down. */
  readonly loudness: number
  /**
   * Its true peak, in dBTP: the loudest point between samples too, as BS.1770 measures it, which an
   * encoder can reach. Over −1, a platform's AAC may clip it.
   */
  readonly truePeak: number
  /** Line times are relative to the start of the selection. */
  readonly lines: ReadonlyArray<Heard>
  /** Music, effects and ambience in playback order, with times relative to the selection. */
  readonly sounds: ReadonlyArray<HeardSound>
  /** What the film, and each nest, listens to with `Mix.listen`, as their views read it. */
  readonly listened: ReadonlyArray<Listened>
  /** Warnings point to frames of the whole film. A peak can affect a selection from just outside it. */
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
   * The listening's id: `"master"`, a role, `"group <name>"`, `"voice <key>"`, `"<sound> #<placement>"` or
   * `"<nest> #<placement>"`, then its range, `" 30–150 Hz"`, when it hears one, all led by the
   * nest's name, `"intro: "`, when a nest listens to it.
   */
  readonly id: Mix.Listening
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
 * `listen` passes through the callback's errors and service requirements.
 *
 * @category listening
 */
export interface ListenOptions<E = never, R = never> extends Selection, Delivery {
  /** Receives each non-silent interval of the finished mix. Return one string per sound, in order, empty for no words. */
  readonly transcribe?: ((sounds: ReadonlyArray<Sound>) => Effect.Effect<ReadonlyArray<string>, E, R>) | undefined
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
 * Listens to a film's mix, or a shot's or span's, before encoding for a movie. Measures its
 * loudness and each playback against the rest of the mix. The balance in `lines` and
 * `sounds` includes other voices as competition. A shared effect can make individual levels
 * unavailable. The dialogue stem measurements on each line still include all voices together.
 * With `transcribe`, a model hears the finished mix during each line, including overlaps.
 * `understood` compares those words to the script. Recordings with no speech-level samples
 * in the selection are omitted from dialogue. Warnings flag buried or misheard lines and mixes
 * far from what platforms play at. What the film listens to with `Mix.listen` is in `listened`: how
 * loud each runs, in dBFS, and where its onsets fall, for a view that reads them to be checked.
 *
 * @category listening
 */
export const listen = Effect.fn("Movie.listen")(function* <E, E2 = never, R = never>(
  prepared: Film.Prepared<E>,
  { shot, span, transcribe, loudness: asked }: ListenOptions<E2, R> = {},
) {
  const delivery = yield* decodeLoudness(asked)
  const segment = yield* select(prepared, { shot, span })
  const { layout } = prepared
  const listened = listenedOf(layout, prepared.video.fps, segment)
  const offset = segment?.startFrame ?? 0
  const selectionStart = Film.FrameIndex.make(offset)
  const silent: Listening = {
    selectionStart,
    loudness: Number.NEGATIVE_INFINITY,
    truePeak: Number.NEGATIVE_INFINITY,
    lines: [],
    sounds: [],
    listened,
    warnings: [],
  }
  const { fps } = prepared.video
  const { video, window } = Parts.windowOf(prepared, segment)
  const { clips, strips, recordings } = listeningMix(layout, fps, offset, offset + video.durationInFrames)
  if (clips.length === 0) return silent
  const {
    audio: mix,
    balance,
    voice,
    under,
    pulled: squeezed,
    trigger,
  } = Soundtrack.mixApart({ clips, strips, video, window, loudness: delivery })
  const weighted = { voice: voice.map(Meter.kWeighted), under: under.map(Meter.kWeighted) }

  // Keep the same sample origin as the mixer. Frames are only for locating a result in the picture.
  const origin = Rate.firstSample(offset, sampleRate, fps)
  const left = mix[0] ?? new Float32Array(0)
  const right = mix[1] ?? left
  const spoken = [
    ...linesHeard(layout, fps).map(({ line, cut, from, to, playback }) => ({
      playback,
      text: line.text,
      speaker: line.speaker,
      language: line.language,
      pronounced: (line.pronounced ?? []).map(({ word }) => word),
      recording: undefined,
      cut,
      from,
      to,
    })),
    ...recordings
      .filter(({ role }) => role === "dialogue")
      .map(({ name, from, to, playback }) => ({
        playback,
        text: "",
        speaker: undefined,
        language: undefined,
        pronounced: [],
        recording: name,
        cut: false,
        from,
        to,
      })),
  ].sort((a, b) => a.from - b.from)
  const momentAt = (sample: number) => Moment.fromFlicksUnsafe(sample * (Moment.flicksPerSecond / sampleRate))
  const interval = (
    line: { readonly playback: Audible["playback"]; readonly from: number; readonly to: number; readonly cut: boolean },
    role: Mix.Role,
  ) => {
    const first = Math.round(line.from * sampleRate) - origin
    const last = Math.round(line.to * sampleRate) - origin
    const from = Math.max(0, first)
    const to = Math.min(left.length, last)
    if (to <= from) return undefined
    const start = Math.max(0, Rate.frameOfSample(origin + from, sampleRate, fps) - offset)
    const end = Math.min(video.durationInFrames, Rate.frameOfSample(origin + to - 1, sampleRate, fps) - offset + 1)
    // A master insert can silence both stems together. Check the actual output before measuring
    // their balance, even when a filter's history still carries energy from the previous line.
    const silent = !mix.some((channel) => channel.subarray(from, to).some((sample) => sample !== 0))
    const measured = silent ? undefined : balance(line.playback, role, from, to)
    const report: Interval = {
      window: { start: momentAt(from), end: momentAt(to) },
      startFrame: start,
      endFrame: end,
      balance:
        measured === undefined
          ? { _tag: "Silent" }
          : measured._tag === "Shared"
            ? { _tag: "Shared", stage: measured.stage }
            : measured,
    }
    // What shares a stage with it, measured with it, for the warning.
    const together = measured?._tag === "Shared" ? measured.together : undefined
    return { from, to, report, together, silent, cut: line.cut || first < from || last > to }
  }
  const sounds = recordings.flatMap((sound): ReadonlyArray<HeardSound> => {
    const { role, playback, name } = sound
    if (role === "dialogue") return []
    const span = interval(sound, role)
    return span === undefined ? [] : [{ _tag: "Sound", ...span.report, playback, name, role }]
  })
  const measured = spoken.flatMap((line) => {
    const span = interval(line, "dialogue")
    if (span === undefined) return []
    const levels = span.silent
      ? Meter.over([], [], 0, 0)
      : Meter.over(weighted.voice, weighted.under, span.from, span.to)
    return [{ line, ...span, dialogue: levels }]
  })

  // A neighboring line can start on the very next sample. Never feed its words to this line.
  const requests =
    transcribe === undefined
      ? []
      : measured.flatMap(({ line, from, to, silent }, index) => {
          if (silent) return []
          const samples = Float32Array.from(
            { length: to - from },
            (_, at) => ((left[from + at] ?? 0) + (right[from + at] ?? 0)) / 2,
          )
          return [{ index, sound: { samples, sampleRate, language: line.language } }]
        })
  const written = yield* transcribeBatch(
    requests.map(({ sound }) => sound),
    transcribe,
  )
  const transcripts = new Map(requests.map(({ index }, at) => [index, written[at]?.trim()]))
  // How each language the lines speak says numbers, loaded once a language.
  const languages = [...new Set(requests.map(({ sound }) => sound.language))]
  const spellers = new Map(
    yield* Effect.forEach(languages, (language) =>
      Effect.map(Words.speller(language), (speller) => [language, speller] as const),
    ),
  )

  const lines = measured.map(({ line, report, silent, dialogue }, index): Heard => {
    const transcript = transcripts.get(index) || undefined
    const audible = { ...report, dialogue }
    const absent: WithoutWords = {
      recognition: silent ? "silent" : transcribe === undefined ? "unrequested" : "noWords",
    }
    return line.recording === undefined
      ? {
          _tag: "Line",
          playback: line.playback,
          ...audible,
          ...(line.speaker === undefined || line.speaker.length === 0 ? {} : { speaker: line.speaker }),
          text: line.text,
          ...(transcript === undefined
            ? absent
            : {
                recognition: "recognized" as const,
                transcript,
                understood: Words.understood(line.text, transcript, spellers.get(line.language), line.language),
                ...(line.pronounced.length === 0
                  ? {}
                  : {
                      misheard: line.pronounced.filter(
                        (word) => Words.understood(word, transcript, spellers.get(line.language), line.language) < 1,
                      ),
                    }),
              }),
        }
      : {
          _tag: "Recording",
          playback: line.playback,
          ...audible,
          name: line.recording,
          ...(transcript === undefined ? absent : { recognition: "recognized" as const, transcript }),
        }
  })
  // A cut or overlapping line cannot be judged against its complete script.
  const comparable = measured.map(
    ({ cut, from, to }, index) =>
      !cut &&
      !measured.some(
        (other, at) => at !== index && other.line.recording === undefined && other.from < to && from < other.to,
      ),
  )
  const { loudness, truePeak, peakSeconds } = Meter.measure(mix)
  const warnings: Array<Film.Warning> = []
  const who = (line: Heard) =>
    line._tag === "Line"
      ? `${line.speaker === undefined ? "" : `${line.speaker} `}("${line.text.split("\n")[0] ?? line.text}")`
      : `The recording "${line.name}"`
  const above = (margin: number) =>
    margin < 0
      ? `${(-margin).toFixed(1)} dB below`
      : `${margin < clearMargin ? "only " : ""}${Number.isFinite(margin) ? margin.toFixed(1) : "∞"} dB above`
  // A line already playing when what was listened to starts is warned about on its first frame.
  const onFrame = (line: Heard) => Film.FrameIndex.make(offset + Math.max(0, line.startFrame))
  for (const [index, line] of lines.entries()) {
    const { balance } = line
    if (balance._tag === "Silent") {
      warnings.push({
        frame: onFrame(line),
        message: `${who(line)} is silent in the final mix: check its routing, gain and master effects`,
      })
    } else if (balance._tag === "BelowGate") {
      warnings.push({ frame: onFrame(line), message: `${who(line)} is too quiet in the mix to be heard: turn it up` })
    } else if (balance._tag === "Measured" && balance.margin < clearMargin) {
      warnings.push({
        frame: onFrame(line),
        message: `${who(line)} is ${above(balance.margin)} the rest of the mix and may be hard to make out`,
      })
    } else if (balance._tag === "Shared") {
      // Never drop the check without saying so: measure it with what shares the stage instead.
      const together = measured[index]?.together
      const margin =
        together === undefined
          ? ""
          : `; with what shares it, it is ${above(together.margin)} the rest of the mix${together.margin < clearMargin ? " and may be hard to make out" : ""}`
      warnings.push({
        frame: onFrame(line),
        message: `${who(line)} can't be measured apart from what plays with it through ${balance.stage}${margin}`,
      })
    }
    if (
      line._tag === "Line" &&
      line.recognition === "recognized" &&
      line.understood < 0.75 &&
      comparable[index] === true
    ) {
      warnings.push({ frame: onFrame(line), message: `${who(line)} is heard as "${line.transcript}"` })
    } else if (
      line._tag === "Line" &&
      line.recognition === "recognized" &&
      (line.misheard ?? []).length > 0 &&
      comparable[index] === true
    ) {
      warnings.push({
        frame: onFrame(line),
        message: `${who(line)} is heard as "${line.transcript}", without ${(line.misheard ?? []).map((word) => `"${word}"`).join(", ")}: check how it's pronounced`,
      })
    }
  }
  if (delivery === undefined && Number.isFinite(loudness) && Math.abs(loudness - platformLoudness) > 4) {
    warnings.push({
      frame: Film.FrameIndex.make(offset),
      message:
        `The mix is ${loudness.toFixed(1)} LUFS; platforms play videos at about ${platformLoudness}, ` +
        (loudness > platformLoudness ? "so they'll turn it down" : "so it will sound quiet next to others") +
        `: deliver it with loudness ${platformLoudness} (corte render --loudness ${platformLoudness}), and listen with it too`,
    })
  }
  const peakFrame = Film.FrameIndex.make(trigger?.frame ?? offset)
  const advice = trigger === undefined ? "Check the loudest sounds." : Soundtrack.peakMessage(trigger)
  // Turned up no further than its peaks let it be, the mix stays short of where it's delivered. Over
  // a shot or a span, the film's gain plays it as loud as it is in the film, so only the whole is held to it.
  if (
    delivery !== undefined &&
    segment === undefined &&
    Number.isFinite(loudness) &&
    loudness < delivery &&
    Meter.missed(loudness, delivery)
  ) {
    warnings.push({
      frame: peakFrame,
      message: `Delivered at ${delivery} LUFS, the mix reaches only ${loudness.toFixed(1)}: any louder and the limiter would pull its peaks down more than ${Meter.squashing} dB. ${advice}`,
    })
  }
  // How far the limiter pulls what's listened to down at most, its release from a peak before it
  // included, to the 0.1 dB it's said in: as far as a delivery turns a mix up, and no further, isn't
  // worth a word.
  const pulled = Math.round(10 * squeezed) / 10
  if (pulled > Meter.squashing) {
    warnings.push({
      frame: peakFrame,
      message: `The limiter pulls the mix's peaks down ${pulled.toFixed(1)} dB: it may sound squashed. ${advice}`,
    })
  }
  if (truePeak > Meter.peakLimit) {
    warnings.push({
      frame: Film.FrameIndex.make(offset + Math.min(video.durationInFrames - 1, Math.floor(peakSeconds * fps))),
      message: `The mix's true peak is ${truePeak.toFixed(1)} dBTP, over −1: an encoder may clip it. Turn the loudest sounds down`,
    })
  }
  return {
    loudness,
    truePeak,
    selectionStart,
    lines,
    sounds,
    listened,
    warnings: warnings.sort((a, b) => a.frame - b.frame),
  } satisfies Listening
}, Effect.scoped)
