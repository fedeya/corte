import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { stereoPcm16 } from "./fixtures/wav.ts"
import { Movie } from "corte"

const video = { width: 64, height: 32, fps: 2, durationInFrames: 3 }
const rgba = new Uint8Array(video.width * video.height * 4).fill(255)

const probe = Schema.fromJsonString(
  Schema.Struct({
    streams: Schema.NonEmptyArray(
      Schema.Struct({
        codec_name: Schema.String,
        width: Schema.Int,
        height: Schema.Int,
        pix_fmt: Schema.String,
        r_frame_rate: Schema.String,
        nb_read_frames: Schema.String,
      }),
    ),
  }),
)

it.live("writes a complete H.264 MP4 from a stream of RGBA frames", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const output = path.join(directory, "video.mp4")
    yield* Movie.write({ video, output, frames: Stream.make(rgba, rgba, rgba) })

    const processes = yield* ChildProcessSpawner.ChildProcessSpawner
    const metadata = yield* processes.string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-count_frames",
        "-show_entries",
        "stream=codec_name,width,height,pix_fmt,r_frame_rate,nb_read_frames",
        "-of",
        "json",
        output,
      ]),
    )
    const { streams } = yield* Schema.decodeEffect(probe)(metadata)
    expect(streams).toEqual([
      { codec_name: "h264", width: 64, height: 32, pix_fmt: "yuv420p", r_frame_rate: "2/1", nb_read_frames: "3" },
    ])
    expect(yield* fs.readDirectory(directory)).toEqual(["video.mp4"])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.live("preserves the previous output and removes staging on frame failure", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const output = path.join(directory, "video.mp4")
    yield* fs.writeFileString(output, "previous output")
    const frames = Stream.concat(Stream.make(rgba), Stream.fail(new Error("frame evaluation failed")))

    const error = yield* Effect.flip(Movie.write({ video, output, frames }))
    expect(error.message).toContain("frame evaluation failed")
    expect(yield* fs.readFileString(output)).toBe("previous output")
    expect(yield* fs.readDirectory(directory)).toEqual(["video.mp4"])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.live("cancels FFmpeg and discards the movie it staged on interruption", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const soundtrack = path.join(yield* fs.makeTempDirectoryScoped(), "soundtrack.wav")
    yield* fs.writeFile(soundtrack, stereoPcm16(48_000, 48_000).bytes)
    const output = path.join(directory, "video.mp4")
    yield* fs.writeFileString(output, "previous output")
    const started = yield* Deferred.make<void>()
    const stalled = Stream.fromEffect(Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)))
    const frames = Stream.concat(Stream.make(rgba), stalled)
    const encoding = yield* Effect.forkScoped(Movie.write({ video, output, frames, soundtrack }))
    yield* Deferred.await(started)

    yield* Fiber.interrupt(encoding)
    expect(yield* fs.readDirectory(directory)).toEqual(["video.mp4"])
    expect(yield* fs.readFileString(output)).toBe("previous output")
  }).pipe(Effect.provide(BunServices.layer)),
)
