import * as BunHttpServer from "@effect/platform-bun/BunHttpServer"
import * as Cause from "effect/Cause"
import * as Config from "effect/Config"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Stdio from "effect/Stdio"
import * as Stream from "effect/Stream"
import * as HttpRouter from "effect/http/HttpRouter"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Film from "@corte/core/Film"
import * as FilmSound from "@corte/core/internal/film-sound"
import * as Rate from "@corte/core/internal/rate"
import * as Movie from "@corte/core/Movie"
import type { Canvas } from "@corte/core/Rasterizer"
import * as Scene from "@corte/core/Scene"
import { page } from "./page.ts"

const Scale = Schema.FiniteFromString.check(Schema.isBetween({ minimum: 0.1, maximum: 1 }))
const decodeScale = Schema.decodeUnknownEffect(Scale)
const decodeIndex = Schema.decodeUnknownEffect(Schema.FiniteFromString.pipe(Schema.decodeTo(Film.FrameIndex)))

const describe = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
const failure = (cause: unknown) => HttpServerResponse.text(describe(cause), { status: 500 })
const encoder = new TextEncoder()

/** Set in the server process that `bun --watch` restarts on every change. */
export const serverFlag = "CORTE_PREVIEW_SERVER"

/** Whether this process is that server, read from the environment as config: absent, it isn't. */
export const isServer = Config.Boolean(serverFlag).pipe(Config.withDefault(false))

// A restarted preview cannot read the pipe twice. Keep its contents private and
// outside the process arguments for the lifetime of the watcher.
export const watchArgs = Effect.fnUntraced(function* (args: ReadonlyArray<string>, input: Option.Option<Schema.Json>) {
  if (Option.isNone(input)) return args
  const at = args.findIndex((word, index) => word === "--input=-" || (word === "--input" && args[index + 1] === "-"))
  if (at < 0) return args
  const fs = yield* FileSystem.FileSystem
  const file = yield* fs.makeTempFileScoped({ suffix: ".json" })
  yield* fs.writeFileString(file, JSON.stringify(input.value))
  const end = args[at] === "--input" ? at + 2 : at + 1
  return [...args.slice(0, at), "--input", file, ...args.slice(end)]
})

/**
 * Runs the preview server under `bun --watch`, which restarts it whenever the film or a
 * module it imports changes; the page reconnects and redraws.
 */
export const watch = Effect.fn("CLI.preview.watch")(function* (options: {
  readonly input: Option.Option<Schema.Json>
  readonly json: boolean
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const args = yield* watchArgs(yield* Stdio.Stdio.use(({ args }) => args), options.input)
  // Effect's Stdio gives the command's words, not the runtime or the script that runs it.
  const [runtime, cli] = yield* Effect.sync(() => [process.execPath, process.argv[1] ?? ""] as const)
  const command = ChildProcess.make(runtime, ["--watch", "--no-clear-screen", cli, ...args], {
    env: { [serverFlag]: "1" },
    extendEnv: true,
    stdin: "inherit",
    stdout: options.json ? "pipe" : "inherit",
    stderr: "inherit",
  })
  if (!options.json) return yield* spawner.exitCode(command)
  // `bun --watch` starts the server again on every save, and each start says where to look: the
  // command answers once, with the first, and the restarts' go to stderr.
  const child = yield* spawner.spawn(command)
  yield* Effect.forkScoped(answerOnce(child.stdout.pipe(Stream.decodeText(), Stream.splitLines)))
  return yield* child.exitCode
}, Effect.scoped)

/** The first line to stdout, as the command's answer; every later one to stderr. */
export const answerOnce = <E, R>(lines: Stream.Stream<string, E, R>) =>
  Stream.runForEach(Stream.zipWithIndex(lines), ([line, index]) =>
    index === 0 ? Console.log(line) : Console.error(line),
  )

/** Serves the preview page, the timeline, and every frame drawn by the export's own rasterizer. */
export const serve = Effect.fn("CLI.preview.serve")(function* <E, R>({
  prepare,
  file,
  port,
  json,
}: {
  readonly prepare: Effect.Effect<{ readonly prepared: Film.Prepared<unknown>; readonly canvas: Canvas }, E, R>
  readonly file: string
  readonly port: number
  /** Say where to look as one JSON line on stdout, for an agent, instead of a line for a person. */
  readonly json: boolean
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const build = yield* Effect.sync(() => Date.now().toString(36))
  // A film that fails to load still gets a page, which shows why and reloads when it's fixed.
  const loaded = yield* Effect.exit(prepare)
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-preview-" })
  const soundtrack = Exit.isSuccess(loaded)
    ? yield* Effect.cached(
        Effect.gen(function* () {
          const output = path.join(directory, `${build}.wav`)
          return (yield* Movie.soundtrack(loaded.value.prepared, { output })) ? yield* fs.readFile(output) : undefined
        }),
      )
    : Effect.undefined

  const timeline = Effect.gen(function* () {
    if (Exit.isFailure(loaded)) return yield* HttpServerResponse.json({ error: describe(Cause.squash(loaded.cause)) })
    const { prepared } = loaded.value
    const { timing } = prepared.layout
    return yield* HttpServerResponse.json({
      file,
      build,
      video: prepared.video,
      // The rate as a person reads it, `29.97 fps (30000/1001)`, for the page to show.
      frameRate: Rate.format(prepared.video.fps),
      shots: prepared.shots.map(({ key, startFrame, durationInFrames }) => ({ key, startFrame, durationInFrames })),
      // What the mix leaves out plays at no gain.
      audio: [...timing.sounds, ...timing.lines].some((placed) => !FilmSound.unheard(placed)),
    })
  })

  const frame = Effect.gen(function* () {
    if (Exit.isFailure(loaded)) return failure(Cause.squash(loaded.cause))
    const { prepared, canvas } = loaded.value
    const params = yield* HttpRouter.params
    const search = yield* HttpServerRequest.ParsedSearchParams
    const index = yield* decodeIndex(params["index"])
    const scale = yield* decodeScale(typeof search["scale"] === "string" ? search["scale"] : "1")
    const scene = yield* prepared.sceneAt(index)
    // A half-size preview draws a quarter of the pixels; the picture is the same.
    const sized =
      scale === 1
        ? scene
        : Scene.Frame({
            width: Math.max(1, Math.round(scene.width * scale)),
            height: Math.max(1, Math.round(scene.height * scale)),
            // The root laid out at the frame's size, as it is alone, then scaled from its corner.
            root: Scene.Group({
              width: scene.width,
              height: scene.height,
              layout: { direction: "overlap", fit: "expand" },
              transform: { scale, origin: "start" },
              children: [scene.root],
            }),
          })
    const png = yield* canvas
      .png(sized)
      .pipe(Effect.catchTag(["TextWithoutFontError", "FrameLayoutError"], (error) => Effect.fail(error.inFrame(index))))
    return HttpServerResponse.uint8Array(png, { contentType: "image/png", headers: { "cache-control": "no-store" } })
  }).pipe(Effect.catch((error) => Effect.succeed(failure(error))))

  const audio = soundtrack.pipe(
    Effect.map((bytes) =>
      bytes === undefined
        ? HttpServerResponse.text("This film plays no sound", { status: 404 })
        : HttpServerResponse.uint8Array(bytes, { contentType: "audio/wav", headers: { "cache-control": "no-store" } }),
    ),
    Effect.catch((error) => Effect.succeed(failure(error))),
  )

  // Server-sent events: the build this server is, then a ping now and then. A restart drops the
  // stream, the page reconnects, and a new build tells it to redraw.
  const events = HttpServerResponse.stream(
    Stream.make(`retry: 300\nevent: hello\ndata: ${JSON.stringify({ build })}\n\n`).pipe(
      Stream.concat(Stream.tick("15 seconds").pipe(Stream.map(() => ": ping\n\n"))),
      Stream.map((chunk) => encoder.encode(chunk)),
    ),
    { contentType: "text/event-stream", headers: { "cache-control": "no-cache" } },
  )

  const routes = HttpRouter.use(
    Effect.fnUntraced(function* (router) {
      yield* router.add("GET", "/", HttpServerResponse.text(page, { contentType: "text/html; charset=utf-8" }))
      yield* router.add("GET", "/timeline", timeline.pipe(Effect.catch((error) => Effect.succeed(failure(error)))))
      yield* router.add("GET", "/frame/:index", frame)
      yield* router.add("GET", "/audio.wav", audio)
      yield* router.add("GET", "/events", events)
    }),
  )

  // Listen first: a port in use fails here, before anything says the page is there.
  yield* Layer.build(
    HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
      Layer.provide(BunHttpServer.layer({ port })),
    ),
  )
  const url = `http://localhost:${port}`
  if (json) {
    yield* Console.log(
      JSON.stringify(
        Exit.isSuccess(loaded)
          ? { ok: true, url, file }
          : {
              ok: false,
              code: "film_failed",
              url,
              file,
              message: describe(Cause.squash(loaded.cause)),
              next: "fix it and save: the page redraws",
            },
      ),
    )
  } else {
    yield* Console.error(
      Exit.isSuccess(loaded)
        ? `corte preview · ${file} · ${url}`
        : `corte preview · ${file} failed to load; fix it and save:\n${describe(Cause.squash(loaded.cause))}`,
    )
  }
  // The line above says where to look; a log line per request would bury it.
  return yield* Effect.never
})
