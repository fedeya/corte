import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { audioArgs, encoderError, FfmpegFailedError, logOf, UnsupportedFormatError } from "./encode.ts"
import * as Media from "../../assets/media.ts"
import * as Meter from "../../audio/loudness.ts"
import { FfmpegUnavailableError } from "../../assets/ffmpeg.ts"
import type { Convolve } from "../../audio/dsp/reverb.ts"
import { soundtrack as clipsOf } from "../../audio/placements.ts"
import * as Film from "../../film/value.ts"
import { formatOf } from "../plan.ts"
import * as NativeAudio from "../../audio/native.ts"
import { pcm16, read, samples16 } from "@corte/runtime/Wav"
import type { Delivery, Span, Written } from "../movie.ts"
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
  const {
    audio: channels,
    measured,
    trigger,
  } = Soundtrack.master({
    clips,
    strips,
    loudness,
    addSamples: native?.addSamples,
    convolve: native?.convolve,
    ...windowOf(prepared, segment),
  })
  return { channels, measured, trigger, stereo: native?.stereoPcm16 }
})

// Only an explicit WAV export needs a header and a contiguous buffer.
const soundtrack = Effect.fnUntraced(function* <E>(prepared: Film.Prepared<E>, options: MixOptions) {
  const audio = yield* mix(prepared, options)
  return audio === undefined
    ? undefined
    : { bytes: pcm16(audio.channels, Soundtrack.sampleRate, audio.stereo), trigger: audio.trigger }
})

export const wav = <E>(prepared: Film.Prepared<E>, options: MixOptions) =>
  Effect.map(soundtrack(prepared, options), (track) => track?.bytes)

export const writeWav = Effect.fnUntraced(function* <E>(
  prepared: Film.Prepared<E>,
  { output, ...options }: MixOptions & { readonly output: string },
) {
  const track = yield* soundtrack(prepared, options)
  if (track === undefined) return undefined
  const { bytes, trigger } = track
  const fs = yield* FileSystem.FileSystem
  yield* Output.publish(output, (temporary) => fs.writeFile(temporary, bytes))
  // Movie.soundtrack only needs to know whether it wrote a file. The CLI also
  // reports the levels of the quantized PCM without opening the output again.
  return {
    measure: () => {
      const decoded = read(bytes)
      if (decoded === undefined) throw new Error("Invalid PCM soundtrack")
      return report(Meter.measure(decoded.channels), { ...options, trigger })
    },
  }
})

type Audio = NonNullable<Written["audio"]>

const targetOf = ({
  measured,
  target,
  attenuationDb,
  before,
  trigger,
  encodedAt,
}: {
  readonly trigger: Soundtrack.Stems["trigger"]
  readonly encodedAt: number | undefined
  readonly measured: number | null
  readonly target: number
  readonly attenuationDb: number
  readonly before: number
}) => {
  if (!Meter.missed(measured, target)) return { loudness: target }
  if (measured === null) {
    return { loudness: target, warning: `No audio passes the loudness gate for the ${target} LUFS target.` }
  }
  const reasons = [
    `The track is ${Math.abs(target - measured).toFixed(1)} LU ${measured < target ? "below" : "above"} the target of ${target} LUFS.`,
  ]
  if (Number.isFinite(before) && before < target && Meter.missed(before, target)) {
    if (trigger !== undefined) reasons.push(Soundtrack.peakMessage(trigger))
    reasons.push(
      `The mix reached ${before.toFixed(1)} LUFS with at most ${Meter.squashing} dB of extra limiting allowed.`,
    )
  }
  if (attenuationDb > 0) {
    if (encodedAt !== undefined) reasons.push(`The first encode peaked at ${encodedAt.toFixed(3)} s.`)
    reasons.push(
      `Corte lowered the gain by ${attenuationDb.toFixed(1)} dB to keep the encoded peak at or below ${Meter.peakLimit} dBTP.`,
    )
  }
  if (reasons.length === 1) reasons.push("Encoding and the loudness gate can change which passages count.")
  return { loudness: target, warning: reasons.join(" ") }
}

export const report = (
  { loudness, truePeak }: Pick<ReturnType<typeof Meter.measure>, "loudness" | "truePeak">,
  {
    segment,
    loudness: requested,
    attenuationDb = 0,
    before = loudness,
    trigger,
    encodedAt,
  }: MixOptions & {
    readonly attenuationDb?: number
    readonly before?: number | undefined
    readonly trigger?: Soundtrack.Stems["trigger"]
    readonly encodedAt?: number | undefined
  },
): Audio => {
  const measured = Number.isFinite(loudness) ? loudness : null
  return {
    loudness: measured,
    truePeak: Number.isFinite(truePeak) ? truePeak : null,
    attenuationDb,
    ...(segment === undefined && requested !== undefined
      ? { target: targetOf({ measured, target: requested, attenuationDb, before, trigger, encodedAt }) }
      : {}),
  }
}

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
  const encode = (attenuationDb: number) =>
    run(
      [
        "-f",
        "s16le",
        "-ar",
        String(Soundtrack.sampleRate),
        "-ac",
        String(audio.channels.length),
        "-i",
        "pipe:0",
        ...(attenuationDb === 0 ? [] : ["-af", `volume=-${attenuationDb}dB`]),
        ...audioArgs(format),
        file,
      ],
      Stream.fromIteratorSucceed(samples16(audio.channels, audio.stereo), 1),
    )
  const first = yield* Effect.forkScoped(encode(0))
  return { file, first, encode, options: { ...options, before: audio.measured, trigger: audio.trigger } }
})

// A container can change the start time and padding of the decoded samples.
// Measure the exact movie that will be published, including on every retry.
const measure = Effect.fnUntraced(function* (temporary: string) {
  const decoded = yield* Media.samples(temporary, { channels: 2, sampleRate: Soundtrack.sampleRate, video: true }).pipe(
    Effect.mapError((cause) =>
      encoderError(
        cause._tag === "FfmpegUnavailableError"
          ? cause
          : new FfmpegFailedError({
              cause,
              log: cause.log,
              ...(cause.exitCode === undefined ? {} : { exitCode: cause.exitCode }),
            }),
      ),
    ),
  )
  return Meter.measure(decoded)
})

export const join = Effect.fnUntraced(function* (
  parts: readonly [string, ...Array<string>],
  {
    output,
    soundtrack,
    title,
  }: {
    readonly output: string
    readonly soundtrack?: string | Effect.Success<ReturnType<typeof start>>
    readonly title?: string | undefined
  },
) {
  const format = formatOf(output)
  if (format === undefined || format === "gif") return yield* encoderError(new UnsupportedFormatError({ output }))
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const encoded = typeof soundtrack === "string" ? undefined : soundtrack
  if (encoded !== undefined) yield* Fiber.join(encoded.first)
  const sound = typeof soundtrack === "string" ? soundtrack : encoded?.file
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
      const mux = run([
        ...picture,
        ...(sound === undefined ? [] : ["-i", path.resolve(sound)]),
        "-map",
        "0:v:0",
        "-c:v",
        "copy",
        ...(sound === undefined ? ["-an"] : ["-map", "1:a:0", ...audioArgs(format, encoded !== undefined)]),
        ...(format === "mp4" ? ["-movflags", "+faststart"] : []),
        ...(title === undefined ? [] : ["-metadata", `title=${title}`]),
        "-f",
        format,
        temporary,
      ])
      let attenuationDb = 0
      let encodedAt: number | undefined
      for (let attempt = 0; ; attempt++) {
        yield* mux
        if (encoded === undefined) return undefined
        const levels = yield* measure(temporary)
        if (levels.truePeak <= Meter.peakLimit) {
          return report(levels, { ...encoded.options, attenuationDb, encodedAt })
        }
        encodedAt ??= levels.peakSeconds
        if (attempt >= 3) {
          return yield* encoderError(
            new FfmpegFailedError({
              log: `The encoded soundtrack still peaks at ${levels.truePeak.toFixed(2)} dBTP after three corrections. Turn the loudest sounds down and render again.`,
            }),
          )
        }
        // Leave a growing margin for the next encode and differences between true-peak meters.
        attenuationDb += levels.truePeak - Meter.peakLimit + 0.2 * (attempt + 1)
        // Reuse the silent picture and encode every correction from the original mix.
        yield* encoded.encode(attenuationDb)
      }
    }, Effect.scoped),
  )
})
