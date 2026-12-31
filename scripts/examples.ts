import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Clock, Console, DateTime, Effect, FileSystem, Option, Path, Schema, Stream } from "effect"
import { CliError, Command, Flag } from "effect/cli"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

// The example films in examples/, rendered to watch: what `bun run examples` does, and what the
// docs' Examples page (apps/docs/src/pages/ExamplesPage.ts) lists and, when they're here, plays.
//   bun scripts/examples.ts                 renders every film into out/examples: a movie, a poster
//                                           and a log each, examples.json and index.html
//   bun scripts/examples.ts --only <text>   renders the films whose path holds the text, and keeps
//                                           what an earlier run rendered of the rest
//   bun scripts/examples.ts --list          lists the films and what each shows, without rendering
//
// A film is a module in examples/ whose default export is a `Film.entry`. It says what it shows in
// the comment after its imports, and that comment's first paragraph is its summary. Each render is
// incremental, so a run after an edit draws and encodes only the frames the edit changed. Checking
// that a frame is unchanged still runs its sources of pixels, so films built on them take a while
// even when nothing changed: a second run of all of them takes about half as long as the first.

class ExamplesError extends Schema.TaggedError<ExamplesError>()("ExamplesError", { message: Schema.String }) {
  override get [CliError.userMessage]() {
    return this.message
  }
}

/** An example film, found in examples/. */
export const Example = Schema.Struct({
  /** From the repository's root, such as `examples/features/Harbor.ts`. */
  path: Schema.String,
  /** Its folder under examples/, such as `features` or `rollo/reel`. */
  group: Schema.String,
  /** Its file's name without `.ts`, such as `Harbor`. */
  name: Schema.String,
  /** The first paragraph of the comment after its imports: what it shows. */
  summary: Schema.String,
})
export type Example = typeof Example.Type

/** How a film's render went: the movie and its poster, from out/examples, or why there's none. */
export const Outcome = Schema.TaggedUnion({
  Rendered: {
    video: Schema.String,
    poster: Schema.String,
    width: Schema.Int,
    height: Schema.Int,
    fps: Schema.Finite,
    seconds: Schema.Finite,
    sound: Schema.Boolean,
  },
  Failed: { message: Schema.String, log: Schema.String },
})
export type Outcome = typeof Outcome.Type

/** What `out/examples/examples.json` holds: each film the last runs rendered, and how. */
export const ExampleManifest = Schema.Struct({
  films: Schema.Array(Schema.Struct({ ...Example.fields, outcome: Outcome })),
})
export type ExampleManifest = typeof ExampleManifest.Type
export const ManifestJson = Schema.fromJsonString(ExampleManifest)

/** Where the films are, the renders go, and the manifest is, from the repository's root. */
export const layout = { examples: "examples", out: "out/examples", manifest: "out/examples/examples.json" } as const

const root = (path: Path.Path) => path.resolve(import.meta.dirname, "..")

/** Whether a module is a film `corte render` takes: its default export is a `Film.entry`. */
export const isFilm = (code: string) => /^export default\b/m.test(code) && /\bFilm\.entry\b/.test(code)

/**
 * What a film says it shows: the first paragraph of the `//` comment right after its imports, its
 * lines joined. None when nothing but code follows the imports.
 */
export const summaryOf = (code: string): Option.Option<string> => {
  const lines = code
    .replaceAll(/^import\b[\s\S]*?\bfrom\s+["'][^"']+["'];?[ \t]*$/gm, "")
    .replaceAll(/^import\s+["'][^"']+["'];?[ \t]*$/gm, "")
    .split("\n")
  const start = lines.findIndex((line) => line.trim() !== "")
  const paragraph: Array<string> = []
  for (const line of start === -1 ? [] : lines.slice(start)) {
    if (!line.startsWith("//")) break
    const text = line.replace(/^\/\/ ?/, "").trim()
    if (text === "") break
    paragraph.push(text)
  }
  return paragraph.length === 0 ? Option.none() : Option.some(paragraph.join(" "))
}

/** Every film in examples/, by path, each with what it says it shows. */
export const findExamples = Effect.fn("Examples.find")(function* (base: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const folder = path.join(base, layout.examples)
  const files = (yield* fs.readDirectory(folder, { recursive: true }))
    .map((file) => file.split(path.sep).join("/"))
    .filter(
      (file) => file.endsWith(".ts") && !file.split("/").some((part) => part === "out" || part === "node_modules"),
    )
    .sort()
  const found: Array<Example> = []
  for (const file of files) {
    const code = yield* fs.readFileString(path.join(folder, file))
    if (!isFilm(code)) continue
    const relative = `${layout.examples}/${file}`
    const summary = summaryOf(code)
    if (Option.isNone(summary)) {
      return yield* new ExamplesError({
        message: `${relative} doesn't say what it shows: open it, after its imports, with a // comment that does`,
      })
    }
    const slash = file.lastIndexOf("/")
    found.push({
      path: relative,
      group: slash === -1 ? "." : file.slice(0, slash),
      name: file.slice(slash + 1, -".ts".length),
      summary: summary.value,
    })
  }
  return found
})

/** The command that renders one film, as a reader types it: its path under examples/ is enough. */
export const commandFor = (example: Example) =>
  `bun run examples --only ${example.path.slice(`${layout.examples}/`.length)}`

// ─── rendering ─────────────────────────────────────────────────────────────────────────────────

/** What `corte timeline --json` says of a film's picture. */
const Timeline = Schema.fromJsonString(
  Schema.Struct({
    video: Schema.Struct({ width: Schema.Int, height: Schema.Int, fps: Schema.Finite, durationInFrames: Schema.Int }),
  }),
)
/** What `corte render --json` and `corte frame --json` answer: done, its sound if any, or why not. */
const Answer = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ ok: Schema.Literal(true), audio: Schema.optional(Schema.Unknown) }),
    Schema.Struct({ ok: Schema.Literal(false), message: Schema.String, next: Schema.optional(Schema.String) }),
  ]),
)

/** Runs corte with `--json`: what it answered on stdout, and everything it printed, for the log. */
const corte = Effect.fn("Examples.corte")(function* (base: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make("bun", ["packages/cli/src/cli.ts", ...args, "--json"], { cwd: base }),
      )
      const [stdout, stderr, code] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(child.stdout)),
          Stream.mkString(Stream.decodeText(child.stderr)),
          child.exitCode,
        ],
        { concurrency: 3 },
      )
      return { stdout, log: `$ corte ${args.join(" ")}\n${stderr}${stdout}\n`, code }
    }),
  )
})

/** The last lines a command printed: where it says why it failed when its answer doesn't. */
const tail = (log: string) => log.trim().split("\n").slice(-6).join("\n")

/** Renders a film, then its poster from just past its middle, and says how it went. */
const render = Effect.fn("Examples.render")(function* (base: string, example: Example) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const stem = `${example.group}/${example.name}`
  const video = `${stem}.mp4`
  const poster = `${stem}.jpg`
  const log = `logs/${stem}.log`
  const out = (file: string) => path.join(base, layout.out, file)
  yield* fs.makeDirectory(path.dirname(out(video)), { recursive: true })
  yield* fs.makeDirectory(path.dirname(out(log)), { recursive: true })

  const runs: Array<string> = []
  const failed = (message: string) =>
    Effect.as(fs.writeFileString(out(log), runs.join("\n")), Outcome.cases.Failed.make({ message, log }))
  const step = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
    const run = yield* corte(base, args)
    runs.push(run.log)
    const answer = yield* Schema.decodeEffect(Answer)(run.stdout.trim()).pipe(Effect.option)
    if (Option.isNone(answer)) return { ok: false as const, message: tail(run.log), stdout: run.stdout }
    return answer.value.ok
      ? { ok: true as const, sound: answer.value.audio !== undefined, stdout: run.stdout }
      : {
          ok: false as const,
          message: [answer.value.message.trim(), answer.value.next].filter(Boolean).join("\n"),
          stdout: run.stdout,
        }
  })

  const timeline = yield* step(["timeline", example.path])
  if (!timeline.ok) return yield* failed(timeline.message)
  const { video: picture } = yield* Schema.decodeEffect(Timeline)(timeline.stdout.trim())
  const rendered = yield* step(["render", example.path, "--output", out(video), "--incremental"])
  if (!rendered.ok) return yield* failed(rendered.message)
  const middle = Math.floor(picture.durationInFrames * 0.55)
  const still = yield* step(["frame", example.path, "--at", String(middle), "--output", out(poster), "--quality", "80"])
  if (!still.ok) return yield* failed(still.message)
  yield* fs.writeFileString(out(log), runs.join("\n"))
  return Outcome.cases.Rendered.make({
    video,
    poster,
    width: picture.width,
    height: picture.height,
    fps: picture.fps,
    seconds: picture.durationInFrames / picture.fps,
    sound: rendered.sound,
  })
})

// ─── the gallery ───────────────────────────────────────────────────────────────────────────────

const escape = (text: string) => text.replaceAll(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** The films by their folder, in the order they're found. */
export const groupsOf = <A extends { readonly group: string }>(films: ReadonlyArray<A>) => {
  const groups = new Map<string, Array<A>>()
  for (const film of films) groups.set(film.group, [...(groups.get(film.group) ?? []), film])
  return [...groups]
}

/** `out/examples/index.html`: every film in the manifest, playable from the folder it's in. */
export const galleryHtml = (manifest: ExampleManifest, made: string) => {
  const card = (film: ExampleManifest["films"][number]) => {
    const head = `<h3>${escape(film.name)}</h3><p>${escape(film.summary)}</p>`
    const body = Outcome.match(film.outcome, {
      Rendered: (done) =>
        `<video controls preload="none" playsinline src="${escape(done.video)}" poster="${escape(done.poster)}" width="${done.width}" height="${done.height}"></video>` +
        `<small>${done.width}×${done.height} · ${done.fps} fps · ${done.seconds.toFixed(1)} s${done.sound ? " · sound" : ""} · <code>${escape(film.path)}</code></small>`,
      Failed: (failure) =>
        `<pre class="failed">${escape(failure.message)}</pre>` +
        `<small>Didn't render: see <a href="${escape(failure.log)}">its log</a>, or run <code>${escape(commandFor(film))}</code></small>`,
    })
    return `<article>${body}${head}</article>`
  }
  const sections = groupsOf(manifest.films)
    .map(
      ([group, films]) =>
        `<section><h2>${escape(group)}</h2><div class="grid">${films.map(card).join("")}</div></section>`,
    )
    .join("\n")
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>corte examples</title>
<style>
  :root { color-scheme: dark; font-family: ui-sans-serif, system-ui, sans-serif; background: #0f0e14; color: #ece8df; }
  body { margin: 0 auto; max-width: 1400px; padding: 32px 24px 64px; }
  h1 { margin: 0 0 4px; font-size: 28px; }
  header p { margin: 0; color: #a39f97; }
  h2 { margin: 40px 0 16px; font-size: 18px; font-family: ui-monospace, monospace; color: #f3c969; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 20px; }
  article { display: flex; flex-direction: column; gap: 8px; background: #19171f; border-radius: 10px; padding: 12px; }
  video { width: 100%; height: auto; border-radius: 6px; background: #000; }
  h3 { margin: 4px 0 0; font-size: 16px; }
  article p { margin: 0; font-size: 14px; line-height: 1.45; color: #cfcac0; }
  small { color: #8d8981; font-size: 12px; }
  code { font-family: ui-monospace, monospace; }
  a { color: #f3c969; }
  .failed { margin: 0; padding: 12px; white-space: pre-wrap; font-size: 12px; background: #2a1517; color: #ffb4a8; border-radius: 6px; }
</style>
</head>
<body>
<header><h1>corte examples</h1><p>${manifest.films.length} films, rendered with <code>bun run examples</code> on ${escape(made)}.</p></header>
${sections}
</body>
</html>
`
}

// ─── main ──────────────────────────────────────────────────────────────────────────────────────

/** The manifest an earlier run wrote, if it's there and still reads. */
const earlier = Effect.fn("Examples.earlier")(function* (base: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(base, layout.manifest)
  if (!(yield* fs.exists(file))) return []
  const text = yield* fs.readFileString(file)
  return Option.match(yield* Schema.decodeEffect(ManifestJson)(text).pipe(Effect.option), {
    onNone: () => [],
    onSome: (manifest) => manifest.films,
  })
})

/** Renders the chosen films, or lists them with `list`. */
const main = Effect.fn("Examples.main")(function* ({ only, list }: { only: Option.Option<string>; list: boolean }) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const base = root(path)
  const examples = yield* findExamples(base)
  const chosen = Option.match(only, {
    onNone: () => examples,
    onSome: (text) => examples.filter((example) => example.path.includes(text)),
  })
  if (chosen.length === 0) {
    return yield* new ExamplesError({ message: `no film's path holds "${Option.getOrElse(only, () => "")}"` })
  }

  if (list) {
    for (const example of chosen) yield* Console.log(`${example.path}\n  ${example.summary}`)
    return yield* Console.log(`${chosen.length} films`)
  }

  const kept = new Map((yield* earlier(base)).map((film) => [film.path, film]))
  let failures = 0
  for (const [index, example] of chosen.entries()) {
    const started = yield* Clock.currentTimeMillis
    const outcome = yield* render(base, example)
    const seconds = (((yield* Clock.currentTimeMillis) - started) / 1000).toFixed(1)
    const counter = `[${index + 1}/${chosen.length}]`
    yield* Outcome.match(outcome, {
      Rendered: () => Console.log(`${counter} ${example.path} · ${seconds}s`),
      Failed: (failure) => {
        failures++
        return Console.error(`${counter} ${example.path} didn't render:\n${failure.message}`)
      },
    })
    kept.set(example.path, { ...example, outcome })
  }

  // The films still in examples/, in its order, with what this run or an earlier one rendered.
  const films = examples.flatMap((example) => {
    const film = kept.get(example.path)
    return film === undefined ? [] : [{ ...film, ...example }]
  })
  const manifest: ExampleManifest = { films }
  const made = DateTime.formatIso(yield* DateTime.now).slice(0, 10)
  yield* fs.writeFileString(path.join(base, layout.manifest), `${yield* Schema.encodeEffect(ManifestJson)(manifest)}\n`)
  yield* fs.writeFileString(path.join(base, layout.out, "index.html"), galleryHtml(manifest, made))
  yield* Console.log(
    `${chosen.length - failures} of ${chosen.length} rendered into ${layout.out}: open ${layout.out}/index.html, or run bun run docs and open /features/examples`,
  )
  if (failures > 0) {
    return yield* new ExamplesError({
      message: `${failures} didn't render: each log is in ${layout.out}/logs. bun run corte doctor says what this machine is missing`,
    })
  }
})

const command = Command.make(
  "examples",
  {
    only: Flag.String("only").pipe(
      Flag.withDescription("Render only the films whose path holds this text, such as features/ or Harbor"),
      Flag.optional,
    ),
    list: Flag.Boolean("list").pipe(Flag.withDescription("List the films and what each shows, without rendering")),
  },
  main,
).pipe(Command.withDescription("Render every example film into out/examples, with a gallery to watch them"))

if (import.meta.main) {
  BunRuntime.runMain(command.pipe(Command.run({ version: "0.0.0" }), Effect.provide(BunServices.layer)))
}
