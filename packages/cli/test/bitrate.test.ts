import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as Bitrate from "../src/reading/bitrate.ts"

describe("what each shot weighs in the file", () => {
  it("adds up each shot's frames, and gives its bitrate at the film's rate", () => {
    // Three frames of 1000 bytes, then two of 4000, at 25 fps.
    const weights = Bitrate.perShot(
      [1000, 1000, 1000, 4000, 4000],
      [
        { from: 0, to: 3 },
        { from: 3, to: 5 },
      ],
      5,
      25,
    )
    expect(weights).toEqual([
      { bytes: 3000, kbps: 200 },
      { bytes: 8000, kbps: 800 },
    ])
  })

  it("counts a transition's frames in both shots, as the render's costs do", () => {
    const weights = Bitrate.perShot(
      [10, 20, 30, 40],
      [
        { from: 0, to: 3 },
        { from: 2, to: 4 },
      ],
      4,
      1,
    )
    expect(weights?.map((each) => each.bytes)).toEqual([60, 70])
  })

  it("says nothing when the file doesn't have the frames rendered", () => {
    expect(Bitrate.perShot([10, 20], [{ from: 0, to: 3 }], 3, 30)).toBeUndefined()
  })

  it.effect("reads each frame's size back from a movie, in the order they show", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const file = yield* fs.makeTempFileScoped({ suffix: ".mp4" })
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      // Twelve frames of H.264 with B-frames, which come out of the encoder out of showing order.
      yield* spawner.exitCode(
        ChildProcess.make("ffmpeg", [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=64x36:rate=12:duration=1",
          // Put audio first so the reader has to find the video stream.
          "-f",
          "lavfi",
          "-i",
          "sine=duration=1",
          "-map",
          "1:a",
          "-map",
          "0:v",
          "-c:a",
          "aac",
          "-c:v",
          "libx264",
          "-bf",
          "2",
          file,
        ]),
      )
      const bytes = yield* Bitrate.frameBytes(file)
      expect(bytes).toHaveLength(12)
      expect(yield* Bitrate.writtenFrameBytes(file, 12)).toEqual(bytes)
      // A count mismatch leaves the ordinary probe to inspect the file.
      expect(yield* Bitrate.writtenFrameBytes(file, 11)).toEqual(bytes)
      const { size } = yield* fs.stat(file)
      // The file also holds the audio and the container.
      const total = (bytes ?? []).reduce((sum, each) => sum + each, 0)
      expect(total).toBeGreaterThan(0)
      expect(total).toBeLessThanOrEqual(Number(size))
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("weighs nothing of a WebM with alpha, whose alpha ffprobe can't weigh", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const file = yield* fs.makeTempFileScoped({ suffix: ".webm" })
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      // As corte writes a WebM: VP9 with its alpha beside each frame.
      yield* spawner.exitCode(
        ChildProcess.make("ffmpeg", [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=64x36:rate=12:duration=1,format=yuva420p",
          "-c:v",
          "libvpx-vp9",
          "-pix_fmt",
          "yuva420p",
          file,
        ]),
      )
      expect(yield* Bitrate.writtenFrameBytes(file, 12)).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("reads nothing from a file that isn't a movie", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const file = yield* fs.makeTempFileScoped({ suffix: ".mp4" })
      yield* fs.writeFileString(file, "not a movie")
      expect(yield* Bitrate.writtenFrameBytes(file, 12)).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )
})
