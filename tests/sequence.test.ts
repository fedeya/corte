import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { assets } from "../examples/hello-video/settings.ts"
import { stereoPcm16 } from "../examples/launch/wav.ts"
import { keyframes } from "corte/Animation"
import { findScene, FrameIndex, prepare } from "corte/Composition"
import { Movie, Resvg, Scene, Sequence } from "corte"

it.live("previews one named scene from local frame zero and slices its audio from the full mix", () =>
  Effect.gen(function* () {
    const format = { width: 64, height: 32, fps: 10 }
    const wav = stereoPcm16(48_000, 48_000)
    for (let i = 0; i < 48_000; i++) {
      const pulse = Math.sin(2 * Math.PI * 440 * i / 48_000) * 8192
      wav.write(i, pulse, pulse)
    }
    const moves = yield* keyframes([{ frame: 0, value: 0 }, { frame: 2, value: 12 }])
    const visited: Array<number> = []
    const scene = Sequence.make({
      format,
      assets,
      scenes: [
        {
          name: "intro",
          durationInFrames: 6,
          prepare: () => Effect.succeed(() => Effect.fail(new Error("Intro is not part of the preview"))),
        },
        {
          name: "orbit",
          durationInFrames: 3,
          clips: [{ source: { kind: "wav", bytes: wav.bytes }, startFrame: 1 }],
          prepare: () => Effect.succeed((frame: FrameIndex) => Effect.sync(() => {
            visited.push(frame)
            return Scene.frame(format, Scene.group([
              Scene.rect({ x: moves(frame), y: 0, width: 8, height: 8, radius: 0, fill: "#FFFFFF" }),
            ]))
          })),
        },
      ],
    })
    const prepared = yield* prepare(scene, undefined)
    expect(yield* findScene(prepared.scenes, "orbit")).toEqual({
      name: "orbit", startFrame: 6, durationInFrames: 3,
      audioCues: [{ localFrame: 1, source: "generated WAV" }],
    })
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const output = path.join(directory, "preview.mp4")
    yield* Movie.render({ prepared, output, scene: "orbit", onProgress: () => Effect.void }).pipe(
      Effect.provide([Resvg.layer, Movie.Encoder.layer]),
    )
    expect(visited).toEqual([0, 1, 2])

    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const pcm = path.join(directory, "audio.pcm")
    const status = yield* spawner.exitCode(ChildProcess.make("ffmpeg", [
      "-v", "error", "-nostdin", "-i", output, "-map", "0:a:0", "-f", "s16le", pcm,
    ]))
    expect(status).toBe(0)
    const bytes = yield* fs.readFile(pcm)
    const samples = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    expect(bytes.length).toBeGreaterThanOrEqual(0.3 * 48_000 * 4)
    expect(Math.abs(samples.getInt16(1001 * 4, true))).toBeLessThan(10)
    const audible = Array.from({ length: 1000 }, (_, i) => Math.abs(samples.getInt16((8000 + i) * 4, true)))
    expect(Math.max(...audible)).toBeGreaterThan(6000)
  }).pipe(Effect.provide(BunServices.layer)))
