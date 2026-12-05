import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { inter } from "../examples/hello-video/settings.ts"
import { Assets, Composition, Film, Movie, Scene, Sound, Video, VideoUI } from "corte"
import { resvg, services } from "./support.ts"

const ffmpeg = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner.exitCode(ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args]))
  if (code !== 0) return yield* Effect.die(`ffmpeg exited with ${code} making a test clip`)
})

/** A clip that is red for its first second and blue for its second, at 30 fps. */
const clip = Effect.fnUntraced(function* (directory: string) {
  const path = yield* Path.Path
  const file = path.join(directory, "clip.mp4")
  yield* ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "color=c=red:s=64x36:r=30:d=1",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=64x36:r=30:d=1",
    "-filter_complex",
    "[0:v][1:v]concat=n=2:v=1[v]",
    "-map",
    "[v]",
    "-pix_fmt",
    "yuv420p",
    file,
  ])
  return file
})

it.effect("draws a video clip's frame at any time, holding its last one past the end", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()
    const file = yield* clip(directory)
    const { look, loaded } = yield* resvg({
      fonts: [Assets.font("Inter", inter)],
      videos: [Assets.video("clip", file)],
    })
    const shown = loaded.videos.get(Scene.AssetId.make("clip"))
    expect(shown?.frames).toBe(60)
    const at = (time: number) =>
      look(
        Scene.Frame({
          width: 64,
          height: 36,
          root: Scene.Group({
            children: [Scene.Video({ asset: Scene.AssetId.make("clip"), x: 0, y: 0, width: 64, height: 36, time })],
          }),
        }),
      )
    const red = (yield* at(0.5)).at(32, 18)
    const blue = (yield* at(1.5)).at(32, 18)
    const held = (yield* at(9)).at(32, 18)
    expect(red[0]).toBeGreaterThan(200)
    expect(red[2]).toBeLessThan(60)
    expect(blue[2]).toBeGreaterThan(200)
    expect(blue[0]).toBeLessThan(60)
    expect(held).toEqual(blue)

    const missing = yield* Effect.flip(
      look(
        Scene.Frame({
          width: 64,
          height: 36,
          root: Scene.Group({
            children: [Scene.Video({ asset: Scene.AssetId.make("other"), x: 0, y: 0, width: 64, height: 36, time: 0 })],
          }),
        }),
      ),
    )
    expect(missing).toMatchObject({ _tag: "MissingAsset", kind: "video", key: "other" })
  }).pipe(Effect.provide(services)),
)

it.effect("reads JPEG images as well as PNG", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const jpeg = path.join(directory, "green.jpg")
    yield* ffmpeg(["-f", "lavfi", "-i", "color=c=lime:s=16x16:d=0.04", "-frames:v", "1", jpeg])
    const { look, loaded } = yield* resvg({
      fonts: [Assets.font("Inter", inter)],
      images: [Assets.image("green", jpeg)],
    })
    expect(loaded.images.get(Scene.AssetId.make("green"))?.type).toBe("image/jpeg")
    const { svg, at } = yield* look(
      Scene.Frame({
        width: 16,
        height: 16,
        root: Scene.Group({
          children: [Scene.Image({ asset: Scene.AssetId.make("green"), x: 0, y: 0, width: 16, height: 16 })],
        }),
      }),
    )
    expect(svg).toContain("data:image/jpeg;base64,")
    expect(at(8, 8)[1]).toBeGreaterThan(200)
  }).pipe(Effect.provide(services)),
)

const Probe = Schema.fromJsonString(
  Schema.Struct({
    streams: Schema.Array(Schema.Struct({ codec_name: Schema.String, pix_fmt: Schema.optionalKey(Schema.String) })),
  }),
)

it.live("writes MOV and WebM that keep transparency, and GIFs, by extension", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const directory = yield* fs.makeTempDirectoryScoped()
    const video = { width: 32, height: 16, fps: 10, durationInFrames: 4 }
    const translucent = new Uint8Array(video.width * video.height * 4).map((_, index) => (index % 4 === 3 ? 128 : 255))
    const streams = Effect.fnUntraced(function* (file: string) {
      const json = yield* spawner.string(
        ChildProcess.make("ffprobe", [
          "-v",
          "error",
          "-show_entries",
          "stream=codec_name,pix_fmt",
          "-of",
          "json",
          file,
        ]),
      )
      return (yield* Schema.decodeEffect(Probe)(json)).streams
    })
    for (const [name, codec, pixels] of [
      ["a.mov", "prores", "yuva444p12le"],
      ["a.webm", "vp9", "yuv420p"],
      ["a.gif", "gif", "bgra"],
    ] as const) {
      const output = path.join(directory, name)
      yield* Movie.write({ video, output, frames: Stream.make(translucent, translucent, translucent, translucent) })
      const [stream] = yield* streams(output)
      expect(stream?.codec_name).toBe(codec)
      if (name !== "a.webm") expect(stream?.pix_fmt).toBe(pixels)
    }
    // WebM carries its alpha in a side stream that ffprobe reports through the encoder's tag.
    const tags = yield* spawner.string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "stream_tags=alpha_mode",
        "-of",
        "csv=p=0",
        path.join(directory, "a.webm"),
      ]),
    )
    expect(tags.trim()).toBe("1")

    const error = yield* Effect.flip(
      Movie.write({ video, output: path.join(directory, "a.avi"), frames: Stream.empty }),
    )
    expect(error).toMatchObject({ _tag: "EncoderError", reason: { _tag: "UnsupportedFormatError" } })
  }).pipe(Effect.provide(services)),
)

it.live("mixes the soundtrack on its own, as the movie would carry it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const tone = new Float32Array(24_000).fill(0.25)
    const Blank = Video.view({ name: "Blank", view: (h) => h.group() })
    // A second of film, with half a second of tone from 0.2 s.
    const film = Film.composition({
      video: { width: 16, height: 16, fps: 10 },
      assets: { fonts: [Assets.font("Inter", inter)] },
      timeline: () =>
        Film.shot(
          Blank,
          Effect.gen(function* () {
            yield* Effect.sleep("0.2 seconds")
            yield* Sound.play(Sound.fromSamples("tone", { sampleRate: 48_000, channels: [tone, tone] }))
            yield* Effect.sleep("0.8 seconds")
          }),
        ),
    })
    const prepared = yield* Composition.prepare(film, undefined)
    const output = path.join(directory, "mix.wav")
    expect(yield* Movie.soundtrack(prepared, { output })).toBe(true)
    const bytes = yield* fs.readFile(output)
    // One second at 48 kHz, 16-bit stereo, after a 44-byte header.
    expect(bytes.length).toBeGreaterThanOrEqual(44 + 48_000 * 4)
    expect(bytes.length).toBeLessThan(44 + 48_000 * 4 + 1024)

    // A composition drawn frame by frame plays nothing.
    const silent = yield* Composition.prepare(
      Composition.make({
        video: { width: 16, height: 16, fps: 10, durationInFrames: 10 },
        assets: { fonts: [Assets.font("Inter", inter)] },
        prepare: () =>
          Effect.succeed(() =>
            Effect.succeed(Scene.Frame({ width: 16, height: 16, root: Scene.Group({ children: [] }) })),
          ),
      }),
      undefined,
    )
    expect(yield* Movie.soundtrack(silent, { output: path.join(directory, "none.wav") })).toBe(false)
  }).pipe(Effect.provide(services)),
)

it.live("lays a soundtrack under the picture as long as it: cut when longer, padded when shorter", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const directory = yield* fs.makeTempDirectoryScoped()
    const video = { width: 16, height: 16, fps: 10, durationInFrames: 10 }
    const black = new Uint8Array(video.width * video.height * 4)
    for (const seconds of [3, 0.2]) {
      const soundtrack = path.join(directory, `${seconds}.wav`)
      yield* ffmpeg(["-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${seconds}`, soundtrack])
      const output = path.join(directory, `${seconds}.mp4`)
      yield* Movie.write({ video, output, frames: Stream.make(...Array.from({ length: 10 }, () => black)), soundtrack })
      const audio = yield* spawner.string(
        ChildProcess.make("ffprobe", [
          "-v",
          "error",
          "-select_streams",
          "a:0",
          "-show_entries",
          "stream=duration",
          "-of",
          "csv=p=0",
          output,
        ]),
      )
      expect(Number(audio.trim()), `${seconds} s under 1 s of picture`).toBeCloseTo(1, 2)
    }
  }).pipe(Effect.provide(services)),
)

it("takes no sound files and no transitions in a composition drawn frame by frame", () => {
  const frame = () => Effect.succeed(Scene.Frame({ width: 16, height: 16, root: Scene.Group({ children: [] }) }))
  const Brief = Assets.sound("Brief", new URL("./fixtures/brief.flac", import.meta.url))
  Composition.make({
    video: { width: 16, height: 16, fps: 10, durationInFrames: 10 },
    // @ts-expect-error: a composition drawn frame by frame is silent; a film plays sound files.
    assets: { fonts: [Assets.font("Inter", inter)], sounds: [Brief] },
    prepare: () => Effect.succeed(frame),
  })
  Composition.make({
    video: { width: 16, height: 16, fps: 10, durationInFrames: 10 },
    assets: { fonts: [Assets.font("Inter", inter)] },
    scenes: [
      {
        name: "In",
        startFrame: 0,
        durationInFrames: 10,
        // @ts-expect-error: only a film's shots enter with a transition.
        transition: { kind: "fade", startFrame: 0, durationInFrames: 2 },
      },
    ],
    prepare: () => Effect.succeed(frame),
  })
  const Blank = Video.view({ name: "Blank", view: (h) => h.group() })
  VideoUI.composition({
    video: { width: 16, height: 16, fps: 10, durationInFrames: 10 },
    // @ts-expect-error: a composition drawn frame by frame is silent; a film plays sound files.
    assets: { fonts: [Assets.font("Inter", inter)], sounds: [Brief] },
    component: Blank,
  })
})
