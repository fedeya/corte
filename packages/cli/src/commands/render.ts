import * as Console from "effect/Console"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as CliError from "effect/cli/CliError"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import type * as Composition from "@corte/core/Composition"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Rate from "@corte/core/internal/rate"
import * as Movie from "@corte/core/Movie"
import * as Rasterizer from "@corte/core/Rasterizer"
import { answer, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import type * as Shown from "../terminal/shown.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import * as Screen from "../terminal/screen.ts"
import { backend, namedScene, range, sourceArgs } from "../flags.ts"
import { prepare, rasterizer } from "../film.ts"
import * as SourceThreads from "../sources/threads.ts"

const moviePath = Flag.File("output").pipe(
  Flag.withSchema(Schema.String.check(Schema.isPattern(/\.(mp4|mov|webm|gif)$/i))),
  Flag.withDescription(
    "Path for the movie: .mp4 (H.264), .mov (ProRes 4444, keeps alpha), .webm (VP9, keeps alpha) or .gif",
  ),
)
const concurrency = Flag.Int("concurrency").pipe(
  Flag.withSchema(Movie.Concurrency),
  Flag.withDescription("Frames built and rasterized at once (default: one per core); they still reach FFmpeg in order"),
  Flag.optional,
)
const silent = Flag.Boolean("silent").pipe(Flag.withDescription("Leave the sound out"), Flag.withDefault(false))
const processes = Flag.Int("processes").pipe(
  Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }))),
  Flag.withDescription(
    "Render in this many processes, each its share of the frames, then join them without encoding again: " +
      "for frames built in TypeScript, such as sources of pixels, which one process builds one at a time",
  ),
  Flag.withDefault(1),
)

const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(3)}s`
const rounded = (value: number, places: number) => Number(value.toFixed(places))

/**
 * Where a render's time went, as `--json` gives it and as lines: each scene's frames in the order
 * they play, how fast they came and what one cost, building its scene and rasterizing it; and the
 * frames that cost the most, for `corte frame --at` to look at.
 */
const spentOf = (render: Screen.Render) => {
  const { shots, slowest } = Screen.breakdown(render)
  const drawn = shots.filter((shot) => shot.frames > 0)
  const scenes = drawn.map((shot) => ({
    name: shot.name,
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
  }))
  const slowestFrames = slowest.map((frame) => ({
    frame: frame.frame,
    ...(frame.shot === undefined ? {} : { scene: frame.shot }),
    sceneMs: rounded(frame.sceneMs, 1),
    rasterMs: rounded(frame.rasterMs, 1),
  }))
  const width = Math.max(0, ...scenes.map((scene) => scene.name.length))
  const lines = [
    ...scenes.map(
      (scene) =>
        `${scene.name.padEnd(width)}  ${scene.frames} frames · ${scene.fps} fps · scene ${scene.sceneMsPerFrame}ms + raster ${scene.rasterMsPerFrame}ms a frame · ${scene.coresBusy} cores busy · ${scene.rssMiB} MiB`,
    ),
    ...(slowestFrames.length === 0
      ? []
      : [
          `Slowest frames: ${slowestFrames
            .map(
              (frame) =>
                `${frame.frame}${frame.scene === undefined ? "" : ` (${frame.scene})`} scene ${frame.sceneMs}ms + raster ${frame.rasterMs}ms`,
            )
            .join(" · ")}`,
        ]),
  ]
  return { json: { scenes, slowestFrames }, lines, card: { spent: shots, slowest } }
}
const peakRssMiB = Effect.sync(() => process.resourceUsage().maxRSS / 1024)
/** The machine's cores, for how many of them a render kept busy. */
const coresHere = Effect.sync(() => Math.max(1, globalThis.navigator?.hardwareConcurrency ?? 1))

/**
 * A render split among `processes` children of this command, each its share of the frames, without
 * sound: then the parts joined in order, with the soundtrack mixed once and laid under them. Each
 * process builds its frames on a thread of its own, which is what frames built in TypeScript need.
 */
const inProcesses = Effect.fnUntraced(function* ({
  composition,
  input,
  output,
  nest,
  scene,
  span,
  silent,
  processes,
  backend,
  concurrency,
  prepared,
  count,
  offset,
  prepareMs,
  cpuBefore,
}: {
  readonly composition: string
  readonly input: Option.Option<unknown>
  readonly output: string
  readonly nest: string | undefined
  readonly scene: string | undefined
  readonly span: Movie.Span | undefined
  readonly silent: boolean
  readonly processes: number
  readonly backend: Rasterizer.Backend
  readonly concurrency: number | undefined
  readonly prepared: Composition.Prepared<unknown>
  readonly count: number
  readonly offset: number
  readonly prepareMs: number
  /** The CPU the process had used before preparing: loading corte isn't the render's. */
  readonly cpuBefore: number
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const started = yield* Effect.clockWith((clock) => clock.currentTimeMillis)
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-render-" })
  const extension = path.extname(output)
  const sound = path.join(directory, "soundtrack.wav")
  const inputFile = Option.isSome(input) ? path.join(directory, "input.json") : undefined
  if (Option.isSome(input) && inputFile !== undefined) yield* fs.writeFileString(inputFile, JSON.stringify(input.value))
  // A part is told its frames as `--range` reads them: from the scene's start when it's given
  // `--scene`, from the film's otherwise; `offset` is where they are in the film.
  const asked = span?.startFrame ?? 0
  const shares = Math.min(processes, count)
  const parts = Array.from({ length: shares }, (_, index) => {
    const from = Math.floor((count * index) / shares)
    const to = Math.floor((count * (index + 1)) / shares)
    return { index, from, to, file: path.join(directory, `part-${String(index).padStart(3, "0")}${extension}`) }
  })
  const cores = yield* MovieInternal.defaultConcurrency
  const each = concurrency ?? Math.max(1, Math.round(cores / shares))
  const [runtime, script] = yield* Effect.sync(() => [process.execPath, process.argv[1] ?? ""] as const)
  const plan = yield* planOf({
    composition,
    prepared,
    scene,
    offset,
    count,
    how: `${backend} · ${shares} processes × ${each}`,
    shares: parts,
  })
  const { render } = yield* Monitor.watch(
    plan,
    Effect.fnUntraced(function* (monitor) {
      if (monitor.mode === "lines") {
        yield* Console.error(
          `Rendering ${scene === undefined ? "" : `${scene} · `}${count} frames in ${shares} processes · ${each} at once each`,
        )
      }
      // The sound first, mixed once for every part, then laid under them when they're joined.
      yield* monitor.phase("mixing the sound")
      const mixed = silent
        ? false
        : yield* Movie.soundtrack(prepared, {
            output: sound,
            ...(scene === undefined ? {} : { scene }),
            ...(span === undefined ? {} : { span }),
          })
      yield* monitor.phase(undefined)
      yield* Effect.forEach(
        parts,
        Effect.fnUntraced(function* ({ index, from, to, file }) {
          const label = `[${index + 1}/${shares}]`
          const child = yield* spawner.spawn(
            ChildProcess.make(
              runtime,
              [
                script,
                "render",
                composition,
                "--output",
                file,
                "--backend",
                backend,
                "--silent",
                "--range",
                `${asked + from}:${asked + to}`,
                "--concurrency",
                String(each),
                ...(nest === undefined ? [] : ["--nest", nest]),
                ...(scene === undefined ? [] : ["--scene", scene]),
                ...(inputFile === undefined ? [] : ["--input", inputFile]),
              ],
              { stdout: "ignore", env: { [Monitor.partVariable]: "1" }, extendEnv: true },
            ),
          )
          // The part's frames, as it reports them; anything else it says, passed on.
          const tail: Array<string> = []
          yield* child.stderr.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.runForEach((line) => {
              const read = Monitor.readPart(line)
              if (read._tag === "Frame") {
                return monitor.drawn({
                  lane: index,
                  index: from + read.index,
                  color: read.color < 0 ? undefined : read.color,
                  sceneMs: read.sceneMs,
                  rasterMs: read.rasterMs,
                  waitMs: read.waitMs,
                  cpuMs: read.cpuMs,
                  rssMiB: read.rssMiB,
                })
              }
              if (read._tag === "Picture") return monitor.picture(index, read.picture)
              tail.push(read.line)
              if (tail.length > 12) tail.shift()
              return Console.error(`${label} ${read.line}`)
            }),
          )
          const code = yield* child.exitCode
          if (code !== 0) {
            return yield* new CliError.UserError({
              userMessage: `Part ${index + 1} of ${shares}, frames ${offset + from} to ${offset + to}, failed:\n${tail.join("\n")}`,
              cause: code,
            })
          }
        }, Effect.scoped),
        { concurrency: shares, discard: true },
      )
      const [first, ...rest] = parts.map(({ file }) => file)
      if (first === undefined) return yield* new CliError.UserError({ userMessage: "Nothing to render", cause: count })
      yield* monitor.phase(`joining ${shares} parts${mixed === true ? " over the sound" : ""}`)
      yield* Movie.join([first, ...rest], { output, soundtrack: mixed === true ? sound : undefined })
    }),
  )
  const finished = yield* Effect.clockWith((clock) => clock.currentTimeMillis)
  const milliseconds = finished - started + prepareMs
  const spent = spentOf(render)
  // This process's CPU and memory, and its parts': the CPU each used drawing, and the most memory
  // each held, added up as if they peaked at once.
  const cpuMs =
    (yield* Monitor.cpuTime) - cpuBefore + render.spent.cpuMs.reduce((sum, each) => sum + Math.max(0, each), 0)
  const partsMiB = render.lanes.reduce((sum, lane) => {
    let most = 0
    for (let index = lane.from; index < lane.to; index++) most = Math.max(most, render.spent.rssMiB[index] ?? 0)
    return sum + most
  }, 0)
  const memory = (yield* peakRssMiB) + partsMiB
  const cpu = { ms: cpuMs, cores: yield* coresHere }
  yield* answer(
    {
      output,
      seconds: milliseconds / 1000,
      prepareSeconds: prepareMs / 1000,
      sceneSeconds: render.sceneMs / 1000,
      rasterSeconds: render.rasterMs / 1000,
      ...cpuJson(cpu, milliseconds),
      peakRssMiB: memory,
      processes: shares,
      ...spent.json,
    },
    [
      `Wrote ${output} · ${seconds(finished - started)} in ${shares} processes`,
      `Prepare ${seconds(prepareMs)} · scene ${seconds(render.sceneMs)} · raster ${seconds(render.rasterMs)}`,
      cpuLine(cpu, milliseconds),
      `Peak RSS, the parts' added: ${memory.toFixed(1)} MiB`,
      ...spent.lines,
    ],
    renderedOf(render, spent.card, {
      output,
      milliseconds,
      prepareMs,
      sceneMs: render.sceneMs,
      rasterMs: render.rasterMs,
      ffmpeg: undefined,
      processes: shares,
      memory,
      cpu,
    }),
  )
})

/** The CPU a render used, every thread's of its processes, and how many of the cores that kept busy. */
const cpuJson = (cpu: { readonly ms: number; readonly cores: number }, milliseconds: number) => ({
  cpuSeconds: rounded(cpu.ms / 1000, 3),
  cores: cpu.cores,
  coresBusy: rounded(cpu.ms / Math.max(1, milliseconds), 2),
})

const cpuLine = (cpu: { readonly ms: number; readonly cores: number }, milliseconds: number) => {
  const { cpuSeconds, coresBusy } = cpuJson(cpu, milliseconds)
  return `Bun CPU ${cpuSeconds}s · ${coresBusy} of ${cpu.cores} cores busy`
}

/** What the monitor needs to know of a render before it starts. */
const planOf = Effect.fnUntraced(function* ({
  composition,
  prepared,
  scene,
  offset,
  count,
  how,
  shares,
}: {
  readonly composition: string
  readonly prepared: Composition.Prepared<unknown>
  readonly scene: string | undefined
  readonly offset: number
  readonly count: number
  readonly how: string
  readonly shares: ReadonlyArray<{ readonly from: number; readonly to: number }>
}) {
  const path = yield* Path.Path
  const near = path.relative(path.resolve("."), composition)
  const plan: Monitor.Plan = {
    file: near.startsWith("..") ? composition : near,
    scene,
    width: prepared.video.width,
    height: prepared.video.height,
    fps: prepared.video.fps,
    how,
    offset,
    count,
    shots: prepared.scenes
      .map((shot) => ({
        name: shot.name,
        from: Math.max(0, shot.startFrame - offset),
        to: Math.min(count, shot.startFrame + shot.durationInFrames - offset),
      }))
      .filter((shot) => shot.to > shot.from),
    shares: shares.map(({ from, to }) => ({ from, to })),
  }
  return plan
})

/** The card a render leaves on a terminal: its barcode, the file, and where the time went. */
const renderedOf = Effect.fnUntraced(function* (
  render: Screen.Render,
  spent: Pick<Shown.Rendered, "spent" | "slowest">,
  facts: {
    readonly output: string
    readonly milliseconds: number
    readonly prepareMs: number
    readonly sceneMs: number
    readonly rasterMs: number
    readonly ffmpeg: { readonly cpuSeconds: number; readonly wallSeconds: number } | undefined
    readonly processes: number
    readonly memory: number | undefined
    readonly cpu: Shown.Rendered["cpu"]
  },
) {
  const card: Cards.Shown = {
    _tag: "Rendered",
    count: render.count,
    fps: render.fps,
    width: render.width,
    height: render.height,
    shots: render.shots,
    colors: Array.from(render.colors),
    written: yield* written(facts.output),
    milliseconds: facts.milliseconds,
    prepareMs: facts.prepareMs,
    sceneMs: facts.sceneMs,
    rasterMs: facts.rasterMs,
    ...(facts.ffmpeg === undefined ? {} : { ffmpeg: facts.ffmpeg }),
    processes: facts.processes,
    ...(facts.memory === undefined ? {} : { memory: facts.memory }),
    ...(facts.cpu === undefined ? {} : { cpu: facts.cpu }),
    ...spent,
  }
  return card
})

export const render = Command.make(
  "render",
  { ...sourceArgs, scene: namedScene, range, output: moviePath, backend, concurrency, silent, processes },
  Effect.fn("CLI.render")(
    function* ({
      composition,
      input,
      nest,
      output,
      scene,
      range,
      concurrency,
      silent,
      processes,
      backend: backendName,
    }) {
      // The CPU loading corte took, which the render's isn't.
      const cpuBefore = yield* Monitor.cpuTime
      const [prepTime, { prepared, selected, span }] = yield* Effect.timed(
        Monitor.spinning(
          `preparing ${composition}`,
          Effect.gen(function* () {
            const prepared = yield* prepare(composition, input, nest)
            const span = Option.isSome(range) ? yield* Position.toSpan(range.value, prepared.video.fps) : undefined
            const selected = yield* MovieInternal.select(prepared, { scene: Option.getOrUndefined(scene), span })
            return { prepared, selected, span }
          }),
        ),
      )
      const { width, height, fps, durationInFrames } = prepared.video
      const count = selected?.durationInFrames ?? durationInFrames
      const offset = selected?.startFrame ?? 0
      const named = Option.getOrUndefined(scene)
      const prepMs = Duration.toMillis(prepTime)
      if (processes > 1 && !output.toLowerCase().endsWith(".gif")) {
        return yield* inProcesses({
          composition,
          input,
          output,
          nest: Option.getOrUndefined(nest),
          scene: named,
          span,
          silent,
          processes,
          backend: backendName,
          concurrency: Option.getOrUndefined(concurrency),
          prepared,
          count,
          offset,
          prepareMs: prepMs,
          cpuBefore,
        })
      }
      const parallel = Option.getOrUndefined(concurrency) ?? (yield* MovieInternal.defaultConcurrency)
      const { backend } = yield* Rasterizer.Rasterizer
      const plan = yield* planOf({
        composition,
        prepared,
        scene: named,
        offset,
        count,
        how: `${backend} · ${parallel} at once`,
        shares: [{ from: 0, to: count }],
      })
      const selection = { scene: named, span }
      const transparent = MovieInternal.transparent(MovieInternal.formatOf(output) ?? "mp4")
      // Movie.render, with the monitor watching each frame on its way to FFmpeg.
      const {
        result: [wallTime, encoder],
        render,
      } = yield* Monitor.watch(plan, (monitor) =>
        Effect.gen(function* () {
          if (monitor.mode === "lines") {
            yield* Console.error(
              `Rendering ${named === undefined ? "" : `${named} · `}${count} frames · ${width}×${height} at ${Rate.format(fps)} · ${backend} · ${parallel} at once`,
            )
          }
          return yield* Effect.timed(
            Movie.frames(prepared, { ...selection, concurrency: parallel, transparent }).pipe(
              // A frame's wait starts once the encoder takes frames, after it has mixed the sound.
              Stream.onStart(monitor.begin),
              Stream.tap((frame) =>
                monitor
                  .drawn({
                    lane: 0,
                    index: frame.index,
                    picture: { width, height, rgba: frame.rgba, transparent: frame.transparent },
                    sceneMs: frame.sceneMs,
                    rasterMs: frame.rasterMs,
                  })
                  .pipe(
                    Effect.andThen(
                      frame.index + 1 === frame.count ? monitor.phase("FFmpeg is finishing the file") : Effect.void,
                    ),
                  ),
              ),
              Stream.run(Movie.sink(prepared, { ...selection, output, audio: !silent })),
              // The encoder takes as many threads as frames are in flight: this process's share of the cores.
              Effect.provideService(MovieInternal.FramesInFlight, parallel),
            ),
          )
        }),
      )
      const wallMs = Duration.toMillis(wallTime)
      const rss = yield* peakRssMiB
      // Sources slow enough to draw on threads, and how many of their frames did.
      const onThreads = yield* SourceThreads.Drawn
      const spent = spentOf(render)
      const cpu = { ms: (yield* Monitor.cpuTime) - cpuBefore, cores: yield* coresHere }
      yield* answer(
        {
          output,
          seconds: (prepMs + wallMs) / 1000,
          prepareSeconds: prepMs / 1000,
          sceneSeconds: render.sceneMs / 1000,
          rasterSeconds: render.rasterMs / 1000,
          ...cpuJson(cpu, prepMs + wallMs),
          ...(encoder === undefined ? {} : { ffmpeg: encoder }),
          ...(onThreads.size === 0 ? {} : { sourcesOnThreads: Object.fromEntries(onThreads) }),
          peakRssMiB: rss,
          ...spent.json,
        },
        [
          `Wrote ${output} · ${seconds(prepMs + wallMs)} total`,
          `Prepare ${seconds(prepMs)} · scene ${seconds(render.sceneMs)} · raster ${seconds(render.rasterMs)}`,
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
          ...spent.lines,
        ],
        renderedOf(render, spent.card, {
          output,
          milliseconds: prepMs + wallMs,
          prepareMs: prepMs,
          sceneMs: render.sceneMs,
          rasterMs: render.rasterMs,
          ffmpeg: encoder,
          processes: 1,
          memory: rss,
          cpu,
        }),
      )
    },
    (effect, { backend, composition, concurrency }) =>
      effect.pipe(
        Effect.provide([
          rasterizer(backend),
          Movie.Encoder.layer,
          SourceThreads.layer(composition, Option.getOrUndefined(concurrency)),
        ]),
        Effect.scoped,
        answering,
      ),
  ),
).pipe(
  Command.withDescription("Export a composition to MP4, MOV, WebM or GIF with FFmpeg"),
  Command.withExamples([
    { command: "corte render Film.ts --output out/film.mp4", description: "The whole film" },
    {
      command: "corte render Film.ts --scene title --silent --output out/title.mp4",
      description: "One shot, without sound",
    },
    {
      command: "corte render Film.ts --output out/film.mp4 --processes 4 --json",
      description: "In four processes, for frames built in TypeScript",
    },
  ]),
)
