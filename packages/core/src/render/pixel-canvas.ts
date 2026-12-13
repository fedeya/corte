import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import type * as Path from "effect/Path"
import * as PlatformError from "effect/PlatformError"
import * as Queue from "effect/Queue"
import * as Ref from "effect/Ref"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import {
  PartError,
  ProcessFailedError,
  ProcessKilledError,
  ProcessLeftEarlyError,
  ProcessNotStartedError,
  RasterError,
  RasterFailedError,
} from "./raster-errors.ts"
import type { Canvas, DrawError, Encoded, Part, Recordable, Recorded, RecordOptions, Thumbnail } from "./rasterizer.ts"
import { FrameIndex } from "../time/frame-index.ts"
import * as Yuv from "./encoding/yuv.ts"

// `Canvas.record` for a canvas that draws a frame to pixels and nothing else: each part's frames
// drawn ahead of its process, a few at once and in order, converted when the process takes YUV,
// and written to its standard input. The pixels pass through the program, which Skia's own
// recording avoids; what it records is the same.

// A picture for a progress view: this wide at most, and no more often than this.
const thumbnailWidth = 192
const thumbnailEvery = 80

/** A frame's average colour over black, as `#RRGGBB`, from a sample of its pixels. */
const colorOf = (rgba: Uint8Array, width: number, height: number): string => {
  const step = Math.max(1, Math.floor(Math.max(width, height) / 96))
  let red = 0
  let green = 0
  let blue = 0
  let count = 0
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const at = (y * width + x) * 4
      const alpha = rgba[at + 3] ?? 0
      red += Math.floor(((rgba[at] ?? 0) * alpha) / 255)
      green += Math.floor(((rgba[at + 1] ?? 0) * alpha) / 255)
      blue += Math.floor(((rgba[at + 2] ?? 0) * alpha) / 255)
      count++
    }
  }
  const of = (sum: number) => Math.floor(sum / Math.max(1, count))
  const packed = (of(red) << 16) | (of(green) << 8) | of(blue)
  return `#${packed.toString(16).padStart(6, "0")}`
}

/** A frame shrunk to a small picture, each of its pixels the nearest of the frame's. */
const thumbnailOf = (rgba: Uint8Array, width: number, height: number): Thumbnail => {
  const small = Math.max(1, Math.min(width, thumbnailWidth))
  const tall = Math.max(1, Math.floor((height * small) / Math.max(1, width)))
  const out = new Uint8Array(small * tall * 4)
  for (let y = 0; y < tall; y++) {
    const from = Math.min(height - 1, Math.floor((y * height) / tall))
    for (let x = 0; x < small; x++) {
      const at = (from * width + Math.min(width - 1, Math.floor((x * width) / small))) * 4
      out.set(rgba.subarray(at, at + 4), (y * small + x) * 4)
    }
  }
  return { width: small, height: tall, rgba: out }
}

const describe = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

const failed = (cause: unknown) => new RasterError({ reason: new RasterFailedError({ operation: "draw", cause }) })

/**
 * A canvas from what draws a frame to pixels, with `record` going through them.
 */
export const make = Effect.fnUntraced(function* (pixels: Pick<Canvas, "rgba" | "png">) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const native = yield* Yuv.toYuv420
  const toYuv = Option.getOrElse(native, () => Yuv.convert)
  const record: Canvas["record"] = <E, R>(
    options: RecordOptions,
    frame: (
      frame: FrameIndex,
      record: (recordable: Recordable) => Effect.Effect<void, DrawError>,
    ) => Effect.Effect<void, E, R>,
  ) =>
    Stream.callback<Recorded | Encoded, E | DrawError | PartError, R>(
      Effect.fnUntraced(function* (queue) {
        const { width, height, parts } = options
        // In the film's order and sharing no frame, as any canvas takes them.
        let next = 0
        for (const part of parts) {
          if (part.startFrame < next || !(part.durationInFrames > 0)) {
            return yield* failed(
              "a recording's parts are in the film's order and don't overlap, and each has frames and a command",
            )
          }
          next = part.startFrame + part.durationInFrames
        }
        const bytes = width * height * 4
        const encoding = Math.max(1, Math.min(parts.length, Math.floor(options.encoding)))
        // Drawn on the program's one thread: ahead of each process, only what keeps it fed.
        const ahead = Math.max(1, Math.ceil(options.concurrency / 2 / encoding))
        const background = options.background === undefined ? {} : { background: options.background }
        const pictured = yield* Ref.make(Number.NEGATIVE_INFINITY)
        // What `frame` needs, for a process's input, which is run with nothing.
        const context = yield* Effect.context<R>()
        // A frame as its process takes it, and what's said of it once it has.
        const made = Effect.fnUntraced(function* (index: FrameIndex) {
          let rgba: Uint8Array | undefined
          let keep = false
          let rasterMs = 0
          yield* frame(index, (source) =>
            Effect.gen(function* () {
              if (rgba !== undefined) return yield* Effect.die(`frame ${index} was recorded twice`)
              if (source._tag === "Pixels") {
                rgba = source.rgba
                return
              }
              const [time, drawn] = yield* Effect.timed(pixels.rgba(source.scene, background))
              rasterMs = Duration.toMillis(time)
              keep = source.keep === true
              rgba = drawn
            }),
          )
          if (rgba === undefined) return yield* Effect.die(`frame ${index} was never recorded`)
          if (rgba.byteLength !== bytes) {
            return yield* failed(
              `frame ${index} is ${rgba.byteLength} bytes; a ${width}×${height} frame is ${bytes} of RGBA`,
            )
          }
          const now = yield* Clock.currentTimeMillis
          const due = yield* Ref.modify(pictured, (last) =>
            now - last >= thumbnailEvery ? [true, now] : [false, last],
          )
          const recorded: Recorded = {
            _tag: "Recorded",
            frame: index,
            rasterMs,
            color: colorOf(rgba, width, height),
            thumbnail: due ? Option.some(thumbnailOf(rgba, width, height)) : Option.none(),
            rgba: keep ? Option.some(rgba) : Option.none(),
          }
          return { recorded, fed: options.pixels === "yuv420p" ? yield* toYuv(rgba, width, height) : rgba }
        })
        const run = Effect.fnUntraced(function* (part: Part, at: number) {
          const stopped = yield* Ref.make(Option.none<Cause.Cause<E | DrawError>>())
          // Whether the process asked for what follows the part's last frame: it took them all.
          const whole = yield* Ref.make(false)
          const [program, ...args] = part.command
          const stdin = Stream.range(part.startFrame, part.startFrame + part.durationInFrames - 1).pipe(
            // Each said as it's drawn, ahead of its process taking it.
            Stream.mapEffect(
              (index) =>
                Effect.flatMap(made(FrameIndex.make(index)), ({ recorded, fed }) =>
                  Effect.as(Queue.offer(queue, recorded), fed),
                ),
              { concurrency: ahead },
            ),
            Stream.onEnd(Ref.set(whole, true)),
            // A process's input takes only a PlatformError: the frame's own failure is kept, whole.
            Stream.tapCause((cause) => Ref.set(stopped, Option.some(cause))),
            Stream.mapError((cause) =>
              PlatformError.systemError({
                _tag: "Unknown",
                module: "Rasterizer",
                method: "record",
                description: describe(cause),
                cause,
              }),
            ),
            Stream.provideContext(context),
          )
          const notEncoded = (reason: PartError["reason"]) => Effect.fail(new PartError({ part: at, reason }))
          const child = yield* spawner
            .spawn(ChildProcess.make(program, args, { stdin, stdout: "ignore", forceKillAfter: "2 seconds" }))
            .pipe(Effect.result)
          if (child._tag === "Failure") {
            return yield* notEncoded(new ProcessNotStartedError({ cause: child.failure }))
          }
          const [status, stderr] = yield* Effect.all(
            [
              Effect.exit(child.success.exitStatus),
              child.success.stderr.pipe(
                Stream.decodeText(),
                Stream.runFold(
                  () => "",
                  (tail, said) => (tail + said).slice(-8192),
                ),
                Effect.orElseSucceed(() => ""),
              ),
            ],
            { concurrency: 2 },
          )
          // A frame that failed ended its input: the recording fails as the frame did.
          const cause = yield* Ref.get(stopped)
          if (Option.isSome(cause)) return yield* Effect.failCause(cause.value)
          // What became of the process can't be told.
          if (Exit.isFailure(status)) return yield* failed(Cause.squash(status.cause))
          if (status.value._tag === "Signaled") {
            return yield* notEncoded(new ProcessKilledError({ signal: status.value.signal, stderr }))
          }
          const code = Number(status.value.code)
          if (code !== 0) return yield* notEncoded(new ProcessFailedError({ code, stderr }))
          if (!(yield* Ref.get(whole))) return yield* notEncoded(new ProcessLeftEarlyError({ stderr }))
          const encoded: Encoded = { _tag: "Encoded", part: at, stderr }
          return encoded
        }, Effect.scoped)
        // The parts, some at once; the first that isn't encoded ends the recording, and stops the rest.
        yield* Effect.forEach(
          parts,
          (part, at) => Effect.flatMap(run(part, at), (encoded) => Queue.offer(queue, encoded)),
          { concurrency: encoding, discard: true },
        ).pipe(
          Effect.onInterrupt(() => Queue.end(queue)),
          Effect.matchCauseEffect({
            onFailure: (cause) => Queue.failCause(queue, cause),
            onSuccess: () => Queue.end(queue),
          }),
        )
      }),
      // A slow consumer can otherwise queue every kept RGBA frame in the film.
      { bufferSize: options.concurrency },
    )
  const canvas: Canvas = { rgba: pixels.rgba, png: pixels.png, record }
  return canvas
}) satisfies (
  pixels: Pick<Canvas, "rgba" | "png">,
) => Effect.Effect<Canvas, never, ChildProcessSpawner.ChildProcessSpawner | Path.Path>
