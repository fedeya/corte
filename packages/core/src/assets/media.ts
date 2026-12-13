import * as Effect from "effect/Effect"
import * as Stream from "effect/Stream"
import * as Schema from "effect/Schema"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { FfmpegUnavailableError } from "./ffmpeg.ts"

// Read the container and its streams together. Decode only the first picture and sound,
// the streams selected by -map 0:v:0 and -map 0:a:0 when the file is played.
const Header = Schema.Struct({
  format: Schema.Struct({ format_name: Schema.String, duration: Schema.optionalKey(Schema.String) }),
  streams: Schema.Array(Schema.Unknown),
})
const isPicture = Schema.is(Schema.Struct({ codec_type: Schema.Literal("video") }))
const isSound = Schema.is(Schema.Struct({ codec_type: Schema.Literal("audio") }))

const Video = Schema.Struct({
  width: Schema.Int.check(Schema.isGreaterThan(0)),
  height: Schema.Int.check(Schema.isGreaterThan(0)),
  pix_fmt: Schema.optionalKey(Schema.String),
  codec_name: Schema.optionalKey(Schema.String),
  tags: Schema.optionalKey(Schema.Struct({ alpha_mode: Schema.optionalKey(Schema.String) })),
  avg_frame_rate: Schema.optionalKey(Schema.String),
  r_frame_rate: Schema.optionalKey(Schema.String),
  sample_aspect_ratio: Schema.optionalKey(Schema.String),
  side_data_list: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ rotation: Schema.optionalKey(Schema.Finite), displaymatrix: Schema.optionalKey(Schema.String) }),
    ),
  ),
})
const Audio = Schema.Struct({ sample_rate: Schema.FiniteFromString, channels: Schema.Int })
export type Audio = typeof Audio.Type

/** ffprobe can leave a timestamp out or give it as N/A. */
export const startOf = (text: string | undefined) => {
  const value = Number(text)
  return Number.isFinite(value) ? value : 0
}

export const ratio = (text: string | undefined) => {
  const [over = Number.NaN, under = 1] = (text ?? "").split(/[/:]/).map(Number)
  const value = over / under
  return Number.isFinite(value) && value > 0 ? value : undefined
}

// ffprobe truncates the angle in some versions. FFmpeg rounds the angle of the display
// matrix to a degree, then transposes only at 90 or 270. An arbitrary rotation keeps the
// original canvas. Normalize each axis as av_display_rotation_get does, including reflections.
const transposes = (stream: typeof Video.Type) => {
  const side = stream.side_data_list?.find((entry) => entry.displaymatrix !== undefined || entry.rotation !== undefined)
  if (side === undefined) return false
  const [a, b, , c, d] = (side.displaymatrix ?? "")
    .trim()
    .split("\n")
    .flatMap((row) => row.split(":")[1]?.trim().split(/\s+/).map(Number) ?? [])
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    return Math.round(Math.abs(side.rotation ?? 0)) % 180 === 90
  }
  const angle = Math.atan2(b / Math.hypot(b, d), a / Math.hypot(a, c))
  return Math.round((Math.abs(angle) * 180) / Math.PI) === 90
}

const pictureFormats = /(^|,)(image2|png_pipe|jpeg_pipe|webp_pipe|gif|bmp_pipe|tiff_pipe|apng)(,|$)/
const alphaFormat = /^(yuva|rgba|bgra|argb|abgr|ya[0-9]|gbrap|rgba64|bgra64)/

const picture = (stream: typeof Video.Type, format: string) => {
  const turned = transposes(stream)
  // Regions use upright sample coordinates. Display sizes also account for non-square
  // pixels, stretched along the stored horizontal axis before any quarter turn.
  const stretched = Math.max(1, Math.round(stream.width * (ratio(stream.sample_aspect_ratio) ?? 1)))
  // VP8 and VP9 in WebM keep alpha in a side stream that only libvpx decodes.
  const libvpx =
    stream.tags?.alpha_mode !== "1"
      ? undefined
      : stream.codec_name === "vp9"
        ? "libvpx-vp9"
        : stream.codec_name === "vp8"
          ? "libvpx"
          : undefined
  return {
    width: turned ? stream.height : stream.width,
    height: turned ? stream.width : stream.height,
    shown: turned ? { width: stream.height, height: stretched } : { width: stretched, height: stream.height },
    still: pictureFormats.test(format) && !/gif|apng/.test(format),
    exactRate: ratio(stream.avg_frame_rate) ?? ratio(stream.r_frame_rate),
    codec: stream.codec_name,
    alpha: libvpx !== undefined || alphaFormat.test(stream.pix_fmt ?? ""),
    libvpx,
  }
}

/** Reads selected metadata as JSON. Packet and decoded sample times are separate, on-demand queries. */
export const read = Effect.fnUntraced(function* (file: string, entries: string, options: ReadonlyArray<string> = []) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* spawner
    .string(ChildProcess.make("ffprobe", ["-v", "error", ...options, "-show_entries", entries, "-of", "json", file]))
    .pipe(Effect.mapError((cause) => new FfmpegUnavailableError({ tool: "ffprobe", cause })))
})

const entries = [
  "format=format_name,duration",
  "stream=codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,r_frame_rate,sample_aspect_ratio,sample_rate,channels",
  "stream_tags=alpha_mode",
  "stream_side_data=rotation,displaymatrix",
].join(":")
const decodeHeader = Schema.decodeEffect(Schema.fromJsonString(Header))
const decodeVideo = Schema.decodeUnknownEffect(Video)
const decodeAudio = Schema.decodeUnknownEffect(Audio)

export const probe = Effect.fn("Media.header")(function* (file: string, select?: "a:0" | "v:0") {
  const options = select === undefined ? [] : ["-select_streams", select]
  const { format, streams } = yield* decodeHeader(yield* read(file, entries, options))
  const video = streams.find(isPicture)
  const audio = streams.find(isSound)
  const duration = Number(format.duration)
  return {
    picture: video === undefined ? undefined : picture(yield* decodeVideo(video), format.format_name),
    audio: audio === undefined ? undefined : yield* decodeAudio(audio),
    seconds: Number.isFinite(duration) ? duration : undefined,
  }
})

/** FFmpeg started but couldn't decode the requested stream. */
export class DecodeError extends Schema.TaggedError<DecodeError>("corte/media/DecodeError")("DecodeError", {
  exitCode: Schema.optionalKey(Schema.Int),
  log: Schema.String,
}) {}

/** Consume one FFmpeg output as it arrives, draining diagnostics alongside it. */
export const decode = Effect.fnUntraced(function* (
  file: string,
  args: ReadonlyArray<string>,
  take: (chunk: Uint8Array) => void,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const unavailable = (cause: unknown) => new FfmpegUnavailableError({ tool: "ffmpeg", cause })
  const child = yield* spawner
    .spawn(
      ChildProcess.make("ffmpeg", ["-hide_banner", "-nostdin", "-v", "error", "-i", file, ...args, "-"], {
        stdin: "ignore",
        forceKillAfter: "2 seconds",
      }),
    )
    .pipe(Effect.mapError(unavailable))
  const [, log, exitCode] = yield* Effect.all(
    [
      Stream.runForEach(child.stdout, (chunk) => Effect.sync(() => take(chunk))),
      child.stderr.pipe(
        Stream.decodeText(),
        Stream.runFold(
          () => "",
          (tail, part) => (tail + part).slice(-8192),
        ),
      ),
      child.exitCode,
    ],
    { concurrency: 3 },
  ).pipe(Effect.mapError(() => new DecodeError({ log: "FFmpeg stopped while reading the file" })))
  if (exitCode !== 0) return yield* new DecodeError({ exitCode, log: log.trim() })
}, Effect.scoped)

/**
 * Read the first audio track directly into channel buffers. For video, FFmpeg aligns the first
 * decoded sample to file time, including encoder delay. A standalone sound starts at sample zero.
 */
export const samples = Effect.fn("Media.samples")(function* (
  file: string,
  { sampleRate, channels, video }: { readonly sampleRate: number; readonly channels: 1 | 2; readonly video: boolean },
) {
  const stride = 4 * channels
  let length = 0
  let left = new Float32Array(16_384)
  let right = channels === 2 ? new Float32Array(left.length) : undefined
  // A pipe read can split even a single float. Carry just the incomplete sample frame.
  const empty = new Uint8Array(0)
  let rest = empty
  const args = ["-map", "0:a:0", "-ac", String(channels), "-ar", String(sampleRate)]
  if (video) args.push("-af", "aresample=first_pts=0")
  yield* decode(file, [...args, "-f", "f32le", "-c:a", "pcm_f32le"], (chunk) => {
    const bytes = rest.length === 0 ? chunk : new Uint8Array(rest.length + chunk.length)
    if (rest.length > 0) {
      bytes.set(rest)
      bytes.set(chunk, rest.length)
    }
    const frames = Math.floor(bytes.length / stride)
    rest = frames * stride === bytes.length ? empty : new Uint8Array(bytes.subarray(frames * stride))
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (length + frames > left.length) {
      const size = Math.max(left.length * 2, length + frames)
      const grow = (channel: Float32Array) => {
        const result = new Float32Array(size)
        result.set(channel)
        return result
      }
      left = grow(left)
      if (right !== undefined) right = grow(right)
    }
    for (let i = 0; i < frames; i++) {
      left[length] = view.getFloat32(i * stride, true)
      if (right !== undefined) right[length] = view.getFloat32(i * stride + 4, true)
      length++
    }
  })
  if (rest.length > 0) return yield* new DecodeError({ log: "Incomplete audio sample from FFmpeg" })
  const first = left.subarray(0, length)
  return right === undefined ? ([first] as const) : ([first, right.subarray(0, length)] as const)
})
