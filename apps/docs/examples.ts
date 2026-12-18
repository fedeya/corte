import { BunFileSystem } from "@effect/platform-bun"
import { Effect, Fiber, FileSystem, Option, Path, Schema, Stream } from "effect"
import type { Connect } from "vite"
import { commandFor, findExamples, layout, ManifestJson, Outcome } from "../../scripts/examples.ts"
import { type ExampleFilm, type ExamplesData, mediaBase } from "./src/examples.ts"

// The Examples page's data, `virtual:corte-docs/examples` (content.ts serves it): every film in the
// repository's examples/, from scripts/examples.ts, which is also what `bun run examples` renders.
// Only `bun run docs` reads what was rendered, out/examples/examples.json, and serves the movies
// and posters there at `mediaBase`, with byte ranges so a movie can be scrubbed. A built site has
// none of them: it lists each film with the command that renders it.

/** The films, each with what out/examples holds of it when `local`, the dev server, may play it. */
export const examplesData = Effect.fn("Examples.data")(function* (repo: string, local: boolean) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const examples = yield* findExamples(repo)
  const manifest = path.join(repo, layout.manifest)
  const rendered =
    local && (yield* fs.exists(manifest))
      ? yield* Schema.decodeEffect(ManifestJson)(yield* fs.readFileString(manifest)).pipe(Effect.option)
      : Option.none()
  const outcomes = new Map(
    Option.match(rendered, { onNone: () => [], onSome: ({ films }) => films.map((film) => [film.path, film.outcome]) }),
  )
  const films = examples.map((example): ExampleFilm => {
    const outcome = outcomes.get(example.path)
    const base = { ...example, command: commandFor(example) }
    if (outcome === undefined) return { ...base, state: { _tag: "Unrendered" } }
    return Outcome.match(outcome, {
      Rendered: (rendered): ExampleFilm => ({
        ...base,
        state: {
          _tag: "Playable",
          video: `${mediaBase}${rendered.video}`,
          poster: `${mediaBase}${rendered.poster}`,
          width: rendered.width,
          height: rendered.height,
          seconds: rendered.seconds,
          sound: rendered.sound,
        },
      }),
      Failed: ({ message }): ExampleFilm => ({ ...base, state: { _tag: "Failed", message } }),
    })
  })
  return { films, local: Option.isSome(rendered) } satisfies ExamplesData
})

/** The dev server's response to a request. */
type ServerResponse = Parameters<Connect.NextHandleFunction>[1]

/** What each kind of file out/examples holds is served as. */
const types = new Map([
  [".mp4", "video/mp4"],
  [".jpg", "image/jpeg"],
  [".json", "application/json"],
  [".log", "text/plain; charset=utf-8"],
])

/**
 * The bytes a `Range` header asks for of a file of `size` bytes, as HTTP reads one: `bytes=a-b`,
 * `bytes=a-` to the end, or `bytes=-n` for the last n. A header in any other form is ignored, so the
 * whole file goes; none when what it asks for starts past the end, which is answered with 416.
 */
export const rangeOf = (header: string | undefined, size: number) => {
  const whole = Option.some({ start: 0, end: size - 1, partial: false })
  const range = /^bytes=(\d*)-(\d*)$/.exec(header ?? "")
  if (range === null) return whole
  const [, first = "", last = ""] = range
  if (first === "" && last === "") return whole
  if (first === "") {
    const suffix = Number(last)
    return suffix === 0 || size === 0
      ? Option.none()
      : Option.some({ start: Math.max(0, size - suffix), end: size - 1, partial: true })
  }
  const start = Number(first)
  const end = last === "" ? size - 1 : Math.min(Number(last), size - 1)
  if (last !== "" && Number(last) < start) return whole
  return start >= size ? Option.none() : Option.some({ start, end, partial: true })
}

/**
 * Writes a chunk, then waits for the response to drain when its buffer is full. Interrupted, as
 * when the player goes away, it stops waiting.
 */
const write = (response: ServerResponse, chunk: Uint8Array) =>
  response.write(chunk)
    ? Effect.void
    : Effect.callback<void>((resume) => {
        const drained = () => resume(Effect.void)
        response.once("drain", drained)
        return Effect.sync(() => response.off("drain", drained))
      })

/** Sends `file`, or the part of it `request` asks for, as `type`. */
const send = Effect.fn("Examples.send")(function* (
  file: string,
  type: string,
  request: Connect.IncomingMessage,
  response: ServerResponse,
) {
  const fs = yield* FileSystem.FileSystem
  const size = Number((yield* fs.stat(file)).size)
  const range = rangeOf(request.headers.range, size)
  if (Option.isNone(range)) {
    response.writeHead(416, { "Content-Range": `bytes */${size}` }).end()
    return
  }
  const { start, end, partial } = range.value
  response.writeHead(partial ? 206 : 200, {
    "Content-Type": type,
    "Content-Length": String(end - start + 1),
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
    ...(partial ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
  })
  yield* fs
    .stream(file, { offset: start, bytesToRead: end - start + 1 })
    .pipe(Stream.runForEach((chunk) => write(response, chunk)))
  response.end()
})

/**
 * The dev server's handler for `mediaBase`: a file under out/examples, the whole of it or the range
 * a player asks for. Anything outside out/examples, of a kind it doesn't hold or missing isn't served.
 */
export const mediaMiddleware =
  (repo: string, path: Path.Path): Connect.NextHandleFunction =>
  (request, response, next) => {
    const url = request.url ?? ""
    if (!url.startsWith(mediaBase)) return next()
    const folder = path.join(repo, layout.out)
    const file = path.join(folder, decodeURIComponent(url.slice(mediaBase.length).split("?")[0] ?? ""))
    const type = types.get(path.extname(file))
    if (type === undefined || !file.startsWith(`${folder}${path.sep}`)) return next()
    const sending = Effect.runFork(
      send(file, type, request, response).pipe(
        Effect.catch(() => Effect.sync(() => (response.headersSent ? response.destroy() : next()))),
        Effect.provide(BunFileSystem.layer),
      ),
    )
    // A player that seeks or leaves closes its request: stop reading the file for it.
    response.once("close", () => Effect.runFork(Fiber.interrupt(sending)))
  }
