import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { inter } from "../../../examples/hello-video/settings.ts"
import { Assets } from "corte-video"
import { services } from "../../../tests/support.ts"

// A clip's frames are decoded a window at a time around the one drawn, never the whole file, with
// the pictures the whole file's decoding would give, in any order; a clip with alpha keeps it.

const fps = 30
const format = { fps, width: 320 }

const ffmpeg = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner.exitCode(ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args]))
  if (code !== 0) return yield* Effect.die(`ffmpeg exited with ${code} making a test file`)
})

// A picture's pixels, as FFmpeg decodes them, in `pixelFormat`.
const pixelsOf = Effect.fnUntraced(function* (args: ReadonlyArray<string>, pixelFormat: "gray" | "rgba") {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const handle = yield* spawner.spawn(
    ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", ...args, "-f", "rawvideo", "-pix_fmt", pixelFormat, "-"]),
  )
  const chunks = yield* Stream.runCollect(handle.stdout)
  return Uint8Array.from(chunks.flatMap((chunk) => [...chunk]))
})

// The frame `index` at 30 fps, as decoding the whole file gives it: what a window must match.
const wholeFile = (file: string, index: number) =>
  pixelsOf(["-i", file, "-vf", String.raw`fps=${fps},select=eq(n\,${index})`, "-frames:v", "1"], "rgba")

const clipOf = (loaded: Assets.Loaded, file: string) =>
  [...loaded.videos.values()].find(
    (video): video is Assets.RasterVideo => video.kind === "raster" && video.from === file,
  )

const meanDifference = (a: Uint8Array, b: Uint8Array) => {
  let total = 0
  for (let i = 0; i < a.length; i++) total += Math.abs((a[i] ?? 0) - (b[i] ?? 0))
  return a.length === b.length ? total / a.length : Number.POSITIVE_INFINITY
}

describe("A clip's frames", () => {
  it.effect(
    "decodes a frame near the end of ten minutes without the rest, in any order, as the whole file would",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const directory = yield* fs.makeTempDirectoryScoped()
        // Ten minutes, each frame a shade one up from the last.
        const long = path.join(directory, "long.mp4")
        yield* ffmpeg([
          "-f",
          "lavfi",
          "-i",
          String.raw`color=black:s=16x16:r=30,geq=lum='mod(N\,250)':cb=128:cr=128`,
          "-t",
          "600",
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-g",
          "60",
          long,
        ])
        // Shown for 0.1 s each, then 0.05 s each: a variable frame rate.
        const varying = path.join(directory, "varying.mp4")
        yield* ffmpeg([
          "-f",
          "lavfi",
          "-i",
          "color=black:s=16x16:r=30,geq=lum='N*10':cb=128:cr=128",
          "-frames:v",
          "20",
          "-vf",
          String.raw`setpts='if(lt(N\,10)\,N*0.1\,1+(N-10)*0.05)/TB'`,
          "-fps_mode",
          "vfr",
          "-c:v",
          "libx264",
          varying,
        ])
        // Pictures at 0, 1.9, 2.1 and 3 s: the one from 1.9 s still shows as the second window starts, at 2 s.
        const straddling = path.join(directory, "straddling.mp4")
        yield* ffmpeg([
          "-f",
          "lavfi",
          "-i",
          "color=black:s=16x16:r=30,geq=lum='N*60+10':cb=128:cr=128",
          "-frames:v",
          "4",
          "-vf",
          String.raw`setpts='if(eq(N\,0)\,0\,if(eq(N\,1)\,1.9\,if(eq(N\,2)\,2.1\,3)))/TB'`,
          "-fps_mode",
          "vfr",
          "-c:v",
          "libx264",
          straddling,
        ])
        const Long = Assets.video("Long", long)
        const Varying = Assets.video("Varying", varying)
        const Straddling = Assets.video("Straddling", straddling)
        const loaded = yield* Assets.load(
          { fonts: [Assets.font("Inter", inter)], videos: [Long, Varying, Straddling] },
          format,
        )
        const clip = clipOf(loaded, long)
        const vfr = clipOf(loaded, varying)
        const straddle = clipOf(loaded, straddling)
        if (clip === undefined || vfr === undefined || straddle === undefined) {
          return expect.fail("the clips weren't loaded")
        }
        expect([clip.frames, clip.alpha]).toEqual([18_000, false])

        // Near the end, then the start, then the middle, then near the end again.
        const asked = [599.5, 0, 300.01, 599.5]
        const frames = yield* Effect.forEach(asked, (time) => clip.frameAt(Duration.seconds(time)))
        expect(frames.map(({ index }) => index)).toEqual([17_985, 0, 9000, 17_985])
        expect(frames[3]?.rgba).toEqual(frames[0]?.rgba)
        for (const frame of frames.slice(0, 3)) {
          expect(frame.rgba.length).toBe(frame.width * frame.height * 4)
          expect(meanDifference(frame.rgba, yield* wholeFile(long, frame.index))).toBeLessThan(2)
        }
        // Decodes directly to RGBA without a directory of encoded frames.
        expect(
          (yield* fs.readDirectory(path.dirname(directory))).filter((name) => name.startsWith("corte-video-Long-")),
        ).toHaveLength(0)
        // A variable frame rate: each frame is the one showing then.
        for (const time of [0.55, 1.275, 1.9]) {
          const frame = yield* vfr.frameAt(Duration.seconds(time))
          expect(meanDifference(frame.rgba, yield* wholeFile(varying, frame.index))).toBeLessThan(2)
        }
        // At a window's start, the picture still showing from before it; then the next, at 2.1 s.
        for (const time of [2, 2.1]) {
          const frame = yield* straddle.frameAt(Duration.seconds(time))
          expect(meanDifference(frame.rgba, yield* wholeFile(straddling, frame.index))).toBeLessThan(2)
        }
        const [atStart, atNext] = yield* Effect.forEach([2, 2.1], (time) => straddle.frameAt(Duration.seconds(time)))
        expect(meanDifference(atStart?.rgba ?? new Uint8Array(), atNext?.rgba ?? new Uint8Array())).toBeGreaterThan(40)
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.effect("keeps a clip's alpha in decoded RGBA frames", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const file = path.join(directory, "half.mov")
      yield* ffmpeg(["-f", "lavfi", "-i", "color=c=red@0.5:s=32x32:r=10,format=rgba", "-t", "1", "-c:v", "png", file])
      const Half = Assets.video("Half", file)
      const loaded = yield* Assets.load({ fonts: [Assets.font("Inter", inter)], videos: [Half] }, format)
      const clip = clipOf(loaded, file)
      if (clip === undefined) return expect.fail("the clip wasn't loaded")
      const frame = yield* clip.frameAt("500 millis")
      expect(clip.alpha).toBe(true)
      expect([frame.rgba[0], frame.rgba[3]]).toEqual([255, 127])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("keeps the alpha of a WebM in VP8 and in VP9", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      for (const encoder of ["libvpx", "libvpx-vp9"]) {
        const file = path.join(directory, `${encoder}.webm`)
        yield* ffmpeg([
          "-f",
          "lavfi",
          "-i",
          "color=c=red@0.5:s=32x32:r=10,format=yuva420p",
          "-t",
          "1",
          "-c:v",
          encoder,
          "-pix_fmt",
          "yuva420p",
          "-auto-alt-ref",
          "0",
          file,
        ])
        const loaded = yield* Assets.load(
          { fonts: [Assets.font("Inter", inter)], videos: [Assets.video("Half", file)] },
          format,
        )
        const clip = clipOf(loaded, file)
        if (clip === undefined) return expect.fail("the clip wasn't loaded")
        const frame = yield* clip.frameAt("500 millis")
        expect(clip.alpha).toBe(true)
        expect(Math.abs((frame.rgba[3] ?? 0) - 128)).toBeLessThan(4)
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})

it.effect("probes once and shares the first frame and soundtrack between concurrent requests", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const file = path.join(directory, "both.mkv")
    yield* ffmpeg([
      "-f",
      "lavfi",
      "-i",
      "color=green:s=32x24:r=30:d=1",
      "-f",
      "lavfi",
      "-i",
      "sine=sample_rate=44100:duration=1",
      "-c:v",
      "ffv1",
      "-c:a",
      "pcm_s16le",
      file,
    ])
    const calls: Array<string> = []
    const actual = yield* ChildProcessSpawner.ChildProcessSpawner
    const counted = ChildProcessSpawner.make((command) => {
      if (command._tag === "StandardCommand") calls.push(command.command)
      return actual.spawn(command)
    })
    const loaded = yield* Assets.load(
      { fonts: [Assets.font("Inter", inter)], videos: [Assets.video("Clip", file)] },
      { ...format, fps: 30_000 / 1001 },
    ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, counted))
    const video = clipOf(loaded, file)
    if (video?.sound === undefined) return expect.fail("no soundtrack")
    expect(calls).toEqual(["ffprobe"])
    const [first, again] = yield* Effect.all([video.frameAt("0 seconds"), video.frameAt("0 seconds")], {
      concurrency: 2,
    })
    expect(first.rgba).toBe(again.rgba)
    expect(calls).toEqual(["ffprobe", "ffmpeg"])
    const [sound, repeat] = yield* Effect.all([video.sound, video.sound], { concurrency: 2 })
    expect(sound).toBe(repeat)
    expect(sound.sampleRate).toBe(44_100)
    expect(sound.channels[0].length).toBe(44_100)
    expect(calls).toEqual(["ffprobe", "ffmpeg", "ffmpeg"])
  }).pipe(Effect.scoped, Effect.provide(services)),
)
