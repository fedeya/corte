import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { assets } from "../examples/hello-video/settings.ts"
import { stereoPcm16 } from "../examples/launch/wav.ts"
import { keyframes } from "corte/Animation"
import { type FrameIndex, prepare } from "corte/Composition"
import { findScene } from "../packages/core/src/internal/scenes.ts"
import { Audio, Movie, Resvg, Scene, Sequence } from "corte"

/** What a scene the preview never reaches fails with, if it's ever drawn. */
class OutsidePreview extends Schema.TaggedError<OutsidePreview>()("OutsidePreview", { scene: Schema.String }) {}

it.live("previews one named scene from local frame zero and slices its audio from the full mix", () =>
  Effect.gen(function* () {
    const format = { width: 64, height: 32, fps: 10 }
    const wav = stereoPcm16(48_000, 48_000)
    for (let i = 0; i < 48_000; i++) {
      const pulse = Math.sin((2 * Math.PI * 440 * i) / 48_000) * 8192
      wav.write(i, pulse, pulse)
    }
    const moves = yield* keyframes([
      { frame: 0, value: 0 },
      { frame: 2, value: 12 },
    ])
    const visited: Array<number> = []
    const scene = Sequence.make({
      format,
      assets,
      scenes: [
        {
          name: "intro",
          durationInFrames: 6,
          prepare: () => Effect.succeed(() => Effect.fail(new OutsidePreview({ scene: "intro" }))),
        },
        {
          name: "orbit",
          durationInFrames: 3,
          clips: [{ source: { kind: "wav", bytes: wav.bytes }, startFrame: 1 }],
          prepare: () =>
            Effect.succeed((frame: FrameIndex) =>
              Effect.sync(() => {
                visited.push(frame)
                return Scene.frame(
                  format,
                  Scene.group([Scene.rect({ x: moves(frame), y: 0, width: 8, height: 8, radius: 0, fill: "#FFFFFF" })]),
                )
              }),
            ),
        },
      ],
    })
    const prepared = yield* prepare(scene, undefined)
    expect(yield* findScene(prepared.scenes, "orbit")).toEqual({
      name: "orbit",
      startFrame: 6,
      durationInFrames: 3,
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
    const status = yield* spawner.exitCode(
      ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", "-i", output, "-map", "0:a:0", "-f", "s16le", pcm]),
    )
    expect(status).toBe(0)
    const bytes = yield* fs.readFile(pcm)
    const samples = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    expect(bytes.length).toBeGreaterThanOrEqual(0.3 * 48_000 * 4)
    expect(Math.abs(samples.getInt16(1001 * 4, true))).toBeLessThan(10)
    const audible = Array.from({ length: 1000 }, (_, i) => Math.abs(samples.getInt16((8000 + i) * 4, true)))
    expect(Math.max(...audible)).toBeGreaterThan(6000)
  }).pipe(Effect.provide(BunServices.layer)),
)

it.live("renders spans without sound, then joins them in order with the soundtrack under them", () =>
  Effect.gen(function* () {
    const format = { width: 64, height: 32, fps: 10 }
    const tone = Float32Array.from(
      { length: 48_000 },
      (_, index) => 0.25 * Math.sin((2 * Math.PI * 440 * index) / 48_000),
    )
    const visited: Array<number> = []
    const movie = Sequence.make({
      format,
      assets,
      scenes: [
        {
          name: "steps",
          durationInFrames: 10,
          clips: [{ source: { kind: "wav", bytes: Audio.wav({ channels: [tone, tone] }) } }],
          // Each frame a little brighter, so the joined movie shows whether its parts kept their order.
          render: (frame) =>
            Effect.sync(() => {
              visited.push(frame)
              const level = (frame * 25).toString(16).padStart(2, "0")
              return Scene.frame(
                format,
                Scene.group([Scene.rect({ x: 0, y: 0, width: 64, height: 32, fill: `#${level}${level}${level}` })]),
              )
            }),
        },
      ],
    })
    const prepared = yield* prepare(movie, undefined)
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const spans = [
      { startFrame: 0, durationInFrames: 3 },
      { startFrame: 3, durationInFrames: 4 },
      { startFrame: 7, durationInFrames: 3 },
    ]
    const parts = yield* Effect.forEach(spans, (span, index) => {
      const output = path.join(directory, `part-${index}.mp4`)
      return Movie.render({ prepared, output, span, audio: false, onProgress: () => Effect.void }).pipe(
        Effect.as(output),
      )
    }).pipe(Effect.provide([Resvg.layer, Movie.Encoder.layer]))
    expect([...visited].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    const sound = path.join(directory, "sound.wav")
    expect(yield* Movie.soundtrack({ prepared, output: sound })).toBe(true)
    const [first = "", ...rest] = parts
    const output = path.join(directory, "joined.mp4")
    yield* Movie.join({ parts: [first, ...rest], output, soundtrack: sound })

    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const streams = yield* spawner.string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-count_frames",
        "-show_entries",
        "stream=codec_type,nb_read_frames,duration",
        "-of",
        "csv=p=0",
        output,
      ]),
    )
    const [picture = "", audio = ""] = streams.trim().split("\n")
    expect(picture).toMatch(/^video,1(\.0+)?,10$/)
    const [kind, seconds] = audio.split(",")
    expect(kind).toBe("audio")
    expect(Number(seconds)).toBeCloseTo(1, 1)
    // The picture brightens frame by frame across the joins.
    const raw = path.join(directory, "gray.raw")
    expect(
      yield* spawner.exitCode(
        ChildProcess.make("ffmpeg", [
          "-v",
          "error",
          "-nostdin",
          "-i",
          output,
          "-vf",
          "scale=1:1,format=gray",
          "-f",
          "rawvideo",
          raw,
        ]),
      ),
    ).toBe(0)
    const levels = [...(yield* fs.readFile(raw))]
    expect(levels).toHaveLength(10)
    expect(levels.every((level, index) => index === 0 || level > (levels[index - 1] ?? 0))).toBe(true)

    // Past the end is out of range, and a GIF can't be joined.
    const outside = yield* Effect.flip(
      Movie.render({
        prepared,
        output: path.join(directory, "x.mp4"),
        span: { startFrame: 8, durationInFrames: 5 },
        onProgress: () => Effect.void,
      }).pipe(Effect.provide([Resvg.layer, Movie.Encoder.layer])),
    )
    expect(outside.message).toContain("Frame 12 is outside [0, 10)")
    const gif = yield* Effect.flip(Movie.join({ parts: [first], output: path.join(directory, "x.gif") }))
    expect(gif.message).toContain("x.gif")
  }).pipe(Effect.provide(BunServices.layer)),
)
