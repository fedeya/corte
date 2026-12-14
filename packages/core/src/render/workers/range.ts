import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Encoding from "../encoding/encode.ts"
import * as Film from "../../film/value.ts"
import * as Movie from "../plan.ts"
import type * as Process from "./process.ts"
import * as Rate from "../../time/rate.ts"
import * as Reuse from "../reuse.ts"
import * as Trace from "../trace.ts"
import { Rasterizer } from "../rasterizer.ts"
// A film's cuts for its pieces: each from a second to four long, cut where a shot starts when
// that leaves it a second. They depend on the film alone, so every machine writes the same movie.
const piecesOf = (count: number, starts: ReadonlySet<number>, fps: number): ReadonlyArray<number> => {
  const least = Math.max(1, Math.round(fps))
  const most = Math.max(2, Math.round(4 * fps))
  const cuts = [0]
  let last = 0
  for (let frame = 1; frame < count; frame++) {
    const length = frame - last
    // The end keeps a piece of its own only when it's a second long.
    if (count - frame < least) break
    if ((starts.has(frame) && length >= least) || length >= most) {
      cuts.push(frame)
      last = frame
    }
  }
  return cuts
}

export const fileOf = (path: Path.Path, range: Process.Range, index: number) =>
  path.join(range.directory, `piece-${index}.${range.format}`)

const ffmpegVersion = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* spawner.string(ChildProcess.make("ffmpeg", ["-version"], { stdin: "ignore", stderr: "ignore" }))
}).pipe(Effect.orElseSucceed(() => "unknown"))

// All work shares this recorder. Only the boundaries and already encoded pieces
// depend on the cache. Each process has its own scope and writes disjoint files.
export const record = <E>(prepared: Film.Prepared<E>, range: Process.Range, whole?: Encoding.RecordOptions["whole"]) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const path = yield* Path.Path
      const rasterizer = yield* Rasterizer
      const { startFrame, durationInFrames: count, concurrency, format, encoder, crf, maxBitrate } = range
      const { width, height, fps } = prepared.video
      const cache =
        range.cache === undefined
          ? undefined
          : yield* Reuse.make(range.cache.device, { concurrency, directory: range.cache.directory })
      const starts = new Set(prepared.shots.map((shot) => shot.startFrame - startFrame))
      const [time, keys] = yield* Effect.timed(
        Effect.gen(function* () {
          // Segment hits bypass preparation. Only a renderer that already declares
          // its tracing capability can reuse them before a canvas exists.
          if (cache === undefined || format === "gif" || !Trace.reports(rasterizer)) return undefined
          const keyOf = yield* cache.keys(prepared.assets)
          const background = Movie.transparent(format) ? undefined : "#000000"
          return yield* Effect.forEach(
            Array.from({ length: count }, (_, i) => i),
            (i) =>
              Effect.flatMap(prepared.sceneAt(Film.FrameIndex.make(startFrame + i)), (scene) =>
                keyOf(scene, background),
              ),
            { concurrency },
          )
        }),
      )
      const cuts =
        keys !== undefined
          ? Reuse.cutsOf(keys, starts, Reuse.lengthsAt(fps))
          : whole !== undefined || encoder !== "libx264"
            ? [0]
            : piecesOf(count, starts, fps)
      const effectiveCrf = crf !== undefined && crf !== Encoding.defaultCrf(format) ? crf : undefined
      const maxBitrateBps = maxBitrate === undefined ? undefined : Encoding.bitrateBps(maxBitrate)
      const encoding =
        keys === undefined
          ? ""
          : JSON.stringify([
              yield* ffmpegVersion,
              format,
              ...(format === "mp4" ? [encoder] : []),
              width,
              height,
              Rate.ratio(fps),
              ...(effectiveCrf === undefined ? [] : ["crf", effectiveCrf]),
              ...(maxBitrateBps === undefined ? [] : ["maxBitrate", maxBitrateBps]),
            ])
      const pieces = yield* Effect.forEach(
        cuts,
        (from, index) =>
          Effect.gen(function* () {
            const to = cuts[index + 1] ?? count
            const piece = {
              startFrame: startFrame + from,
              durationInFrames: to - from,
              file: fileOf(path, range, index),
            }
            if (keys === undefined || cache === undefined) return { piece, saved: undefined, hit: undefined }
            const frames = keys.slice(from, to)
            const key = yield* cache.segments.keyOf(encoding, frames)
            const read = yield* cache.segments.read(key, prepared.assets, piece.file, piece.durationInFrames)
            return { piece, saved: { key, frames, from, to }, hit: read._tag === "Reused" ? read.colors : undefined }
          }),
        { concurrency: 8 },
      )
      const missing = pieces.filter((piece) => piece.hit === undefined)
      const framesReused = pieces.reduce((sum, piece) => sum + (piece.hit?.length ?? 0), 0)
      const colors = keys === undefined ? undefined : new Int32Array(count).fill(-1)
      const reused = Stream.fromArray(pieces).pipe(
        Stream.flatMap(({ piece, hit }) =>
          hit === undefined
            ? Stream.empty
            : Stream.fromArray(
                hit.map((color, index): Process.Event => ({
                  _tag: "Frame",
                  frame: Film.FrameIndex.make(piece.startFrame + index),
                  origin: "segment",
                  color: "#" + Math.max(0, color).toString(16).padStart(6, "0"),
                  sceneMs: 0,
                  rasterMs: 0,
                })),
              ),
        ),
      )
      let cpuMs = 0
      const [first, ...rest] = missing.map(({ piece }) => piece)
      const drawn =
        first === undefined
          ? Stream.empty
          : Stream.unwrap(
              Effect.gen(function* () {
                const hits = new Set<number>()
                const canvas = yield* (cache?.through(rasterizer, (index) => hits.add(index)) ?? rasterizer).prepare(
                  prepared.assets,
                )
                return Encoding.record(prepared, canvas, {
                  format,
                  encoder,
                  crf,
                  maxBitrate,
                  concurrency,
                  encoderCores: range.encoderCores,
                  pieces: [first, ...rest],
                  whole,
                }).pipe(
                  Stream.mapEffect((said) =>
                    Effect.gen(function* () {
                      if (said._tag === "Encoded") {
                        cpuMs += said.timings?.cpuMs ?? 0
                        const part = missing[said.piece]
                        if (cache !== undefined && colors !== undefined && part?.saved !== undefined) {
                          const { key, frames, from, to } = part.saved
                          yield* cache.segments.keep(
                            key,
                            frames,
                            part.piece.file,
                            Array.from(colors.subarray(from, to)),
                          )
                        }
                        return Option.none<Process.Event>()
                      }
                      if (colors !== undefined) {
                        colors[said.frame - startFrame] = Number.parseInt(said.color.slice(1), 16)
                      }
                      return Option.some<Process.Event>({
                        _tag: "Frame",
                        frame: said.frame,
                        color: said.color,
                        sceneMs: said.sceneMs,
                        rasterMs: said.rasterMs,
                        origin: hits.delete(said.frame) ? "frame" : "drawn",
                        ...(Option.isSome(said.thumbnail) ? { thumbnail: said.thumbnail.value } : {}),
                      })
                    }),
                  ),
                  Stream.filter(Option.isSome),
                  Stream.map((value) => value.value),
                )
              }),
            )
      const finished = Effect.gen(function* () {
        if (cache !== undefined) yield* cache.touch
        const done: Process.Event = {
          _tag: "Finished",
          pieces: pieces.length,
          cpuMs,
          ...(cache === undefined
            ? {}
            : { cache: { stats: yield* cache.stats, framesReused, planMs: Duration.toMillis(time) } }),
        }
        return done
      })
      return reused.pipe(Stream.concat(drawn), Stream.concat(Stream.fromEffect(finished)))
    }),
  )

export const onePiece = <E>(prepared: Film.Prepared<E>, range: Process.Range) =>
  range.format === "gif" ||
  (range.cache === undefined &&
    (range.encoder !== "libx264" ||
      piecesOf(
        range.durationInFrames,
        new Set(prepared.shots.map((shot) => shot.startFrame - range.startFrame)),
        prepared.video.fps,
      ).length === 1))
