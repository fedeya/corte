import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import type * as Tracer from "effect/Tracer"
import { type Canvas, type DrawError, type Part, PartError, type Thumbnail } from "../rasterizer.ts"
import * as Soundtrack from "../../audio/soundtrack.ts"
import { FfmpegUnavailableError } from "../../assets/ffmpeg.ts"
import { FrameIndex } from "../../time/frame-index.ts"
import type * as Film from "../../film/value.ts"
import * as Measure from "@corte/runtime/Measure"
import { formatOf } from "../plan.ts"
import * as Rate from "../../time/rate.ts"

// How a movie is encoded: the formats corte writes, FFmpeg's arguments for each, why FFmpeg
// didn't write one, and the recording of a prepared film's frames into the processes that
// encode them. `Movie` is the public face of what's here; `corte render --incremental` records its
// segments with the same.

/**
 * What a movie is written as, from its file's extension: H.264 MP4, ProRes 4444 MOV and VP9 WebM
 * (both keep transparency, for overlays), or an animated GIF.
 *
 * @category rendering
 */
export const Format = Schema.Literals(["mp4", "mov", "webm", "gif"])
export type Format = typeof Format.Type

/**
 * The H.264 encoder FFmpeg uses for MP4 output: `libx264` on the CPU (default), `h264_nvenc` on
 * NVIDIA GPUs, or `h264_videotoolbox` on macOS.
 *
 * @category rendering
 */
export const H264Encoder = Schema.Literals(["libx264", "h264_nvenc", "h264_videotoolbox"])
export type H264Encoder = typeof H264Encoder.Type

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
 * An explicit H.264 encoder needs an MP4 output.
 *
 * @category errors
 */
export class EncoderRequiresMp4Error extends Schema.TaggedError<EncoderRequiresMp4Error>(
  "corte/Movie/EncoderRequiresMp4Error",
)("EncoderRequiresMp4Error", { output: Schema.String, encoder: H264Encoder }) {
  override get message(): string {
    return `The H.264 encoder ${this.encoder} requires .mp4 output: change ${this.output} to .mp4 or omit the encoder choice`
  }
}

/**
 * The format needs an even width and height, and the film's aren't.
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
    return `The movie has ${this.expected} frames, and its frame stream ${given}: give it as many frames as its video's durationInFrames`
  }
}

/**
 * The movie couldn't be written: its format, its size, or FFmpeg. `reason` says which.
 *
 * @category errors
 */
export class EncoderError extends Schema.TaggedError<EncoderError>("corte/Movie/EncoderError")("EncoderError", {
  reason: Schema.Union([
    UnsupportedFormatError,
    EncoderRequiresMp4Error,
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

export const encoderError = (reason: EncoderError["reason"]) => new EncoderError({ reason })

const decodeH264Encoder = Schema.decodeUnknownEffect(H264Encoder)
export const decodeOutput = Effect.fnUntraced(function* (output: string, requested: H264Encoder | undefined) {
  const format = formatOf(output)
  if (format === undefined) return yield* encoderError(new UnsupportedFormatError({ output }))
  const encoder = requested === undefined ? undefined : yield* decodeH264Encoder(requested)
  if (encoder !== undefined && format !== "mp4") {
    return yield* encoderError(new EncoderRequiresMp4Error({ output, encoder }))
  }
  return { format, encoder }
})

/** What FFmpeg's `-benchmark` says it took, read from the end of its log. */
export const timings = (stderr: string) => {
  const match = /bench:\s+utime=([\d.]+)s stime=([\d.]+)s rtime=([\d.]+)s/.exec(stderr)
  if (match === null) return undefined
  const [, user, system, wall] = match
  return { cpuMs: (Number(user) + Number(system)) * 1000, wallMs: Number(wall) * 1000 }
}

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
// An MP4's frames reach FFmpeg as YUV, already BT.709 in the limited range: they're only marked.
const markedBt709 = ["-vf", "setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709:range=tv"]

const x264 = { preset: "veryfast", crf: "18" } as const

// The command remains the contract for custom canvases. Only a piece that corte
// will join later can use the native writer, never a command supplied by a film.
const videoPiece = Symbol.for("corte/encoding/H264Piece")
type VideoCommand = Part["command"] & {
  readonly [videoPiece]: typeof x264 & {
    readonly file: string
    readonly threads: number
    readonly num: number
    readonly den: number
  }
}

const isVideoCommand = (command: Part["command"]): command is VideoCommand => Predicate.hasProperty(command, videoPiece)

export const videoOf = ({ command }: Part) => (isVideoCommand(command) ? command[videoPiece] : undefined)

const mp4EncoderArgs = (encoder: H264Encoder, pixelsPerSecond: number): ReadonlyArray<string> => {
  switch (encoder) {
    case "libx264":
      return ["-c:v", "libx264", "-preset", x264.preset, "-crf", x264.crf]
    case "h264_nvenc":
      return ["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "18", "-b:v", "0", "-bf", "0"]
    case "h264_videotoolbox":
      // VideoToolbox's constant-quality mode needs an ARM64 FFmpeg. Use the same bitrate policy
      // on both Mac architectures, scaled to the amount of video being encoded.
      return [
        "-c:v",
        "h264_videotoolbox",
        "-b:v",
        String(Math.max(100_000, Math.round(pixelsPerSecond * 0.15))),
        "-bf",
        "0",
      ]
  }
}

const videoArgs = (
  format: Format,
  encoder: H264Encoder,
  pixelsPerSecond: number,
  whole: boolean,
): ReadonlyArray<string> => {
  switch (format) {
    case "mp4":
      return [
        ...markedBt709,
        ...mp4EncoderArgs(encoder, pixelsPerSecond),
        "-pix_fmt",
        "yuv420p",
        // A piece is read once, to be joined: only the movie itself starts with its index.
        ...(whole ? ["-movflags", "+faststart"] : []),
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

/** What FFmpeg reports it took to encode, when it does. */
export interface Timings {
  readonly cpuMs: number
  readonly wallMs: number
}

/**
 * A piece of a movie: these frames of the film, encoded into `file`. A movie written whole
 * is one piece; several are joined with `Movie.join`, each starting where the one before ends.
 */
export interface Piece {
  readonly startFrame: number
  readonly durationInFrames: number
  readonly file: string
}

/** What recording a film's frames takes, besides the frames. */
export interface RecordOptions {
  readonly format: Format
  readonly encoder: H264Encoder
  readonly pieces: readonly [Piece, ...ReadonlyArray<Piece>]
  /** Frames in the works at once, being drawn or encoded. */
  readonly concurrency: number
  /**
   * For a movie written whole, in its one piece: the WAV laid under it and its title. Pieces to be
   * joined carry neither, and are joined over the sound.
   */
  readonly whole?: { readonly soundtrack?: string | undefined; readonly title?: string | undefined } | undefined
}

/** What a recording says: each frame as it's drawn, in no order, and each piece as it's encoded. */
export type Said =
  | {
      readonly _tag: "Drawn"
      readonly frame: FrameIndex
      readonly sceneMs: number
      readonly rasterMs: number
      /** Its average colour over black, as `#RRGGBB`. */
      readonly color: string
      readonly thumbnail: Option.Option<Thumbnail>
    }
  | { readonly _tag: "Encoded"; readonly piece: number; readonly timings: Timings | undefined }

/**
 * How a render's cores are shared among its encoders: pieces encoded at once, each by an FFmpeg
 * with as many threads. An encoder past a few threads gains little, so the cores go to several of
 * them; how many frames are drawn at once is the canvas's to say, which knows where it draws.
 */
export const shares = (concurrency: number, pieces: number, encoder: H264Encoder) => {
  // A hardware encoder takes few sessions at once, and encodes on its own.
  const most = encoder === "libx264" ? Math.max(1, Math.round(concurrency / 3)) : 2
  const encoding = Math.max(1, Math.min(pieces, most))
  return { encoding, threads: Math.max(1, Math.ceil(concurrency / encoding)) }
}

const { sampleRate } = Soundtrack

// Keep the declared bitrate when copying an encoded track. The movie's edit
// list counts in samples so it can trim the last AAC packet exactly.
export const audioArgs = (format: Format, copy = false) =>
  format === "webm"
    ? ["-c:a", copy ? "copy" : "libopus", "-b:a", "160k"]
    : ["-c:a", copy ? "copy" : "aac", "-b:a", "192k", "-movie_timescale", String(sampleRate)]

/** The FFmpeg that encodes a piece from the frames on its standard input. */
export const commandOf = ({
  video: { width, height, fps },
  frames,
  format,
  encoder,
  threads,
  file,
  sound,
  title,
  whole,
}: {
  readonly video: Pick<Film.Spec, "width" | "height" | "fps">
  readonly frames: number
  readonly format: Format
  readonly encoder: H264Encoder
  readonly threads: number
  readonly file: string
  readonly sound: string | undefined
  readonly title: string | undefined
  readonly whole: boolean
}): readonly [string, ...Array<string>] => {
  // GIFs have no sound; the others take the soundtrack in their own codec, as long as the picture.
  const samples = Rate.firstSample(frames, sampleRate, fps)
  const audio =
    format === "gif" || sound === undefined
      ? { inputs: [], output: ["-an"] }
      : {
          inputs: ["-i", sound],
          output: [
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-af",
            `aresample=${sampleRate},apad=whole_len=${samples},atrim=end_sample=${samples}`,
            ...audioArgs(format),
          ],
        }
  // A GIF needs a palette made from all its frames, so FFmpeg holds them until the end.
  const picture =
    format === "gif"
      ? [
          "-filter_complex",
          "[0:v]split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
        ]
      : []
  const command: [string, ...Array<string>] = [
    "ffmpeg",
    "-hide_banner",
    "-loglevel",
    "info",
    "-nostats",
    "-benchmark",
    "-nostdin",
    "-y",
    ...(audio.inputs.length === 0 ? [] : ["-xerror"]),
    "-f",
    "rawvideo",
    "-pixel_format",
    format === "mp4" ? "yuv420p" : "rgba",
    "-video_size",
    `${width}x${height}`,
    "-framerate",
    // The rate as a ratio, `30000/1001`, so FFmpeg keeps it exactly.
    Rate.ratio(fps),
    "-i",
    "pipe:0",
    ...audio.inputs,
    ...picture,
    ...audio.output,
    ...(title === undefined ? [] : ["-metadata", `title=${title}`]),
    "-threads",
    String(threads),
    ...videoArgs(format, encoder, width * height * fps, whole),
    file,
  ]
  if (whole || sound !== undefined || title !== undefined || format !== "mp4" || encoder !== "libx264") return command
  const rate = Rate.ratioOf(fps)
  return Object.assign(command, {
    [videoPiece]: { ...x264, file, threads, num: Number(rate.frames), den: Number(rate.per) },
  })
}

/** The last lines of what FFmpeg printed, for an error to show. */
export const logOf = (stderr: string) => stderr.trim().split("\n").slice(-8).join("\n")

/**
 * Records `pieces` of a prepared film with `canvas`, each into its file: every frame's scene
 * built and described here, drawn and encoded where the canvas records. An MP4's frames are drawn
 * over black and reach FFmpeg as YUV; a GIF's over black, as RGBA; a MOV's and a WebM's keep what
 * nothing draws on transparent.
 *
 * Each frame is built in a span, `Measure.frame`, which what describes it reports to, and its
 * drawing, done off the program's thread, is told to the tracer as a span inside it once it's done.
 */
export const record = <E>(
  prepared: Film.Prepared<E>,
  canvas: Canvas,
  options: RecordOptions,
): Stream.Stream<Said, E | DrawError | EncoderError | Film.FrameError, Path.Path> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const path = yield* Path.Path
      const { format, encoder, pieces, whole } = options
      const { width, height, fps } = prepared.video
      const { encoding, threads } = shares(options.concurrency, pieces.length, encoder)
      yield* Effect.annotateCurrentSpan({
        "corte.encoder.pieces": pieces.length,
        "corte.encoder.at-once": encoding,
        "corte.encoder.threads": threads,
      })
      const part = (piece: Piece): Part => ({
        startFrame: FrameIndex.make(piece.startFrame),
        durationInFrames: piece.durationInFrames,
        command: commandOf({
          video: { width, height, fps },
          frames: piece.durationInFrames,
          format,
          encoder,
          threads,
          file: path.resolve(piece.file),
          sound: whole?.soundtrack === undefined ? undefined : path.resolve(whole.soundtrack),
          title: whole?.title,
          whole: whole !== undefined,
        }),
      })
      const [first, ...rest] = pieces
      const size = {
        width,
        height,
        parts: [part(first), ...rest.map(part)] as const,
        encoding,
        concurrency: options.concurrency,
      }
      // What building and describing each frame took, until its drawing is told.
      const building = new Map<
        number,
        {
          readonly sceneMs: number
          readonly started: number
          describeMs: number | undefined
          span: Tracer.Span | undefined
        }
      >()
      const tracer = yield* Effect.tracer
      const recorded = canvas.record(
        format === "mp4"
          ? { ...size, pixels: "yuv420p", background: "#000000" }
          : format === "gif"
            ? { ...size, pixels: "rgba", background: "#000000" }
            : { ...size, pixels: "rgba" },
        (frame, record) =>
          Effect.gen(function* () {
            const [sceneTime, scene] = yield* Effect.timed(prepared.sceneAt(frame))
            const built = {
              sceneMs: Duration.toMillis(sceneTime),
              started: yield* Clock.currentTimeMillis,
              describeMs: undefined as number | undefined,
              span: Option.getOrUndefined(yield* Effect.option(Effect.currentSpan)),
            }
            building.set(frame, built)
            const [describeTime] = yield* Effect.timed(record({ _tag: "Scene", scene }))
            built.describeMs = Duration.toMillis(describeTime)
          }).pipe(Effect.withSpan(Measure.frame, { attributes: { frame } })),
      )
      return recorded.pipe(
        Stream.mapEffect(
          Effect.fnUntraced(function* (event) {
            if (event._tag === "Recorded") {
              const built = building.get(event.frame)
              building.delete(event.frame)
              const now = yield* Clock.currentTimeNanos
              // Its drawing, as a span in the frame's own: where it was drawn, no fiber ran.
              if (built?.span !== undefined) {
                tracer
                  .span({
                    name: Measure.drawing.raster,
                    parent: Option.some(built.span),
                    annotations: Context.empty(),
                    links: [],
                    startTime: now - BigInt(Math.round(event.rasterMs * 1e6)),
                    kind: "internal",
                    root: false,
                    sampled: built.span.sampled,
                  })
                  .end(now, Exit.void)
              }
              // Drawn before describing it was timed, when the two cross: what's left of the wait.
              const describeMs =
                built?.describeMs ??
                (built === undefined ? 0 : Math.max(0, Number(now / 1_000_000n) - built.started - event.rasterMs))
              const said: Said = {
                _tag: "Drawn",
                frame: event.frame,
                sceneMs: built?.sceneMs ?? 0,
                rasterMs: describeMs + event.rasterMs,
                color: event.color,
                thumbnail: event.thumbnail,
              }
              return said
            }
            const said: Said = { _tag: "Encoded", piece: event.part, timings: timings(event.stderr) }
            return said
          }),
        ),
        // A piece that wasn't encoded, as what became of its FFmpeg.
        Stream.mapError((error) => {
          if (!(error instanceof PartError)) return error
          const { reason } = error
          switch (reason._tag) {
            case "ProcessNotStartedError":
              return encoderError(new FfmpegUnavailableError({ tool: "ffmpeg", cause: reason.cause }))
            case "ProcessFailedError":
              return encoderError(new FfmpegFailedError({ exitCode: reason.code, log: logOf(reason.stderr) }))
            case "ProcessKilledError":
              return encoderError(
                new FfmpegFailedError({
                  log: `the encoder of piece ${error.part + 1} was ended by ${reason.signal}\n${logOf(reason.stderr)}`,
                }),
              )
            case "ProcessLeftEarlyError":
              return encoderError(
                new FfmpegFailedError({
                  log: `the encoder of piece ${error.part + 1} exited before taking every frame\n${logOf(reason.stderr)}`,
                }),
              )
          }
        }),
      )
    }),
  )
