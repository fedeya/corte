import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as BunServices from "@effect/platform-bun/BunServices"
import * as Clock from "effect/Clock"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import type * as Layer from "effect/Layer"
import type * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Rasterizer from "../rasterizer.ts"
import * as Measure from "../measure.ts"
import * as Process from "./process.ts"
import * as Range from "./range.ts"
import * as Source from "../source.ts"
import * as Replay from "../../speech/replay.ts"
import * as Heard from "../../audio/heard.ts"
import * as Audio from "./audio.ts"
import * as Pool from "../../pixels/workers/pool.ts"

// A private executable. Its only input is a validated render job, never CLI flags.
export const run = (
  layer: (gpu: boolean) => Layer.Layer<Rasterizer.Rasterizer | Rasterizer.Device, Rasterizer.RasterError, Path.Path>,
) => {
  const main = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const { source, range, gpu, device, fingerprint, takes, readings } = yield* Schema.decodeEffect(Process.Job)(
      yield* fs.readFileString(process.argv[2] ?? ""),
    )
    const draw = Effect.gen(function* () {
      const prepared = yield* Source.prepare(source).pipe(
        Effect.provideService(Heard.Shared, readings ? yield* Audio.readings(range.directory) : undefined),
        Effect.provideService(Replay.Session, {
          _tag: "Replay",
          roles: new Map(source.roles?.map((role) => [role.key, role])),
          takes: yield* Audio.read(range.directory, takes),
        }),
      )
      if ((yield* Source.fingerprint(prepared)) !== fingerprint) {
        return yield* new Process.RenderError({
          reason: {
            _tag: "WorkerFailed",
            startFrame: range.startFrame,
            durationInFrames: range.durationInFrames,
            detail: "prepared a different edit. Freeze the film input or render with processes: 1.",
          },
        })
      }
      if ((yield* Rasterizer.Device).cacheKey !== device) {
        return yield* new Process.RenderError({
          reason: {
            _tag: "WorkerFailed",
            startFrame: range.startFrame,
            durationInFrames: range.durationInFrames,
            detail: "selected a different rendering device",
          },
        })
      }
      const measured = yield* Measure.make
      let lastAt = yield* Clock.currentTimeMillis
      let lastCpu = process.cpuUsage()
      yield* Range.record(prepared, range).pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            if (event._tag === "Finished") return yield* Console.error(Process.line(event))
            const now = yield* Clock.currentTimeMillis
            const cpu = process.cpuUsage()
            const worker = {
              waitMs: now - lastAt,
              cpuMs: (cpu.user + cpu.system - lastCpu.user - lastCpu.system) / 1000,
              rssMiB: process.memoryUsage().rss / 1024 / 1024,
              parts: measured.take(event.frame),
            }
            lastCpu = cpu
            lastAt = now
            yield* Console.error(Process.line({ ...event, worker }))
          }),
        ),
        Effect.withTracer(measured.tracer),
      )
    })
    yield* draw.pipe(Effect.provide([layer(gpu), Pool.layer(source.file, range.concurrency)]))
  })
  BunRuntime.runMain(
    main.pipe(
      Effect.scoped,
      Effect.tapError((cause) => Console.error(cause instanceof Error ? cause.message : String(cause))),
      Effect.provide([BunServices.layer, BunCrypto.layerDigest, FetchHttpClient.layer]),
    ),
  )
}
