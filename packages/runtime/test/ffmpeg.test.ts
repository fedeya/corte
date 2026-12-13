import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, PlatformError } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { services } from "../../../tests/support.ts"
import * as Ffmpeg from "../src/ffmpeg.ts"

it.effect("names the unavailable tool and distinguishes a failed decode", () =>
  Effect.gen(function* () {
    const missing = ChildProcessSpawner.make(() =>
      Effect.fail(PlatformError.systemError({ _tag: "NotFound", module: "ChildProcess", method: "spawn" })),
    )
    const absent = Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, missing)
    const probe = yield* Ffmpeg.read("movie.mp4", "format=duration").pipe(absent, Effect.flip)
    expect(probe).toMatchObject({ tool: "ffprobe", needsInstall: true })
    const decode = yield* Ffmpeg.decodeInto("movie.mp4", [], new Uint8Array()).pipe(absent, Effect.flip)
    expect(decode).toMatchObject({ tool: "ffmpeg", needsInstall: true })
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const file = path.join(yield* fs.makeTempDirectoryScoped(), "broken.mp4")
    yield* fs.writeFileString(file, "broken movie")
    const failed = yield* Effect.flip(Ffmpeg.decodeInto(file, ["-f", "rawvideo"], new Uint8Array()))
    expect(failed).toBeInstanceOf(Ffmpeg.DecodeError)
    if (failed._tag !== "DecodeError") return expect.fail(failed.message)
    expect(failed.exitCode).toBeGreaterThan(0)
    expect(failed.log.length).toBeGreaterThan(0)
  }).pipe(Effect.scoped, Effect.provide(services)),
)
