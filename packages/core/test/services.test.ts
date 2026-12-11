import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Ref, Schema, Stream } from "effect"
import { assets } from "../../../examples/hello-video/settings.ts"
import { FrameIndex, make, prepare } from "corte-video/Composition"
import { Movie, Scene, Skia } from "corte-video"
import { make as rasterizerOf, Rasterizer } from "corte-video/Rasterizer"
import { services } from "../../../tests/support.ts"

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
              Scene.Frame({
                width: format.width,
                height: format.height,
                root: Scene.Group({
                  children: [Scene.Rect({ at: { x: frame, y: 0 }, width: 1, height: 1, radius: 0, fill: "#FFFFFF" })],
                }),
              }),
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
    const error = yield* Effect.flip(Movie.render(prepared, { output }).pipe(Effect.provide(Skia.layer)))
    if (error._tag !== "Glitch") return yield* Effect.die(error)
    // The frame's own error, typed: no cast needed to read its frame.
    const glitch: Glitch = error
    expect(glitch.frame).toBe(3)
    expect(yield* fs.readDirectory(directory)).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.live("rasterizes frames concurrently and gives them in order", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare(film([["only", 8]]), undefined)
    const inFlight = yield* Ref.make(0)
    const peak = yield* Ref.make(0)
    // Later frames finish first, so only the stream's ordering can put them back.
    const rasterizer = yield* rasterizerOf(() =>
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
    )
    const received = yield* Movie.frames(prepared, { concurrency: 4 }).pipe(
      Stream.map(({ rgba }) => rgba[0] ?? -1),
      Stream.runCollect,
      Effect.provideService(Rasterizer, rasterizer),
    )
    expect(received).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(yield* Ref.get(peak)).toBeGreaterThan(1)
  }).pipe(Effect.provide(services)),
)

it.effect("says where each frame is among those drawn, for a scene's frames alone", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare(
      film([
        ["a", 2],
        ["b", 3],
      ]),
      undefined,
    )
    const rasterizer = yield* rasterizerOf(() =>
      Effect.succeed({ png: () => Effect.succeed(new Uint8Array()), rgba: () => Effect.succeed(new Uint8Array()) }),
    )
    // Each frame says where it is among those drawn, for a progress bar.
    const drawn = yield* Movie.frames(prepared, { scene: "b" }).pipe(
      Stream.runCollect,
      Effect.provideService(Rasterizer, rasterizer),
    )
    expect(drawn.map(({ frame, index, count }) => [frame, index, count])).toEqual([
      [2, 0, 3],
      [3, 1, 3],
      [4, 2, 3],
    ])
  }).pipe(Effect.provide(services)),
)

it.live("renders a scene's frames alone, and says each as it's drawn, the movie written last", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const output = path.join(directory, "b.mp4")
    const prepared = yield* prepare(
      film([
        ["a", 2],
        ["b", 3],
      ]),
      undefined,
    )
    const said = yield* Movie.streamRender(prepared, { scene: "b", output }).pipe(
      Stream.runCollect,
      Effect.provide(Skia.layer),
    )
    const drawn = said.filter((progress) => progress._tag === "Drawn")
    expect(drawn.map(({ frame }) => frame).sort((a, b) => a - b)).toEqual([2, 3, 4])
    expect(drawn.map(({ done, count }) => [done, count])).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ])
    // A white pixel on black, 16 by 16: its average colour is nearly black.
    expect(drawn.every(({ color }) => /^#0[0-9a-f]0[0-9a-f]0[0-9a-f]$/.test(color))).toBe(true)
    expect(said.map(({ _tag }) => _tag).filter((tag) => tag !== "Drawn")).toEqual(["Written"])
    expect(said.at(-1)).toMatchObject({ _tag: "Written", output })
    expect(yield* fs.readDirectory(directory)).toEqual(["b.mp4"])
  }).pipe(Effect.provide(services)),
)
