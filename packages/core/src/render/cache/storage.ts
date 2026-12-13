import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as FiberSet from "effect/FiberSet"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Ref from "effect/Ref"
import * as Semaphore from "effect/Semaphore"
import * as Cache from "@corte/runtime/Cache"
import { defaultLimit, defaultSegmentLimit, format, segmentFormat, type Kept, type Options } from "./model.ts"

/** Where frames and segments are kept. */
const directoriesOf = (options: Options) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const root = options.directory ?? (yield* Cache.directory)
    return {
      frames: path.join(root, "frames", `v${format}`),
      segments: path.join(root, "segments", `v${segmentFormat}`),
    }
  })

/** Drops the least recently used entries in `directory` until they're under `limit` bytes. */
const pruned = Effect.fnUntraced(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  directory: string,
  limit: number,
) {
  const shards = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []))
  const entries: Array<{ readonly file: string; readonly bytes: number; readonly time: number }> = []
  for (const shard of shards) {
    if (shard.startsWith(".")) continue
    const names = yield* fs.readDirectory(path.join(directory, shard)).pipe(Effect.orElseSucceed(() => []))
    for (const name of names) {
      const file = path.join(directory, shard, name)
      const info = yield* fs.stat(file).pipe(Effect.option)
      if (Option.isNone(info) || info.value.type !== "File") continue
      entries.push({
        file,
        bytes: Number(info.value.size),
        time: Option.match(info.value.mtime, { onNone: () => 0, onSome: (date) => date.getTime() }),
      })
    }
  }
  let bytes = entries.reduce((sum, entry) => sum + entry.bytes, 0)
  let evicted = 0
  for (const entry of [...entries].sort((a, b) => a.time - b.time)) {
    if (bytes <= limit) break
    yield* fs.remove(entry.file).pipe(Effect.ignore)
    bytes -= entry.bytes
    evicted++
  }
  const kept: Kept = { directory, entries: entries.length - evicted, bytes, limit, evicted }
  return kept
})

/** Drops the least recently used entries until frames and segments are each under their limit. */
export const prune = Effect.fnUntraced(function* (options: Options = {}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directories = yield* directoriesOf(options)
  return {
    frames: yield* pruned(fs, path, directories.frames, options.limit ?? defaultLimit),
    segments: yield* pruned(fs, path, directories.segments, options.segmentLimit ?? defaultSegmentLimit),
  }
})

export const make = Effect.fnUntraced(function* (options: Options, workers: number) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directories = yield* directoriesOf(options)
  const directory = directories.frames
  const scratchRoot = path.join(directory, ".scratch")
  yield* fs.makeDirectory(scratchRoot, { recursive: true })
  const scratch = yield* fs.makeTempDirectoryScoped({ directory: scratchRoot })
  // Frames being written, which what reports on the cache waits for.
  const storing = yield* FiberSet.make<void, never>()
  // Entries waiting to be written, each a copy of its frame or its movie: one more waits for a
  // place, so a slow disk holds back the render rather than its frames piling up in memory.
  const writing = yield* Semaphore.make(workers)
  /** Writes in the background, once there's room for one more. */
  const inBackground = (write: Effect.Effect<void>) =>
    Effect.andThen(writing.take(1), FiberSet.run(storing, Effect.ensuring(write, writing.release(1))))
  const written = yield* Ref.make(0)
  const fileOf = (key: string) => path.join(directory, key.slice(0, 2), key)
  const segmentFileOf = (key: string) => path.join(directories.segments, key.slice(0, 2), key)
  /** Writes `entry` to `file` whole: a reader sees the entry or nothing. */
  const place = (file: string, entry: Uint8Array) =>
    Effect.gen(function* () {
      const temporary = path.join(scratch, String(yield* Ref.getAndUpdate(written, (n) => n + 1)))
      yield* fs.makeDirectory(path.dirname(file), { recursive: true })
      yield* fs.writeFile(temporary, entry)
      yield* fs.rename(temporary, file)
    })

  // Entries read in this render, touched when it's pruned: the last to be dropped.
  const read: Set<string> = new Set()
  const touched = Effect.gen(function* () {
    const now = new Date(yield* Clock.currentTimeMillis)
    yield* Effect.forEach(read, (file) => fs.utimes(file, now, now).pipe(Effect.ignore), {
      concurrency: 16,
      discard: true,
    })
  })

  const flush = FiberSet.awaitEmpty(storing)
  const touch = Effect.andThen(flush, touched)
  return {
    fs,
    fileOf,
    segmentFileOf,
    place,
    read,
    inBackground,
    flush,
    touch,
    prune: Effect.andThen(
      touch,
      Effect.all({
        frames: pruned(fs, path, directories.frames, options.limit ?? defaultLimit),
        segments: pruned(fs, path, directories.segments, options.segmentLimit ?? defaultSegmentLimit),
      }),
    ),
  }
})

export type Storage = Effect.Success<ReturnType<typeof make>>
