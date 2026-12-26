import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Schema from "effect/Schema"
import { DecodeError, decode, decodeInto, read } from "@corte/runtime/Ffmpeg"
import { AssetUnreadableError, pathOf } from "./files.ts"
import {
  TextureDecodeError,
  TextureSizeError,
  TextureUnreadableError,
  type DecodedSound,
  NotAFileError,
  NoSoundError,
  SoundDecodeError,
  type SoundFile,
  type VideoFile,
} from "./media-files.ts"

// Read the container and its streams together. Decode only the first picture and sound,
// the streams selected by -map 0:v:0 and -map 0:a:0 when the file is played.
const Header = Schema.Struct({
  format: Schema.Struct({
    format_name: Schema.String,
    start_time: Schema.optionalKey(Schema.String),
    duration: Schema.optionalKey(Schema.String),
  }),
  streams: Schema.Array(Schema.Unknown),
})
const isPicture = Schema.is(Schema.Struct({ codec_type: Schema.Literal("video") }))
const isSound = Schema.is(Schema.Struct({ codec_type: Schema.Literal("audio") }))

const Timing = Schema.Struct({
  time_base: Schema.optionalKey(Schema.String),
  start_pts: Schema.optionalKey(Schema.Int),
  duration_ts: Schema.optionalKey(Schema.Int),
})
type StreamTime = typeof Timing.Type
const Video = Schema.Struct({
  ...Timing.fields,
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
const Audio = Schema.Struct({ ...Timing.fields, sample_rate: Schema.FiniteFromString, channels: Schema.Int })
export type Audio = typeof Audio.Type

/** ffprobe can leave a timestamp out or give it as N/A. */
export const startOf = (text: string | undefined) => {
  const value = Number(text)
  return Number.isFinite(value) ? value : 0
}

// Write one record per picture, including those without any input tags. Unlike
// showinfo this is a filter output with integer timestamps, independent of logs.
export const reportPts = String.raw`metadata=mode=add:key=corte:value=1,metadata=mode=print:key=corte:file='pipe\:2':direct=1`
export const reportedPts = (line: string) => {
  const tick = /^frame:\s*\d+\s+pts:\s*(-?\d+)\b/.exec(line)?.[1]
  return tick === undefined ? undefined : Number(tick)
}

// Shared with the source times printed by corte find. A timestamp copied
// into a Duration must land on the same side of the presentation boundary.
export const presentationNanos = (seconds: number) => Math.round(seconds * 1e9)

/** Last picture already presented at a source time. Compare both sides at
 * Duration precision, without rounding to a container tick or a film frame. */
export const indexAt = (times: ReadonlyArray<number>, seconds: number) => {
  const ns = presentationNanos(seconds)
  let lo = 0,
    hi = times.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (presentationNanos(times[mid] ?? Infinity) <= ns) lo = mid + 1
    else hi = mid
  }
  return Math.max(0, lo - 1)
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
    format: stream.pix_fmt,
    alpha: libvpx !== undefined || alphaFormat.test(stream.pix_fmt ?? ""),
    libvpx,
  }
}

const entries = [
  "format=format_name,duration,start_time",
  "stream=codec_type,codec_name,width,height,pix_fmt,time_base,start_pts,duration_ts,avg_frame_rate,r_frame_rate,sample_aspect_ratio,sample_rate,channels",
  "stream_tags=alpha_mode",
  "stream_side_data=rotation,displaymatrix",
].join(":")
const decodeHeader = Schema.decodeEffect(Schema.fromJsonString(Header))
const decodeVideo = Schema.decodeUnknownEffect(Video)
const decodeAudio = Schema.decodeUnknownEffect(Audio)

const starts = (stream: StreamTime | undefined) => {
  const unit = ratio(stream?.time_base)
  return stream?.start_pts === undefined || unit === undefined ? undefined : stream.start_pts * unit
}

// ffprobe prints the file origin in microseconds. Recover the actual stream
// origin if it rounds to that value. A delayed track retains its own offset.
const originOf = (start: string | undefined, video: StreamTime | undefined, audio: StreamTime | undefined) => {
  const earliest = Math.min(starts(video) ?? Infinity, starts(audio) ?? Infinity)
  const origin = startOf(start)
  return Number.isFinite(earliest) && (start === undefined || Math.round(earliest * 1e6) === Math.round(origin * 1e6))
    ? earliest
    : origin
}

export interface StreamClock {
  readonly time: (pts: number) => number
  readonly unit: number
  readonly end: number | undefined
}

const clockOf = (stream: StreamTime | undefined, origin: number): StreamClock | undefined => {
  const unit = ratio(stream?.time_base)
  if (unit === undefined || stream === undefined) return undefined
  const first = stream.start_pts ?? 0
  const delay = first * unit - origin
  // Subtract ticks before converting to seconds. In particular 127500 on
  // a 90 kHz transport clock is not the rounded value 1.416667 seconds.
  const time = (pts: number) => (pts - first) * unit + delay
  const end =
    stream.duration_ts === undefined || stream.start_pts === undefined || stream.duration_ts <= 0
      ? undefined
      : time(first + stream.duration_ts)
  return { unit, time, end }
}

export const probe = Effect.fn("Media.header")(function* (file: string, select?: "a:0" | "v:0") {
  const options = select === undefined ? [] : ["-select_streams", select]
  const { format, streams } = yield* decodeHeader(yield* read(file, entries, options))
  const video = streams.find(isPicture)
  const audio = streams.find(isSound)
  const image = video === undefined ? undefined : yield* decodeVideo(video)
  const sound = audio === undefined ? undefined : yield* decodeAudio(audio)
  const origin = originOf(format.start_time, image, sound)
  const clock = clockOf(image, origin)
  const audioEnd = clockOf(sound, origin)?.end
  // A muxer can round format.duration to its movie timescale. Prefer stream
  // ends, using the container only for a track with no exact duration.
  const fallback = Number(format.duration)
  const unknownEnd =
    (image !== undefined && clock?.end === undefined) || (sound !== undefined && audioEnd === undefined)
  const duration = Math.max(clock?.end ?? 0, audioEnd ?? 0, unknownEnd && Number.isFinite(fallback) ? fallback : 0)
  return {
    container: format.format_name,
    clock,
    picture: image === undefined ? undefined : picture(image, format.format_name),
    audio: sound,
    seconds: duration > 0 ? duration : undefined,
  }
})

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

/**
 * Whether a file's first bytes are a Lottie's: a JSON object, after any byte order mark and white
 * space, or a ZIP archive, as a dotLottie is. FFmpeg reads neither as a video.
 */
export const isLottie = (head: Uint8Array): boolean => {
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return true
  let at = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0
  while (at < head.length && (head[at] === 0x20 || head[at] === 0x09 || head[at] === 0x0a || head[at] === 0x0d)) at++
  return head[at] === 0x7b
}

/** Whether the file at `path`, a video's, is a Lottie, by its first bytes. */
export const lottieAt = Effect.fnUntraced(function* (asset: string, path: string) {
  const fs = yield* FileSystem.FileSystem
  const head = yield* Effect.scoped(Effect.flatMap(fs.open(path), (file) => file.readAlloc(64))).pipe(
    Effect.mapError((cause) => new AssetUnreadableError({ kind: "video", asset, path, cause })),
  )
  return head._tag === "Some" && isLottie(head.value)
})

/** Resolve a media reference and reject directories before running either tool. */
export const regularFile = Effect.fnUntraced(function* (
  kind: "sound" | "video",
  { name, file }: SoundFile | VideoFile,
) {
  const fs = yield* FileSystem.FileSystem
  const unreadable = (path: string) => (cause: unknown) => new AssetUnreadableError({ kind, asset: name, path, cause })
  const path = yield* pathOf(file).pipe(Effect.mapError(unreadable(String(file))))
  const info = yield* fs.stat(path).pipe(Effect.mapError(unreadable(path)))
  if (info.type !== "File") return yield* new NotAFileError({ kind, asset: name, path })
  return path
})

// Keep mono sources mono and mix multichannel sources down to stereo at their native rate.
export const decodeSamples = Effect.fnUntraced(function* (asset: string, file: string, stream: Audio, video: boolean) {
  const sampleRate = Math.round(stream.sample_rate)
  const channels = yield* samples(file, { sampleRate, channels: stream.channels === 1 ? 1 : 2, video }).pipe(
    Effect.mapError((error) => {
      if (error._tag === "FfmpegUnavailableError") return error
      return error.exitCode === undefined
        ? new AssetUnreadableError({ kind: video ? "video" : "sound", asset, path: file, cause: error })
        : new SoundDecodeError({ asset, path: file, exitCode: error.exitCode })
    }),
  )
  return { sampleRate, channels }
})

// A sound file's first sound, decoded: a file without one is no sound file.
export const readSound = Effect.fnUntraced(function* (sound: SoundFile) {
  const file = yield* regularFile("sound", sound)
  const noSound = () => new NoSoundError({ asset: sound.name, path: file })
  const { audio: stream } = yield* probe(file, "a:0").pipe(
    Effect.mapError((error) => (error._tag === "FfmpegUnavailableError" ? error : noSound())),
  )
  if (stream === undefined) return yield* noSound()
  const samples = yield* decodeSamples(sound.name, file, stream, false)
  const decoded: DecodedSound = { file: sound, path: file, ...samples }
  return decoded
})

/** A file's first picture: where it is, its native resolution, its codec and the pixels it's decoded to. */
const textureHeader = Effect.fnUntraced(function* (source: string | URL) {
  const path = yield* pathOf(source).pipe(
    Effect.mapError((cause) => new TextureUnreadableError({ path: String(source), cause })),
  )
  const unreadable = (cause: unknown) => new TextureUnreadableError({ path, cause })
  const { picture } = yield* probe(path, "v:0").pipe(
    Effect.mapError((error) => (error._tag === "FfmpegUnavailableError" ? error : unreadable(error))),
  )
  if (picture?.codec === undefined) return yield* unreadable("The file has no picture with a known codec")
  const { width, height, codec, format } = picture
  return { path, width, height, codec, format }
})

/** The first picture's pixels in `format`, `expected` bytes of them. */
const texturePixels = Effect.fnUntraced(function* (path: string, format: string, expected: number) {
  const unreadable = (cause: unknown) => new TextureUnreadableError({ path, cause })
  const pixels = yield* Effect.try({ try: () => new Uint8Array(expected), catch: unreadable })
  const bytes = yield* decodeInto(
    path,
    ["-map", "0:v:0", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", format],
    pixels,
  ).pipe(
    Effect.mapError((error) => {
      if (error._tag === "FfmpegUnavailableError") return error
      return error.exitCode === undefined
        ? unreadable(error)
        : new TextureDecodeError({ path, exitCode: error.exitCode })
    }),
  )
  if (bytes !== expected) return yield* new TextureSizeError({ path, bytes, expected })
  return pixels
})

/** The first picture at its native resolution, as RGBA. */
export const readTexture = Effect.fnUntraced(function* (source: string | URL) {
  const { path, width, height, codec } = yield* textureHeader(source)
  const pixels = yield* texturePixels(path, "rgba", width * height * 4)
  return { width, height, codec, pixels }
})

/** The codecs whose pictures hold light brighter than white: a panorama's, not a texture's. */
export const highRange: ReadonlySet<string> = new Set(["hdr", "exr"])

/**
 * How FFmpeg lays a picture of floats out: the floats a texel takes, whether they're together or
 * each in a plane of its own, and which of them are its red, green and blue.
 */
interface FloatLayout {
  readonly samples: number
  readonly packed: boolean
  readonly rgb: readonly [red: number, green: number, blue: number]
}
const planarRgb: FloatLayout = { samples: 3, packed: false, rgb: [2, 0, 1] }
// Every layout of floats FFmpeg has, by the name of its pixel format. An alpha is stepped over: the
// colors are the light the file holds, already weighed by it.
const floatLayouts: ReadonlyMap<string, FloatLayout> = new Map([
  ["gbrp", planarRgb],
  ["gbrap", { samples: 4, packed: false, rgb: [2, 0, 1] }],
  ["rgb", { samples: 3, packed: true, rgb: [0, 1, 2] }],
  ["rgba", { samples: 4, packed: true, rgb: [0, 1, 2] }],
  ["gray", { samples: 1, packed: true, rgb: [0, 0, 0] }],
  ["ya", { samples: 2, packed: true, rgb: [0, 0, 0] }],
])

/** The pixels to ask FFmpeg for, and how to read them: a picture of floats as it's decoded. */
const floatPixels = (format: string) => {
  const [, name = "", bits, order] = /^(.+)f(16|32)(le|be)$/.exec(format) ?? []
  const layout = floatLayouts.get(name)
  return layout === undefined
    ? { format: "gbrpf32le", layout: planarRgb, half: false, little: true, native: false }
    : { format, layout, half: bits === "16", little: order === "le", native: true }
}

/**
 * The first picture at its native resolution as floats, red, green and blue a texel. A picture
 * FFmpeg decodes to floats keeps the values it decodes, below 0 and past 1 too: they're read as
 * they're decoded, since FFmpeg converts between formats of floats through integers, which clip to 0 to 1,
 * and can't convert from some at all. The array is the caller's own.
 */
export const readFloatTexture = Effect.fnUntraced(function* (source: string | URL) {
  const { path, width, height, codec, format = "" } = yield* textureHeader(source)
  const { layout, half, little, native, format: read } = floatPixels(format)
  // An EXR of whole numbers has no light past white to lose. One of floats in a layout FFmpeg adds
  // later would be clipped as it's converted.
  if (!native && highRange.has(codec) && /f(16|32)/.test(format)) {
    return yield* new TextureUnreadableError({ path, cause: `FFmpeg decodes it as ${format}, which corte can't read` })
  }
  const { samples, packed, rgb: channels } = layout
  const size = half ? 2 : 4
  const texels = width * height
  const pixels = yield* texturePixels(path, read, texels * samples * size)
  const view = new DataView(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  const rgb = new Float32Array(texels * 3)
  const step = (packed ? samples : 1) * size
  for (const [channel, sample] of channels.entries()) {
    const start = sample * (packed ? 1 : texels) * size
    for (let texel = 0; texel < texels; texel++) {
      const at = start + texel * step
      rgb[texel * 3 + channel] = half ? view.getFloat16(at, little) : view.getFloat32(at, little)
    }
  }
  return { width, height, codec, rgb }
})
