import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Layer, Option, Path, Ref, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { assets } from "../examples/hello-video/settings.ts"
import { keyframes } from "corte/Animation"
import { FrameIndex, make, prepare } from "corte/Composition"
import { Movie, Resvg, Scene } from "corte"
import { Rasterizer } from "corte/Rasterizer"

const format = { width: 16, height: 16, fps: 10 }

class Glitch extends Schema.TaggedError<Glitch>()("Glitch", { frame: Schema.Int }) {}

// Scenes back to back, each frame a white pixel as far across as its number, but the one that fails.
const film = (scenes: ReadonlyArray<readonly [string, number]>, failAt?: number) => {
  let startFrame = 0
  const spans = scenes.map(([name, durationInFrames]) => {
    const span = { name, startFrame: FrameIndex.make(startFrame), durationInFrames }
    startFrame += durationInFrames
    return span
  })
  return make({
    video: { ...format, durationInFrames: startFrame },
    assets,
    scenes: spans,
    prepare: () =>
      Effect.succeed((frame: FrameIndex) =>
        frame === failAt
          ? Effect.fail(new Glitch({ frame }))
          : Effect.succeed(
              Scene.frame(
                format,
                Scene.group([Scene.rect({ x: frame, y: 0, width: 1, height: 1, radius: 0, fill: "#FFFFFF" })]),
              ),
            ),
      ),
  })
}

it.live("keeps a frame's own error, with its tag, through the MP4 export", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const output = path.join(directory, "broken.mp4")
    const prepared = yield* prepare(
      film(
        [
          ["a", 2],
          ["b", 3],
        ],
        3,
      ),
      undefined,
    )
    const error = yield* Effect.flip(
      Movie.render({ prepared, output, onProgress: () => Effect.void }).pipe(
        Effect.provide([Resvg.layer, Movie.Encoder.layer]),
      ),
    )
    if (error._tag !== "Glitch") return yield* Effect.die(error)
    // The frame's own error, typed: no cast needed to read its frame.
    const glitch: Glitch = error
    expect(glitch.frame).toBe(3)
    expect(yield* fs.readDirectory(directory)).toEqual([])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.live("rasterizes frames concurrently and hands them to the encoder in order", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare(film([["only", 8]]), undefined)
    const inFlight = yield* Ref.make(0)
    const peak = yield* Ref.make(0)
    // Later frames finish first, so only the stream's ordering can put them back.
    const rasterizer = Rasterizer.of({
      backend: "resvg",
      prepare: () =>
        Effect.succeed({
          png: () => Effect.succeed(new Uint8Array()),
          rgba: (scene) =>
            Effect.gen(function* () {
              const frame = Number(/"x":(\d+)/.exec(JSON.stringify(scene.root))?.[1])
              const running = yield* Ref.updateAndGet(inFlight, (count) => count + 1)
              yield* Ref.update(peak, (most) => Math.max(most, running))
              yield* Effect.sleep(`${(8 - frame) * 4} millis`)
              yield* Ref.update(inFlight, (count) => count - 1)
              return new Uint8Array([frame])
            }),
        }),
    })
    const received: Array<number> = []
    const encoder = Movie.Encoder.of({
      mix: () => Effect.succeedNone,
      write: ({ frames }) =>
        Stream.runForEach(frames, (bytes) =>
          Effect.sync(() => {
            received.push(bytes[0] ?? -1)
          }),
        ).pipe(Effect.as(undefined)),
    })
    yield* Movie.render({ prepared, output: "unused.mp4", concurrency: 4, onProgress: () => Effect.void }).pipe(
      Effect.provide([Layer.succeed(Rasterizer, rasterizer), Layer.succeed(Movie.Encoder, encoder)]),
    )
    expect(received).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(yield* Ref.get(peak)).toBeGreaterThan(1)
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("counts mixing the sound in the render's wall time, as writing the movie", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare(film([["only", 2]]), undefined)
    const rasterizer = Rasterizer.of({
      backend: "resvg",
      prepare: () =>
        Effect.succeed({ png: () => Effect.succeed(new Uint8Array()), rgba: () => Effect.succeed(new Uint8Array()) }),
    })
    // Mixing takes a second of the test's clock, and writing none.
    const encoder = Movie.Encoder.of({
      mix: () => Effect.as(Effect.sleep("1 second"), Option.some("soundtrack.wav")),
      write: ({ frames }) => Stream.runDrain(frames).pipe(Effect.as(undefined)),
    })
    const rendering = yield* Movie.render({ prepared, output: "unused.mp4", onProgress: () => Effect.void }).pipe(
      Effect.provide([Layer.succeed(Rasterizer, rasterizer), Layer.succeed(Movie.Encoder, encoder)]),
      Effect.forkChild,
    )
    yield* TestClock.adjust("1 second")
    expect((yield* Fiber.join(rendering)).wallMs).toBe(1000)
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("rejects keyframes out of order in the error channel", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(
      keyframes([
        { frame: 4, value: 0 },
        { frame: 2, value: 1 },
      ]),
    )
    expect(error.message).toContain("Keyframe 2 must come after frame 4")
  }),
)
