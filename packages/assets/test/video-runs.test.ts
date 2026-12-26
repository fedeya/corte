import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Fiber, FileSystem, Path, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { inter } from "../../../examples/hello-video/settings.ts"
import { Assets } from "corte-video"
import { services } from "../../../tests/support.ts"

// Runs of a clip read at once, as pieces of a movie encoded side by side or a clip shown twice in a
// frame, each keep a decoder: the decoders started follow the runs, never the frames, and every
// frame is the one a single run from the start would give.

const fps = 25
const width = 256
const height = 144
const stride = width * height * 4

const ffmpeg = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner.exitCode(ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args]))
  if (code !== 0) return yield* Effect.die(`ffmpeg exited with ${code} making a test file`)
})

// Twenty seconds at 25 fps, a keyframe each second.
const clipFile = Effect.fnUntraced(function* (rate = fps) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = yield* fs.makeTempDirectoryScoped()
  const file = path.join(directory, "clip.mp4")
  yield* ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `testsrc2=size=${width}x${height}:rate=${rate}`,
    "-frames:v",
    "500",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-g",
    String(rate),
    "-pix_fmt",
    "yuv420p",
    file,
  ])
  return file
})

interface Decoders {
  /** Where each decoder started, in seconds. */
  readonly seeks: Array<number>
  /** Bytes pulled from each stdout and the size of its last pull. */
  readonly reads: Array<{ bytes: number; last: number }>
  live: number
  most: number
  readonly handles: Array<ChildProcessSpawner.ChildProcessHandle>
}

// A spawner that counts the clip's decoders, how many run at once and what they gave.
const counting = Effect.gen(function* () {
  const actual = yield* ChildProcessSpawner.ChildProcessSpawner
  const decoders: Decoders = { seeks: [], reads: [], live: 0, most: 0, handles: [] }
  const spawner = ChildProcessSpawner.make((command) => {
    if (command._tag !== "StandardCommand" || !command.args.includes("-noaccurate_seek")) return actual.spawn(command)
    decoders.seeks.push(Number(command.args[command.args.indexOf("-ss") + 1]))
    const read = { bytes: 0, last: 0 }
    decoders.reads.push(read)
    decoders.live++
    decoders.most = Math.max(decoders.most, decoders.live)
    return actual.spawn(command).pipe(
      Effect.tap((handle) => Effect.sync(() => decoders.handles.push(handle))),
      Effect.tap(() => Effect.addFinalizer(() => Effect.sync(() => decoders.live--))),
      Effect.map((handle) =>
        ChildProcessSpawner.makeHandle({
          ...handle,
          stdout: handle.stdout.pipe(
            Stream.mapArrayEffect((chunks) =>
              Effect.sync(() => {
                read.last = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
                read.bytes += read.last
                return chunks
              }),
            ),
          ),
        }),
      ),
    )
  })
  return { decoders, spawner }
})

const load = (file: string, spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]) =>
  Assets.load({ fonts: [Assets.font("Inter", inter)], videos: [Assets.video("Clip", file)] }, { fps, width }).pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.map((loaded) => {
      const [clip] = [...loaded.videos.values()]
      if (clip?.kind !== "raster") throw new Error("the clip wasn't loaded as a video of pixels")
      return clip
    }),
  )

const at = (frame: number) => Duration.seconds(frame / fps)

// The frames each run gives, read in turns: the first frame of every run, then the second, ...
const interleaved = (starts: ReadonlyArray<number>, length: number) =>
  Array.from(
    { length: length * starts.length },
    (_, i) => (starts[i % starts.length] ?? 0) + Math.floor(i / starts.length),
  )

// What one run from the start gives for these frames.
const fromTheStart = Effect.fnUntraced(function* (file: string, frames: ReadonlyArray<number>) {
  const clip = yield* load(file, yield* ChildProcessSpawner.ChildProcessSpawner)
  const last = Math.max(...frames)
  const all = yield* Effect.forEach(
    Array.from({ length: last + 1 }, (_, i) => i),
    (i) => clip.frameAt(at(i)),
  )
  return frames.map((frame) => all[frame]?.rgba)
})

describe("Runs of a clip read at once", () => {
  it.effect(
    "start a decoder each, in turns or at once, and give the frames one run would",
    () =>
      Effect.gen(function* () {
        const file = yield* clipFile()
        const frames = interleaved([0, 100, 200, 300], 100)
        const expected = yield* fromTheStart(file, frames)
        for (const concurrency of [1, 12]) {
          const { decoders, spawner } = yield* counting
          const clip = yield* load(file, spawner)
          const read = yield* Effect.forEach(frames, (frame) => clip.frameAt(at(frame)), { concurrency })
          expect(read.map(({ index }) => index)).toEqual(frames)
          expect(read.every(({ rgba }, i) => Buffer.compare(rgba, expected[i] ?? new Uint8Array()) === 0)).toBe(true)
          expect([...decoders.seeks].sort((a, b) => a - b)).toEqual([0, 4, 8, 12])
          // A pipe can deliver several frames at once. Each run must stop on
          // the very pull that completes its last requested frame.
          for (const { bytes, last } of decoders.reads) {
            expect(bytes - last).toBeLessThan(100 * stride)
            expect(bytes).toBeGreaterThanOrEqual(100 * stride)
          }
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.effect(
    "keep a bounded number of decoders when there are more runs than decoders, and close them",
    () =>
      Effect.gen(function* () {
        const file = yield* clipFile()
        // Twelve runs, two seconds apart, read a few frames at a time.
        const starts = Array.from({ length: 12 }, (_, i) => i * 2 * fps)
        const frames = interleaved(starts, 6)
        const expected = yield* fromTheStart(file, frames)
        const { decoders, spawner } = yield* counting
        const read = yield* Effect.scoped(
          Effect.gen(function* () {
            const clip = yield* load(file, spawner)
            return yield* Effect.forEach(frames, (frame) => clip.frameAt(at(frame)), { concurrency: 4 })
          }),
        )
        expect(read.every(({ rgba }, i) => Buffer.compare(rgba, expected[i] ?? new Uint8Array()) === 0)).toBe(true)
        expect(decoders.most).toBeLessThanOrEqual(8)
        // Every decoder ends with the clip's scope.
        expect(decoders.live).toBe(0)
        for (const handle of decoders.handles) expect(yield* handle.isRunning).toBe(false)
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.effect(
    "give the right frame after a request is interrupted while decoding",
    () =>
      Effect.gen(function* () {
        const file = yield* clipFile()
        const [expected] = yield* fromTheStart(file, [430])
        const { decoders, spawner } = yield* counting
        const clip = yield* load(file, spawner)
        // Interrupt a request partway through a running decoder window.
        yield* clip.frameAt(at(425))
        const fiber = yield* Effect.forkChild(clip.frameAt(at(449)))
        while ((decoders.reads[0]?.bytes ?? 0) < stride * 5) yield* Effect.yieldNow
        yield* Fiber.interrupt(fiber)
        expect(decoders.live).toBe(0)
        const frame = yield* clip.frameAt(at(430))
        expect(frame.index).toBe(430)
        expect(Buffer.compare(frame.rgba, expected ?? new Uint8Array())).toBe(0)
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )
})

it.effect("filters a silent manual run before RGBA and starts a jump on the requested source picture", () =>
  Effect.gen(function* () {
    const file = yield* clipFile(100)
    const { spawner, decoders } = yield* counting
    const clip = yield* load(file, spawner)
    const times = Array.from({ length: 60 }, (_, i) => Duration.seconds(2.517 + i / fps))
    const read = yield* Effect.forEach(times, (time) => clip.frameAt(time))
    expect(read.map(({ index }) => index)).toEqual(times.map((_, i) => 251 + i * 4))
    expect(decoders.seeks).toEqual([2.51])
    const [run] = decoders.reads
    if (!run) return expect.fail("no decoder")
    expect(run.bytes - run.last).toBeLessThan(60 * stride)
    expect(run.bytes).toBeGreaterThanOrEqual(60 * stride)
    // An unplanned request and a seek back must never get a nearby frame's pixels.
    expect((yield* clip.frameAt("2520 millis")).index).toBe(252)
    expect((yield* clip.frameAt("2510 millis")).rgba).toEqual(read[0]?.rgba)
  }).pipe(Effect.scoped, Effect.provide(services)),
)
