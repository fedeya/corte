import * as Effect from "effect/Effect"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Schema from "effect/Schema"

/** The FFmpeg tool a failure names. */
export const Tool = Schema.Literals(["ffmpeg", "ffprobe"])
export type Tool = typeof Tool.Type

/**
 * FFmpeg couldn't run: most often, it isn't installed. Videos, textures and the export all use it,
 * so `AssetError`, `SpaceError` and `EncoderError` share this reason.
 *
 * @category errors
 */
export class FfmpegUnavailableError extends Schema.TaggedError<FfmpegUnavailableError>("corte/FfmpegUnavailableError")(
  "FfmpegUnavailableError",
  { tool: Tool, cause: Schema.Defect() },
) {
  /** Installing FFmpeg fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `Cannot run ${this.tool}. Install FFmpeg (with libx264, and libvpx for WebM) and make it available on PATH.`
  }
}

/** Reads selected metadata as JSON. Packet and decoded sample times are separate, on-demand queries. */
export const read = Effect.fnUntraced(function* (file: string, entries: string, options: ReadonlyArray<string> = []) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* spawner
    .string(ChildProcess.make("ffprobe", ["-v", "error", ...options, "-show_entries", entries, "-of", "json", file]))
    .pipe(Effect.mapError((cause) => new FfmpegUnavailableError({ tool: "ffprobe", cause })))
})

/** FFmpeg command defaults for a non-interactive process owned by a scope. */
export const command = (args: ReadonlyArray<string>, options: ChildProcess.CommandOptions = {}) =>
  ChildProcess.make("ffmpeg", ["-hide_banner", "-nostdin", ...args], {
    stdin: "ignore",
    forceKillAfter: "2 seconds",
    ...options,
  })

/** A scoped FFmpeg process. A decoder reads a pipe, while an encoder may also feed one. */
export const spawn = Effect.fnUntraced(function* (
  args: ReadonlyArray<string>,
  options: ChildProcess.CommandOptions = {},
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* spawner
    .spawn(command(args, options))
    .pipe(Effect.mapError((cause) => new FfmpegUnavailableError({ tool: "ffmpeg", cause })))
})

/** Keep the end of the log while draining the pipe, even on a long decode or export. */
export const diagnostics = (child: ChildProcessSpawner.ChildProcessHandle) =>
  child.stderr.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (tail, part) => (tail + part).slice(-8192),
    ),
  )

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
  const child = yield* spawn(["-v", "error", "-i", file, ...args, "-"])
  const [, log, exitCode] = yield* Effect.all(
    [Stream.runForEach(child.stdout, (chunk) => Effect.sync(() => take(chunk))), diagnostics(child), child.exitCode],
    { concurrency: 3 },
  ).pipe(Effect.mapError(() => new DecodeError({ log: "FFmpeg stopped while reading the file" })))
  if (exitCode !== 0) return yield* new DecodeError({ exitCode, log: log.trim() })
}, Effect.scoped)

/** Fill a fixed-size buffer and report the actual byte count, including any surplus. */
export const decodeInto = Effect.fnUntraced(function* (file: string, args: ReadonlyArray<string>, output: Uint8Array) {
  let bytes = 0
  yield* decode(file, args, (chunk) => {
    if (bytes < output.length) output.set(chunk.subarray(0, output.length - bytes), bytes)
    bytes += chunk.length
  })
  return bytes
})
