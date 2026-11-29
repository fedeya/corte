import { Cause, Context, Duration, Effect, Exit, FileSystem, Layer, Option, Path, PlatformError, Ref, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import type { TimelineInput } from "../audio.ts"
import * as Composition from "../composition.ts"
import type { Spec } from "../composition.ts"
import * as Audio from "./audio.ts"
import * as Output from "./output.ts"
import { Rasterizer } from "./rasterizer.ts"

/**
 * What a movie is written as, from its file's extension: H.264 MP4, ProRes 4444 MOV and VP9 WebM
 * (both keep transparency, for overlays), or an animated GIF.
 */
export const Format = Schema.Literals(["mp4", "mov", "webm", "gif"])
export type Format = typeof Format.Type

export const formatOf = (output: string): Format | undefined => {
  const extension = /\.([a-z0-9]+)$/i.exec(output)?.[1]?.toLowerCase()
  return extension === "mp4" || extension === "mov" || extension === "webm" || extension === "gif" ? extension : undefined
}

/** Formats that carry an alpha channel: their frames are rasterized over transparency, not black. */
export const transparent = (format: Format) => format === "mov" || format === "webm"

// Why FFmpeg didn't write the movie.

export class UnsupportedFormat extends Schema.TaggedError<UnsupportedFormat>()("UnsupportedFormat", { output: Schema.String }) {
  override get message(): string {
    return `Cannot tell the format of ${this.output}: use .mp4, .mov, .webm or .gif`
  }
}

export class OddDimensions extends Schema.TaggedError<OddDimensions>()("OddDimensions", {
  format: Format,
  width: Schema.Int,
  height: Schema.Int,
}) {
  override get message(): string {
    return `${this.format.toUpperCase()} needs even dimensions; got ${this.width}×${this.height}`
  }
}

export class FfmpegUnavailable extends Schema.TaggedError<FfmpegUnavailable>()("FfmpegUnavailable", { cause: Schema.Defect() }) {
  override get message(): string {
    return `Cannot start FFmpeg. Install FFmpeg (with libx264 and libvpx for WebM) and make it available on PATH.`
  }
}

export class FfmpegFailed extends Schema.TaggedError<FfmpegFailed>()("FfmpegFailed", {
  exitCode: Schema.optionalKey(Schema.Int),
  /** The end of FFmpeg's log. */
  log: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.exitCode === undefined ? `FFmpeg did not finish: ${this.log}` : `FFmpeg exited with code ${this.exitCode}.\n${this.log}`
  }
}

export class WrongFrameSize extends Schema.TaggedError<WrongFrameSize>()("WrongFrameSize", {
  frame: Schema.Int,
  bytes: Schema.Int,
  expected: Schema.Int,
}) {
  override get message(): string {
    return `Frame ${this.frame} has ${this.bytes} bytes; expected ${this.expected} bytes of RGBA`
  }
}

export class WrongFrameCount extends Schema.TaggedError<WrongFrameCount>()("WrongFrameCount", {
  received: Schema.Int,
  expected: Schema.Int,
}) {
  override get message(): string {
    return this.received > this.expected
      ? `The frame stream exceeds ${this.expected} frames`
      : `FFmpeg received ${this.received} of ${this.expected} frames`
  }
}

export class EncoderError extends Schema.TaggedError<EncoderError>()("EncoderError", {
  reason: Schema.Union([UnsupportedFormat, OddDimensions, FfmpegUnavailable, FfmpegFailed, WrongFrameSize, WrongFrameCount]),
}) {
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

const describe = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)

const videoArgs = (format: Format): ReadonlyArray<string> => {
  switch (format) {
    case "mp4":
      return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-f", "mp4"]
    case "mov":
      return ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-vendor", "apl0", "-f", "mov"]
    case "webm":
      return ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-crf", "28", "-b:v", "0", "-row-mt", "1", "-deadline", "good",
        "-cpu-used", "4", "-auto-alt-ref", "0", "-f", "webm"]
    case "gif":
      return ["-f", "gif"]
  }
}

export interface WriteOptions<E> {
  readonly video: Spec
  readonly output: string
  readonly frames: Stream.Stream<Uint8Array, E>
  readonly audio?: TimelineInput | undefined
  readonly title?: string | undefined
  readonly audioWindow?: Audio.Window | undefined
}

/** Fails with the frame stream's own error when it stops early, and with an `EncoderError` when FFmpeg does. */
export const write = Effect.fn("Movie.write")(function* <E>({
  video, output, frames, audio, title, audioWindow,
}: WriteOptions<E>) {
  const { width, height, fps, durationInFrames } = video
  const format = formatOf(output)
  if (format === undefined) return yield* encoderError(new UnsupportedFormat({ output }))
  if ((format === "mp4" || format === "webm") && (width % 2 !== 0 || height % 2 !== 0)) {
    return yield* encoderError(new OddDimensions({ format, width, height }))
  }

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* Output.publish(output, Effect.fnUntraced(function* (temporary) {
    const path = yield* Path.Path
    // GIFs have no sound; the others take the mix in their own codec.
    const soundtrack = format === "gif"
      ? { inputs: [], output: ["-an"] }
      : yield* Audio.ffmpegArgs({
        audio, video, directory: path.dirname(temporary), window: audioWindow,
        codec: format === "webm" ? "opus" : "aac",
      })
    const frameBytes = width * height * 4
    const supplied = yield* Ref.make(0)
    const frameFailure = yield* Ref.make(Option.none<E | EncoderError>())
    const stdin = frames.pipe(
      Stream.mapEffect(Effect.fnUntraced(function* (bytes) {
        const index = yield* Ref.get(supplied)
        if (bytes.byteLength !== frameBytes) {
          return yield* encoderError(new WrongFrameSize({ frame: index, bytes: bytes.byteLength, expected: frameBytes }))
        }
        if (index === durationInFrames) return yield* encoderError(new WrongFrameCount({ received: index + 1, expected: durationInFrames }))
        yield* Ref.set(supplied, index + 1)
        return bytes
      })),
      // The process API takes only PlatformError on stdin; keep the original to report it unchanged.
      Stream.tapError((cause) => Ref.set(frameFailure, Option.some(cause))),
      Stream.mapError((cause) => PlatformError.systemError({
        _tag: "Unknown", module: "Movie", method: "feedFrames", description: describe(cause), cause,
      })),
    )

    // A GIF needs a palette made from all its frames, so FFmpeg holds them until the end.
    const picture = format === "gif"
      ? ["-filter_complex", "[0:v]split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4"]
      : []
    const command = ChildProcess.make("ffmpeg", [
      "-hide_banner", "-loglevel", "info", "-nostats", "-benchmark", "-nostdin", "-y",
      ...(soundtrack.inputs.length === 0 ? [] : ["-xerror"]),
      "-f", "rawvideo", "-pixel_format", "rgba", "-video_size", `${width}x${height}`,
      "-framerate", String(fps), "-i", "pipe:0",
      ...soundtrack.inputs, ...picture, ...soundtrack.output,
      ...(title === undefined ? [] : ["-metadata", `title=${title}`]),
      "-threads", "4", ...videoArgs(format), temporary,
    ], { stdin, stdout: "ignore", forceKillAfter: "2 seconds" })

    const child = yield* spawner.spawn(command).pipe(Effect.mapError((cause) => encoderError(new FfmpegUnavailable({ cause }))))
    const [status, stderr] = yield* Effect.all([
      Effect.exit(child.exitCode),
      child.stderr.pipe(Stream.decodeText(), Stream.runFold(() => "", (tail, part) => (tail + part).slice(-8192))),
    ], { concurrency: 2 })
    const stopped = yield* Ref.get(frameFailure)
    if (Option.isSome(stopped)) return yield* Effect.fail(stopped.value)
    const log = stderr.trim().split("\n").slice(-8).join("\n")
    if (Exit.isFailure(status)) return yield* encoderError(new FfmpegFailed({ log, cause: Cause.squash(status.cause) }))
    if (status.value !== 0) return yield* encoderError(new FfmpegFailed({ exitCode: status.value, log }))
    const received = yield* Ref.get(supplied)
    if (received !== durationInFrames) return yield* encoderError(new WrongFrameCount({ received, expected: durationInFrames }))
    return timings(stderr)
  }, Effect.scoped))
})

type Written = ReturnType<typeof write<never>>

/** Encodes an RGBA frame stream, with its audio, through FFmpeg. */
export class Encoder extends Context.Service<Encoder, {
  readonly write: <E>(options: WriteOptions<E>) => Effect.Effect<Effect.Success<Written>, E | Effect.Error<Written>>
}>()("corte/Movie/Encoder") {
  static readonly layer = Layer.effect(Encoder, Effect.gen(function* () {
    const platform = yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path>()
    return Encoder.of({ write: <E>(options: WriteOptions<E>) => write(options).pipe(Effect.provideContext(platform)) })
  }))
}

/** The composition's mixed soundtrack as a 48 kHz WAV, as its movie would carry it; nothing when it has no audio. */
export const soundtrack = Effect.fn("Movie.soundtrack")(function* <E>({ prepared, output }: {
  readonly prepared: Composition.Prepared<E>
  readonly output: string
}) {
  const audio = yield* prepared.audio
  if (audio === undefined || audio.clips.length === 0) return false
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* Output.publish(output, Effect.fnUntraced(function* (temporary) {
    const path = yield* Path.Path
    const { inputs, output: mix } = yield* Audio.ffmpegArgs({
      audio, video: prepared.video, directory: path.dirname(temporary), codec: "pcm",
    })
    // The mix numbers its clips from input 1, after the picture; a silent source stands in for it.
    const command = ChildProcess.make("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
      ...inputs, ...mix, "-f", "wav", temporary,
    ], { stdout: "ignore", stderr: "ignore" })
    const code = yield* spawner.exitCode(command).pipe(Effect.mapError((cause) => encoderError(new FfmpegUnavailable({ cause }))))
    if (code !== 0) return yield* encoderError(new FfmpegFailed({ exitCode: code, log: "while mixing the soundtrack" }))
    return true
  }, Effect.scoped))
})

// Rendering: a prepared composition, through the Rasterizer and the Encoder, to a movie.

/** How many frames are built and rasterized at once. Frames still reach the encoder in order. */
export const Concurrency = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }))
const decodeConcurrency = Schema.decodeUnknownEffect(Concurrency)

/** One frame in flight per core, up to 16. */
export const defaultConcurrency = Effect.sync(() =>
  Math.max(1, Math.min(16, globalThis.navigator?.hardwareConcurrency ?? 4)))

export const render = Effect.fn("Movie.render")(function* <E>({
  prepared, output, onProgress, title, scene, concurrency,
}: {
  readonly prepared: Composition.Prepared<E>
  readonly output: string
  readonly title?: string
  readonly scene?: string
  /** Frames in flight at once; one per core by default. */
  readonly concurrency?: number
  readonly onProgress: (completed: number, total: number) => Effect.Effect<void>
}) {
  const rasterizer = yield* Rasterizer
  const encoder = yield* Encoder
  const parallel = yield* decodeConcurrency(concurrency ?? (yield* defaultConcurrency))
  const format = formatOf(output)
  if (format === undefined) return yield* encoderError(new UnsupportedFormat({ output }))
  const canvas = yield* rasterizer.prepare(prepared.assets)
  const audio = yield* prepared.audio
  const { video: fullVideo, sceneAt } = prepared
  const segment = scene === undefined ? undefined : yield* Composition.findScene(prepared.scenes, scene)
  const video = segment === undefined ? fullVideo : { ...fullVideo, durationInFrames: segment.durationInFrames }
  const startFrame = segment?.startFrame ?? 0
  const background = transparent(format) ? {} : { background: "#000000" }
  // Stage times add up across concurrent frames, so they can exceed the wall time.
  const stages = yield* Ref.make({ sceneMs: 0, rasterMs: 0 })
  const completed = yield* Ref.make(0)
  const renderFrame = Effect.fnUntraced(function* (index: number) {
    const [sceneTime, frame] = yield* Effect.timed(sceneAt(Composition.FrameIndex.make(startFrame + index)))
    const [rasterTime, pixels] = yield* Effect.timed(canvas.rgba(frame, background))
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
  const audioWindow = segment === undefined ? undefined : { startFrame: segment.startFrame, totalFrames: fullVideo.durationInFrames }
  const [wallTime, timings] = yield* Effect.timed(encoder.write({ video, output, frames, audio, title, audioWindow }))
  return { ...yield* Ref.get(stages), wallMs: Duration.toMillis(wallTime), encoder: timings, backend: rasterizer.backend, concurrency: parallel }
}, Effect.scoped)
