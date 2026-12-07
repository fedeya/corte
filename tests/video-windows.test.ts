import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { inter } from "../examples/hello-video/settings.ts"
import { Assets } from "corte-video"
import { services } from "./support.ts"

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
  pixelsOf(["-i", file, "-vf", String.raw`fps=${fps},select=eq(n\,${index})`, "-frames:v", "1"], "gray")

const clipOf = (loaded: Assets.Loaded, file: string) => [...loaded.videos.values()].find(({ from }) => from === file)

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

        const shown = Effect.fnUntraced(function* (picture: Assets.VideoFrame) {
          const file = path.join(directory, `frame-${picture.index}.jpg`)
          yield* fs.writeFile(file, picture.bytes)
          return yield* pixelsOf(["-i", file], "gray")
        })
        // Near the end, then the start, then the middle, then near the end again.
        const asked = [599.5, 0, 300.01, 599.5]
        const frames = yield* Effect.forEach(asked, (time) => clip.frameAt(time))
        expect(frames.map(({ index, type }) => [index, type])).toEqual([
          [17_985, "image/jpeg"],
          [0, "image/jpeg"],
          [9000, "image/jpeg"],
          [17_985, "image/jpeg"],
        ])
        expect(frames[3]?.bytes).toEqual(frames[0]?.bytes)
        for (const picture of frames.slice(0, 3)) {
          const ours = yield* shown(picture)
          expect(meanDifference(ours, yield* wholeFile(long, picture.index))).toBeLessThan(2)
        }
        // What's on disk is a few windows, not ten minutes of frames.
        const temporary = path.dirname(directory)
        const kept = yield* Effect.forEach(
          (yield* fs.readDirectory(temporary)).filter((name) => name.startsWith("corte-video-Long-")),
          (name) => fs.readDirectory(path.join(temporary, name)),
        )
        expect(kept.flat().length).toBeGreaterThan(0)
        expect(kept.flat().length).toBeLessThanOrEqual(3 * 60)
        // A variable frame rate: each frame is the one showing then.
        for (const time of [0.55, 1.275, 1.9]) {
          const picture = yield* vfr.frameAt(time)
          const ours = yield* shown(picture)
          expect(meanDifference(ours, yield* wholeFile(varying, picture.index))).toBeLessThan(2)
        }
        // At a window's start, the picture still showing from before it; then the next, at 2.1 s.
        for (const time of [2, 2.1]) {
          const picture = yield* straddle.frameAt(time)
          const ours = yield* shown(picture)
          expect(meanDifference(ours, yield* wholeFile(straddling, picture.index))).toBeLessThan(2)
        }
        const [atStart, atNext] = yield* Effect.forEach([2, 2.1], (time) =>
          straddle.frameAt(time).pipe(Effect.flatMap(shown)),
        )
        expect(meanDifference(atStart ?? new Uint8Array(), atNext ?? new Uint8Array())).toBeGreaterThan(40)
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.effect("keeps a clip's alpha in PNG frames", () =>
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
      const picture = yield* clip.frameAt(0.5)
      expect([clip.alpha, picture.type]).toEqual([true, "image/png"])
      const png = path.join(directory, "frame.png")
      yield* fs.writeFile(png, picture.bytes)
      const rgba = yield* pixelsOf(["-i", png], "rgba")
      expect([rgba[0], rgba[3]]).toEqual([255, 127])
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
        const picture = yield* clip.frameAt(0.5)
        expect([clip.alpha, picture.type]).toEqual([true, "image/png"])
        const png = path.join(directory, `${encoder}.png`)
        yield* fs.writeFile(png, picture.bytes)
        const rgba = yield* pixelsOf(["-i", png], "rgba")
        expect(Math.abs((rgba[3] ?? 0) - 128)).toBeLessThan(4)
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
