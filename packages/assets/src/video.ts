import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Pull from "effect/Pull"
import * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import * as Stream from "effect/Stream"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { FfmpegUnavailableError, spawn } from "@corte/runtime/Ffmpeg"
import { type AssetId, location } from "./files.ts"
import { NoFramesError, VideoDecodeError, type VideoFile, VideoUnreadableError } from "./media-files.ts"
import { decodeSamples, probe } from "./media.ts"

const ffmpegUnavailable = (cause: unknown) => new FfmpegUnavailableError({ tool: "ffmpeg", cause })

// Nearby requests share an FFmpeg cursor. A seek starts on a reproducible two-second boundary.
const windowSeconds = 2
const videoCacheBytes = 32 * 1024 * 1024

export const readVideo = Effect.fnUntraced(function* (
  handle: VideoFile,
  id: AssetId,
  file: string,
  { fps, ratio, width: maxWidth }: { readonly fps: number; readonly ratio: string; readonly width: number },
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const unreadable = (cause: unknown) => new VideoUnreadableError({ asset: id, path: file, cause })
  const { picture, seconds, audio } = yield* probe(file).pipe(
    Effect.mapError((error) => (error._tag === "FfmpegUnavailableError" ? error : unreadable(error))),
  )
  if (picture === undefined) return yield* new NoFramesError({ asset: id, path: file })
  if (seconds === undefined) return yield* unreadable("The file has no duration")
  const frames = Math.max(1, Math.round(seconds * fps))
  const { libvpx, alpha, shown: display } = picture
  const width = Math.max(1, Math.min(display.width, maxWidth))
  const height = Math.max(1, Math.round((display.height * width) / display.width))
  const stride = width * height * 4
  const keep = Math.max(1, Math.min(120, Math.floor(videoCacheBytes / stride)))
  const window = Math.max(1, Math.round(windowSeconds * fps))
  const scope = yield* Effect.scope
  const lock = yield* Semaphore.make(1)
  const cache = new Map<number, Uint8Array>()
  const start = Effect.fnUntraced(function* (first: number, owner: Scope.Closeable) {
    const handle = yield* spawn(
      [
        "-v",
        "error",
        ...(libvpx === undefined ? [] : ["-c:v", libvpx]),
        "-noaccurate_seek",
        "-ss",
        (first / fps).toFixed(6),
        "-i",
        file,
        "-map",
        "0:v:0",
        "-vf",
        `fps=${ratio}:start_time=0,scale=${width}:${height}`,
        "-pix_fmt",
        "rgba",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      // The public error reports the exit status. Never leave a full stderr pipe blocking the next frame.
      { killSignal: "SIGKILL", stderr: "ignore" },
    ).pipe(Scope.provide(owner), Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner))
    const pull = yield* Stream.toPull(handle.stdout).pipe(Scope.provide(owner))
    // Stop a decoder blocked on a full output pipe before releasing its stream reader.
    yield* Scope.addFinalizer(owner, handle.kill({ killSignal: "SIGKILL" }).pipe(Effect.ignore))
    let chunks: ReadonlyArray<Uint8Array> = []
    let chunk = 0,
      offset = 0
    const read = Effect.fnUntraced(function* () {
      const rgba = new Uint8Array(stride)
      let filled = 0
      while (filled < stride) {
        if (chunk >= chunks.length) {
          const next = yield* pull.pipe(
            Pull.catchDone(() => Effect.undefined),
            Effect.mapError(ffmpegUnavailable),
          )
          if (next === undefined) {
            const code = yield* handle.exitCode.pipe(Effect.mapError(ffmpegUnavailable))
            if (code !== 0 || filled !== 0) {
              return yield* new VideoDecodeError({ asset: id, path: file, exitCode: code })
            }
            return undefined
          }
          chunks = next
          chunk = 0
          offset = 0
        }
        const bytes = chunks[chunk]
        if (bytes === undefined) continue
        const n = Math.min(bytes.byteLength - offset, stride - filled)
        rgba.set(bytes.subarray(offset, offset + n), filled)
        filled += n
        offset += n
        if (offset === bytes.byteLength) {
          chunk++
          offset = 0
        }
      }
      return rgba
    })
    return { next: first, read, owner }
  })
  let cursor: Effect.Success<ReturnType<typeof start>> | undefined
  const stop = Effect.suspend(() => {
    const old = cursor
    cursor = undefined
    return old === undefined ? Effect.void : Scope.close(old.owner, Exit.void)
  })
  const frame = (requested: number) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        let index = Math.min(frames - 1, Math.max(0, requested))
        while (index >= 0) {
          const saved = cache.get(index)
          if (saved !== undefined) return { index, width, height, rgba: saved }
          if (cursor === undefined || cursor.next > index || index - cursor.next >= window) {
            yield* stop
            const owner = yield* Scope.fork(scope)
            cursor = yield* start(Math.floor(index / window) * window, owner).pipe(
              Effect.onError(() => Scope.close(owner, Exit.void)),
            )
          }
          while (cursor.next <= index) {
            const bytes = yield* cursor.read()
            if (bytes === undefined) {
              index = cursor.next - 1
              yield* stop
              break
            }
            const n = cursor.next++
            cache.set(n, bytes)
            if (cache.size > keep) {
              const oldest = cache.keys().next().value
              if (oldest !== undefined) cache.delete(oldest)
            }
            if (n === index) return { index: n, width, height, rgba: bytes }
          }
        }
        return yield* new NoFramesError({ asset: id, path: file })
      }).pipe(Effect.onError(() => stop)),
    )
  // Its sound, when it has one, starts where its stream does in the file: its frames are counted
  // from the file's start, as seeking counts them, and its picture's stream may start later.
  // Decode once on demand with the spawner that loaded the video.
  const sound =
    audio === undefined
      ? undefined
      : yield* Effect.cached(
          decodeSamples(id, file, audio, true).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          ),
        )
  return { id, ...location(handle.file), ...display, seconds, frames, alpha, sound, frame }
})
