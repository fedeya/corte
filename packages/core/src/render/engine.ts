import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Stream from "effect/Stream"
import * as Cache from "@corte/runtime/Cache"
import * as Encoding from "./encoding/encode.ts"
import * as Film from "../film/value.ts"
import * as Movie from "./plan.ts"
import * as Parts from "./encoding/parts.ts"
import * as Audio from "./workers/audio.ts"
import * as Process from "./workers/process.ts"
import * as Range from "./workers/range.ts"
import * as Source from "./source.ts"
import * as Reuse from "./reuse.ts"
import type { Progress, RenderOptions } from "./movie.ts"
import { Device } from "./rasterizer.ts"

// Resolve the selection once. Workers only see absolute frames and silent
// pieces. The owner of the stream alone mixes, publishes and prunes.
export const render = <E>(prepared: Film.Prepared<E>, options: RenderOptions) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const { output, title, audio = true, incremental = false, loudness } = options
      const {
        format,
        encoder = "libx264",
        crf,
        maxBitrate,
      } = yield* Encoding.decodeOutput(output, {
        encoder: options.encoder,
        crf: options.crf,
        maxBitrate: options.maxBitrate,
      })
      const segment = yield* Movie.select(prepared, options)
      const { width, height } = prepared.video
      if ((format === "mp4" || format === "webm") && (width % 2 !== 0 || height % 2 !== 0)) {
        return yield* Encoding.encoderError(new Encoding.OddDimensionsError({ format, width, height }))
      }
      const start = segment?.startFrame ?? 0
      const count = segment?.durationInFrames ?? prepared.video.durationInFrames
      const { shares, concurrency, encoderCores } = yield* Movie.plan(count, prepared.video, options)
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const device = Option.getOrUndefined(yield* Effect.serviceOption(Device))
      if (incremental && device === undefined) {
        return yield* new Process.RenderError({ reason: { _tag: "CacheUnsupported" } })
      }
      const cache =
        incremental && device !== undefined ? { device: device.cacheKey, directory: yield* Cache.directory } : undefined
      const started = yield* Clock.currentTimeMillis
      const target = path.resolve(output)
      yield* fs.makeDirectory(path.dirname(target), { recursive: true })
      const staging = yield* fs.makeTempDirectoryScoped({ directory: path.dirname(target), prefix: ".video-" })
      const ranges = yield* Effect.forEach(shares, ({ lane, from, to }) =>
        Effect.gen(function* () {
          const directory = path.join(staging, String(lane))
          yield* fs.makeDirectory(directory)
          const range: Process.Range = {
            startFrame: Film.FrameIndex.make(start + from),
            durationInFrames: to - from,
            directory,
            format,
            encoder,
            ...(crf === undefined ? {} : { crf }),
            ...(maxBitrate === undefined ? {} : { maxBitrate }),
            concurrency,
            encoderCores,
            ...(cache === undefined ? {} : { cache }),
          }
          return range
        }),
      )
      const first = ranges[0]
      if (first === undefined) return yield* Effect.die("a film has at least one frame")
      // Every movie feeds its mix to the same encoder while its silent picture is recorded.
      // Only a single piece without a track can be published directly.
      const track =
        audio && format !== "gif"
          ? yield* Parts.start(prepared, { segment, loudness, output, directory: staging })
          : undefined
      const whole = track === undefined && ranges.length === 1 && Range.onePiece(prepared, first)
      const source = Source.sourceOf(prepared)
      const url = yield* Source.WorkerUrl
      const fingerprint = ranges.length > 1 && source !== undefined ? yield* Source.fingerprint(prepared) : undefined
      const workers = fingerprint !== undefined && source !== undefined && url !== undefined && device !== undefined
      // A selected nest reopens the entire file before selecting its cut. Only
      // the root owns the complete set of readings for that preparation.
      const readings = workers && source.nest === undefined && (yield* Audio.share(staging, prepared))
      const takes = workers && source.roles !== undefined ? yield* Audio.write(staging, prepared.layout.takes) : []
      const lanes = ranges.map((range, lane) => {
        const events = workers
          ? Process.spawn(url, {
              range,
              source,
              takes,
              readings,
              fingerprint,
              gpu: device.info._tag === "Gpu",
              device: device.cacheKey,
            })
          : Range.record(prepared, range, whole ? { title } : undefined)
        const stream: Stream.Stream<Process.Event, Stream.Error<typeof events>, Stream.Services<typeof events>> = events
        return stream.pipe(Stream.map((event) => ({ lane, range, event })))
      })
      const sums = { done: 0, sceneMs: 0, rasterMs: 0, cpuMs: 0, stats: Reuse.empty, framesReused: 0, planMs: 0 }
      const files: Array<ReadonlyArray<string>> = []
      const recording = yield* Clock.currentTimeMillis
      const drawn = (
        lanes.length === 1 && lanes[0] !== undefined ? lanes[0] : Stream.mergeAll(lanes, { concurrency: lanes.length })
      ).pipe(
        Stream.map(({ event, lane, range }) => {
          if (event._tag === "Finished") {
            files[lane] = Array.from({ length: event.pieces }, (_, index) => Range.fileOf(path, range, index))
            sums.cpuMs += event.cpuMs
            if (event.cache !== undefined) {
              sums.stats = Reuse.add(sums.stats, event.cache.stats)
              sums.framesReused += event.cache.framesReused
              sums.planMs += event.cache.planMs
            }
            return Option.none<Progress>()
          }
          sums.done++
          sums.sceneMs += event.sceneMs
          sums.rasterMs += event.rasterMs
          return Option.some<Progress>({
            ...event,
            _tag: "Drawn",
            lane,
            index: event.frame - start,
            done: sums.done,
            count,
            thumbnail: Option.fromUndefinedOr(event.thumbnail),
          })
        }),
        Stream.filter(Option.isSome),
        Stream.map((v) => v.value),
      )
      const written = Effect.gen(function* () {
        const encoded = yield* Clock.currentTimeMillis
        const [head, ...tail] = files.flat()
        if (head === undefined || sums.done !== count) {
          return yield* Encoding.encoderError(
            new Encoding.WrongFrameCountError({ expected: count, received: sums.done }),
          )
        }
        const delivered = whole
          ? yield* Effect.as(fs.rename(head, target), undefined)
          : yield* Parts.join([head, ...tail], { output, soundtrack: track, title })
        const bytes = yield* fs.stat(target).pipe(
          Effect.map((info) => Number(info.size)),
          Effect.orElseSucceed(() => undefined),
        )
        const bitrateKbps =
          bytes !== undefined && count > 0 && prepared.video.fps > 0
            ? Math.round((bytes * 8 * prepared.video.fps) / count / 1000)
            : undefined
        const result: Progress = {
          _tag: "Written",
          ...(delivered === undefined ? {} : { audio: delivered }),
          output,
          ...(bytes === undefined ? {} : { bytes }),
          ...(bitrateKbps === undefined ? {} : { bitrateKbps }),
          concurrency,
          processes: ranges.length,
          sceneProcesses: workers ? ranges.length : 1,
          wallMs: (yield* Clock.currentTimeMillis) - started,
          sceneMs: sums.sceneMs,
          rasterMs: sums.rasterMs,
          encoder: { cpuMs: sums.cpuMs, wallMs: encoded - recording },
          ...(incremental
            ? {
                incremental: {
                  stats: sums.stats,
                  kept: yield* Reuse.prune({ directory: cache?.directory }),
                  ...(format === "gif"
                    ? {}
                    : {
                        segmented: {
                          segments: tail.length + 1,
                          reused: sums.stats.segments.reused,
                          framesReused: sums.framesReused,
                          planMs: sums.planMs,
                        },
                      }),
                },
              }
            : {}),
        }
        return result
      })
      return Stream.make<Array<Progress>>(...(track !== undefined ? [{ _tag: "SoundMixed" } as const] : [])).pipe(
        Stream.concat(drawn),
        Stream.concat(Stream.fromEffect(written)),
      )
    }),
  )
