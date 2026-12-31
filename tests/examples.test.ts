import { expect, it } from "@effect/vitest"
import { BunServices } from "@effect/platform-bun"
import { Effect, Option, Schema, Stream } from "effect"
import { ChildProcess } from "effect/process"
import {
  commandFor,
  type ExampleManifest,
  findExamples,
  galleryHtml,
  isFilm,
  ManifestJson,
  summaryOf,
} from "../scripts/examples.ts"

const root = new URL("..", import.meta.url).pathname

// Every film in examples/ says what it shows, and `bun run examples` and the docs' Examples page
// find the same ones.
it.effect("finds every example film, each with what it shows", () =>
  Effect.gen(function* () {
    const examples = yield* findExamples(root)
    const paths = examples.map((example) => example.path)
    expect(paths).toContain("examples/features/Harbor.ts")
    expect(paths).toContain("examples/6.3-astra/Astra.ts")
    expect(paths).toContain("examples/rollo/scripts/Laugh.ts")
    // A module a film imports isn't a film.
    expect(paths).not.toContain("examples/6.3-astra/Race.ts")
    expect(new Set(paths).size).toBe(paths.length)
    for (const example of examples) {
      expect(example.summary.length, example.path).toBeGreaterThan(20)
      expect(example.summary, example.path).not.toMatch(/^(bunx|bun run) corte/)
    }
  }).pipe(Effect.provide(BunServices.layer)),
)

// `bun run examples --only <text>` keeps the films whose path holds the text: each film's own
// command renders that film and no other.
it.effect("gives each film a command that renders it alone", () =>
  Effect.gen(function* () {
    const examples = yield* findExamples(root)
    for (const example of examples) {
      const only = commandFor(example).split("--only ")[1] ?? ""
      expect(examples.filter((other) => other.path.includes(only)).map((other) => other.path)).toEqual([example.path])
    }
    expect(commandFor({ path: "examples/features/Harbor.ts", group: "features", name: "Harbor", summary: "" })).toBe(
      "bun run examples --only features/Harbor.ts",
    )
  }).pipe(Effect.provide(BunServices.layer)),
)

it("reads what a film shows from the comment after its imports", () => {
  const film = [
    'import { Film, Video } from "corte-video"',
    "import {",
    "  Effect,",
    "  Schema,",
    '} from "effect"',
    "",
    "// A ball drops on the beat: a film made from its timeline.",
    "// It lands with a thud.",
    "//",
    "//   bunx corte render examples/pelota/Pelota.ts",
    "const Ball = Video.view({})",
  ].join("\n")
  expect(summaryOf(film)).toEqual(
    Option.some("A ball drops on the beat: a film made from its timeline. It lands with a thud."),
  )
  expect(summaryOf('import { Film } from "corte-video"\n\nconst video = {}\n// Later.\n')).toEqual(Option.none())
})

it("tells a film from a module a film imports", () => {
  expect(isFilm("export default Film.entry(Film.make({}))")).toBe(true)
  expect(isFilm("export default Film.make({}).pipe(Film.provide([]), Film.entry)")).toBe(true)
  expect(isFilm("export const race = () => Film.entry")).toBe(false)
  expect(isFilm("export default { width: 1920 }")).toBe(false)
})

const manifest: ExampleManifest = {
  films: [
    {
      path: "examples/features/Harbor.ts",
      group: "features",
      name: "Harbor",
      summary: "Two lighthouses <at> dusk & their beams.",
      outcome: {
        _tag: "Rendered",
        video: "features/Harbor.mp4",
        poster: "features/Harbor.jpg",
        width: 960,
        height: 540,
        fps: 30,
        seconds: 4,
        sound: false,
      },
    },
    {
      path: "examples/pelota/Pelota.ts",
      group: "pelota",
      name: "Pelota",
      summary: "A ball drops on the beat.",
      outcome: { _tag: "Failed", message: "voice:kokoro not installed", log: "logs/pelota/Pelota.log" },
    },
  ],
}

it.effect("keeps what was rendered as JSON the docs can read back", () =>
  Effect.gen(function* () {
    const text = yield* Schema.encodeEffect(ManifestJson)(manifest)
    expect(yield* Schema.decodeEffect(ManifestJson)(text)).toEqual(manifest)
  }),
)

it("writes a gallery that plays what rendered and says how to render what didn't", () => {
  const html = galleryHtml(manifest, "2026-12-18")
  expect(html).toContain(
    '<video controls preload="none" playsinline src="features/Harbor.mp4" poster="features/Harbor.jpg"',
  )
  expect(html).toContain("Two lighthouses &#60;at&#62; dusk &#38; their beams.")
  expect(html).toContain("voice:kokoro not installed")
  expect(html).toContain("bun run examples --only pelota/Pelota.ts")
  expect(html).toContain('<a href="logs/pelota/Pelota.log">')
  expect(html).toContain("2 films, rendered with <code>bun run examples</code> on 2026-12-18.")
})

// An argument the command doesn't know must stop it before it renders anything: a full run takes
// minutes, and --help or a typo shouldn't start one.
it.effect("refuses an argument it doesn't know instead of rendering every film", () =>
  Effect.gen(function* () {
    const handle = yield* ChildProcess.make("bun", ["scripts/examples.ts", "--bogus", "--list"], { cwd: root })
    const said = yield* handle.all.pipe(Stream.decodeText(), Stream.mkString)
    expect(yield* handle.exitCode).not.toBe(0)
    expect(said).toContain("Unrecognized flag: --bogus")
    expect(said).not.toContain("examples/")
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)
