import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Find from "./find.ts"

// A picture or a video file as FFmpeg reads it, for `corte find`: its size, its frames' own times
// and its real frame rate, and its frames in gray, a region of them, for what changes. The times
// are the file's, each frame's presentation time from the file's start: a screen recording's
// frames come when they come, whatever rate its header gives.

/** FFmpeg couldn't read the file, or isn't there to. */
export class MediaError extends Schema.TaggedError<MediaError>("corte/cli/MediaError")("MediaError", {
  file: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `Cannot read ${this.file}: ${this.reason}`
  }
}

const Rational = Schema.String
const Probe = Schema.Struct({
  streams: Schema.optional(
    Schema.Array(
      Schema.Struct({
        width: Schema.Int,
        height: Schema.Int,
        avg_frame_rate: Schema.optional(Rational),
        r_frame_rate: Schema.optional(Rational),
        sample_aspect_ratio: Schema.optional(Schema.String),
        side_data_list: Schema.optional(Schema.Array(Schema.Struct({ rotation: Schema.optional(Schema.Finite) }))),
      }),
    ),
  ),
  format: Schema.Struct({ format_name: Schema.String, duration: Schema.optional(Schema.String) }),
})
const decodeProbe = Schema.decodeEffect(Schema.fromJsonString(Probe))

/** A picture or a video, as its file says it is. */
export interface Media {
  readonly file: string
  readonly kind: "image" | "video"
  /** Its size in the pixels it's stored in, upright: what a region of it is measured in. */
  readonly width: number
  readonly height: number
  /**
   * The size it's shown at: its pixels stretched to their aspect ratio, as an anamorphic video's
   * 1440 by 1080 is shown 1920 by 1080, and upright, as `Assets.video` shows it.
   */
  readonly shown: { readonly width: number; readonly height: number }
  /** Its length in seconds, for a video. */
  readonly seconds?: number | undefined
  /** The rate its header gives, frames a second, for a video: not always the rate its frames came at. */
  readonly headerRate?: number | undefined
  /** The same rate, exact: the header's ratio divided out, `30000 / 1001` as that double. */
  readonly exactRate?: number | undefined
}

const exact = (text: string | undefined) => {
  const [over = Number.NaN, under = 1] = (text ?? "").split("/").map(Number)
  const value = over / under
  return Number.isFinite(value) && value > 0 ? value : undefined
}
const rate = (text: string | undefined) => {
  const value = exact(text)
  return value === undefined ? undefined : Math.round(value * 1000) / 1000
}

const pictureFormats = /(^|,)(image2|png_pipe|jpeg_pipe|webp_pipe|gif|bmp_pipe|tiff_pipe|apng)(,|$)/

/** What the file is: a picture or a video, its size, length and the rate its header gives. */
export const probe = Effect.fn("Media.probe")(function* (file: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const failed = (reason: string) => new MediaError({ file, reason })
  const json = yield* spawner
    .string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,avg_frame_rate,r_frame_rate,sample_aspect_ratio:stream_side_data=rotation:format=format_name,duration",
        "-of",
        "json",
        file,
      ]),
    )
    .pipe(Effect.mapError(() => failed("ffprobe didn't run. Install FFmpeg and put it on PATH")))
  const probed = yield* decodeProbe(json).pipe(Effect.mapError(() => failed("FFmpeg can't read it")))
  const stream = probed.streams?.[0]
  if (stream === undefined) return yield* failed("it has no picture")
  const seconds = Number(probed.format.duration)
  const still = pictureFormats.test(probed.format.format_name) && !/gif|apng/.test(probed.format.format_name)
  // FFmpeg turns a turned video upright as it decodes it: its frames are as it's shown.
  const turned = (stream.side_data_list ?? []).some(({ rotation }) => Math.abs(rotation ?? 0) % 180 === 90)
  // Its pixels' aspect ratio, wider or narrower than square: 4:3 for an anamorphic 1440 by 1080.
  const [across = 1, down = 1] = (stream.sample_aspect_ratio ?? "1:1").split(":").map(Number)
  const stretch = across > 0 && down > 0 ? across / down : 1
  const stretched = Math.round(stream.width * stretch)
  const media: Media = {
    file,
    kind: still ? "image" : "video",
    width: turned ? stream.height : stream.width,
    height: turned ? stream.width : stream.height,
    shown: turned ? { width: stream.height, height: stretched } : { width: stretched, height: stream.height },
    ...(still || !Number.isFinite(seconds) ? {} : { seconds }),
    ...(still
      ? {}
      : {
          headerRate: rate(stream.avg_frame_rate) ?? rate(stream.r_frame_rate),
          exactRate: exact(stream.avg_frame_rate) ?? exact(stream.r_frame_rate),
        }),
  }
  return media
})

const Packets = Schema.Struct({
  packets: Schema.optional(
    Schema.Array(
      Schema.Struct({
        pts: Schema.optional(Schema.Finite),
        dts: Schema.optional(Schema.Finite),
        duration: Schema.optional(Schema.Finite),
        flags: Schema.optional(Schema.String),
      }),
    ),
  ),
  streams: Schema.optional(Schema.Array(Schema.Struct({ time_base: Schema.optional(Rational) }))),
  format: Schema.optional(Schema.Struct({ start_time: Schema.optional(Schema.String) })),
})
const decodePackets = Schema.decodeEffect(Schema.fromJsonString(Packets))

/** A video's picture over time: when each frame starts, and when the last one stops showing. */
export interface Timeline {
  /** Each frame's time, in seconds from the file's start, in the order the frames are shown. */
  readonly times: ReadonlyArray<number>
  /** When the picture ends: its last frame's time and as long as it shows, which needn't be as long as the one before. */
  readonly end: number
}

/**
 * When each frame of the picture shows, in seconds from the file's start: its packets read
 * through, none decoded. A file's frames may come unevenly, as a screen recording's or a GIF's do,
 * and its header may not count them, as a WebM's or a Matroska file's doesn't: its length times its
 * average rate would miss either, the more so when its sound runs past its picture. A packet the
 * file marks to be dropped, as an edit list does, isn't shown, so isn't counted. The last frame
 * shows for as long as its packet says, a GIF's held one included, or as long as the one before.
 */
export const times = Effect.fn("Media.times")(function* (file: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const failed = (reason: string) => new MediaError({ file, reason })
  const json = yield* spawner
    .string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts,dts,duration,flags:stream=time_base:format=start_time",
        "-of",
        "json",
        file,
      ]),
    )
    .pipe(Effect.mapError(() => failed("ffprobe didn't run. Install FFmpeg and put it on PATH")))
  const read = yield* decodePackets(json).pipe(Effect.mapError(() => failed("FFmpeg can't read it")))
  const base = exact(read.streams?.[0]?.time_base)
  if (base === undefined) return yield* failed("its picture has no time base")
  const from = startOf(read.format?.start_time)
  const frames = (read.packets ?? [])
    .flatMap(({ pts, dts, duration, flags }) => {
      const at = pts ?? dts
      return at === undefined || (flags ?? "").includes("D")
        ? []
        : [{ at: at * base - from, lasting: (duration ?? 0) * base }]
    })
    .sort((one, other) => one.at - other.at)
  const last = frames.at(-1)
  const before = frames.at(-2)
  const lasting =
    last === undefined ? 0 : last.lasting > 0 ? last.lasting : before === undefined ? 0 : last.at - before.at
  const timeline: Timeline = { times: frames.map(({ at }) => at), end: (last?.at ?? 0) + lasting }
  return timeline
})

const startOf = (text: string | undefined) => {
  const value = Number(text)
  return Number.isFinite(value) ? value : 0
}

const Start = Schema.Struct({
  frames: Schema.optional(Schema.Array(Schema.Struct({ pts_time: Schema.optional(Schema.String) }))),
  streams: Schema.optional(Schema.Array(Schema.Struct({ start_time: Schema.optional(Schema.String) }))),
  format: Schema.optional(Schema.Struct({ start_time: Schema.optional(Schema.String) })),
})
const decodeStart = Schema.decodeEffect(Schema.fromJsonString(Start))

/**
 * When the file's sound starts, in seconds from the file's start: when its first decoded sample
 * plays, which may be after the picture's first frame. That's its first frame's time once decoded,
 * not its stream's start: an AAC encoder's priming, which decoding drops, is counted in the stream's
 * start by some versions of FFmpeg and not by others. None when it carries no sound.
 */
export const soundStart = Effect.fn("Media.soundStart")(function* (file: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const failed = (reason: string) => new MediaError({ file, reason })
  const json = yield* spawner
    .string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "a:0",
        // Its first few packets decoded: priming may take a whole packet.
        "-read_intervals",
        "%+#8",
        "-show_entries",
        "frame=pts_time:stream=start_time:format=start_time",
        "-of",
        "json",
        file,
      ]),
    )
    .pipe(Effect.mapError(() => failed("ffprobe didn't run. Install FFmpeg and put it on PATH")))
  const read = yield* decodeStart(json).pipe(Effect.mapError(() => failed("FFmpeg can't read it")))
  const stream = read.streams?.[0]
  if (stream === undefined) return undefined
  const first = read.frames?.find(({ pts_time }) => Number.isFinite(Number(pts_time)))?.pts_time
  return startOf(first ?? stream.start_time) - startOf(read.format?.start_time)
})

/** Every frame of a region, in gray and scaled to at most this many pixels across. */
const scanWidth = 960

/** The size the region is scanned at. */
export const scanOf = (region: Find.Box): Find.Scan => {
  const width = Math.round(region.right - region.left)
  const height = Math.round(region.bottom - region.top)
  const scale = Math.min(1, scanWidth / width)
  return { region, width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// Each frame's time as FFmpeg keeps it, a whole count of its time base: the time it prints is
// cut to six decimals, enough to land a frame on the wrong side of a film frame's edge.
const showinfo = /\bn:\s*(\d+)\s+pts:\s*(-?\d+)\s+pts_time:\s*(-?[\d.e+-]+)/
const shownFor = /\bduration:\s*(\d+)\s+duration_time:\s*([\d.e+-]+)/
const timeBase = /\bconfig in time_base:\s*(\d+)\/(\d+)/

/**
 * A region of the picture, cut as FFmpeg's filter says it: exactly, though a video's color is
 * stored at half its size, which would round an odd edge down.
 */
const cut = (region: Find.Box) =>
  `crop=${Math.round(region.right - region.left)}:${Math.round(region.bottom - region.top)}:${Math.round(region.left)}:${Math.round(region.top)}:exact=1`

/**
 * What a scan found: each frame's time, and how it differs from the last that changed; and when the
 * picture ends, the time its last frame is shown until, which the file's length isn't when its sound
 * plays on after its picture.
 */
export interface Scanned {
  readonly times: ReadonlyArray<number>
  readonly steps: ReadonlyArray<Find.Step>
  readonly end: number | undefined
}

/**
 * Every frame of `region` of the video, in the order the file has it, each at its own time: how
 * each differs from the last frame that changed, or the first, so a fade too slow to tell from one
 * frame to the next still changes once it adds up. Never more than two frames held at once.
 */
export const scan = Effect.fn("Media.scan")(function* (media: Media, region: Find.Box) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const { width, height } = scanOf(region)
  const size = width * height
  const child = yield* spawner
    .spawn(
      ChildProcess.make(
        "ffmpeg",
        [
          "-hide_banner",
          "-nostdin",
          "-loglevel",
          "info",
          "-i",
          media.file,
          "-map",
          "0:v:0",
          "-vf",
          `${cut(region)},scale=${width}:${height}:flags=area,showinfo`,
          // Every frame the file has, at its own time: none made up or dropped to fit a rate.
          "-fps_mode",
          "passthrough",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "gray",
          "-",
        ],
        { stdin: "ignore" },
      ),
    )
    .pipe(Effect.mapError(() => new MediaError({ file: media.file, reason: "ffmpeg didn't run. Install FFmpeg" })))
  const steps: Array<Find.Step> = []
  // The picture a frame is compared with: the last that changed, or the first.
  let reference: Uint8Array | undefined
  let current = new Uint8Array(size)
  let filled = 0
  const take = (chunk: Uint8Array) => {
    let offset = 0
    while (offset < chunk.length) {
      const part = Math.min(size - filled, chunk.length - offset)
      current.set(chunk.subarray(offset, offset + part), filled)
      filled += part
      offset += part
      if (filled === size) {
        const step =
          reference === undefined
            ? { changed: 0, box: undefined, brightness: Find.brightnessOf(current) }
            : Find.step(reference, current, width)
        steps.push(step)
        if (reference === undefined || step.changed >= Find.fewestPixels) {
          reference = current
          current = new Uint8Array(size)
        }
        filled = 0
      }
    }
  }
  const [, log] = yield* Effect.all(
    [
      Stream.runForEach(child.stdout, (chunk) => Effect.sync(() => take(chunk))),
      child.stderr.pipe(Stream.decodeText(), Stream.mkString),
    ],
    { concurrency: 2 },
  ).pipe(Effect.mapError(() => new MediaError({ file: media.file, reason: "ffmpeg stopped while reading it" })))
  const code = yield* child.exitCode.pipe(
    Effect.mapError(() => new MediaError({ file: media.file, reason: "ffmpeg stopped while reading it" })),
  )
  if (code !== 0) {
    return yield* new MediaError({ file: media.file, reason: log.trim().split("\n").at(-1) ?? `ffmpeg exited ${code}` })
  }
  const times: Array<number> = []
  const durations: Array<number> = []
  const [, over, under] = timeBase.exec(log) ?? []
  const base = over === undefined || under === undefined ? undefined : Number(over) / Number(under)
  for (const line of log.split("\n")) {
    const found = showinfo.exec(line)
    // FFmpeg counts them from the file's start already: it takes the start off as it reads.
    if (found === null) continue
    const lasting = shownFor.exec(line)
    times[Number(found[1])] = base === undefined ? Number(found[3]) : Number(found[2]) * base
    durations[Number(found[1])] = base === undefined ? Number(lasting?.[2]) : Number(lasting?.[1]) * base
  }
  if (times.length !== steps.length || times.some((time) => !Number.isFinite(time))) {
    return yield* new MediaError({
      file: media.file,
      reason: `ffmpeg gave ${steps.length} frames and ${times.length} times for them`,
    })
  }
  // The last frame shows for as long as it says, or as long as the one before it did.
  const last = times.at(-1)
  const lasts = durations.at(-1)
  const before = times.length < 2 ? undefined : (last ?? 0) - (times.at(-2) ?? 0)
  const lasting = lasts !== undefined && Number.isFinite(lasts) && lasts > 0 ? lasts : before
  const scanned: Scanned = {
    times,
    steps,
    end: last === undefined || lasting === undefined ? undefined : last + lasting,
  }
  return scanned
}, Effect.scoped)

/** A frame of the video, cut to a region, as a reader of text reads it: blue, green, red bytes. */
export interface Picture {
  readonly width: number
  readonly height: number
  readonly bgr: Uint8Array
}

/**
 * The frames at `indices`, by their place in the file's order, cut to `region` at the file's full
 * size, each given to `each` as FFmpeg decodes it, so no more than one is held at once: what `each`
 * made of each, in the order asked for. `times` are every frame's, as `scan` found them: each batch
 * of frames is decoded from just before its first to its last, so the file is decoded once however
 * many are read.
 */
export const pictures = <A, E, R>(
  media: Media,
  region: Find.Box,
  { indices, times }: { readonly indices: ReadonlyArray<number>; readonly times: ReadonlyArray<number> },
  each: (picture: Picture) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const width = Math.round(region.right - region.left)
    const height = Math.round(region.bottom - region.top)
    const size = width * height * 3
    const wanted = [...new Set(indices)].sort((one, other) => one - other)
    const made = new Map<number, A>()
    const stopped = () => new MediaError({ file: media.file, reason: "ffmpeg stopped while reading it" })
    // In batches, so the filter that picks them stays short.
    for (let from = 0; from < wanted.length; from += 200) {
      const batch = wanted.slice(from, from + 200)
      // From halfway between its first frame and the one before, which FFmpeg drops as it seeks,
      // counting frames from there, to its last, where FFmpeg stops.
      const first = batch[0] ?? 0
      const before = times[first - 1]
      const at = times[first]
      const seek = before === undefined || at === undefined ? undefined : (before + at) / 2
      const counted = seek === undefined ? 0 : first
      yield* Effect.scoped(
        Effect.gen(function* () {
          const child = yield* spawner
            .spawn(
              ChildProcess.make(
                "ffmpeg",
                [
                  "-v",
                  "error",
                  "-nostdin",
                  ...(seek === undefined ? [] : ["-ss", seek.toFixed(6)]),
                  "-i",
                  media.file,
                  "-map",
                  "0:v:0",
                  "-vf",
                  `select='${batch.map((index) => `eq(n\\,${index - counted})`).join("+")}',${cut(region)}`,
                  "-fps_mode",
                  "passthrough",
                  "-frames:v",
                  String(batch.length),
                  "-f",
                  "rawvideo",
                  "-pix_fmt",
                  "bgr24",
                  "-",
                ],
                { stdin: "ignore" },
              ),
            )
            .pipe(
              Effect.mapError(() => new MediaError({ file: media.file, reason: "ffmpeg didn't run. Install FFmpeg" })),
            )
          let current = new Uint8Array(size)
          let filled = 0
          let given = 0
          const take = (chunk: Uint8Array) =>
            Effect.gen(function* () {
              let offset = 0
              while (offset < chunk.length) {
                const part = Math.min(size - filled, chunk.length - offset)
                current.set(chunk.subarray(offset, offset + part), filled)
                filled += part
                offset += part
                if (filled === size) {
                  const index = batch[given]
                  if (index === undefined) return yield* stopped()
                  made.set(index, yield* each({ width, height, bgr: current }))
                  given += 1
                  current = new Uint8Array(size)
                  filled = 0
                }
              }
            })
          const [, log] = yield* Effect.all(
            [
              Stream.runForEach(child.stdout.pipe(Stream.mapError(stopped)), take),
              child.stderr.pipe(Stream.decodeText(), Stream.mkString, Effect.mapError(stopped)),
            ],
            { concurrency: 2 },
          )
          const code = yield* child.exitCode.pipe(Effect.mapError(stopped))
          if (code !== 0) {
            return yield* new MediaError({
              file: media.file,
              reason: log.trim().split("\n").at(-1) ?? `ffmpeg exited ${code}`,
            })
          }
          if (given !== batch.length) {
            return yield* new MediaError({
              file: media.file,
              reason: `ffmpeg gave ${given} of the ${batch.length} frames asked for`,
            })
          }
        }),
      )
    }
    return indices.flatMap((index) => {
      const one = made.get(index)
      return one === undefined ? [] : [one]
    })
  })
