import { Schema } from "effect"
import { examplesTitle } from "./pageTitles.ts"

// What the Examples page (pages/ExamplesPage.ts) says and shows, as data: the page draws it, the
// build reads it for the page's card (og/cards.ts) and for `llms.txt` (crawlers.ts), and
// `examples.ts` beside the site's config fills in the films, from the repository's examples/ and
// what `bun run examples` rendered of them (scripts/examples.ts).
//
// The movies are never part of the site: they're rendered on the reader's machine, into
// out/examples, and only `bun run docs` serves them, at `mediaBase`. A built site lists the films
// and the command that renders them.

export const page = {
  title: examplesTitle,
  headline: "Every example film, rendered on your machine.",
  summary:
    "The films in the repository's examples folder: what each one shows and the file it's written in. Render them with one command, `bun run examples`, and this page plays them when you run the docs locally.",
  card: "Every film in the repository's examples, and one command that renders them all.",
} as const

/** Where `bun run docs` serves out/examples: the movies and posters `bun run examples` rendered. */
export const mediaBase = "/examples-media/"

/** Where the films' files are read on GitHub. */
export const sourceBase = "https://github.com/fedeya/corte/blob/main/"

/** What a clone runs to render them, a command a line, each with what it's for. */
export const setup: ReadonlyArray<{ readonly command: string; readonly note: string }> = [
  { command: "bun install --frozen-lockfile", note: "the workspace" },
  { command: "bun run build:native", note: "the renderer for this machine, with Rust 1.96 or later" },
  { command: "bun run corte doctor", note: "what's missing, such as the voices some films speak with" },
  { command: "bun run examples", note: "every film into out/examples, about 11 minutes on an M1 Pro" },
  { command: "bun run docs", note: "this page, playing them" },
]

/** A folder of examples, by its path under examples/, as the page heads it. */
const groupTitles = new Map(
  Object.entries({
    "6.3-astra": "Astra, a launch film",
    cuadro: "Cuadro, a history of the moving picture",
    estudio: "Estudio, a photo studio",
    features: "One feature each",
    kit: "Kit recipes",
    letras: "Letras, moving type",
    pelota: "Pelota, a film from its timeline",
    "rollo/reel": "Rollo, the website's cartoon",
    "rollo/scripts": "Rollo's voices",
    showcase: "Showcase",
    tope: "Tope, parts that stop",
    turbina: "Turbina, a nature documentary",
  }),
)

/** How the page heads a folder of examples, by its path under examples/: the path itself when it has no title. */
export const groupTitle = (group: string) => groupTitles.get(group) ?? group

/** How far a film got on this machine: playing, failed in its last render, or not rendered yet. */
export const ExampleState = Schema.TaggedUnion({
  Playable: {
    video: Schema.String,
    poster: Schema.String,
    width: Schema.Int,
    height: Schema.Int,
    seconds: Schema.Finite,
    sound: Schema.Boolean,
  },
  Failed: { message: Schema.String },
  Unrendered: {},
})
export type ExampleState = typeof ExampleState.Type

/** A film in examples/: where it is, what it shows, the command that renders it and how far it got. */
export const ExampleFilm = Schema.Struct({
  path: Schema.String,
  group: Schema.String,
  name: Schema.String,
  summary: Schema.String,
  command: Schema.String,
  state: ExampleState,
})
export type ExampleFilm = typeof ExampleFilm.Type

/** What `virtual:corte-docs/examples` holds: the films, and whether this server plays any. */
export const ExamplesData = Schema.Struct({
  films: Schema.Array(ExampleFilm),
  /** Whether the site is served by `bun run docs` with a render in out/examples to play. */
  local: Schema.Boolean,
})
export type ExamplesData = typeof ExamplesData.Type
