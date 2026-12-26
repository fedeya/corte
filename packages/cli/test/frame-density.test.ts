import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { spaceReady } from "../../../tests/space-support.ts"
import { services } from "../../../tests/support.ts"

it.live.skipIf(!spaceReady)("prints the grid frame and its transform in both frame answers", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
    const cli = yield* path.fromFileUrl(new URL("../src/cli.ts", import.meta.url))
    const film = yield* path.fromFileUrl(new URL("./fixtures/volume-density.ts", import.meta.url))
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const frame = (...flags: Array<string>) =>
      spawner.string(
        ChildProcess.make(process.execPath, [
          cli,
          "frame",
          film,
          "--at",
          "0",
          "--output",
          path.join(folder, "ink.png"),
          ...flags,
        ]),
      )
    const text = yield* frame()
    expect(text).toContain(
      "density Space.field.toGrid.value 3×3×3 in part [-1, -1, -1] to [1, 1, 1] · to object [1 0 0 0.5]",
    )
    expect(text).toContain("in object [-1, -1, -1] to [1, 1, 1] · to object [1 0 0 0]")
    expect(text).toContain("free volume absorbs to #4080FF after 1")
    expect(text).toContain("scatters #00FF00 every 2 forward 0.3")
    expect(text).toContain("free volume clear density")
    expect(text).toContain("free volume clear scattering off density")
    const answer: unknown = JSON.parse(yield* frame("--json"))
    expect(answer).toMatchObject({
      optics: [
        { volume: { density: { boundary: "mesh", frame: "part", toObject: [1, 0, 0, 0.5, 0, 1, 0, 0, 0, 0, 1, 0] } } },
        { volume: { density: { boundary: "mesh", frame: "object", toObject: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] } } },
        { volume: { density: { boundary: "grid", frame: "object" } } },
        { volume: { density: { boundary: "grid", frame: "object" } } },
        { volume: { scattering: false, density: { boundary: "grid", frame: "object" } } },
      ],
    })
  }).pipe(Effect.scoped, Effect.provide(services)),
)
