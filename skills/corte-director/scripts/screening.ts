#!/usr/bin/env bun
// The screening room: every pilot, story reel and cut of a film on one page, to play with sound,
// compare side by side or in turn, blind first, and leave notes on, at the second they're about.
//
//   bun screening.ts <studio>            builds <studio>/screening.html and <studio>/screening.md
//   bun screening.ts <studio> --serve    builds them, then serves the page on 127.0.0.1, where notes
//                                        and decisions are saved to <studio>/notes.jsonl as they're made
//   bun screening.ts <studio> --serve --port 3300
//
// It reads <studio>/screening.json (references/screening.md says what it holds), measures each
// reel with ffprobe, and draws a poster for each with ffmpeg into <studio>/posters/. Opened as a
// file, the page keeps notes in the browser and copies them as Markdown; served, it writes them
// where the agent reads them. It only ever serves the page, its posters and the reels it lists.
// It needs what a corte film needs: effect, @effect/platform-bun, and FFmpeg.

import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Layer, Option, Path, Ref, Schema, Stdio } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { page } from "./screening-page.ts"

class ScreeningError extends Schema.TaggedError<ScreeningError>()("ScreeningError", { message: Schema.String }) {}

const Reel = Schema.Struct({
  label: Schema.NonEmptyString,
  file: Schema.String,
  title: Schema.optionalKey(Schema.String),
  intent: Schema.optionalKey(Schema.String),
  director: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.Finite),
  status: Schema.optionalKey(Schema.String),
  took: Schema.optionalKey(Schema.String),
  note: Schema.optionalKey(Schema.String),
  poster: Schema.optionalKey(Schema.Finite),
})
type Reel = typeof Reel.Type

const Screening = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[\w-]+$/)),
  title: Schema.String,
  question: Schema.optionalKey(Schema.String),
  blind: Schema.optionalKey(Schema.Boolean),
  reels: Schema.NonEmptyArray(Reel),
})
type Screening = typeof Screening.Type

const Manifest = Schema.Struct({ film: Schema.String, screenings: Schema.Array(Screening) })
type Manifest = typeof Manifest.Type

const Note = Schema.Struct({
  screening: Schema.String,
  label: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.Finite),
  at: Schema.optionalKey(Schema.Finite),
  text: Schema.String,
  kind: Schema.Literals(["note", "decision"]),
  decision: Schema.optionalKey(Schema.Literals(["pick", "reject-all", "another-round", "combine"])),
  blind: Schema.optionalKey(Schema.Boolean),
  time: Schema.String,
})
type Note = typeof Note.Type

const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest))
const decodeNoteLine = Schema.decodeUnknownOption(Schema.fromJsonString(Note))

/** A reel as the room shows it: where its file is, whether it's there, how long, and its poster. */
interface Measured {
  readonly screening: Screening
  readonly reel: Reel
  readonly path: string
  readonly href: string
  readonly exists: boolean
  readonly seconds: number | undefined
  readonly poster: string | undefined
}

interface Room {
  readonly manifest: Manifest
  readonly measured: ReadonlyArray<Measured>
}

const clock = (seconds: number | undefined): string => {
  if (seconds === undefined) return "?"
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${(seconds - minutes * 60).toFixed(1).padStart(4, "0")}`
}

/** The command line: the studio folder, whether to serve, and on which port. */
const options = Effect.gen(function* () {
  const args = yield* (yield* Stdio.Stdio).args
  const serve = args.includes("--serve")
  const portAt = args.indexOf("--port")
  const port = portAt === -1 ? 3211 : Number(args[portAt + 1])
  const studio = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--port")
  if (studio === undefined) {
    return yield* new ScreeningError({
      message: "name the studio folder: bun screening.ts studio [--serve] [--port 3211]",
    })
  }
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return yield* new ScreeningError({ message: `--port takes a port from 1 to 65535, not ${args[portAt + 1]}` })
  }
  return { studio: (yield* Path.Path).resolve(studio), serve, port }
})

const make = Effect.fn("Screening.make")(function* (studio: string, serve: boolean) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const manifestPath = path.join(studio, "screening.json")
  const notesPath = path.join(studio, "notes.jsonl")

  const read = Effect.gen(function* () {
    if (!(yield* fs.exists(manifestPath))) {
      return yield* new ScreeningError({
        message: `${manifestPath} doesn't exist: write it first (references/screening.md)`,
      })
    }
    const manifest = yield* decodeManifest(yield* fs.readFileString(manifestPath)).pipe(
      Effect.mapError((error) => new ScreeningError({ message: `${manifestPath}: ${error.message}` })),
    )
    // Notes name screenings by id and reels by label, so neither may repeat.
    const ids = manifest.screenings.map(({ id }) => id)
    const twice = ids.find((id, index) => ids.indexOf(id) !== index)
    if (twice !== undefined) return yield* new ScreeningError({ message: `screening id "${twice}" is used twice` })
    for (const screening of manifest.screenings) {
      const labels = screening.reels.map(({ label }) => label)
      const again = labels.find((label, index) => labels.indexOf(label) !== index)
      if (again !== undefined) {
        return yield* new ScreeningError({ message: `reel label "${again}" is used twice in ${screening.id}` })
      }
    }
    return manifest
  })

  // A reel ffprobe can't read, or one that isn't there yet, is shown as such, not an error.
  const probe = (file: string) =>
    spawner
      .string(ChildProcess.make("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]))
      .pipe(
        Effect.map((text) => Number(text.trim())),
        Effect.map((seconds) => (Number.isFinite(seconds) ? seconds : undefined)),
        Effect.orElseSucceed(() => undefined),
      )

  const drawPoster = (file: string, at: number, output: string) =>
    spawner
      .exitCode(
        ChildProcess.make("ffmpeg", [
          "-v",
          "error",
          "-nostdin",
          "-y",
          "-ss",
          at.toFixed(3),
          "-i",
          file,
          "-frames:v",
          "1",
          "-vf",
          "scale=640:-2",
          output,
        ]),
      )
      .pipe(
        Effect.map((code) => code === 0),
        Effect.orElseSucceed(() => false),
      )

  const measure = Effect.fn("Screening.measure")(function* (manifest: Manifest) {
    yield* fs.makeDirectory(path.join(studio, "posters"), { recursive: true })
    const all: Array<Measured> = []
    for (const screening of manifest.screenings) {
      for (const reel of screening.reels) {
        const file = path.resolve(studio, reel.file)
        const exists = yield* fs.exists(file)
        const seconds = exists ? yield* probe(file) : undefined
        let poster: string | undefined
        if (seconds !== undefined) {
          const name = `posters/${screening.id}-${reel.label.replaceAll(/[^\w-]/g, "_")}.jpg`
          const at = Math.min(reel.poster ?? seconds * 0.4, Math.max(0, seconds - 0.05))
          if (yield* drawPoster(file, at, path.join(studio, name))) poster = name
        }
        all.push({ screening, reel, path: file, href: path.relative(studio, file), exists, seconds, poster })
      }
    }
    return all
  })

  const notes = Effect.gen(function* () {
    if (!(yield* fs.exists(notesPath))) return []
    const text = yield* fs.readFileString(notesPath)
    return text.split("\n").flatMap((line) => Option.toArray(decodeNoteLine(line)))
  })

  // The text index: the same screenings, for anyone, or any agent, without a browser.
  const index = (room: Room, all: ReadonlyArray<Note>): string => {
    const lines = [
      `# Screening room: ${room.manifest.film}`,
      "",
      "Open `screening.html` to play the reels side by side.",
      "",
    ]
    for (const screening of room.manifest.screenings) {
      lines.push(`## ${screening.title} (\`${screening.id}\`)${screening.blind === true ? ", blind first" : ""}`, "")
      if (screening.question !== undefined) lines.push(`Question: ${screening.question}`, "")
      lines.push(
        "| Reel | Version | Length | File | Poster | Status | Took | Intent |",
        "|---|---|---|---|---|---|---|---|",
      )
      for (const item of room.measured.filter((entry) => entry.screening.id === screening.id)) {
        const { reel } = item
        const name = reel.title === undefined ? reel.label : `${reel.label}: ${reel.title}`
        const status = reel.status ?? (item.exists ? "rendered" : "missing file")
        const poster = item.poster === undefined ? "—" : `\`${item.poster}\``
        const intent = (reel.intent ?? "—").replaceAll("|", String.raw`\|`)
        lines.push(
          `| ${name} | ${reel.version ?? 1} | ${clock(item.seconds)} | \`${item.href}\` | ${poster} | ${status} | ${reel.took ?? "—"} | ${intent} |`,
        )
      }
      const here = all.filter((note) => note.screening === screening.id)
      if (here.length > 0) {
        lines.push("", "Notes:", "")
        for (const note of here) {
          const at = note.at === undefined ? "" : ` at ${clock(note.at)}`
          const where = note.label === undefined ? "" : ` ${note.label}${at}`
          const what = note.kind === "decision" ? `**decision: ${note.decision ?? "?"}**` : "note"
          lines.push(`- ${what}${where}${note.blind === true ? " (blind)" : ""}: ${note.text}`)
        }
      }
      lines.push("")
    }
    return lines.join("\n")
  }

  const html = (room: Room, all: ReadonlyArray<Note>): string =>
    page(room.manifest.film, {
      screenings: room.manifest.screenings.map((screening) => ({
        id: screening.id,
        title: screening.title,
        question: screening.question ?? null,
        blind: screening.blind === true,
        reels: room.measured
          .filter((entry) => entry.screening.id === screening.id)
          .map(({ reel, href, exists, seconds, poster }) => ({
            ...reel,
            version: reel.version ?? 1,
            href: serve ? `/reel/${encodeURIComponent(screening.id)}/${encodeURIComponent(reel.label)}` : href,
            exists,
            seconds: seconds ?? null,
            poster: poster ?? null,
          })),
      })),
      notes: all,
    })

  /** Reads the manifest, measures the reels, and writes the page and the index. */
  const build = Effect.gen(function* () {
    const manifest = yield* read
    const room: Room = { manifest, measured: yield* measure(manifest) }
    const all = yield* notes
    yield* fs.writeFileString(path.join(studio, "screening.html"), html(room, all))
    yield* fs.writeFileString(path.join(studio, "screening.md"), index(room, all))
    return room
  })

  const writeIndex = (room: Room) =>
    Effect.flatMap(notes, (all) => fs.writeFileString(path.join(studio, "screening.md"), index(room, all)))

  const append = (note: Note) => fs.writeFileString(notesPath, `${JSON.stringify(note)}\n`, { flag: "a" })

  return { build, writeIndex, append, notesPath }
})

/** A file as a response, honoring one byte range, so a browser can seek in a video. */
const sendFile = Effect.fn("Screening.sendFile")(function* (file: string, contentType: string) {
  const fs = yield* FileSystem.FileSystem
  const request = yield* HttpServerRequest.HttpServerRequest
  const size = Number((yield* fs.stat(file)).size)
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers["range"] ?? "")
  if (range === null) {
    return yield* HttpServerResponse.file(file, { contentType, headers: { "accept-ranges": "bytes" } })
  }
  const [, first = "", last = ""] = range
  const start = first === "" ? Math.max(0, size - Number(last)) : Number(first)
  const end = first !== "" && last !== "" ? Math.min(Number(last), size - 1) : size - 1
  if (start > end || start >= size) {
    return HttpServerResponse.empty({ status: 416, headers: { "content-range": `bytes */${size}` } })
  }
  return yield* HttpServerResponse.file(file, {
    status: 206,
    contentType,
    offset: start,
    bytesToRead: end - start + 1,
    headers: { "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${size}` },
  })
})

const videoType = (file: string): string =>
  file.endsWith(".webm") ? "video/webm" : file.endsWith(".mov") ? "video/quicktime" : "video/mp4"

const program = Effect.gen(function* () {
  const { studio, serve, port } = yield* options
  const room = yield* make(studio, serve)
  const built = yield* room.build
  const missing = built.measured.filter((entry) => !entry.exists)
  for (const entry of missing) yield* Console.error(`missing: ${entry.screening.id} ${entry.reel.label}: ${entry.href}`)
  yield* Console.log(
    `Wrote ${studio}/screening.html and screening.md: ${built.measured.length} reels, ${missing.length} missing`,
  )
  if (!serve) return

  const path = yield* Path.Path
  const current = yield* Ref.make(built)
  const notFound = (what: string) => HttpServerResponse.text(`No such ${what}`, { status: 404 })

  const routes = HttpRouter.use(
    Effect.fnUntraced(function* (router) {
      // Built again on every visit, so a reel added to screening.json shows on reload.
      yield* router.add(
        "GET",
        "/",
        Effect.gen(function* () {
          yield* Ref.set(current, yield* room.build)
          return yield* HttpServerResponse.file(path.join(studio, "screening.html"), {
            contentType: "text/html; charset=utf-8",
          })
        }).pipe(Effect.catch((error) => Effect.succeed(HttpServerResponse.text(String(error), { status: 500 })))),
      )
      yield* router.add(
        "GET",
        "/posters/:name",
        Effect.gen(function* () {
          const name = path.basename((yield* HttpRouter.params)["name"] ?? "")
          const known = (yield* Ref.get(current)).measured.some(({ poster }) => poster === `posters/${name}`)
          return known ? yield* sendFile(path.join(studio, "posters", name), "image/jpeg") : notFound("poster")
        }).pipe(Effect.orElseSucceed(() => notFound("poster"))),
      )
      yield* router.add(
        "GET",
        "/reel/:screening/:label",
        Effect.gen(function* () {
          const params = yield* HttpRouter.params
          const entry = (yield* Ref.get(current)).measured.find(
            (item) => item.screening.id === params["screening"] && item.reel.label === params["label"],
          )
          return entry?.exists === true ? yield* sendFile(entry.path, videoType(entry.path)) : notFound("reel")
        }).pipe(Effect.orElseSucceed(() => notFound("reel"))),
      )
      yield* router.add(
        "POST",
        "/notes",
        Effect.gen(function* () {
          const note = yield* HttpServerRequest.schemaBodyJson(Note)
          yield* room.append(note)
          yield* room.writeIndex(yield* Ref.get(current))
          return HttpServerResponse.text("saved")
        }).pipe(
          Effect.catch((error) =>
            Effect.succeed(HttpServerResponse.text(`Not saved: ${String(error)}`, { status: 400 })),
          ),
        ),
      )
    }),
  )

  yield* Console.log(`Screening room at http://127.0.0.1:${port}/ (notes go to ${room.notesPath})`)
  return yield* Layer.launch(
    HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
      Layer.provide(BunHttpServer.layer({ port, hostname: "127.0.0.1" })),
    ),
  )
})

program.pipe(
  Effect.catchTag("ScreeningError", (error) =>
    Console.error(`screening: ${error.message}`).pipe(Effect.andThen(Effect.sync(() => (process.exitCode = 1)))),
  ),
  Effect.provide(BunServices.layer),
  BunRuntime.runMain,
)
