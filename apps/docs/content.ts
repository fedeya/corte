import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { Array, Data, Effect, FileSystem, Layer, Option, Order, Path, Predicate, Schema } from "effect"
import { Markdown, MarkdownParser } from "effect/ui/html"
import { createHighlighterCoreSync } from "shiki/core"
import { createJavaScriptRegexEngine } from "shiki/engine/javascript"
import json from "shiki/langs/json.mjs"
import shellscript from "shiki/langs/shellscript.mjs"
import typescript from "shiki/langs/typescript.mjs"
import type { Plugin } from "vite"
import { type Highlights, highlightKey, languageOf, type TokenKind, tokenKinds } from "./src/highlights.ts"
import { films as agentFilms, changes, printouts } from "./src/agents.ts"
import { unmarked } from "./src/printout.ts"
import { hero, install, tabs } from "./src/features.ts"
import { GuideFrontmatter, GuideIslands } from "./src/markdown.ts"
import { familiesOf } from "./src/font-families.ts"
import { type FontCatalog, importsOf, Module, ReferenceJson } from "./src/reference.ts"
import { snippets } from "./src/snippets.ts"
import { layout } from "../../scripts/examples.ts"
import { examplesData, mediaMiddleware } from "./examples.ts"

// The guides and the API reference as modules the pages load one at a time, each with its code
// highlighted here, at build, so neither Shiki nor any page's data ships to a page that doesn't
// show it:
//
// - `virtual:corte-docs/guides`: each guide's slug, title, summary and order, and a loader per slug;
// - `virtual:corte-docs/guide/<slug>`: a guide's document and the tokens of its code;
// - `virtual:corte-docs/reference`: each module's slug, name, group and count, and a loader per slug;
// - `virtual:corte-docs/reference/<slug>`: a module, as `scripts/api.ts` wrote it, and its tokens;
//   GoogleFonts' families as a table (`FontCatalog`), not as an entry each;
// - `virtual:corte-docs/snippets`: the tokens of `src/snippets.ts`;
// - `virtual:corte-docs/features`: the code the Features page shows (`src/features.ts`) and the For
//   agents page (`src/agents.ts`): of the film the Features page opens on and of each tab's, by its
//   file's name, and of each the For agents page shows, by its path under `features/`, the lines
//   between `// #region show` and `// #endregion`, read from `features/`, and the tokens of all of it;
// - `virtual:corte-docs/examples`: every film in the repository's examples/ (`examples.ts`), and,
//   while `bun run docs` serves the site, the movies `bun run examples` rendered of them.

/** Shiki tokenized some code into lines that don't spell it. */
export class HighlightError extends Data.TaggedError("HighlightError")<{
  readonly code: string
  readonly message: string
}> {}

/** A guide's Markdown that the site's parser refuses. */
export class GuideError extends Data.TaggedError("GuideError")<{
  readonly file: string
  readonly message: string
  readonly cause: unknown
}> {}

interface Options {
  /** The guides' Markdown, from the project's root. */
  readonly content: string
  /** The API reference `scripts/api.ts` writes, from the project's root. */
  readonly reference: string
  /** Structured family metadata written with the Google Fonts module. */
  readonly fontFamilies: string
  /** The Features and For agents pages' films, from the project's root: Hello.ts, `examples/` and `agents/`. */
  readonly features: string
  /** The repository's root, from the project's root: its examples/ and out/examples. */
  readonly repository: string
}

/** A film the Features page shows has no `// #region show` … `// #endregion` to show. */
export class RegionError extends Data.TaggedError("RegionError")<{ readonly file: string }> {
  override get message() {
    return `${this.file} has no lines between "// #region show" and "// #endregion" for its page to show`
  }
}

/** A piece the For agents page marks that isn't whole on any line of what it marks, so it would mark nothing. */
export class MarkError extends Data.TaggedError("MarkError")<{ readonly where: string; readonly mark: string }> {
  override get message() {
    return `${this.where} has no line holding ${JSON.stringify(this.mark)}, which src/agents.ts marks in it`
  }
}

/** The lines of a film between its `// #region show` and `// #endregion`, without their common indent. */
export const shownOf = (file: string, code: string) => {
  const lines = code.split("\n")
  const from = lines.findIndex((line) => line.trim() === "// #region show")
  const to = lines.findIndex((line, index) => index > from && line.trim() === "// #endregion")
  if (from === -1 || to === -1 || to === from + 1) return Effect.fail(new RegionError({ file }))
  const shown = lines.slice(from + 1, to)
  const indent = Math.min(
    ...shown.filter((line) => line.trim() !== "").map((line) => line.length - line.trimStart().length),
  )
  return Effect.succeed(shown.map((line) => line.slice(indent)).join("\n"))
}

const prefix = "virtual:corte-docs/"

// Shiki with only the grammars the docs use and the JavaScript regex engine (no WASM). Its theme
// names each kind of token with a colour that stands for its kind in `tokenKinds`.
const palette = {
  text: "#000001",
  muted: "#000002",
  orange: "#000003",
  lime: "#000004",
  solar: "#000005",
  lilac: "#000006",
  sky: "#000007",
  paper: "#000008",
}

const kinds = new Map<string, TokenKind>([
  [palette.muted, "punctuation"],
  [palette.orange, "keyword"],
  [palette.lime, "string"],
  [palette.solar, "number"],
  [palette.lilac, "function"],
  [palette.sky, "type"],
  [palette.paper, "property"],
])

const kindOf = (token: { readonly color?: string; readonly fontStyle?: number }): TokenKind =>
  token.fontStyle === 1 && token.color === palette.muted
    ? "comment"
    : token.fontStyle === 1
      ? "parameter"
      : (kinds.get(token.color ?? palette.text) ?? "text")

const corteTheme = {
  name: "corte",
  type: "dark" as const,
  colors: { "editor.background": "#000000", "editor.foreground": palette.text },
  tokenColors: [
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: palette.muted, fontStyle: "italic" },
    },
    {
      scope: [
        "keyword",
        "storage.type",
        "storage.modifier",
        "keyword.control",
        "keyword.operator.new",
        "keyword.operator.expression",
        "variable.language.this",
      ],
      settings: { foreground: palette.orange },
    },
    { scope: ["string", "string.template", "punctuation.definition.string"], settings: { foreground: palette.lime } },
    { scope: ["constant.numeric", "constant.language", "support.constant"], settings: { foreground: palette.solar } },
    {
      scope: ["entity.name.function", "support.function", "meta.function-call entity.name.function"],
      settings: { foreground: palette.lilac },
    },
    {
      scope: [
        "entity.name.type",
        "support.type",
        "entity.name.class",
        "entity.other.inherited-class",
        "support.class",
        "entity.name.namespace",
      ],
      settings: { foreground: palette.sky },
    },
    {
      scope: ["meta.object-literal.key", "variable.other.property", "support.variable.property"],
      settings: { foreground: palette.paper },
    },
    { scope: ["variable.parameter"], settings: { foreground: palette.text, fontStyle: "italic" } },
    { scope: ["punctuation", "meta.brace", "keyword.operator"], settings: { foreground: palette.muted } },
    // Shell: the command, its flags and its arguments.
    { scope: ["entity.name.command", "support.function.builtin"], settings: { foreground: palette.lilac } },
    { scope: ["constant.other.option", "string.unquoted.argument"], settings: { foreground: palette.paper } },
  ],
}

const highlighter = createHighlighterCoreSync({
  themes: [corteTheme],
  langs: [typescript, shellscript, json],
  engine: createJavaScriptRegexEngine(),
})

const grammars = { ts: "typescript", sh: "shellscript", json: "json" } as const

const kindIndex = new Map<TokenKind, number>(tokenKinds.map((kind, index) => [kind, index]))

/** Some code's lines as `Highlights` keeps them, or nothing for a language the site draws plain. */
const tokenize = (code: string, language: string) => {
  const lang = languageOf(language)
  if (lang === "text") return Effect.succeedNone
  const texts = code.split("\n")
  const lines = highlighter
    .codeToTokensBase(code, { lang: grammars[lang], theme: "corte" })
    .map((line) => line.flatMap((token) => [kindIndex.get(kindOf(token)) ?? 0, token.content.length]))
  const spelled =
    lines.length === texts.length &&
    lines.every(
      (line, index) => line.reduce((sum, value, at) => (at % 2 === 1 ? sum + value : sum), 0) === texts[index]?.length,
    )
  return spelled
    ? Effect.succeedSome(lines)
    : Effect.fail(new HighlightError({ code, message: `Shiki's tokens don't spell this ${lang} code:\n${code}` }))
}

/** Every code block in an encoded document, or anything holding some, by language and code. */
const codeBlocks = (value: unknown): ReadonlyArray<{ readonly code: string; readonly language: string }> => {
  if (globalThis.Array.isArray(value)) return value.flatMap(codeBlocks)
  if (!Predicate.isObject(value)) return []
  if (value["_tag"] === "CodeBlock" && Predicate.isString(value["value"])) {
    return [{ code: value["value"], language: Predicate.isString(value["language"]) ? value["language"] : "text" }]
  }
  return Object.values(value).flatMap(codeBlocks)
}

/** The tokens of each piece of code, by `highlightKey`. */
const highlight = (code: ReadonlyArray<{ readonly code: string; readonly language: string }>) =>
  Effect.map(
    Effect.forEach(
      Array.dedupeWith(code, (a, b) => a.code === b.code && a.language === b.language),
      (piece) =>
        Effect.map(tokenize(piece.code, piece.language), (lines) =>
          Option.map(lines, (tokens) => [highlightKey(piece.code, piece.language), tokens] as const),
        ),
    ),
    (entries): Highlights => Object.fromEntries(Array.getSomes(entries)),
  )

const platform = Layer.mergeAll(BunFileSystem.layer, BunPath.layer)

const readGuides = Effect.fnUntraced(function* (content: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const files = (yield* fs.readDirectory(content)).filter((file) => file.endsWith(".md"))
  const guides = yield* Effect.forEach(files, (file) =>
    Effect.gen(function* () {
      const source = yield* fs.readFileString(path.join(content, file))
      const { document, frontmatter } = yield* Effect.try({
        try: () =>
          MarkdownParser.parseMarkdownWithFrontmatter(source, { islands: GuideIslands, frontmatter: GuideFrontmatter }),
        catch: (cause) => new GuideError({ file, message: `${file}: ${String(cause)}`, cause }),
      })
      const meta = yield* Schema.decodeUnknownEffect(GuideFrontmatter)(Option.getOrElse(frontmatter, () => ({})))
      return { slug: file.replace(/\.md$/, ""), ...meta, file: path.join(content, file), document }
    }),
  )
  return Array.sort(
    guides,
    Order.mapInput(Order.Number, (guide: (typeof guides)[number]) => guide.order),
  )
})

const readReference = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem
  return yield* Schema.decodeEffect(ReferenceJson)(yield* fs.readFileString(file))
})

const encodeModule = Schema.encodeSync(Module)

/** A module's source that exports `value` as its default. */
const exportDefault = (value: unknown) => `export default ${JSON.stringify(value)}\n`

/** A module's source that exports `value` as `name`. */
const exportConst = (name: string, value: unknown) => `export const ${name} = ${JSON.stringify(value)}\n`

/**
 * A module as its page shows it: GoogleFonts with its families out of its categories, in the table
 * they make, and any other module as it is.
 */
const catalogued = Effect.fnUntraced(function* (module: Module, file: string, watch: (file: string) => void) {
  const category =
    module.slug === "googlefonts" ? module.categories.find(({ name }) => name === "constructors") : undefined
  if (category === undefined) return { module, catalog: undefined }
  watch(file)
  const fs = yield* FileSystem.FileSystem
  const families = yield* familiesOf(
    yield* fs.readFileString(file),
    category.entries.map((entry) => entry.name),
  )
  const { name, signature } = category.entries.find((entry) => entry.name === "Inter") ??
    category.entries[0] ?? { name: "", signature: "" }
  const catalog: FontCatalog = { category: category.name, example: { name, signature }, families }
  return { module: { ...module, categories: module.categories.filter((entry) => entry !== category) }, catalog }
})

/** A module's source that exports `load`: a loader for each slug's module of `kind`. */
const loaders = (kind: string, slugs: ReadonlyArray<string>) =>
  `export const load = {\n${slugs
    .map((slug) => `  ${JSON.stringify(slug)}: () => import(${JSON.stringify(`${prefix}${kind}/${slug}`)}),`)
    .join("\n")}\n}\n`

export const content = (options: Options): Plugin => {
  // Vite's root, once its config is resolved: the options' paths are from it. Only the dev server
  // plays the examples' movies: a build never holds them.
  let root = ""
  let serving = false
  const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
    Effect.runPromise(effect.pipe(Effect.provide(platform)))

  const source = Effect.fnUntraced(function* (id: string, watch: (file: string) => void) {
    const path = yield* Path.Path
    const content = path.resolve(root, options.content)
    const reference = path.resolve(root, options.reference)
    const name = id.slice(prefix.length)
    if (name === "snippets") return exportDefault(yield* highlight(snippets))
    if (name === "examples") {
      const repository = path.resolve(root, options.repository)
      const data = yield* examplesData(repository, serving)
      // A summary is the comment a film opens with: an edit to it shows on the page.
      for (const film of data.films) watch(path.join(repository, film.path))
      watch(path.join(repository, layout.manifest))
      return exportDefault(data)
    }
    if (name === "features") {
      const fs = yield* FileSystem.FileSystem
      const folder = path.resolve(root, options.features)
      const files = [
        { name: hero.file, file: path.join(folder, hero.file) },
        ...tabs.map((tab) => ({ name: tab.file, file: path.join(folder, "examples", tab.file) })),
        // The For agents page's, by their path under features/.
        ...agentFilms.map((film) => ({ name: film.path, file: path.join(folder, film.path) })),
      ]
      const sources = yield* Effect.forEach(files, ({ name, file }) =>
        Effect.flatMap(fs.readFileString(file), (code) => {
          watch(file)
          return Effect.map(shownOf(file, code), (shown) => [name, shown] as const)
        }),
      )
      // What the For agents page marks, each in the film or the output it marks.
      const shown = new Map(sources)
      const marked = [
        ...agentFilms.map((film) => ({ where: film.path, text: shown.get(film.path) ?? "", marks: film.marks })),
        ...printouts.map(({ terminal, marks }) => ({
          where: terminal.text.split("\n")[0] ?? "",
          text: terminal.text,
          marks,
        })),
      ]
      for (const { where, text, marks } of marked) {
        const [mark] = unmarked(text, marks)
        if (mark !== undefined) return yield* new MarkError({ where, mark })
      }
      const highlights = yield* highlight([
        ...sources.map(([, code]) => ({ code, language: "ts" })),
        { code: install, language: "sh" },
        // The lines the For agents page shows changed, before and after.
        ...changes.map((code) => ({ code, language: "ts" })),
      ])
      return exportDefault({ sources: Object.fromEntries(sources), highlights })
    }
    if (name === "guides" || name.startsWith("guide/")) {
      const guides = yield* readGuides(content)
      for (const guide of guides) watch(guide.file)
      if (name === "guides") {
        const index = guides.map(({ slug, title, summary, order }) => ({ slug, title, summary, order }))
        return (
          exportConst("guides", index) +
          loaders(
            "guide",
            index.map(({ slug }) => slug),
          )
        )
      }
      const guide = guides.find(({ slug }) => slug === name.slice("guide/".length))
      if (guide === undefined) return undefined
      const document = Markdown.encodeDocument(guide.document)
      return exportDefault({ document, highlights: yield* highlight(codeBlocks(document)) })
    }
    if (name === "reference" || name.startsWith("reference/")) {
      watch(reference)
      const modules = yield* readReference(reference)
      if (name === "reference") {
        const index = modules.map(({ slug, name, group, categories }) => ({
          slug,
          name,
          group,
          count: categories.reduce((sum, { entries }) => sum + entries.length, 0),
        }))
        return (
          exportConst("modules", index) +
          loaders(
            "reference",
            index.map(({ slug }) => slug),
          )
        )
      }
      const found = modules.find((entry) => entry.slug === name.slice("reference/".length))
      if (found === undefined) return undefined
      const { module, catalog } = yield* catalogued(found, path.resolve(root, options.fontFamilies), watch)
      const encoded = encodeModule(module)
      const imports = importsOf(module)
      const code = [
        ...codeBlocks(encoded),
        { code: imports.named, language: "ts" },
        ...(imports.path === undefined ? [] : [{ code: imports.path, language: "ts" }]),
        ...module.categories.flatMap(({ entries }) =>
          entries.map(({ signature }) => ({ code: signature, language: "ts" })),
        ),
        ...(catalog === undefined ? [] : [{ code: catalog.example.signature, language: "ts" }]),
      ]
      return exportDefault({
        module: encoded,
        highlights: yield* highlight(code),
        ...(catalog === undefined ? {} : { catalog }),
      })
    }
    return undefined
  })

  return {
    name: "corte-docs:content",
    configResolved: (config) => {
      root = config.root
      serving = config.command === "serve"
    },
    // The examples' movies. Their page loads again when `bun run examples` writes what it rendered:
    // the manifest is a file its module watches.
    configureServer: (server) =>
      Effect.runSync(
        Effect.gen(function* () {
          const path = yield* Path.Path
          const repository = path.resolve(root, options.repository)
          server.middlewares.use(mediaMiddleware(repository, path))
          server.watcher.add(path.join(repository, layout.manifest))
        }).pipe(Effect.provide(platform)),
      ),
    resolveId: (id) => (id.startsWith(prefix) ? `\0${id}` : undefined),
    load(id) {
      if (!id.startsWith(`\0${prefix}`)) return undefined
      return run(source(id.slice(1), (file) => this.addWatchFile(file)))
    },
  }
}
