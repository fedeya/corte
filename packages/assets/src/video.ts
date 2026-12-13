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
// What each decoder keeps of the frames it decoded last, for requests that arrive out of order.
const videoCacheBytes = 32 * 1024 * 1024
// Decoders at once for one file: its runs read at once, as pieces of a movie encoded together or a
// clip shown more than once in a frame.
const decoders = 8

interface Decoder {
  readonly read: () => Effect.Effect<Uint8Array | undefined, FfmpegUnavailableError | VideoDecodeError>
  readonly owner: Scope.Closeable
}

interface Cursor {
  readonly lock: Semaphore.Semaphore
  decoder: Decoder | undefined
  /** The frame it decodes next, or where it starts when it's restarted. */
  next: number
  restart: boolean
  used: number
  /** Requests that chose it and haven't finished. */
  users: number
  readonly recent: Map<number, Uint8Array>
}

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
    const decoder: Decoder = { read, owner }
    return decoder
  })
  // Each run of nearby frames read at once, a piece of a movie encoded beside another or a clip
  // shown twice, keeps a decoder of its own, so runs don't restart each other's. A run that stops
  // asking gives its decoder to the next new one.
  const cursors = Array.from({ length: decoders }, (): Cursor => ({
    lock: Semaphore.makeUnsafe(1),
    decoder: undefined,
    next: 0,
    restart: false,
    used: 0,
    users: 0,
    recent: new Map(),
  }))
  let tick = 0
  const stop = (cursor: Cursor) =>
    Effect.suspend(() => {
      const old = cursor.decoder
      cursor.decoder = undefined
      return old === undefined ? Effect.void : Scope.close(old.owner, Exit.void)
    })
  const saved = (index: number) => {
    for (const cursor of cursors) {
      const rgba = cursor.recent.get(index)
      if (rgba !== undefined) return rgba
    }
    return undefined
  }
  const reaches = (cursor: Cursor, index: number) => cursor.next <= index && index - cursor.next < window
  // The decoder nearest behind the frame, or else the one unused longest, set to start on the
  // frame's window: whoever asks near it meanwhile waits for it rather than start another.
  const choose = (index: number) => {
    let chosen: Cursor | undefined
    for (const cursor of cursors) {
      if (reaches(cursor, index) && (chosen === undefined || cursor.next > chosen.next)) chosen = cursor
    }
    if (chosen === undefined) {
      // When every decoder is in use, wait for the one unused longest.
      const idle = cursors.filter((cursor) => cursor.users === 0)
      chosen = (idle.length > 0 ? idle : cursors).reduce((oldest, cursor) =>
        cursor.used < oldest.used ? cursor : oldest,
      )
      if (chosen.users === 0) {
        chosen.next = Math.floor(index / window) * window
        chosen.restart = true
      }
    }
    chosen.used = ++tick
    chosen.users++
    return chosen
  }
  // Decodes up to `index` with `cursor`, or says the file ends before it.
  const advance = (cursor: Cursor, index: number) =>
    Effect.gen(function* () {
      const kept = saved(index)
      if (kept !== undefined) return { index, rgba: kept }
      let decoder = cursor.decoder
      if (cursor.restart || decoder === undefined || !reaches(cursor, index)) {
        yield* stop(cursor)
        cursor.recent.clear()
        cursor.restart = false
        const first = Math.floor(index / window) * window
        const owner = yield* Scope.fork(scope)
        decoder = yield* start(first, owner).pipe(Effect.onError(() => Scope.close(owner, Exit.void)))
        cursor.decoder = decoder
        cursor.next = first
      }
      // Positioned at or before the frame: it reaches it, or the end of the file.
      for (;;) {
        const rgba = yield* decoder.read()
        if (rgba === undefined) {
          yield* stop(cursor)
          return { index: cursor.next - 1, rgba: undefined }
        }
        const n = cursor.next++
        cursor.recent.set(n, rgba)
        if (cursor.recent.size > keep) {
          const oldest = cursor.recent.keys().next().value
          if (oldest !== undefined) cursor.recent.delete(oldest)
        }
        if (n === index) return { index, rgba }
      }
    }).pipe(Effect.onError(() => stop(cursor)))
  const frame = (requested: number) =>
    Effect.gen(function* () {
      let index = Math.min(frames - 1, Math.max(0, requested))
      while (index >= 0) {
        const kept = saved(index)
        if (kept !== undefined) return { index, width, height, rgba: kept }
        const cursor = choose(index)
        const read = yield* cursor.lock
          .withPermits(1)(advance(cursor, index))
          .pipe(Effect.ensuring(Effect.sync(() => cursor.users--)))
        if (read.rgba !== undefined) return { index: read.index, width, height, rgba: read.rgba }
        // Past the end of the file: the last frame it has.
        index = Math.min(index - 1, read.index)
      }
      return yield* new NoFramesError({ asset: id, path: file })
    })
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
