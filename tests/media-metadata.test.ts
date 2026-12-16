import { expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Assets, Scene } from "corte-video"
import { inter } from "../examples/hello-video/settings.ts"
import * as Media from "../packages/cli/src/reading/media.ts"
import { services } from "./support.ts"

const ffmpeg = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner.exitCode(ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", ...args]))
  if (code !== 0) return yield* Effect.die(new Error(`FFmpeg exited with code ${code} making a test clip`))
})

it.effect(
  "reports the geometry FFmpeg decodes and the same display size in a film and the CLI",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const dir = yield* fs.makeTempDirectoryScoped()
      const flat = path.join(dir, "wide.mp4")
      // 160 x 90 samples displayed at 200 x 90, with a one-second mono soundtrack.
      yield* ffmpeg([
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=160x90:rate=24:duration=1",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=1",
        "-vf",
        "setsar=5/4",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        flat,
      ])
      // Some ffprobe versions print 89 for both 89 and 89.7, but FFmpeg only transposes the latter.
      for (const angle of [0, 89, 89.7, 90, 90.9, -90, 180]) {
        const file = path.join(dir, `turn-${angle}.mp4`)
        yield* ffmpeg(["-display_rotation", String(angle), "-i", flat, "-c", "copy", file])
        const frame = yield* spawner.string(
          ChildProcess.make("ffmpeg", [
            "-v",
            "error",
            "-nostdin",
            "-i",
            file,
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-f",
            "framehash",
            "-",
          ]),
        )
        const media = yield* Media.probe(file)
        expect(frame).toContain(`#dimensions 0: ${media.width}x${media.height}`)
        const shown = media.width === 160 ? { width: 200, height: 90 } : { width: 90, height: 200 }
        expect(media).toMatchObject({ shown, seconds: 1, exactRate: 24, hasSound: true })
        const clip = Assets.video("Test", file)
        const loaded = yield* Assets.load(
          { fonts: [Assets.font("Inter", inter)], videos: [clip] },
          { fps: 24, width: 320 },
        )
        const info = yield* Assets.info(clip).pipe(Effect.provideService(Assets.Assets, loaded))
        expect(info).toMatchObject({ ...shown, sound: true })
        expect(Duration.toSeconds(info.length)).toBe(media.seconds)
        const video = loaded.videos.get(Scene.AssetId.make("Test"))
        if (video?.kind !== "raster") return yield* Effect.die("The clip was not loaded as a video of pixels")
        expect(yield* video.frameAt("0 seconds")).toMatchObject(shown)
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  60_000,
)
