import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { FfmpegUnavailableError } from "./ffmpeg.ts"

// Read the container and its streams together. Decode only the first picture and sound,
// the streams selected by -map 0:v:0 and -map 0:a:0 when the file is played.
const Header = Schema.Struct({
  format: Schema.Struct({
    format_name: Schema.String,
    duration: Schema.optionalKey(Schema.String),
    start_time: Schema.optionalKey(Schema.String),
  }),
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
const Audio = Schema.Struct({
  sample_rate: Schema.FiniteFromString,
  channels: Schema.Int,
  start_time: Schema.optionalKey(Schema.String),
})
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
  "format=format_name,duration,start_time",
  "stream=codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,r_frame_rate,sample_aspect_ratio,sample_rate,channels,start_time",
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
    start: startOf(format.start_time),
    seconds: Number.isFinite(duration) ? duration : undefined,
  }
})
