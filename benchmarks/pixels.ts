import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Clock, Console, Effect, FileSystem, Path, Ref, Schedule, Schema, Stdio, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Composition, Movie, Pixels, Resvg, Skia, Speech } from "corte-video"

// How fast films that draw pixels of their own render, next to one that draws only vectors: a slice
// of Turbina in 3D on the GPU, one through its trip (a shader over a scene drawn to a texture), and
// all of Pelota. Each case runs in a process of its own, so its peak memory is its own.
//
//   bun benchmarks/pixels.ts                    every case, on both backends, as a table
//   bun benchmarks/pixels.ts skia-cpu pampas    one case, as a line of JSON

const Backend = Schema.Literals(["resvg", "skia-cpu"])
const Case = Schema.Literals(["pampas", "trip", "pelota"])
const Args = Schema.Union([Schema.Tuple([]), Schema.Tuple([Backend, Case])])

const Milliseconds = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
const Result = Schema.Struct({
  backend: Backend,
  case: Case,
  frames: Schema.Int,
  wallMs: Milliseconds,
  framesPerSecond: Schema.Finite,
  longestBlockMs: Milliseconds,
  peakRssMiB: Schema.Finite,
})
type Result = typeof Result.Type
const decodeResult = Schema.decodeUnknownEffect(Schema.fromJsonString(Result))

class BenchmarkError extends Schema.TaggedError<BenchmarkError>()("BenchmarkError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

// Frames at 30 fps: Turbina's pampas, from 6 s to 22 s, and its trip from 44 s to 52 s.
const turbina = () => import("../examples/turbina/Turbina.ts").then((film) => film.default)
const pelota = () => import("../examples/pelota/Pelota.ts").then((film) => film.default)
const cases = {
  pampas: { film: turbina, span: { startFrame: 180, durationInFrames: 480 } },
  trip: { film: turbina, span: { startFrame: 1320, durationInFrames: 240 } },
  pelota: { film: pelota, span: undefined },
} as const

// The longest the main thread went without running a timer due every 10 ms: how long it was blocked.
const watchMainThread = Effect.fn("PixelsBenchmark.watch")(function* (longest: Ref.Ref<number>) {
  const last = yield* Ref.make(yield* Clock.currentTimeMillis)
  yield* Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const before = yield* Ref.getAndSet(last, now)
    yield* Ref.update(longest, (most) => Math.max(most, now - before - 10))
  }).pipe(Effect.repeat(Schedule.spaced("10 millis")))
})

const one = Effect.fn("PixelsBenchmark.one")(function* (backend: typeof Backend.Type, name: typeof Case.Type) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { film, span } = cases[name]
  const prepared = yield* Effect.promise(film).pipe(Effect.flatMap((entry) => Composition.prepare(entry, undefined)))
  const output = path.join(yield* fs.makeTempDirectoryScoped(), "film.mp4")
  const longest = yield* Ref.make(0)
  yield* Effect.forkScoped(watchMainThread(longest))
  const rendered = yield* Movie.render(prepared, { output, span, audio: false }).pipe(
    Effect.provide([backend === "skia-cpu" ? Skia.layer : Resvg.layer, Movie.Encoder.layer]),
  )
  const frames = span?.durationInFrames ?? prepared.video.durationInFrames
  const result: Result = {
    backend,
    case: name,
    frames,
    wallMs: Math.round(rendered.wallMs),
    framesPerSecond: Number(((frames * 1000) / rendered.wallMs).toFixed(1)),
    longestBlockMs: yield* Ref.get(longest),
    peakRssMiB: Math.round(yield* Effect.sync(() => process.resourceUsage().maxRSS / 1024)),
  }
  yield* Console.log(JSON.stringify(result))
})

const run = Effect.fn("PixelsBenchmark.run")(function* (backend: typeof Backend.Type, name: typeof Case.Type) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const script = yield* (yield* Path.Path).fromFileUrl(new URL(import.meta.url))
  const child = yield* spawner.spawn(ChildProcess.make("bun", [script, backend, name], { forceKillAfter: "2 seconds" }))
  const [code, stdout, stderr] = yield* Effect.all(
    [
      child.exitCode,
      child.stdout.pipe(Stream.decodeText(), Stream.mkString),
      child.stderr.pipe(Stream.decodeText(), Stream.mkString),
    ],
    { concurrency: 3 },
  )
  if (code !== 0) {
    return yield* new BenchmarkError({ message: `${backend} ${name} exited with code ${code}\n${stderr.trim()}` })
  }
  const line = stdout.trim().split("\n").at(-1) ?? ""
  return yield* decodeResult(line).pipe(
    Effect.mapError((cause) => new BenchmarkError({ message: `${backend} ${name} printed no result`, cause })),
  )
}, Effect.scoped)

const main = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio
  const args = yield* Schema.decodeUnknownEffect(Args)(yield* stdio.args).pipe(
    Effect.mapError(
      (cause) =>
        new BenchmarkError({
          message: "Usage: bun benchmarks/pixels.ts [<resvg|skia-cpu> <pampas|trip|pelota>]",
          cause,
        }),
    ),
  )
  if (args.length === 2) return yield* one(...args)
  yield* Console.log("backend   case    frames  wall      fps    longest block  peak RSS")
  for (const name of Case.literals) {
    for (const backend of Backend.literals) {
      const result = yield* run(backend, name)
      yield* Console.log(
        [
          backend.padEnd(9),
          name.padEnd(7),
          String(result.frames).padStart(6),
          `${(result.wallMs / 1000).toFixed(1)} s`.padStart(8),
          String(result.framesPerSecond).padStart(6),
          `${result.longestBlockMs} ms`.padStart(14),
          `${result.peakRssMiB} MiB`.padStart(9),
        ].join("  "),
      )
    }
  }
}).pipe(
  Effect.scoped,
  Effect.provide([Speech.layer(), Speech.transcriber, Pixels.Gpu.layer]),
  Effect.provide([BunServices.layer, FetchHttpClient.layer]),
)

BunRuntime.runMain(main)
