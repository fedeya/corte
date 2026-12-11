import * as Clock from "effect/Clock"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Composition from "@corte/core/Composition"
import * as Encoding from "@corte/core/internal/encoding"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Rate from "@corte/core/internal/rate"
import * as Reuse from "@corte/core/internal/reuse"
import * as Movie from "@corte/core/Movie"
import type * as Rasterizer from "@corte/core/Rasterizer"
import type * as Monitor from "./terminal/monitor.ts"
import type * as CliMeasure from "./measure.ts"

// A render with --incremental, in segments: the movie is cut where its frames' keys say, and each
// segment kept encoded. A segment whose frames are those of a kept one, sources and videos giving
// what they gave, is joined into the movie as it was kept; the others are recorded, through the
// cache of frames, each by an FFmpeg of its own, several at once, and kept. The sound is mixed once
// and laid under the whole.

/** What a render in segments did, besides its frames. */
export interface Segmented {
  /** What FFmpeg reported it took to encode the segments drawn, added up; none when none were. */
  readonly encoder: { readonly cpuSeconds: number; readonly wallSeconds: number } | undefined
  readonly segments: number
  readonly reused: number
  /** Frames of the segments joined as they were kept: neither drawn nor read. */
  readonly framesReused: number
  /** Keying every frame to cut the movie, in milliseconds. */
  readonly planMs: number
}

/** The first line FFmpeg's `-version` gives and the rest of what it says, as one string. */
const ffmpegVersion = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* spawner.string(ChildProcess.make("ffmpeg", ["-version"], { stdin: "ignore", stderr: "ignore" }))
}).pipe(Effect.orElseSucceed(() => "unknown"))

/**
 * Renders `span` of `prepared` to `output` in segments through `cache`, drawing what's drawn with
 * `rasterizer`, which draws through the cache, and telling `monitor` of every frame.
 */
export const render = Effect.fnUntraced(function* <E>({
  prepared,
  cache,
  rasterizer,
  span,
  scene,
  selection,
  output,
  silent,
  parallel,
  encoder,
  monitor,
  measured,
}: {
  readonly prepared: Composition.Prepared<E>
  readonly cache: Reuse.Reuse
  readonly rasterizer: Rasterizer.Rasterizer["Service"]
  /** The frames rendered, in the composition's own. */
  readonly span: Movie.Span
  /** What was asked for, for the sound: a scene, a span of it or of the film. */
  readonly scene: string | undefined
  readonly selection: Movie.Span | undefined
  readonly output: string
  readonly silent: boolean
  readonly parallel: number
  readonly encoder?: Movie.H264Encoder | undefined
  readonly monitor: Monitor.Monitor
  readonly measured: CliMeasure.Measured
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const format = MovieInternal.formatOf(output)
  if (format === undefined || format === "gif") return yield* Effect.die(`${output} can't be joined from segments`)
  const transparent = MovieInternal.transparent(format)
  const { width, height, fps } = prepared.video
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-segments-" })

  // Every frame keyed, as the cache keys it, to cut the movie where its frames say.
  yield* monitor.phase("keying frames")
  const [planTime, keys] = yield* Effect.timed(
    Effect.gen(function* () {
      const keyOf = yield* cache.keys(prepared.assets)
      return yield* Effect.forEach(
        Array.from({ length: span.durationInFrames }, (_, index) => index),
        (index) =>
          Effect.flatMap(prepared.sceneAt(Composition.FrameIndex.make(span.startFrame + index)), (frame) =>
            keyOf(frame, transparent ? undefined : "#000000"),
          ),
        { concurrency: parallel },
      )
    }),
  )
  const starts = new Set(
    prepared.scenes
      .map((shot) => shot.startFrame - span.startFrame)
      .filter((start) => start > 0 && start < span.durationInFrames),
  )
  const cuts = Reuse.cutsOf(keys, starts, Reuse.lengthsAt(fps))
  const encoding = JSON.stringify([
    yield* ffmpegVersion,
    format,
    ...(format === "mp4" ? [encoder ?? "libx264"] : []),
    width,
    height,
    Rate.ratio(fps),
  ])
  const segments = yield* Effect.forEach(cuts, (from, index) =>
    Effect.gen(function* () {
      const to = cuts[index + 1] ?? span.durationInFrames
      const frames = keys.slice(from, to)
      return {
        from,
        to,
        frames,
        key: yield* cache.segments.keyOf(encoding, frames),
        file: path.join(directory, `segment-${String(index).padStart(5, "0")}.${format}`),
      }
    }),
  )

  // The segments kept, written out to be joined, their frames shown as they were.
  yield* monitor.phase("reading segments")
  const found = yield* Effect.forEach(
    segments,
    (segment) => cache.segments.read(segment.key, prepared.assets, segment.file, segment.to - segment.from),
    { concurrency: 8 },
  )
  let framesReused = 0
  for (const [index, read] of found.entries()) {
    const segment = segments[index]
    if (read._tag !== "Reused" || segment === undefined) continue
    framesReused += segment.to - segment.from
    for (const [offset, color] of read.colors.entries()) {
      yield* monitor.drawn({ lane: 0, index: segment.from + offset, color: color < 0 ? undefined : color })
    }
  }
  yield* monitor.phase(undefined)

  // The others recorded, each into its file, and kept with its frames' colours once it's encoded.
  const missing = segments.filter((_, index) => found[index]?._tag !== "Reused")
  let cpuSeconds = 0
  let encoded = false
  const [first, ...rest] = missing.map((segment) => ({
    startFrame: span.startFrame + segment.from,
    durationInFrames: segment.to - segment.from,
    file: segment.file,
  }))
  const recordingStarted = yield* Clock.currentTimeMillis
  if (first !== undefined) {
    const canvas = yield* rasterizer.prepare(prepared.assets)
    yield* Encoding.record(prepared, canvas, {
      format,
      encoder: encoder ?? "libx264",
      pieces: [first, ...rest],
      concurrency: parallel,
    }).pipe(
      Stream.runForEach((said) => {
        if (said._tag === "Drawn") {
          return monitor.drawn({
            lane: 0,
            index: said.frame - span.startFrame,
            color: Number.parseInt(said.color.slice(1), 16),
            sceneMs: said.sceneMs,
            rasterMs: said.rasterMs,
            parts: measured.take(said.frame),
            ...Option.match(said.thumbnail, {
              onNone: () => ({}),
              onSome: (thumbnail) => ({ picture: { ...thumbnail, transparent } }),
            }),
          })
        }
        const segment = missing[said.piece]
        if (said.timings !== undefined) {
          encoded = true
          cpuSeconds += said.timings.cpuMs / 1000
        }
        if (segment === undefined) return Effect.void
        const colors = Array.from(monitor.render.colors.subarray(segment.from, segment.to))
        return cache.segments.keep(segment.key, segment.frames, segment.file, colors)
      }),
    )
  }
  const wallSeconds = ((yield* Clock.currentTimeMillis) - recordingStarted) / 1000

  // The pieces in order, over the sound mixed once.
  const [head, ...tail] = segments.map(({ file }) => file)
  if (head === undefined) return yield* Effect.die("a render in segments has at least one frame")
  yield* monitor.phase("mixing the sound")
  const sound = path.join(directory, "soundtrack.wav")
  const mixed = silent
    ? false
    : yield* Movie.soundtrack(prepared, {
        output: sound,
        ...(scene === undefined ? {} : { scene }),
        ...(selection === undefined ? {} : { span: selection }),
      })
  yield* monitor.phase(`joining ${segments.length} segments${mixed ? " over the sound" : ""}`)
  yield* Movie.join([head, ...tail], { output, soundtrack: mixed ? sound : undefined })
  const segmented: Segmented = {
    encoder: encoded ? { cpuSeconds, wallSeconds } : undefined,
    segments: segments.length,
    reused: found.filter((read) => read._tag === "Reused").length,
    framesReused,
    planMs: Duration.toMillis(planTime),
  }
  return segmented
})
