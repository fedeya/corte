import { expect, it } from "@effect/vitest"
import { Clock, Deferred, Effect, Exit, FileSystem, Option, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { type Assets, Film, Moment, Scene, Skia } from "corte-video"
import { type Canvas, type Encoded, make, Rasterizer, type Recorded } from "corte-video/Rasterizer"
import * as Encoding from "../../core/src/render/encoding/encode.ts"
import * as Reuse from "../../core/src/render/reuse.ts"
import { toYuv420 } from "../../core/src/render/encoding/yuv.ts"
import { services, skia, withCache } from "../../../tests/support.ts"

// Recording: frames drawn and written to the processes that encode them, without their pixels
// passing through the program. What reaches each process is what `Canvas.rgba` draws, byte for
// byte, in order; here the processes are `cat`, which keeps what it's given.

/** A canvas that records through what `canvas` draws to pixels, as a rasterizer of one's own does. */
const throughPixels = (canvas: Canvas, loaded: Assets.Loaded) =>
  Effect.flatMap(
    make(() => Effect.succeed({ rgba: canvas.rgba, png: canvas.png })),
    (rasterizer) => rasterizer.prepare(loaded),
  )

const size = { width: 96, height: 54 }
const count = 23

/** A frame unlike any other: a gradient, a tilted square that travels, its number in text. */
const sceneOf = (frame: number) =>
  Scene.Frame({
    ...size,
    root: Scene.Group({
      children: [
        Scene.Rect({
          // Leave the right edge clear so both readback paths have to apply the background.
          width: size.width - 4,
          height: size.height,
          fill: Scene.Paint.Linear({
            from: { x: 0, y: 0 },
            to: { x: "100%", y: "100%" },
            stops: [
              { offset: 0, color: "#1D2B53" },
              { offset: 1, color: "#FF77A8" },
            ],
          }),
        }),
        Scene.Rect({
          at: { x: 4 + frame * 2.7, y: 10 + frame / 3 },
          width: 20,
          height: 20,
          radius: 3,
          opacity: 0.8,
          fill: "#FFEC27",
        }),
        Scene.Text({ at: { x: 6, y: 40 }, fontSize: 11.5 + frame / 7, fill: "#FFFFFF", text: `frame ${frame}` }),
      ],
    }),
  })

/** `cat` into `file`, as a part's process. */
const keeps = (file: string): readonly [string, ...Array<string>] => ["sh", "-c", `cat > "${file}"`]

/** Three parts of the film, uneven, each kept in a file of `directory`. */
const partsIn = (directory: string, path: Path.Path): readonly [Piece, Piece, Piece] => {
  const piece = (startFrame: number, durationInFrames: number): Piece => ({
    startFrame: Film.FrameIndex.make(startFrame),
    durationInFrames,
    file: path.join(directory, `part-${startFrame}.raw`),
  })
  return [piece(0, 9), piece(9, 1), piece(10, 13)]
}

interface Piece {
  readonly startFrame: Film.FrameIndex
  readonly durationInFrames: number
  readonly file: string
}

/** Records the film with `canvas` into `cat`, and gives what it said and what each part kept. */
const recorded = Effect.fnUntraced(function* (
  canvas: Canvas,
  pixels: "rgba" | "yuv420p",
  options: { readonly keep?: boolean; readonly background?: string } = {},
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = yield* fs.makeTempDirectoryScoped()
  const [first, ...rest] = partsIn(directory, path)
  const part = ({ file, ...span }: Piece) => ({ ...span, command: keeps(file) })
  const shared = { ...size, parts: [part(first), ...rest.map(part)] as const, encoding: 2, concurrency: 6 }
  const said = yield* canvas
    .record(
      pixels === "yuv420p"
        ? { ...shared, pixels, background: options.background ?? "#000000" }
        : { ...shared, pixels, ...(options.background === undefined ? {} : { background: options.background }) },
      (frame, record) => record({ _tag: "Scene", scene: sceneOf(frame), keep: options.keep === true }),
    )
    .pipe(Stream.runCollect)
  const kept = yield* Effect.forEach([first, ...rest], ({ file }) => fs.readFile(file))
  return {
    frames: said.filter((event): event is Recorded => event._tag === "Recorded"),
    encoded: said.filter((event): event is Encoded => event._tag === "Encoded"),
    bytes: Uint8Array.from(kept.flatMap((part) => [...part])),
  }
})

/** Every frame as `Canvas.rgba` draws it, one after the other. */
const drawn = (canvas: Canvas, background?: string) =>
  Effect.forEach(
    Array.from({ length: count }, (_, frame) => frame),
    (frame) => canvas.rgba(sceneOf(frame), background === undefined ? {} : { background }),
  )

const joined = (frames: ReadonlyArray<Uint8Array>) => Uint8Array.from(frames.flatMap((frame) => [...frame]))

it.live(
  "records each part's frames in order, the pixels Canvas.rgba draws, and says each frame and each part encoded",
  () =>
    Effect.gen(function* () {
      const { canvas } = yield* skia()
      const { frames, encoded, bytes } = yield* recorded(canvas, "rgba")
      expect(Buffer.compare(bytes, joined(yield* drawn(canvas)))).toBe(0)
      expect(frames.map(({ frame }) => frame).sort((a, b) => a - b)).toEqual(Array.from({ length: count }, (_, i) => i))
      expect(frames.every(({ rgba }) => Option.isNone(rgba))).toBe(true)
      // The first frame said comes with a picture of it, no wider than the frame.
      expect(frames.some(({ thumbnail }) => Option.isSome(thumbnail) && thumbnail.value.width === size.width)).toBe(
        true,
      )
      expect(encoded.map(({ part }) => part).sort((a, b) => a - b)).toEqual([0, 1, 2])
    }).pipe(Effect.provide(services)),
)

it.live("records over a background, and as YUV what the frames over black convert to", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const over = yield* recorded(canvas, "rgba", { background: "#204060" })
    expect(Buffer.compare(over.bytes, joined(yield* drawn(canvas, "#204060")))).toBe(0)
    const tinted = yield* recorded(canvas, "rgba", { background: "#20406080" })
    expect(Buffer.compare(tinted.bytes, joined(yield* drawn(canvas, "#20406080")))).toBe(0)
    const error = yield* Effect.flip(recorded(canvas, "yuv420p", { background: "#20406080" }))
    expect(error.message).toContain("opaque background")
    const convert = Option.getOrThrow(yield* toYuv420)
    const planes = yield* Effect.forEach(yield* drawn(canvas, "#000000"), (rgba) =>
      convert(rgba, size.width, size.height),
    )
    const { bytes } = yield* recorded(canvas, "yuv420p")
    expect(Buffer.compare(bytes, joined(planes))).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.live("reads packed BT.709 planes on the GPU and preserves straight pixels when requested", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const gpu = yield* Rasterizer.pipe(
      Effect.provide(Skia.layerGpu),
      Effect.catchReason("RasterError", "GpuUnavailableError", () => Effect.undefined),
    )
    if (gpu === undefined) return
    const canvas = yield* gpu.prepare(loaded)
    const convert = Option.getOrThrow(yield* toYuv420)
    const background = "#204060"
    const rgba = yield* drawn(canvas, background)
    const edge = (size.width - 1) * 4
    expect(Array.from(joined(rgba).slice(edge, edge + 4))).toEqual([32, 64, 96, 255])
    const reference = joined(yield* Effect.forEach(rgba, (frame) => convert(frame, size.width, size.height)))
    // The GPU and CPU round their BT.709 coefficients differently. A swapped
    // plane, a skipped row or full-range conversion exceeds a single code value.
    const { bytes, frames } = yield* recorded(canvas, "yuv420p", { background })
    expect(bytes.length).toBe(reference.length)
    expect(bytes.every((value, i) => Math.abs(value - (reference[i] ?? -2)) <= 1)).toBe(true)
    expect(frames.some(({ thumbnail }) => Option.isSome(thumbnail))).toBe(true)
    const kept = yield* recorded(canvas, "yuv420p", { keep: true, background })
    expect(Buffer.compare(kept.bytes, reference)).toBe(0)
    const ordered = [...kept.frames].sort((a, b) => a.frame - b.frame).map(({ rgba }) => Option.getOrThrow(rgba))
    expect(Buffer.compare(joined(ordered), joined(rgba))).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.live("drains delayed frames and preserves the exact rate and colour of a silent H.264 piece", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const processes = yield* ChildProcessSpawner.ChildProcessSpawner
    const directory = yield* fs.makeTempDirectoryScoped()
    const encode = Effect.fnUntraced(function* (native: boolean, file: string) {
      const command = Encoding.commandOf({
        video: { ...size, fps: Moment.FrameRate.make(30_000 / 1001) },
        frames: count,
        format: "mp4",
        encoder: "libx264",
        threads: 2,
        file,
        whole: false,
        sound: undefined,
        title: undefined,
      })
      // Copy only the arguments to exercise the ordinary command on the same canvas.
      const part = {
        startFrame: Film.FrameIndex.make(0),
        durationInFrames: count,
        command: native ? command : ([...command] as const),
      }
      expect(Encoding.videoOf(part) !== undefined).toBe(native)
      yield* canvas
        .record(
          { ...size, pixels: "yuv420p", background: "#000000", parts: [part], encoding: 1, concurrency: 2 },
          (frame, record) => record({ _tag: "Scene", scene: sceneOf(frame), keep: false }),
        )
        .pipe(Stream.runDrain)
      const info = yield* processes.string(
        ChildProcess.make("ffprobe", [
          "-v",
          "error",
          "-count_frames",
          "-show_entries",
          "stream=nb_read_frames,avg_frame_rate,color_space,color_range,color_transfer,color_primaries",
          "-of",
          "default=nw=1",
          file,
        ]),
      )
      expect(info).toContain(`nb_read_frames=${count}`)
      expect(info).toContain("avg_frame_rate=30000/1001")
      const frames = yield* processes.string(
        ChildProcess.make("ffmpeg", ["-v", "error", "-i", file, "-f", "framemd5", "-"]),
      )
      return { info, frames }
    })
    const piece = yield* encode(true, path.join(directory, "piece.mp4"))
    expect(piece).toEqual(yield* encode(false, path.join(directory, "command.mp4")))
    // A failure opening the output must release a partially opened encoder and stop the recording.
    const error = yield* Effect.flip(encode(true, path.join(directory, "missing", "piece.mp4")))
    expect(error).toMatchObject({ _tag: "PartError", part: 0, reason: { _tag: "ProcessFailedError" } })
  }).pipe(Effect.provide(services)),
)

it.live("gives back the pixels of a frame asked to keep, the ones its process got", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const { frames, bytes } = yield* recorded(canvas, "rgba", { keep: true })
    const ordered = [...frames].sort((a, b) => a.frame - b.frame).map(({ rgba }) => Option.getOrThrow(rgba))
    expect(Buffer.compare(joined(ordered), bytes)).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.live("records the same through a canvas that only draws pixels, as RGBA and as YUV", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    const plain = yield* throughPixels(canvas, loaded)
    for (const pixels of ["rgba", "yuv420p"] as const) {
      const here = yield* recorded(plain, pixels)
      const there = yield* recorded(canvas, pixels)
      expect(Buffer.compare(here.bytes, there.bytes), pixels).toBe(0)
      const colours = (frames: ReadonlyArray<Recorded>) =>
        [...frames].sort((a, b) => a.frame - b.frame).map(({ frame, color }) => [frame, color])
      expect(colours(here.frames)).toEqual(colours(there.frames))
      expect(here.encoded.map(({ part }) => part).sort((a, b) => a - b)).toEqual([0, 1, 2])
    }
  }).pipe(Effect.provide(services)),
)

it.live("records pixels handed over already drawn as they are", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const { canvas, loaded } = yield* skia()
    const frames = yield* drawn(canvas)
    const file = path.join(yield* fs.makeTempDirectoryScoped(), "given.raw")
    for (const recording of [canvas, yield* throughPixels(canvas, loaded)]) {
      yield* recording
        .record(
          {
            ...size,
            pixels: "rgba",
            parts: [{ startFrame: Film.FrameIndex.make(0), durationInFrames: count, command: keeps(file) }],
            encoding: 1,
            concurrency: 4,
          },
          (frame, record) => record({ _tag: "Pixels", rgba: frames[frame] ?? new Uint8Array() }),
        )
        .pipe(Stream.runDrain)
      expect(Buffer.compare(yield* fs.readFile(file), joined(frames))).toBe(0)
    }
  }).pipe(Effect.provide(services)),
)

class Glitch extends Schema.TaggedError<Glitch>()("Glitch", { frame: Schema.Int }) {}

it.live("fails as the frame that fails does, and with how a process that doesn't encode its part ended", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    // Long enough that its frames don't all fit in what a process's input holds in wait: a canvas
    // tells a process that left by the write that fails.
    const one = (command: readonly [string, ...Array<string>]) => ({
      ...size,
      pixels: "rgba" as const,
      parts: [{ startFrame: Film.FrameIndex.make(0), durationInFrames: 120, command }] as const,
      encoding: 1,
      concurrency: 4,
    })
    for (const recording of [canvas, yield* throughPixels(canvas, loaded)]) {
      const error = yield* recording
        .record(one(["sh", "-c", "cat > /dev/null"]), (frame, record) =>
          Effect.andThen(
            frame === 5 ? Effect.fail(new Glitch({ frame })) : Effect.void,
            record({ _tag: "Scene", scene: sceneOf(frame) }),
          ),
        )
        .pipe(Stream.runDrain, Effect.flip)
      expect(error).toMatchObject({ _tag: "Glitch", frame: 5 })

      /** How a recording into `command` fails. */
      const failure = (command: readonly [string, ...Array<string>]) =>
        recording
          .record(one(command), (frame, record) => record({ _tag: "Scene", scene: sceneOf(frame) }))
          .pipe(Stream.runDrain, Effect.flip)

      // A process that reads a little, complains and leaves.
      const failed = yield* failure(["sh", "-c", "head -c 64 > /dev/null; echo no room left >&2; exit 3"])
      expect(failed).toMatchObject({ _tag: "PartError", part: 0, reason: { _tag: "ProcessFailedError", code: 3 } })
      expect(failed._tag === "PartError" && "stderr" in failed.reason ? failed.reason.stderr : "").toContain(
        "no room left",
      )

      // One that leaves the same way and says all went well: what it encoded is short.
      const short = yield* failure(["sh", "-c", "head -c 64 > /dev/null; echo enough >&2; exit 0"])
      expect(short).toMatchObject({ _tag: "PartError", part: 0, reason: { _tag: "ProcessLeftEarlyError" } })

      // One ended from outside, by a signal that isn't the recording's.
      const killed = yield* failure(["sh", "-c", "head -c 64 > /dev/null; kill -9 $$"])
      expect(killed).toMatchObject({
        _tag: "PartError",
        part: 0,
        reason: { _tag: "ProcessKilledError", signal: "SIGKILL" },
      })

      const missing = yield* failure(["corte-no-such-program"])
      expect(missing).toMatchObject({ _tag: "PartError", part: 0, reason: { _tag: "ProcessNotStartedError" } })
    }
  }).pipe(Effect.provide(services)),
)

it.live("says the parts encoded before one that isn't, and stops the rest", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const { canvas, loaded } = yield* skia()
    const directory = yield* fs.makeTempDirectoryScoped()
    for (const [name, recording] of [
      ["skia", canvas],
      ["pixels", yield* throughPixels(canvas, loaded)],
    ] as const) {
      const said: Array<Recorded | Encoded> = []
      const file = path.join(directory, `${name}.raw`)
      const error = yield* recording
        .record(
          {
            ...size,
            pixels: "rgba",
            // One at a time: the first is encoded before the second, which leaves early, starts.
            parts: [
              { startFrame: Film.FrameIndex.make(0), durationInFrames: 5, command: keeps(file) },
              {
                startFrame: Film.FrameIndex.make(5),
                durationInFrames: 120,
                command: ["sh", "-c", "head -c 64 > /dev/null"],
              },
              { startFrame: Film.FrameIndex.make(125), durationInFrames: 6, command: keeps(`${file}.never`) },
            ],
            encoding: 1,
            concurrency: 4,
          },
          (frame, record) => record({ _tag: "Scene", scene: sceneOf(frame) }),
        )
        .pipe(
          Stream.runForEach((event) => Effect.sync(() => said.push(event))),
          Effect.flip,
        )
      expect(error, name).toMatchObject({ _tag: "PartError", part: 1, reason: { _tag: "ProcessLeftEarlyError" } })
      expect(
        said.flatMap((event) => (event._tag === "Encoded" ? [event.part] : [])),
        name,
      ).toEqual([0])
      expect(Buffer.compare(yield* fs.readFile(file), joined((yield* drawn(canvas)).slice(0, 5))), name).toBe(0)
      expect(yield* fs.exists(`${file}.never`), name).toBe(false)
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("records through the cache: a frame it has goes in as the pixels kept, and nothing is drawn again", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    const cache = yield* Reuse.make("test")
    const through = yield* cache.through({ prepare: () => Effect.succeed(canvas) }).prepare(loaded)
    const first = yield* recorded(through, "rgba")
    expect(Buffer.compare(first.bytes, joined(yield* drawn(canvas)))).toBe(0)
    expect(first.frames.every(({ rgba }) => Option.isNone(rgba))).toBe(true)
    expect(yield* cache.stats).toMatchObject({ hits: 0, misses: count })
    const again = yield* recorded(through, "rgba")
    expect(Buffer.compare(again.bytes, first.bytes)).toBe(0)
    expect(yield* cache.stats).toMatchObject({ hits: count, misses: count })
  }).pipe(withCache, Effect.scoped, Effect.provide(services)),
)

it.live("records parts that leave frames between them, and only those frames", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const { canvas, loaded } = yield* skia()
    const directory = yield* fs.makeTempDirectoryScoped()
    // A render that kept the pieces in between: 5 to 9 and 13 to 19.
    const spans = [
      [0, 5],
      [10, 3],
      [20, 3],
    ] as const
    const wanted = spans.flatMap(([start, frames]) => Array.from({ length: frames }, (_, at) => start + at))
    const all = yield* drawn(canvas)
    for (const [name, recording] of [
      ["skia", canvas],
      ["pixels", yield* throughPixels(canvas, loaded)],
    ] as const) {
      const part = ([start, frames]: readonly [number, number]) => ({
        startFrame: Film.FrameIndex.make(start),
        durationInFrames: frames,
        command: keeps(path.join(directory, `${name}-${start}.raw`)),
      })
      const [first, ...rest] = spans
      const asked: Array<number> = []
      const said = yield* recording
        .record(
          { ...size, pixels: "rgba", parts: [part(first), ...rest.map(part)], encoding: 2, concurrency: 6 },
          (frame, record) => {
            asked.push(frame)
            return record({ _tag: "Scene", scene: sceneOf(frame) })
          },
        )
        .pipe(Stream.runCollect)
      expect(
        asked.sort((a, b) => a - b),
        name,
      ).toEqual(wanted)
      expect(said.filter((event) => event._tag === "Encoded")).toHaveLength(spans.length)
      for (const [start, frames] of spans) {
        const kept = yield* fs.readFile(path.join(directory, `${name}-${start}.raw`))
        expect(Buffer.compare(kept, joined(all.slice(start, start + frames))), `${name} ${start}`).toBe(0)
      }
      // Out of the film's order, or sharing a frame: not a recording.
      for (const wrong of [
        [part([10, 3]), part([0, 5])],
        [part([0, 5]), part([4, 3])],
      ] as const) {
        const error = yield* recording
          .record({ ...size, pixels: "rgba", parts: wrong, encoding: 2, concurrency: 6 }, (frame, record) =>
            record({ _tag: "Scene", scene: sceneOf(frame) }),
          )
          .pipe(Stream.runDrain, Effect.flip)
        expect(error._tag, name).toBe("RasterError")
      }
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("holds back kept frames while the reader of a recording is blocked", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    for (const recording of [canvas, yield* throughPixels(canvas, loaded)]) {
      const ahead = yield* Deferred.make<void>()
      const frames = yield* recording
        .record(
          {
            ...size,
            pixels: "rgba",
            parts: [
              {
                startFrame: Film.FrameIndex.make(0),
                durationInFrames: count,
                command: ["sh", "-c", "cat > /dev/null"],
              },
            ],
            encoding: 1,
            concurrency: 1,
          },
          (frame, record) =>
            Effect.andThen(
              frame === 12 ? Deferred.succeed(ahead, undefined) : Effect.void,
              record({ _tag: "Scene", scene: sceneOf(frame), keep: true }),
            ),
        )
        .pipe(
          Stream.filter((event) => event._tag === "Recorded"),
          Stream.tap((event) =>
            Effect.gen(function* () {
              expect(Option.isSome(event.rgba)).toBe(true)
              if (event.frame === 0) {
                // A recorder without backpressure can request the second half while we hold frame zero.
                expect(yield* Deferred.await(ahead).pipe(Effect.timeoutOption("250 millis"))).toEqual(Option.none())
              }
            }),
          ),
          Stream.runCount,
        )
      expect(frames).toBe(count)
      expect(yield* Deferred.isDone(ahead)).toBe(true)
    }
  }).pipe(Effect.provide(services)),
)

it.live("stops a process that takes no frames and never ends, as soon as the recording is interrupted", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    for (const recording of [canvas, yield* throughPixels(canvas, loaded)]) {
      const started = yield* Clock.currentTimeMillis
      // `sleep` reads nothing: a few frames fill its input, and whoever writes the next one waits.
      const outcome = yield* recording
        .record(
          {
            ...size,
            pixels: "rgba",
            parts: [{ startFrame: Film.FrameIndex.make(0), durationInFrames: count, command: ["sleep", "60"] }],
            encoding: 1,
            concurrency: 4,
          },
          (frame, record) => record({ _tag: "Scene", scene: sceneOf(frame) }),
        )
        .pipe(Stream.runDrain, Effect.timeoutOption("400 millis"))
      expect(Option.isNone(outcome)).toBe(true)
      expect((yield* Clock.currentTimeMillis) - started).toBeLessThan(4000)
    }
  }).pipe(Effect.provide(services)),
)

it.live("gives up the frames of a recording that ends early: one like them is drawn, not waited for", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    const cache = yield* Reuse.make("test")
    const through = yield* cache.through({ prepare: () => Effect.succeed(canvas) }).prepare(loaded)
    const one = {
      ...size,
      pixels: "rgba" as const,
      parts: [
        { startFrame: Film.FrameIndex.make(0), durationInFrames: count, command: ["sh", "-c", "cat > /dev/null"] },
      ] as const,
      encoding: 1,
      concurrency: 6,
    }
    const scene = (
      frame: number,
      record: (recordable: { _tag: "Scene"; scene: Scene.Frame }) => Effect.Effect<void, unknown>,
    ) => record({ _tag: "Scene", scene: sceneOf(frame) })
    // Whoever listens leaves after the first frame, with others on their way.
    yield* through.record(one, scene).pipe(Stream.take(1), Stream.runDrain)
    // A frame fails with others on their way.
    const error = yield* through
      .record(one, (frame, record) =>
        Effect.andThen(frame === 9 ? Effect.fail(new Glitch({ frame })) : Effect.void, scene(frame, record)),
      )
      .pipe(Stream.runDrain, Effect.flip)
    expect(error).toMatchObject({ _tag: "Glitch", frame: 9 })
    // Its process fails with others on their way.
    yield* through
      .record({ ...one, parts: [{ ...one.parts[0], command: ["sh", "-c", "head -c 64 > /dev/null; exit 3"] }] }, scene)
      .pipe(Stream.runDrain, Effect.flip)
    // Every frame is still there to draw, from the cache or anew, and to record.
    const after = yield* Effect.forEach(
      Array.from({ length: count }, (_, frame) => frame),
      (frame) => through.rgba(sceneOf(frame)),
    ).pipe(Effect.timeoutOption("20 seconds"))
    expect(Option.isSome(after)).toBe(true)
    expect(Buffer.compare(joined(Option.getOrThrow(after)), joined(yield* drawn(canvas)))).toBe(0)
    const again = yield* recorded(through, "rgba").pipe(Effect.timeoutOption("20 seconds"))
    expect(Buffer.compare(Option.getOrThrow(again).bytes, joined(yield* drawn(canvas)))).toBe(0)
  }).pipe(withCache, Effect.scoped, Effect.provide(services)),
)

it.live(
  "records many films at once whose frames ask for a draw of their own: waiting for a recording holds no thread",
  () =>
    Effect.gen(function* () {
      const { canvas } = yield* skia()
      // More recordings than the threads an addon's tasks run on, which a draw is one of.
      const many = Array.from({ length: 48 }, (_, at) => at)
      const done = yield* Effect.forEach(
        many,
        () =>
          canvas
            .record(
              {
                ...size,
                pixels: "rgba",
                parts: [
                  {
                    startFrame: Film.FrameIndex.make(0),
                    durationInFrames: 4,
                    command: ["sh", "-c", "cat > /dev/null"],
                  },
                ],
                encoding: 1,
                concurrency: 2,
              },
              // Every recording is waiting by the time any of them draws.
              (frame, record) =>
                Effect.flatMap(Effect.andThen(Effect.sleep("50 millis"), canvas.rgba(sceneOf(frame))), (rgba) =>
                  record({ _tag: "Pixels", rgba }),
                ),
            )
            .pipe(Stream.runDrain),
        { concurrency: "unbounded", discard: true },
      ).pipe(Effect.timeoutOption("15 seconds"))
      expect(Option.isSome(done)).toBe(true)
    }).pipe(Effect.provide(services)),
  30_000,
)

it.live("closes while a frame is still being drawn: the frame is left, and closing doesn't fail", () =>
  Effect.gen(function* () {
    // Large and blurred, so it is still being drawn when whoever asked for it is interrupted.
    const slow = Scene.Frame({
      width: 3840,
      height: 2160,
      root: Scene.Group({
        blur: 40,
        children: Array.from({ length: 400 }, (_, index) =>
          Scene.Rect({
            at: { x: (index * 97) % 3800, y: (index * 53) % 2100 },
            width: 300,
            height: 300,
            fill: "#FF77A8",
          }),
        ),
      }),
    })
    const closed = yield* Effect.gen(function* () {
      const { canvas } = yield* skia()
      yield* canvas.rgba(slow).pipe(Effect.timeoutOption("15 millis"))
    }).pipe(Effect.scoped, Effect.exit)
    expect(closed).toEqual(Exit.void)
  }).pipe(Effect.provide(services)),
)
