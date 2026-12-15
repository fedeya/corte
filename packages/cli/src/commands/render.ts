import * as Console from "effect/Console"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Film from "@corte/core/Film"
import * as Encoding from "@corte/core/internal/encoding"
import * as Layout from "@corte/core/internal/layout"
import * as Parts from "@corte/core/internal/movie-parts"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Rate from "@corte/core/internal/rate"
import type * as Reuse from "@corte/core/internal/reuse"
import * as Movie from "@corte/core/Movie"
import * as Rasterizer from "@corte/core/Rasterizer"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { again, answeringWith, flagValue, say } from "../terminal/report.ts"
import type * as Shown from "../terminal/shown.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Contents from "../reading/contents.ts"
import * as Performance from "../reading/performance.ts"
import * as Bitrate from "../reading/bitrate.ts"
import * as Findings from "../reading/findings.ts"
import * as RenderRecord from "../reading/render-record.ts"
import * as Position from "../reading/position.ts"
import * as CliMeasure from "../measure.ts"
import * as Screen from "../terminal/screen.ts"
import { loudness, namedShot, range, sourceArgs } from "../flags.ts"
import { prepare, rasterizerFor } from "../film.ts"
import * as SourceThreads from "@corte/core/internal/source-pool"

const moviePath = Flag.File("output").pipe(
  Flag.withSchema(Schema.String.check(Schema.isPattern(/\.(mp4|mov|webm|gif|wav)$/i))),
  Flag.withDescription(
    "Path for the movie: .mp4 (H.264), .mov (ProRes 4444, keeps alpha), .webm (VP9, keeps alpha) or .gif; or .wav for its sound alone, mixed as the movie would carry it, no frame drawn",
  ),
)

// A path for the sound alone: a WAV.
const soundOnly = (output: string) => /\.wav$/i.test(output)

/** A WAV asked for with nothing to put in it. */
export class NoSoundToWriteError extends Schema.TaggedError<NoSoundToWriteError>("corte/cli/NoSoundToWriteError")(
  "NoSoundToWriteError",
  { output: Schema.String, silent: Schema.Boolean },
) {
  override get message(): string {
    return this.silent
      ? `${this.output} is the sound alone, which --silent leaves out: drop --silent, or write a movie`
      : `The film plays no sound there, so there's nothing to write to ${this.output}: render a movie instead`
  }
}
const concurrency = Flag.Int("concurrency").pipe(
  Flag.withSchema(Movie.Concurrency),
  Flag.withDescription(
    "Frame parallelism per process (1–64). Defaults depend on cores, available memory, frame size and incremental caching",
  ),
  Flag.optional,
)
const silent = Flag.Boolean("silent").pipe(Flag.withDescription("Leave the sound out"), Flag.withDefault(false))
const processes = Flag.Int("processes").pipe(
  Flag.withSchema(Movie.Concurrency),
  Flag.withDescription(
    "Render in this many processes, each its share of the frames, then join them without encoding again: " +
      "for frames built in TypeScript, such as sources of pixels, which one process builds one at a time",
  ),
  Flag.withDefault(1),
)

const incremental = Flag.Boolean("incremental").pipe(
  Flag.withDescription(
    "For a revision of a film rendered before: join the stretches of movie earlier --incremental renders encoded " +
      "whose frames are the same, read back the frames they drew the same, and draw and encode only the rest. " +
      "A frame is the same when its Scene IR, images, fonts, size and renderer are, and its sources of pixels " +
      "and videos give what they gave. Shaders must match their programs and inputs. Filters must also match their reach. " +
      "Frames with JavaScript filters are redrawn. The sound is mixed again every time",
  ),
  Flag.withDefault(false),
)

const videoEncoder = Flag.Literals("encoder", Movie.H264Encoder.literals).pipe(
  Flag.withDescription("H.264 encoder for MP4 output: libx264 (default), h264_nvenc, or h264_videotoolbox"),
  Flag.optional,
)

const crf = Flag.Int("crf").pipe(
  Flag.withSchema(Encoding.Crf),
  Flag.withDescription(
    "Constant Rate Factor: lower keeps more detail (0–51 for MP4 with libx264 or h264_nvenc, default 18; 0–63 for WebM, default 28; try 20–24 for web)",
  ),
  Flag.optional,
)

const maxBitrate = Flag.String("max-bitrate").pipe(
  Flag.withMetavar("rate"),
  Flag.withSchema(Movie.Bitrate),
  Flag.withDescription(
    "Cap the video's bitrate with its unit, e.g. 12M, 8000k or '12 Mbps' (MP4 and WebM; try 12M for X, 8M for web)",
  ),
  Flag.optional,
)

const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(3)}s`
const rounded = (value: number, places: number) => Number(value.toFixed(places))

/** Parts that took a measurable time: under a tenth of a millisecond a frame, nothing to say. */
const measurable = (parts: ReadonlyArray<CliMeasure.Part>, divisor = 1) =>
  parts.filter((part) => part.ms / divisor >= 0.1)

/** A part of the work as `--json` gives it: its kind, which, and its time in `key`'s unit. */
const partJson = (part: CliMeasure.Part, key: "ms" | "seconds" | "msPerFrame", divisor = 1) => ({
  kind: part.kind,
  ...(part.name === undefined ? {} : { name: part.name }),
  [key]: rounded(part.ms / divisor, key === "seconds" ? 3 : 1),
})

/** Parts as a line reads them: `source mandelbrot 2.01s · raster 40ms`, the longest first. */
const partsLine = (parts: ReadonlyArray<CliMeasure.Part>, divisor = 1, most = 4) =>
  measurable(parts, divisor)
    .slice(0, most)
    .map((part) => `${part.kind}${part.name === undefined ? "" : ` ${part.name}`} ${Screen.perFrame(part.ms, divisor)}`)
    .join(" · ")

/** What a frame draws, as a line reads it: `812 nodes, 3 blurs (widest 40), source mandelbrot`. */
const contentsLine = (contents: Contents.Contents) =>
  [
    `${contents.nodes} nodes`,
    ...(contents.copies === undefined ? [] : [`${contents.copies} copies`]),
    ...(contents.blurs === undefined ? [] : [`${contents.blurs} blurs (widest ${contents.widestBlur ?? 0})`]),
    ...(contents.shadows === undefined ? [] : [`${contents.shadows} shadows`]),
    ...(contents.masks === undefined ? [] : [`${contents.masks} masks`]),
    ...(contents.layers === undefined ? [] : [`${contents.layers} layers`]),
    ...(contents.videos === undefined ? [] : [`${contents.videos} videos`]),
    ...(contents.sources ?? []).map((source) => `source ${source.name}`),
  ].join(", ")

/**
 * Where a render's time went, as `--json` gives it and as lines: what preparing was made of; each
 * shot's frames in the order they play, how fast they came, what one cost and what drawing it was
 * made of; and the frames that cost the most, with what they draw, for `corte frame --at` to look at.
 */
const spentOf = (
  { shots, slowest, parts }: Screen.Breakdown,
  prepared: ReadonlyArray<CliMeasure.Part>,
  drawn: ReadonlyMap<number, Contents.Contents>,
  found: ReadonlyArray<Findings.Finding>,
  weights: ReadonlyArray<Bitrate.Weight> | undefined,
) => {
  // Each shot with what its frames weigh in the file, when the file could be read back.
  const weighed = shots.map((shot, index) => {
    const weight = weights?.[index]
    return weight === undefined ? shot : { ...shot, kbps: weight.kbps, bytes: weight.bytes }
  })
  const spent = weighed
    .filter((shot) => shot.frames > 0)
    .map((shot) => ({
      key: shot.name,
      startFrame: shot.startFrame,
      frames: shot.frames,
      seconds: rounded(shot.waitMs / 1000, 3),
      fps: rounded(shot.waitMs > 0 ? (shot.frames / shot.waitMs) * 1000 : 0, 2),
      sceneSeconds: rounded(shot.sceneMs / 1000, 3),
      rasterSeconds: rounded(shot.rasterMs / 1000, 3),
      sceneMsPerFrame: rounded(shot.sceneMs / shot.frames, 1),
      rasterMsPerFrame: rounded(shot.rasterMs / shot.frames, 1),
      cpuSeconds: rounded(shot.cpuMs / 1000, 3),
      coresBusy: rounded(shot.waitMs > 0 ? shot.cpuMs / shot.waitMs : 0, 2),
      rssMiB: Math.round(shot.rssMiB),
      parts: measurable(shot.parts, shot.frames).map((part) => partJson(part, "msPerFrame", shot.frames)),
      ...("kbps" in shot ? { bitrateKbps: Math.round(shot.kbps), bytes: shot.bytes } : {}),
    }))
  const slowestFrames = slowest.map((frame) => {
    const contents = drawn.get(frame.frame)
    return {
      frame: frame.frame,
      ...(frame.shot === undefined ? {} : { shot: frame.shot }),
      sceneMs: rounded(frame.sceneMs, 1),
      rasterMs: rounded(frame.rasterMs, 1),
      parts: measurable(frame.parts).map((part) => partJson(part, "ms")),
      ...(contents === undefined ? {} : { contents }),
    }
  })

  const width = Math.max(0, ...spent.map((shot) => shot.key.length))
  const lines = [
    ...(prepared.length === 0 ? [] : [`Preparing: ${partsLine(prepared, 1, 6)}`]),
    ...shots
      .filter((shot) => shot.frames > 0)
      .map((shot, index) => {
        const took = spent[index]
        if (took === undefined) return ""
        const made = partsLine(shot.parts, shot.frames, 3)
        return `${took.key.padEnd(width)}  ${took.frames} frames · ${took.fps} fps · scene ${took.sceneMsPerFrame}ms + raster ${took.rasterMsPerFrame}ms a frame${made === "" ? "" : ` (${made})`} · ${took.coresBusy} cores busy · ${took.rssMiB} MiB${took.bitrateKbps === undefined ? "" : ` · ${Screen.bitrate(took.bitrateKbps)}`}`
      }),
    ...found.map((finding) => `▲ ${finding.message}${finding.next === undefined ? "" : `\n  → ${finding.next}`}`),
    ...slowest.map((frame, index) => {
      const contents = drawn.get(frame.frame)
      const made = partsLine(frame.parts, 1, 3)
      return `${index === 0 ? "Slowest frames: " : "                "}${frame.frame}${frame.shot === undefined ? "" : ` (${frame.shot})`} scene ${rounded(frame.sceneMs, 1)}ms + raster ${rounded(frame.rasterMs, 1)}ms${made === "" ? "" : ` (${made})`}${contents === undefined ? "" : ` · ${contentsLine(contents)}`}`
    }),
  ]
  return {
    json: {
      prepareParts: measurable(prepared).map((part) => partJson(part, "seconds", 1000)),
      parts: measurable(parts).map((part) => partJson(part, "seconds", 1000)),
      shots: spent,
      slowestFrames,
      findings: found,
    },
    lines,
    card: { spent: weighed, slowest, parts, prepareParts: prepared, findings: found },
  }
}

/** What each shot weighs in the written file, read back from it; nothing when it can't be. */
const weightsOf = (output: string, render: Screen.Render) =>
  Bitrate.writtenFrameBytes(output, render.count).pipe(
    Effect.map((bytes) =>
      bytes === undefined ? undefined : Bitrate.perShot(bytes, render.shots, render.count, render.fps),
    ),
  )

// A frame that takes longer than this a run isn't measured alone: three runs would add too much.
const tooLongToMeasure = 10_000

/**
 * The slowest shot's slowest frame, measured alone once the render is done: what it's made of
 * without the wait frames in flight put on each other. Nothing when it would take too long, or when
 * it fails: the render said what it could.
 */
const aloneOf = <E>(prepared: Film.Prepared<E>, breakdown: Screen.Breakdown, measure: boolean) =>
  Effect.gen(function* () {
    const chosen = Findings.frameToMeasure(breakdown)
    if (chosen === undefined || chosen.ms > tooLongToMeasure) return undefined
    const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(prepared.assets)
    const took = yield* CliMeasure.frameAlone(
      prepared,
      canvas,
      Film.FrameIndex.make(chosen.frame),
      measure ? "frame" : "slowest",
    )
    return { frame: chosen.frame, shot: chosen.shot.name, took }
  }).pipe(
    Effect.scoped,
    Effect.orElseSucceed(() => undefined),
  )

// The flags a render and `corte frame` share that make one film drawn one way.
const sharedWithFrame = ["--input", "--nest"] as const

/**
 * What a command needs to look again at the film a render drew: the render again, as typed, in the
 * processes suggested for this machine, and `corte frame` for the same film.
 */
const commandsOf = Effect.fnUntraced(function* (film: string, cores: number) {
  // The flags `corte frame` shares with the render that make it the same film drawn the same way;
  // not `--shot`, since the frame told is counted in the whole film.
  const shared: Array<string> = []
  for (const flag of sharedWithFrame) {
    const value = yield* flagValue(flag)
    if (value !== undefined) shared.push(flag, value)
  }
  return {
    again: yield* again({ "--processes": String(Findings.processesFor(cores)) }),
    frame: ["corte", "frame", yield* near(film), ...shared],
  }
})

/** The frame measured alone, as `--json` gives it. */
const aloneJson = (alone: Findings.Facts["alone"]) =>
  alone === undefined
    ? {}
    : {
        slowestFrameAlone: {
          frame: alone.frame,
          shot: alone.shot,
          sceneMs: rounded(alone.took.sceneMs, 1),
          rasterMs: rounded(alone.took.rasterMs, 1),
          parts: measurable(alone.took.parts).map((part) => partJson(part, "ms")),
          ...(CliMeasure.gpuFacts(alone.took.gpu) === undefined ? {} : { gpu: CliMeasure.gpuFacts(alone.took.gpu) }),
          runs: alone.took.runs,
        },
      }

/** What the slowest frames draw, built again: a frame that fails to build again is left out. */
const contentsOf = <E>(prepared: Film.Prepared<E>, breakdown: Screen.Breakdown) => {
  const sizes = Layout.sizesOf(prepared.assets)
  return Effect.forEach(breakdown.slowest, ({ frame }) =>
    prepared.sceneAt(Film.FrameIndex.make(frame)).pipe(
      Effect.map((scene) => [
        [frame, Contents.contents(Layout.lay(scene, prepared.assets.fonts, sizes).frame)] as const,
      ]),
      Effect.orElseSucceed(() => []),
    ),
  ).pipe(Effect.map((each) => new Map(each.flat())))
}

const peakRssMiB = Effect.sync(() => process.resourceUsage().maxRSS / 1024)
/** The machine's cores, for how many of them a render kept busy. */
const coresHere = Effect.sync(() => Math.max(1, globalThis.navigator?.hardwareConcurrency ?? 1))

const cpuJson = (cpu: { readonly ms: number; readonly cores: number }, milliseconds: number) => ({
  cpuSeconds: rounded(cpu.ms / 1000, 3),
  cores: cpu.cores,
  coresBusy: rounded(cpu.ms / Math.max(1, milliseconds), 2),
})

const cpuLine = (cpu: { readonly ms: number; readonly cores: number }, milliseconds: number) => {
  const { cpuSeconds, coresBusy } = cpuJson(cpu, milliseconds)
  return `Bun CPU ${cpuSeconds}s · ${coresBusy} of ${cpu.cores} cores busy`
}

/** Frames' or segments' entries after a render, as `--json` gives them. */
const keptJson = (kept: Reuse.Kept) => ({
  directory: kept.directory,
  entries: kept.entries,
  MiB: rounded(kept.bytes / 1024 ** 2, 1),
  limitMiB: rounded(kept.limit / 1024 ** 2, 1),
  evicted: kept.evicted,
})

/**
 * What reusing frames did, as `--json` gives it and as a line: the segments joined as they were kept,
 * the frames looked up, and what the cache keeps.
 */
const reusedOf = (
  stats: Reuse.Stats,
  kept: { readonly frames: Reuse.Kept; readonly segments: Reuse.Kept } | undefined,
  count: number,
  segmented: NonNullable<Movie.Written["incremental"]>["segmented"],
) => {
  const framesReused = segmented?.framesReused ?? 0
  const json = {
    frames: count,
    hits: stats.hits,
    misses: stats.misses,
    changed: stats.changed,
    rejected: stats.rejected,
    unkept: stats.unkept,
    rasterizationsAvoided: stats.hits + framesReused,
    stored: stats.stored,
    ...(stats.unstored === 0 ? {} : { unstored: stats.unstored }),
    ...(segmented === undefined
      ? {}
      : {
          segments: {
            count: segmented.segments,
            reused: segmented.reused,
            framesReused,
            encoded: segmented.segments - segmented.reused,
            changed: stats.segments.changed,
            rejected: stats.segments.rejected,
            stored: stats.segments.stored,
            unkept: stats.segments.unkept,
            ...(stats.segments.unstored === 0 ? {} : { unstored: stats.segments.unstored }),
          },
          planSeconds: rounded(segmented.planMs / 1000, 3),
        }),
    keySeconds: rounded(stats.keyMs / 1000, 3),
    readSeconds: rounded(stats.readMs / 1000, 3),
    verifySeconds: rounded(stats.verifyMs / 1000, 3),
    storeSeconds: rounded(stats.storeMs / 1000, 3),
    ...(kept === undefined ? {} : { cache: { frames: keptJson(kept.frames), segments: keptJson(kept.segments) } }),
  }
  const mib = (bytes: number) => rounded(bytes / 1024 ** 2, 1)
  const line = [
    `Reused ${stats.hits + framesReused} of ${count} frames`,
    ...(segmented === undefined
      ? []
      : [`${segmented.reused} of ${segmented.segments} segments joined as kept, ${framesReused} frames`]),
    `read ${stats.hits} · drew ${stats.misses}`,
    ...(stats.changed + stats.segments.changed === 0
      ? []
      : [`${stats.changed + stats.segments.changed} whose sources, filters or videos changed`]),
    ...(stats.unkept === 0 ? [] : [`${stats.unkept} not kept, their inputs could not be verified before drawing`]),
    ...(stats.rejected + stats.segments.rejected === 0
      ? []
      : [`${stats.rejected + stats.segments.rejected} unreadable entries made again`]),
    ...(kept === undefined
      ? []
      : [
          `cache ${mib(kept.frames.bytes + kept.segments.bytes)} MiB of ${mib(kept.frames.limit + kept.segments.limit)} MiB`,
        ]),
  ].join(" · ")
  return { json, line }
}

/** What the monitor needs to know of a render before it starts. */
const planOf = Effect.fnUntraced(function* ({
  film,
  prepared,
  shot,
  offset,
  count,
  how,
  shares,
}: {
  readonly film: string
  readonly prepared: Film.Prepared<unknown>
  readonly shot: string | undefined
  readonly offset: number
  readonly count: number
  readonly how: string
  readonly shares: ReadonlyArray<{ readonly from: number; readonly to: number }>
}) {
  const path = yield* Path.Path
  const near = path.relative(path.resolve("."), film)
  const plan: Monitor.Plan = {
    file: near.startsWith("..") ? film : near,
    shot,
    width: prepared.video.width,
    height: prepared.video.height,
    fps: prepared.video.fps,
    how,
    offset,
    count,
    shots: prepared.shots
      .map((span) => ({
        name: span.key,
        from: Math.max(0, span.startFrame - offset),
        to: Math.min(count, span.startFrame + span.durationInFrames - offset),
      }))
      .filter((span) => span.to > span.from),
    shares: shares.map(({ from, to }) => ({ from, to })),
  }
  return plan
})

const audioLines = (audio: Movie.Written["audio"]) => {
  if (audio === undefined) return []
  const level = audio.loudness === null ? "below the loudness gate" : `${audio.loudness.toFixed(1)} LUFS`
  const peak = audio.truePeak === null ? "silent" : `true peak ${audio.truePeak.toFixed(1)} dBTP`
  const gain =
    audio.attenuationDb === 0 || audio.target?.warning !== undefined
      ? ""
      : ` · turned down ${audio.attenuationDb.toFixed(1)} dB after checking the encoded peak`
  return [`Audio · ${level} · ${peak}${gain}`, ...(audio.target?.warning === undefined ? [] : [audio.target.warning])]
}

/** The card a render leaves on a terminal: its barcode, the file, and where the time went. */
const renderedOf = (
  render: Screen.Render,
  spent: Pick<Shown.Rendered, "spent" | "slowest" | "parts" | "prepareParts" | "findings">,
  facts: {
    readonly performanceLines: ReadonlyArray<string>
    readonly written: Shown.Rendered["written"]
    readonly audio: Movie.Written["audio"]
    readonly milliseconds: number
    readonly prepareMs: number
    readonly sceneMs: number
    readonly rasterMs: number
    readonly ffmpeg: { readonly cpuSeconds: number; readonly wallSeconds: number } | undefined
    readonly processes: number
    readonly memory: number | undefined
    readonly cpu: Shown.Rendered["cpu"]
  },
): Effect.Effect<Cards.Shown> =>
  Effect.succeed({
    _tag: "Rendered",
    count: render.count,
    fps: render.fps,
    width: render.width,
    height: render.height,
    shots: render.shots,
    colors: Array.from(render.colors),
    written: facts.written,
    audio: audioLines(facts.audio),
    performanceLines: facts.performanceLines,
    milliseconds: facts.milliseconds,
    prepareMs: facts.prepareMs,
    sceneMs: facts.sceneMs,
    rasterMs: facts.rasterMs,
    ...(facts.ffmpeg === undefined ? {} : { ffmpeg: facts.ffmpeg }),
    processes: facts.processes,
    ...(facts.memory === undefined ? {} : { memory: facts.memory }),
    ...(facts.cpu === undefined ? {} : { cpu: facts.cpu }),
    ...spent,
  })

export const render = Command.make(
  "render",
  {
    ...sourceArgs,
    measure: Flag.Boolean("measure").pipe(
      Flag.withDescription("Redraw every frame alone after encoding and report median and p95 GPU times per shot"),
      Flag.withDefault(false),
    ),
    shot: namedShot,
    range,
    output: moviePath,
    concurrency,
    silent,
    loudness,
    processes,
    incremental,
    videoEncoder,
    crf,
    maxBitrate,
  },
  Effect.fn("CLI.render")(
    function* ({
      film,
      measure,
      input,
      nest,
      output,
      shot,
      range,
      concurrency,
      silent,
      loudness,
      processes,
      incremental,
      videoEncoder: requestedEncoder,
      crf: requestedCrf,
      maxBitrate: requestedMaxBitrate,
    }) {
      const videoEncoder = Option.getOrUndefined(requestedEncoder)
      const videoCrf = Option.getOrUndefined(requestedCrf)
      const videoMaxBitrate = Option.getOrUndefined(requestedMaxBitrate)
      if (soundOnly(output)) {
        if (videoEncoder !== undefined) {
          return yield* new Movie.EncoderError({
            reason: new Movie.EncoderRequiresMp4Error({ output, encoder: videoEncoder }),
          })
        }
        if (videoCrf !== undefined || videoMaxBitrate !== undefined) {
          const option = videoCrf !== undefined ? "crf" : "maxBitrate"
          return yield* new Movie.EncoderError({
            reason: new Movie.UnsupportedEncodingOptionError({ output, option, format: "wav" }),
          })
        }
      } else {
        yield* Encoding.decodeOutput(output, { encoder: videoEncoder, crf: videoCrf, maxBitrate: videoMaxBitrate })
      }
      const record = soundOnly(output) ? undefined : yield* RenderRecord.begin(output)
      // The CPU loading corte took, which the render's isn't.
      const cpuBefore = yield* Monitor.cpuTime
      // What preparing and each frame are made of, from the spans corte opens round them.
      const measured = yield* CliMeasure.make
      const [prepTime, { prepared, selected, span, edit }] = yield* Effect.timed(
        Monitor.spinning(
          `preparing ${film}`,
          Effect.gen(function* () {
            const edit = record === undefined ? undefined : yield* RenderRecord.open(film, input, nest)
            const prepared = edit?.prepared ?? (yield* prepare(film, input, nest))
            const span = Option.isSome(range) ? yield* Position.toSpan(range.value, prepared.video.fps) : undefined
            const selected = yield* MovieInternal.select(prepared, { shot: Option.getOrUndefined(shot), span })
            return { prepared, selected, span, edit }
          }),
        ).pipe(Effect.withTracer(measured.tracer)),
      )
      const { width, height, fps, durationInFrames } = prepared.video
      const count = selected?.durationInFrames ?? durationInFrames
      const offset = selected?.startFrame ?? 0
      const named = Option.getOrUndefined(shot)
      const prepareMs = Duration.toMillis(prepTime)
      // The PCM mix before encoding. No picture is drawn.
      if (record === undefined || edit === undefined) {
        if (silent) return yield* new NoSoundToWriteError({ output, silent })
        const options = { output, segment: selected, loudness: Option.getOrUndefined(loudness) }
        const [mixTime, audio] = yield* Effect.timed(
          Effect.gen(function* () {
            const wav = yield* Parts.writeWav(prepared, options)
            if (wav === undefined) return yield* new NoSoundToWriteError({ output, silent })
            return wav.measure()
          }),
        )
        const milliseconds = prepareMs + Duration.toMillis(mixTime)
        return yield* say({ output, audio, seconds: rounded(count / fps, 3), milliseconds: Math.round(milliseconds) }, [
          `Wrote ${output} · the sound alone · ${seconds(milliseconds)} total`,
          ...audioLines(audio),
        ])
      }
      const [rasterizerTime, rendering] = yield* Effect.timed(Layer.build(rasterizerFor(prepared.video)))
      const prepMs = prepareMs + Duration.toMillis(rasterizerTime)
      const encoding: Movie.EncodingOptions =
        videoEncoder === "h264_videotoolbox"
          ? { encoder: "h264_videotoolbox", maxBitrate: videoMaxBitrate }
          : { encoder: videoEncoder, crf: videoCrf, maxBitrate: videoMaxBitrate }
      const options: Movie.RenderOptions = {
        output,
        shot: named,
        span,
        incremental,
        processes,
        audio: !silent,
        loudness: Option.getOrUndefined(loudness),
        ...encoding,
        concurrency: Option.getOrUndefined(concurrency),
      }
      const { shares, concurrency: parallel } = yield* MovieInternal.plan(count, prepared.video, options)
      const { info: device } = Context.get(rendering, Rasterizer.Device)
      const how = shares.length > 1 ? `${shares.length} processes × ${parallel}` : `${parallel} at once`
      const plan = yield* planOf({ film, prepared, shot: named, offset, count, how, shares })
      const transparent = MovieInternal.transparent(MovieInternal.formatOf(output) ?? "mp4")
      const draw = (temporary: string) =>
        Monitor.watch(plan, (monitor) =>
          Effect.gen(function* () {
            if (monitor.mode === "lines") {
              yield* Console.error(
                `Rendering ${named === undefined ? "" : `${named} · `}${count} frames · ${width}×${height} at ${Rate.format(fps)} · ${how}`,
              )
            }
            // Pass through the displayed limit so changing memory pressure can't change the plan.
            const last = yield* Movie.streamRender(prepared, {
              ...options,
              output: temporary,
              concurrency: parallel,
            }).pipe(
              Stream.onStart(monitor.begin),
              Stream.tap(
                Movie.Progress.match({
                  SoundMixed: () => monitor.begin,
                  Drawn: (frame) =>
                    monitor
                      .drawn({
                        lane: frame.lane,
                        index: frame.index,
                        origin: frame.origin,
                        color: Number.parseInt(frame.color.slice(1), 16),
                        sceneMs: frame.sceneMs,
                        rasterMs: frame.rasterMs,
                        parts: measured.take(frame.frame),
                        ...frame.worker,
                        ...Option.match(frame.thumbnail, {
                          onNone: () => ({}),
                          onSome: (thumbnail) => ({ picture: { ...thumbnail, transparent } }),
                        }),
                      })
                      .pipe(
                        Effect.andThen(
                          frame.done === frame.count ? monitor.phase("FFmpeg is finishing the file") : Effect.void,
                        ),
                      ),
                  Written: () => Effect.void,
                }),
              ),
              Stream.runLast,
              Effect.withTracer(measured.tracer),
              Effect.provide(rendering),
            )
            if (Option.isNone(last) || last.value._tag !== "Written") return yield* Effect.die("Missing render result")
            return last.value
          }),
        )
      const { result, render } = yield* RenderRecord.publish(record, output, edit, offset, count, draw)
      const { wallMs } = result
      const encoder =
        result.encoder.cpuMs > 0
          ? { cpuSeconds: result.encoder.cpuMs / 1000, wallSeconds: result.encoder.wallMs / 1000 }
          : undefined
      const childCpu =
        result.sceneProcesses > 1 ? render.spent.cpuMs.reduce((sum, value) => sum + Math.max(0, value), 0) : 0
      const cpu = { ms: (yield* Monitor.cpuTime) - cpuBefore + childCpu, cores: yield* coresHere }
      const childMemory =
        result.sceneProcesses > 1
          ? render.lanes.reduce((sum, lane) => {
              let most = 0
              for (let index = lane.from; index < lane.to; index++) {
                most = Math.max(most, render.spent.rssMiB[index] ?? 0)
              }
              return sum + most
            }, 0)
          : 0
      const rss = (yield* peakRssMiB) + childMemory
      const onThreads = new Map(yield* SourceThreads.Drawn)
      const onMainThread = new Map(yield* SourceThreads.Kept)
      const breakdown = Screen.breakdown(render)
      const cache = result.incremental
      const reusing = cache === undefined ? undefined : reusedOf(cache.stats, cache.kept, count, cache.segmented)
      const alone = yield* Monitor.spinning(
        "measuring the slowest frame alone",
        aloneOf(prepared, breakdown, measure).pipe(Effect.provide(rendering)),
      )
      const cadence = Performance.cadence(render, prepMs)
      const gpuShots = measure
        ? yield* Monitor.spinning(
            "profiling GPU steps by shot",
            Performance.perShot(prepared, render).pipe(Effect.provide(rendering)),
          )
        : undefined
      const found = Findings.findings({
        ...(yield* commandsOf(film, yield* coresHere)),
        processes: result.processes,
        splits: MovieInternal.formatOf(output) !== "gif",
        cores: yield* coresHere,
        milliseconds: prepMs + wallMs,
        prepareMs: prepMs,
        prepareParts: measured.prepared(),
        breakdown,
        render,
        alone,
        onMainThread,
      })
      const weights = yield* weightsOf(output, render)
      const spent = spentOf(breakdown, measured.prepared(), yield* contentsOf(prepared, breakdown), found, weights)
      const file = yield* written(output)
      const fileBytes = result.bytes ?? file.size
      const fileBitrateKbps =
        result.bitrateKbps ??
        (fileBytes !== undefined && count > 0 && fps > 0 ? Math.round((fileBytes * 8 * fps) / count / 1000) : undefined)
      const videoBitrateKbps =
        weights !== undefined && count > 0 && fps > 0
          ? Math.round((weights.reduce((sum, weight) => sum + weight.bytes, 0) * 8 * fps) / count / 1000)
          : undefined
      const performanceLines = [
        ...(cadence === undefined
          ? []
          : [
              `First frame ${cadence.firstFrameMs}ms${cadence.sustainedFps === undefined ? "" : ` · sustained ${cadence.sustainedFps} fps`}`,
            ]),
        ...(gpuShots ?? []).map(
          (s) =>
            `${s.shot} · ${s.frames} frames · GPU median/p95 ms · ${s.steps.map((t) => `${t.step} ${t.medianMs}/${t.p95Ms}`).join(" · ") || "no timed passes"}${s.untimedFrames ? ` · ${s.untimedFrames} untimed` : ""}`,
        ),
      ]
      yield* answer(
        {
          output,
          ...(fileBytes === undefined ? {} : { bytes: fileBytes }),
          ...(fileBitrateKbps === undefined ? {} : { bitrateKbps: fileBitrateKbps }),
          ...(videoBitrateKbps === undefined ? {} : { videoBitrateKbps }),
          ...(result.audio === undefined ? {} : { audio: result.audio }),
          seconds: (prepMs + wallMs) / 1000,
          prepareSeconds: prepMs / 1000,
          sceneSeconds: render.sceneMs / 1000,
          rasterSeconds: render.rasterMs / 1000,
          drawnOn: CliMeasure.drawnOn(device),
          ...cpuJson(cpu, prepMs + wallMs),
          ...(encoder === undefined ? {} : { ffmpeg: encoder }),
          ...(onThreads.size === 0 ? {} : { sourcesOnThreads: Object.fromEntries(onThreads) }),
          ...(onMainThread.size === 0 ? {} : { sourcesOnMainThread: Object.fromEntries(onMainThread) }),
          processes: result.processes,
          concurrency: result.concurrency,
          sceneProcesses: result.sceneProcesses,
          peakRssMiB: rss,
          ...(reusing === undefined ? {} : { incremental: reusing.json }),
          ...spent.json,
          ...aloneJson(alone),
          ...cadence,
          ...(gpuShots === undefined ? {} : { gpuShots }),
        },
        [
          `Wrote ${output}${fileBytes === undefined ? "" : ` · ${Screen.bytes(fileBytes)}`}${fileBitrateKbps === undefined ? "" : ` · ${Screen.bitrate(fileBitrateKbps)}`} · ${seconds(prepMs + wallMs)} total`,
          ...audioLines(result.audio),
          `Prepare ${seconds(prepMs)} · scene ${seconds(render.sceneMs)} · raster ${seconds(render.rasterMs)}`,
          CliMeasure.drawnOnLine(device),
          ...(reusing === undefined ? [] : [reusing.line]),
          ...(encoder === undefined
            ? []
            : [
                `FFmpeg ${encoder.cpuSeconds.toFixed(3)}s CPU · ${encoder.wallSeconds.toFixed(3)}s wall (includes input wait)`,
              ]),
          ...(onThreads.size === 0
            ? []
            : [
                `Drawn on threads: ${Array.from(onThreads, ([source, frames]) => `${source} ${frames} frames`).join(", ")}`,
              ]),
          cpuLine(cpu, prepMs + wallMs),
          `Bun peak RSS: ${rss.toFixed(1)} MiB`,
          ...performanceLines,
          ...spent.lines,
        ],
        renderedOf(render, spent.card, {
          performanceLines,
          written: file,
          audio: result.audio,
          milliseconds: prepMs + wallMs,
          prepareMs: prepMs,
          sceneMs: render.sceneMs,
          rasterMs: render.rasterMs,
          ffmpeg: encoder,
          processes: result.processes,
          memory: rss,
          cpu,
        }),
      )
    },
    (effect, { film, concurrency, output }) =>
      effect.pipe(
        Effect.provide(SourceThreads.layer(film, Option.getOrUndefined(concurrency))),
        Effect.scoped,
        (rendering) => answeringWith(rendering, { output }),
      ),
  ),
).pipe(
  Command.withDescription("Export a film to MP4, MOV, WebM or GIF with FFmpeg, or its sound alone to WAV"),
  Command.withExamples([
    { command: "corte render Film.ts --output out/film.mp4", description: "The whole film" },
    {
      command: "corte render Film.ts --output out/film.mp4 --crf 20 --max-bitrate 12M",
      description: "Encoded once for web or X with a bitrate cap",
    },
    {
      command: "corte render Film.ts --shot title --silent --output out/title.mp4",
      description: "One shot, without sound",
    },
    {
      command: "corte render Film.ts --output out/film.mp4 --incremental --json",
      description: "A revision, reusing the frames earlier renders drew that are the same",
    },
    {
      command: "corte render Film.ts --output out/film.mp4 --processes 4 --json",
      description: "In four processes, for frames built in TypeScript",
    },
    {
      command: "corte render Film.ts --output out/mix.wav",
      description: "The sound alone, mixed as the movie would carry it, in a fraction of the time",
    },
  ]),
)
