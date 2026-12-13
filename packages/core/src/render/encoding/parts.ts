import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import {
  type EncoderError,
  audioArgs,
  encoderError,
  FfmpegFailedError,
  logOf,
  UnsupportedFormatError,
} from "./encode.ts"
import { FfmpegUnavailableError } from "../../assets/ffmpeg.ts"
import type { Convolve } from "../../audio/dsp/reverb.ts"
import { soundtrack as clipsOf } from "../../audio/placements.ts"
import * as Film from "../../film/value.ts"
import { formatOf } from "../plan.ts"
import * as NativeAudio from "../../audio/native.ts"
import { pcm16, samples16 } from "@corte/runtime/Wav"
import type { Delivery, Span } from "../movie.ts"
import * as Output from "../output.ts"
import * as Soundtrack from "../../audio/soundtrack.ts"

// What a prepared film plays, as clips for the mix, and the changes made to its roles and its master.
export const clipsOfPrepared = <E>(prepared: Film.Prepared<E>, convolve?: Convolve): Soundtrack.Mixing =>
  clipsOf(prepared.layout, prepared.video.fps, convolve)

// The video a segment of a prepared film is, and where it is in the whole.
export const windowOf = <E>(prepared: Film.Prepared<E>, segment: Span | undefined) => ({
  video: segment === undefined ? prepared.video : { ...prepared.video, durationInFrames: segment.durationInFrames },
  window:
    segment === undefined
      ? undefined
      : { startFrame: Film.FrameIndex.make(segment.startFrame), totalFrames: prepared.video.durationInFrames },
})

interface MixOptions extends Delivery {
  readonly segment?: Span | undefined
}

const mix = Effect.fnUntraced(function* <E>(prepared: Film.Prepared<E>, { segment, loudness }: MixOptions) {
  const { timing } = prepared.layout
  if (timing.sounds.length === 0 && timing.lines.length === 0 && timing.nests.length === 0) return undefined
  const native = yield* NativeAudio.audio
  const { clips, strips } = clipsOfPrepared(prepared, native?.convolve)
  if (clips.length === 0) return undefined
  const channels = Soundtrack.mix({
    clips,
    strips,
    loudness,
    addSamples: native?.addSamples,
    convolve: native?.convolve,
    ...windowOf(prepared, segment),
  })
  return { channels, stereo: native?.stereoPcm16 }
})

// Only an explicit WAV export needs a header and a contiguous buffer.
export const wav = Effect.fnUntraced(function* <E>(prepared: Film.Prepared<E>, options: MixOptions) {
  const audio = yield* mix(prepared, options)
  return audio === undefined ? undefined : pcm16(audio.channels, Soundtrack.sampleRate, audio.stereo)
})

const run = Effect.fnUntraced(function* (args: ReadonlyArray<string>, input?: Stream.Stream<Uint8Array>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const command = ChildProcess.make("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], {
    stdin: input === undefined ? "ignore" : "pipe",
    stdout: "ignore",
    forceKillAfter: "2 seconds",
  })
  const child = yield* spawner
    .spawn(command)
    .pipe(Effect.mapError((cause) => encoderError(new FfmpegUnavailableError({ tool: "ffmpeg", cause }))))
  const [code, stderr, written] = yield* Effect.all(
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
      Effect.exit(input === undefined ? Effect.void : Stream.run(input, child.stdin)),
    ],
    { concurrency: 3 },
  )
  if (code !== 0) return yield* encoderError(new FfmpegFailedError({ exitCode: code, log: logOf(stderr) }))
  if (Exit.isFailure(written)) {
    return yield* encoderError(
      new FfmpegFailedError({ log: "FFmpeg stopped reading the soundtrack", cause: written.cause }),
    )
  }
}, Effect.scoped)

// The render owns the worker and the directory. Wait for the track only at
// the join, so FFmpeg can encode it while the picture is being drawn.
export const start = Effect.fnUntraced(function* <E>(
  prepared: Film.Prepared<E>,
  { output, directory, ...options }: MixOptions & { readonly output: string; readonly directory: string },
) {
  const format = formatOf(output)
  if (format === undefined || format === "gif") return yield* encoderError(new UnsupportedFormatError({ output }))
  const audio = yield* mix(prepared, options)
  if (audio === undefined) return undefined
  const path = yield* Path.Path
  const file = path.join(directory, format === "webm" ? "soundtrack.opus" : "soundtrack.m4a")
  const input = Stream.fromIteratorSucceed(samples16(audio.channels, audio.stereo), 1)
  return yield* run(
    [
      "-f",
      "s16le",
      "-ar",
      String(Soundtrack.sampleRate),
      "-ac",
      String(audio.channels.length),
      "-i",
      "pipe:0",
      ...audioArgs(format),
      file,
    ],
    input,
  ).pipe(Effect.as(file), Effect.forkScoped)
})

export const join = Effect.fnUntraced(function* (
  parts: readonly [string, ...Array<string>],
  {
    output,
    soundtrack,
    title,
  }: {
    readonly output: string
    readonly soundtrack?: string | Fiber.Fiber<string, EncoderError> | undefined
    readonly title?: string | undefined
  },
) {
  const format = formatOf(output)
  if (format === undefined || format === "gif") return yield* encoderError(new UnsupportedFormatError({ output }))
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const encoded = soundtrack !== undefined && typeof soundtrack !== "string"
  const sound = encoded ? yield* Fiber.join(soundtrack) : soundtrack
  return yield* Output.publish(
    output,
    Effect.fnUntraced(function* (temporary) {
      const picture =
        parts.length === 1
          ? ["-i", path.resolve(parts[0])]
          : yield* Effect.gen(function* () {
              const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-join-" })
              const list = path.join(directory, "parts.txt")
              // The concat demuxer's own quoting: a quote inside a path closes, escapes and reopens.
              yield* fs.writeFileString(
                list,
                parts.map((part) => `file '${path.resolve(part).replaceAll("'", String.raw`'\''`)}'\n`).join(""),
              )
              return ["-f", "concat", "-safe", "0", "-i", list]
            })
      yield* run([
        ...picture,
        ...(sound === undefined ? [] : ["-i", path.resolve(sound)]),
        "-map",
        "0:v:0",
        "-c:v",
        "copy",
        ...(sound === undefined ? ["-an"] : ["-map", "1:a:0", ...audioArgs(format, encoded)]),
        ...(format === "mp4" ? ["-movflags", "+faststart"] : []),
        ...(title === undefined ? [] : ["-metadata", `title=${title}`]),
        "-f",
        format,
        temporary,
      ])
    }, Effect.scoped),
  )
})
