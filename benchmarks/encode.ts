import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Deferred, Duration, Effect, Fiber, FileSystem, Path, Schema, Stdio, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import showcase from "../examples/showcase/Showcase.ts"
import { Composition, Movie, Skia } from "corte-video"
import { RasterError, RasterFailedError, Rasterizer } from "corte-video/Rasterizer"

// `verify`, or where to write the movie.
const Args = Schema.Tuple([Schema.NonEmptyString])
class ProbeError extends Schema.TaggedError<ProbeError>()("ProbeError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

// An interrupted export and a failed one both release Skia's surfaces and leave the previous output.
const verify = Effect.fn("SkiaProbe.verify")(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = yield* fs.makeTempDirectoryScoped()
  const output = path.join(directory, "previous.mp4")
  const previous = "previous output"
  yield* fs.writeFileString(output, previous)
  const prepared = yield* Composition.prepare(showcase, undefined)
  const firstFrame = yield* prepared.sceneAt(Composition.FrameIndex.make(0))
  const skia = yield* Rasterizer.pipe(Effect.provide(Skia.layer))

  for (const test of ["cancel", "failure"]) {
    const canvas = yield* Effect.scoped(
      Effect.gen(function* () {
        const canvas = yield* skia.prepare(prepared.assets)
        if (test === "cancel") {
          const secondFrame = yield* Deferred.make<void>()
          const encode = yield* Effect.forkScoped(
            Movie.streamRender(prepared, { output }).pipe(
              Stream.runForEach((said) =>
                said._tag === "Drawn" && said.done === 2
                  ? Deferred.succeed(secondFrame, undefined).pipe(Effect.andThen(Effect.never))
                  : Effect.void,
              ),
              Effect.provideService(Rasterizer, Rasterizer.of({ prepare: () => Effect.succeed(canvas) })),
            ),
          )
          yield* Effect.raceFirst(
            Deferred.await(secondFrame),
            Fiber.join(encode).pipe(Effect.andThen(new ProbeError({ message: "Export finished before cancellation" }))),
          )
          yield* Fiber.interrupt(encode)
        } else {
          let supplied = 0
          // Records the first frame it's handed, and fails the next.
          const failing = Rasterizer.of({
            prepare: () =>
              Effect.succeed({
                ...canvas,
                record: (options, frame) =>
                  canvas.record(options, (index, record) =>
                    frame(index, (source) =>
                      supplied++ === 0
                        ? record(source)
                        : Effect.fail(
                            new RasterError({
                              reason: new RasterFailedError({ operation: "draw", cause: "injected failure" }),
                            }),
                          ),
                    ),
                  ),
              }),
          })
          const error = yield* Effect.flip(
            Movie.render(prepared, { output, concurrency: 1 }).pipe(Effect.provideService(Rasterizer, failing)),
          )
          if (!error.message.includes("injected failure")) {
            return yield* new ProbeError({ message: `Unexpected failure: ${error.message}` })
          }
        }
        return canvas
      }),
    )

    const error = yield* Effect.flip(canvas.rgba(firstFrame))
    const files = yield* fs.readDirectory(directory)
    const contents = yield* fs.readFileString(output)
    if (!error.message.includes("Skia renderer is closed") || files.length !== 1 || contents !== previous) {
      return yield* new ProbeError({ message: `${test} did not release Skia or preserve the previous output` })
    }
    yield* Console.log(`${test}: Skia released, staging removed, previous output preserved`)
  }
})

const main = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio
  const [mode] = yield* Schema.decodeUnknownEffect(Args)(yield* stdio.args).pipe(
    Effect.mapError(
      (cause) => new ProbeError({ message: "Usage: bun benchmarks/encode.ts <output.mp4> | verify", cause }),
    ),
  )
  if (mode === "verify") return yield* verify()
  const output = mode

  const [preparation, prepared] = yield* Effect.timed(Composition.prepare(showcase, undefined))
  const result = yield* Movie.render(prepared, { output }).pipe(Effect.provide(Skia.layer))
  const prepareMs = Duration.toMillis(preparation)
  const peakRssMiB = yield* Effect.sync(() => process.resourceUsage().maxRSS / 1024)
  yield* Console.log(JSON.stringify({ ...result, prepareMs, totalMs: prepareMs + result.wallMs, peakRssMiB }))
}).pipe(Effect.scoped, Effect.provide([BunServices.layer, FetchHttpClient.layer]))

BunRuntime.runMain(main)
