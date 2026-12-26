import * as Queue from "effect/Queue"
import { presentation, selection } from "./presentation.ts"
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
import { decodeSamples, probe, reportedPts, reportPts } from "./media.ts"

const ffmpegUnavailable = (cause: unknown) => new FfmpegUnavailableError({ tool: "ffmpeg", cause })

// Nearby requests share an FFmpeg cursor. Limit how much a jump can read through the pipe.
const windowSeconds = 2
// What each decoder keeps of the frames it decoded last, for requests that arrive out of order.
const videoCacheBytes = 32 * 1024 * 1024
// Decoders at once for one file: its runs read at once, as pieces of a movie encoded together or a
// clip shown more than once in a frame.
const decoders = 8

interface Decoder {
  readonly read: (
    index: number,
  ) => Effect.Effect<Uint8Array, FfmpegUnavailableError | VideoDecodeError | VideoUnreadableError>
  readonly owner: Scope.Closeable
}

interface Cursor {
  readonly lock: Semaphore.Semaphore
  decoder: Decoder | undefined
  indices: ReadonlyArray<number>
  /** Position in indices, including while the process starts. */
  next: number
  promised: number
  used: number
  /** Requests that chose it and haven't finished. */
  users: number
  readonly recent: Map<number, Uint8Array>
}

export const readVideo = Effect.fnUntraced(function* (
  handle: VideoFile,
  id: AssetId,
  file: string,
  { fps, width: maxWidth }: { readonly fps: number; readonly width: number },
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const unreadable = (cause: unknown) => new VideoUnreadableError({ asset: id, path: file, cause })
  const { picture, seconds, audio, container, clock } = yield* probe(file).pipe(
    Effect.mapError((error) => (error._tag === "FfmpegUnavailableError" ? error : unreadable(error))),
  )
  if (picture === undefined) return yield* new NoFramesError({ asset: id, path: file })
  if (seconds === undefined) return yield* unreadable("The file has no duration")
  if (clock === undefined) return yield* unreadable("The file has no video time base")
  const samples = container.split(",").includes("mp4") && (picture.codec === "h264" || picture.codec === "hevc")
  const {
    ticks,
    start: secondsOf,
    indexAt,
  } = yield* presentation(file, samples, clock).pipe(
    Effect.mapError((error) => (error instanceof FfmpegUnavailableError ? error : unreadable(error))),
  )
  const frames = ticks.length
  if (frames === 0) return yield* new NoFramesError({ asset: id, path: file })
  const { libvpx, alpha, shown: display } = picture
  const width = Math.max(1, Math.min(display.width, maxWidth))
  const height = Math.max(1, Math.round((display.height * width) / display.width))
  const stride = width * height * 4
  const keep = Math.max(1, Math.min(120, Math.floor(videoCacheBytes / stride)))

  const scope = yield* Effect.scope
  const start = Effect.fnUntraced(function* (indices: ReadonlyArray<number>, owner: Scope.Closeable) {
    const handle = yield* spawn(
      [
        "-v",
        "quiet",
        "-nostats",
        "-copyts",
        ...(libvpx === undefined ? [] : ["-c:v", libvpx]),
        "-noaccurate_seek",
        "-ss",
        Math.max(0, secondsOf(indices[0] ?? 0)).toFixed(6),
        "-i",
        file,
        "-map",
        "0:v:0",
        "-vf",
        `select='${selection(indices, ticks)}',${reportPts},scale=${width}:${height}`,
        "-fps_mode",
        "passthrough",
        "-frames:v",
        String(indices.length),
        "-pix_fmt",
        "rgba",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      { killSignal: "SIGKILL" },
    ).pipe(Scope.provide(owner), Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner))
    const pull = yield* Stream.toPull(handle.stdout).pipe(Scope.provide(owner))
    // Reserve pipe 2 for frame metadata. The filter prints the timestamp and
    // our marker even on pictures without tags. Direct writes avoid buffering
    // the first timestamp behind a full pixel pipe. No log prefixes to parse.
    const reported = yield* handle.stderr.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.filter((line) => line !== "corte=1" && line !== ""),
      Stream.map(reportedPts),
      Stream.toQueue({ capacity: indices.length + 1 }),
      Scope.provide(owner),
    )
    // Stop a decoder blocked on a full output pipe before releasing its stream reader.
    yield* Scope.addFinalizer(owner, handle.kill({ killSignal: "SIGKILL" }).pipe(Effect.ignore))
    let chunks: ReadonlyArray<Uint8Array> = []
    let chunk = 0,
      offset = 0
    const read = Effect.fnUntraced(function* (index: number) {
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
            return yield* unreadable(`Missing picture at timestamp ${ticks[index]}`)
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
      const pts = yield* Queue.take(reported).pipe(
        Pull.catchDone(() => Effect.undefined),
        Effect.mapError(ffmpegUnavailable),
      )
      if (pts !== ticks[index]) {
        return yield* unreadable(`Expected picture at timestamp ${ticks[index]}, received ${pts}`)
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
    indices: [],
    promised: 0,
    used: 0,
    users: 0,
    recent: new Map(),
  }))
  let tick = 0
  const stop = (cursor: Cursor) =>
    Effect.suspend(() => {
      const old = cursor.decoder
      cursor.decoder = undefined
      cursor.indices = []
      return old === undefined ? Effect.void : Scope.close(old.owner, Exit.void)
    })
  const saved = (index: number) => {
    for (const cursor of cursors) {
      const rgba = cursor.recent.get(index)
      if (rgba !== undefined) return rgba
    }
    return undefined
  }
  // Placement rates are hints for the next requests, independent of the sound
  // track. Each seek starts with the actual source time (including loop phase).
  // Even a completely wrong prediction can only cost a new window.
  let fastest = 0
  const plan = (rate: number) => {
    fastest = Math.max(fastest, rate)
  }
  const window = (time: number, index: number) => {
    const indices = [index]
    // A manual time on no declared run normally advances one film frame.
    // If another run skips this picture, cover the intervening pictures too.
    const missed = cursors.some((c) => {
      const next = c.indices[c.next]
      const first = c.indices[0]
      return first !== undefined && first < index && next !== undefined && next > index
    })
    const step = (fastest || 1) / fps
    // Bound both the filter expression and the time an isolated seek can cover.
    for (let i = 1; i < 256; i++) {
      const next = missed ? index + i : indexAt(time + i * step)
      if (next >= frames || secondsOf(next) - secondsOf(index) > 12) break
      if (next !== indices.at(-1)) indices.push(next)
      if (next === frames - 1) break
    }
    return indices
  }
  const distance = (cursor: Cursor, index: number) => {
    const from = Math.max(cursor.next, cursor.promised)
    const first = cursor.indices[from]
    if (first === undefined || index < first || secondsOf(index) - secondsOf(first) >= windowSeconds) return Infinity
    const place = cursor.indices.indexOf(index, from)
    return place < 0 || place - from > 32 ? Infinity : place - from
  }
  const choose = (index: number, time: number) => {
    let chosen: Cursor | undefined
    let best = Infinity
    for (const cursor of cursors) {
      const gap = distance(cursor, index)
      if (gap < best) {
        chosen = cursor
        best = gap
      }
    }
    if (chosen === undefined) {
      const idle = cursors.filter((cursor) => cursor.users === 0)
      chosen = (idle.length > 0 ? idle : cursors).reduce((oldest, cursor) =>
        cursor.used < oldest.used ? cursor : oldest,
      )
      if (chosen.users === 0) {
        chosen.indices = window(time, index)
        chosen.next = 0
        chosen.promised = 0
      }
    } else chosen.promised = chosen.indices.indexOf(index, chosen.next)
    chosen.used = ++tick
    chosen.users++
    return chosen
  }
  const advance = Effect.fnUntraced(function* (cursor: Cursor, index: number, time: number) {
    const kept = saved(index)
    if (kept !== undefined) return kept
    let decoder = cursor.decoder
    if (cursor.next === 0 || decoder === undefined || !cursor.indices.includes(index, cursor.next)) {
      const indices = cursor.next === 0 && cursor.indices[0] === index ? cursor.indices : window(time, index)
      yield* stop(cursor)
      cursor.indices = indices
      cursor.next = 0
      cursor.recent.clear()
      const owner = yield* Scope.fork(scope)
      decoder = yield* start(indices, owner).pipe(Effect.onError(() => Scope.close(owner, Exit.void)))
      cursor.decoder = decoder
    }
    for (;;) {
      const n = cursor.indices[cursor.next]
      if (n === undefined) return yield* unreadable("Missing frame in decode window")
      const rgba = yield* decoder.read(n)
      cursor.next++
      cursor.recent.set(n, rgba)
      if (cursor.recent.size > keep) {
        const oldest = cursor.recent.keys().next().value
        if (oldest !== undefined) cursor.recent.delete(oldest)
      }
      if (n === index) return rgba
    }
  })
  const frame = Effect.fnUntraced(function* (time: number) {
    const index = indexAt(time)
    const start = secondsOf(index)
    const kept = saved(index)
    if (kept !== undefined) return { index, start, width, height, rgba: kept }
    const cursor = choose(index, time)
    const rgba = yield* cursor.lock
      .withPermits(1)(advance(cursor, index, time).pipe(Effect.onError(() => stop(cursor))))
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            cursor.users--
            if (cursor.users === 0) cursor.promised = 0
          }),
        ),
      )
    return { index, start, width, height, rgba }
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
  return { id, ...location(handle.file), ...display, seconds, frames, alpha, sound, frame, indexAt, plan }
})
