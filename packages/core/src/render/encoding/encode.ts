import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Stream from "effect/Stream"
import type * as Tracer from "effect/Tracer"
import { type Canvas, type DrawError, type Part, PartError, type Thumbnail } from "../rasterizer.ts"
import { sampleRate } from "@corte/audio/Signal"
import { FfmpegUnavailableError } from "@corte/runtime/Ffmpeg"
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

/**
 * Constant Rate Factor for MP4 (`0–51`, default `18`) or WebM (`0–63`, default `28`).
 * Lower keeps more detail at a larger file size; higher trades detail for a smaller file.
 *
 * @category rendering
 */
export const Crf = Schema.Int.check(
  Schema.isBetween(
    { minimum: 0, maximum: 63 },
    { message: "crf must be an integer from 0 to 51 for MP4 (default 18) or 0 to 63 for WebM (default 28)" },
  ),
)
export type Crf = typeof Crf.Type

const bitratePattern = /^\s*(\d+(?:\.\d+)?)\s*(k|kbps|m|mbps)\s*$/i
const bitrateBounds = { minimum: 100_000, maximum: 500_000_000 } as const

/**
 * A bitrate string with an explicit unit, such as `"12M"`, `"12 Mbps"`, `"8000k"`, or `"8000 kbps"`.
 * Bare numbers are refused so kilobits and megabits cannot be confused.
 *
 * @category rendering
 */
export type Bitrate =
  | `${number}k`
  | `${number}kbps`
  | `${number} kbps`
  | `${number}M`
  | `${number}Mbps`
  | `${number} Mbps`

/**
 * Video encoder, quality, and bitrate cap options for MP4 and WebM output.
 * `h264_videotoolbox` uses bitrate control rather than `crf`.
 *
 * @category rendering
 */
export type EncodingOptions =
  | {
      /** H.264 encoder for MP4 output (`libx264` by default). Leave it out for other formats. */
      readonly encoder?: "libx264" | "h264_nvenc" | undefined
      /**
       * Constant Rate Factor for MP4 (`0–51`, default `18`) or WebM (`0–63`, default `28`).
       * Lower keeps more detail at a larger file size.
       */
      readonly crf?: number | undefined
      /**
       * Video bitrate cap with its unit (`"12M"`, `"12 Mbps"`, `"8000k"`, `"8000 kbps"`), for MP4
       * or WebM. Enforced per encoded piece on the video stream with a 2-second VBV buffer.
       */
      readonly maxBitrate?: Bitrate | undefined
    }
  | {
      /** macOS VideoToolbox H.264 hardware encoder (MP4 only; uses bitrate control, not `crf`). */
      readonly encoder: "h264_videotoolbox"
      readonly crf?: never
      /**
       * Video bitrate cap with its unit (`"12M"`, `"12 Mbps"`, `"8000k"`, `"8000 kbps"`).
       * Lowers VideoToolbox's target bitrate when below its default and caps VBV.
       */
      readonly maxBitrate?: Bitrate | undefined
    }

/** Parses a bitrate string into whole bits per second, or `undefined` when invalid or out of range (100k–500M). */
export const bitrateBps = (value: string): number | undefined => {
  const match = bitratePattern.exec(value)
  if (match === null) return undefined
  const amount = Number(match[1])
  if (!Number.isFinite(amount)) return undefined
  const unit = (match[2] ?? "").toLowerCase()
  const bps = Math.round(amount * (unit.startsWith("m") ? 1_000_000 : 1000))
  return bps >= bitrateBounds.minimum && bps <= bitrateBounds.maximum ? bps : undefined
}

const canonicalBitrate = (value: string): Bitrate => {
  const match = bitratePattern.exec(value)
  const amount = Number(match?.[1] ?? 0)
  const unit = (match?.[2] ?? "k").toLowerCase()
  return unit.startsWith("m") ? `${amount}M` : `${amount}k`
}

const BitrateLiteral = Schema.Union([
  Schema.TemplateLiteral([Schema.Finite, "k"]),
  Schema.TemplateLiteral([Schema.Finite, "kbps"]),
  Schema.TemplateLiteral([Schema.Finite, " kbps"]),
  Schema.TemplateLiteral([Schema.Finite, "M"]),
  Schema.TemplateLiteral([Schema.Finite, "Mbps"]),
  Schema.TemplateLiteral([Schema.Finite, " Mbps"]),
])

/**
 * Schema for a video bitrate cap with its unit: `"12M"`, `"12 Mbps"`, `"8000k"`, or `"8000 kbps"`
 * (from `100k` to `500M`).
 *
 * @category rendering
 */
export const Bitrate: Schema.Codec<Bitrate, string> = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      bitrateBps(value) !== undefined ||
      `A bitrate cap needs a unit from 100k to 500M, such as "12M", "8000k", or "12 Mbps"; got ${JSON.stringify(value)}`,
  ),
).pipe(
  Schema.decodeTo(
    BitrateLiteral,
    SchemaTransformation.transform({
      decode: (value: string): Bitrate => canonicalBitrate(value),
      encode: (value: Bitrate): string => value,
    }),
  ),
)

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
 * A quality or bitrate option is not supported by the chosen output format or encoder.
 *
 * @category errors
 */
export class UnsupportedEncodingOptionError extends Schema.TaggedError<UnsupportedEncodingOptionError>(
  "corte/Movie/UnsupportedEncodingOptionError",
)("UnsupportedEncodingOptionError", {
  output: Schema.String,
  option: Schema.Literals(["crf", "maxBitrate"]),
  format: Schema.Literals(["mp4", "mov", "webm", "gif", "wav"]),
  encoder: Schema.optionalKey(H264Encoder),
}) {
  override get message(): string {
    const flag = this.option === "crf" ? "crf" : "maxBitrate"
    if (this.format === "wav") {
      return `${this.output} is audio only and does not support ${flag}: render a .mp4 or .webm movie, or omit ${flag}`
    }
    if (this.encoder === "h264_videotoolbox" && this.option === "crf") {
      return "The h264_videotoolbox encoder does not support crf: use maxBitrate, switch to libx264, or omit crf"
    }
    if (this.format === "mp4" && this.option === "maxBitrate") {
      return `${this.output} cannot combine lossless crf 0 with maxBitrate under libx264: raise crf above 0 or omit maxBitrate`
    }
    return `${this.output} (${this.format.toUpperCase()}) does not support ${flag}: use .mp4 or .webm, or omit ${flag}`
  }
}

/**
 * The requested CRF is outside the valid integer range for the chosen output format.
 *
 * @category errors
 */
export class CrfOutOfRangeError extends Schema.TaggedError<CrfOutOfRangeError>("corte/Movie/CrfOutOfRangeError")(
  "CrfOutOfRangeError",
  {
    output: Schema.String,
    format: Schema.Literals(["mp4", "webm"]),
    crf: Schema.Finite,
    minimum: Schema.Int,
    maximum: Schema.Int,
  },
) {
  override get message(): string {
    const fallback = this.format === "mp4" ? 18 : 28
    return `${this.format.toUpperCase()} crf must be an integer from ${this.minimum} to ${this.maximum}; got ${this.crf} (lower keeps more detail, default ${fallback})`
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
 * The movie couldn't be written: its format, its size, or FFmpeg. `reason` says which. When FFmpeg
 * is missing or fails to run, `corte doctor` says how to get it.
 *
 * @category errors
 */
export class EncoderError extends Schema.TaggedError<EncoderError>("corte/Movie/EncoderError")("EncoderError", {
  reason: Schema.Union([
    UnsupportedFormatError,
    EncoderRequiresMp4Error,
    UnsupportedEncodingOptionError,
    CrfOutOfRangeError,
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
const decodeFinite = Schema.decodeUnknownEffect(Schema.Finite)
const decodeBitrate = Schema.decodeUnknownEffect(Bitrate)

export const defaultCrf = (format: Format): number | undefined =>
  format === "mp4" ? 18 : format === "webm" ? 28 : undefined

export const decodeOutput = Effect.fnUntraced(function* (
  output: string,
  requested?: {
    readonly encoder?: H264Encoder | undefined
    readonly crf?: number | undefined
    readonly maxBitrate?: Bitrate | undefined
  },
) {
  const format = formatOf(output)
  if (format === undefined) return yield* encoderError(new UnsupportedFormatError({ output }))
  const encoder = requested?.encoder === undefined ? undefined : yield* decodeH264Encoder(requested.encoder)
  if (encoder !== undefined && format !== "mp4") {
    return yield* encoderError(new EncoderRequiresMp4Error({ output, encoder }))
  }
  const requestedCrf = requested?.crf === undefined ? undefined : yield* decodeFinite(requested.crf)
  const maxBitrate = requested?.maxBitrate === undefined ? undefined : yield* decodeBitrate(requested.maxBitrate)
  const maxBitrateBps = maxBitrate === undefined ? undefined : bitrateBps(maxBitrate)
  let crf: number | undefined
  if (requestedCrf !== undefined) {
    if (format !== "mp4" && format !== "webm") {
      return yield* encoderError(new UnsupportedEncodingOptionError({ output, option: "crf", format }))
    }
    if (format === "mp4" && encoder === "h264_videotoolbox") {
      return yield* encoderError(new UnsupportedEncodingOptionError({ output, option: "crf", format, encoder }))
    }
    const maximum = format === "mp4" ? 51 : 63
    if (!Number.isInteger(requestedCrf) || requestedCrf < 0 || requestedCrf > maximum) {
      return yield* encoderError(new CrfOutOfRangeError({ output, format, crf: requestedCrf, minimum: 0, maximum }))
    }
    crf = requestedCrf
  }
  if (maxBitrate !== undefined && format !== "mp4" && format !== "webm") {
    return yield* encoderError(new UnsupportedEncodingOptionError({ output, option: "maxBitrate", format }))
  }
  if (format === "mp4" && (encoder === undefined || encoder === "libx264") && crf === 0 && maxBitrate !== undefined) {
    return yield* encoderError(
      new UnsupportedEncodingOptionError({ output, option: "maxBitrate", format, encoder: "libx264" }),
    )
  }
  return { format, encoder, crf, maxBitrate, maxBitrateBps }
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
  readonly [videoPiece]: {
    readonly preset: string
    readonly crf: string
    readonly file: string
    readonly threads: number
    readonly num: number
    readonly den: number
  }
}

const isVideoCommand = (command: Part["command"]): command is VideoCommand => Predicate.hasProperty(command, videoPiece)

export const videoOf = ({ command }: Part) => (isVideoCommand(command) ? command[videoPiece] : undefined)

const vbvArgs = (maxBitrateBps: number | undefined): ReadonlyArray<string> =>
  maxBitrateBps === undefined ? [] : ["-maxrate", String(maxBitrateBps), "-bufsize", String(maxBitrateBps * 2)]

const mp4EncoderArgs = (
  encoder: H264Encoder,
  pixelsPerSecond: number,
  crf: number | undefined,
  maxBitrateBps: number | undefined,
): ReadonlyArray<string> => {
  switch (encoder) {
    case "libx264":
      return ["-c:v", "libx264", "-preset", x264.preset, "-crf", String(crf ?? 18), ...vbvArgs(maxBitrateBps)]
    case "h264_nvenc":
      return [
        "-c:v",
        "h264_nvenc",
        "-preset",
        "p5",
        "-rc",
        "vbr",
        "-cq",
        String(crf ?? 18),
        "-b:v",
        "0",
        ...vbvArgs(maxBitrateBps),
        "-bf",
        "0",
      ]
    case "h264_videotoolbox": {
      // VideoToolbox's constant-quality mode needs an ARM64 FFmpeg. Use the same bitrate policy
      // on both Mac architectures, scaled to the amount of video being encoded.
      const autoBitrate = Math.max(100_000, Math.round(pixelsPerSecond * 0.15))
      const targetBitrate = maxBitrateBps === undefined ? autoBitrate : Math.min(autoBitrate, maxBitrateBps)
      return ["-c:v", "h264_videotoolbox", "-b:v", String(targetBitrate), ...vbvArgs(maxBitrateBps), "-bf", "0"]
    }
  }
}

const videoArgs = (
  format: Format,
  encoder: H264Encoder,
  pixelsPerSecond: number,
  whole: boolean,
  crf: number | undefined,
  maxBitrateBps: number | undefined,
): ReadonlyArray<string> => {
  switch (format) {
    case "mp4":
      return [
        ...markedBt709,
        ...mp4EncoderArgs(encoder, pixelsPerSecond, crf, maxBitrateBps),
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
        String(crf ?? 28),
        // VP9 constrained quality requires -b:v <cap> alongside -maxrate/-bufsize; -b:v 0 is unconstrained CQ.
        "-b:v",
        maxBitrateBps === undefined ? "0" : String(maxBitrateBps),
        ...vbvArgs(maxBitrateBps),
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
  readonly crf?: number | undefined
  readonly maxBitrate?: Bitrate | undefined
  readonly pieces: readonly [Piece, ...ReadonlyArray<Piece>]
  /** Frames in the works at once, being drawn or encoded. */
  readonly concurrency: number
  readonly encoderCores: number
  /** A single piece published directly, without a join. */
  readonly whole?: { readonly title?: string | undefined } | undefined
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
export const shares = ({ concurrency, encoderCores, pieces, encoder }: RecordOptions) => {
  // Keep threads per piece independent of free memory. A hardware encoder takes few sessions.
  const sessions = (cores: number) =>
    Math.min(pieces.length, encoder === "libx264" ? Math.max(1, Math.round(cores / 3)) : 2)
  const encoders = sessions(encoderCores)
  return {
    encoding: Math.min(concurrency, sessions(concurrency), encoders),
    threads: Math.ceil(encoderCores / encoders),
  }
}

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
  crf,
  maxBitrate,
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
  readonly crf?: number | undefined
  readonly maxBitrate?: Bitrate | undefined
  readonly threads: number
  readonly file: string
  readonly sound: string | undefined
  readonly title: string | undefined
  readonly whole: boolean
}): readonly [string, ...Array<string>] => {
  const maxBitrateBps = maxBitrate === undefined ? undefined : bitrateBps(maxBitrate)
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
    ...videoArgs(format, encoder, width * height * fps, whole, crf, maxBitrateBps),
    file,
  ]
  if (
    whole ||
    sound !== undefined ||
    title !== undefined ||
    format !== "mp4" ||
    encoder !== "libx264" ||
    maxBitrateBps !== undefined
  ) {
    return command
  }
  const rate = Rate.ratioOf(fps)
  return Object.assign(command, {
    [videoPiece]: {
      preset: x264.preset,
      crf: String(crf ?? 18),
      file,
      threads,
      num: Number(rate.frames),
      den: Number(rate.per),
    },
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
      const { format, encoder, crf, maxBitrate, pieces, whole } = options
      const { width, height, fps } = prepared.video
      const { encoding, threads } = shares(options)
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
          crf,
          maxBitrate,
          threads,
          file: path.resolve(piece.file),
          sound: undefined,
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
