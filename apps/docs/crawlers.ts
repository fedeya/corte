import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { Array, Data, Effect, FileSystem, Layer, Option, Order, Path, Schema } from "effect"
import { MarkdownParser } from "effect/ui/html"
import { packageName } from "@corte/core/internal/package-name"
import type { Plugin } from "vite"
import { shownOf } from "./content.ts"
import { type Beat, films as agentFilms, loop, page as agentsPage, sections } from "./src/agents.ts"
import { departments, page as featuresPage, tabs } from "./src/features.ts"
import { GuideFrontmatter, GuideIslands } from "./src/markdown.ts"
import { Group, importsOf, inlineMarkdown, ReferenceJson } from "./src/reference.ts"
import {
  buildNote,
  comparison,
  type Comparison,
  type Example,
  firstLight,
  layers,
  race,
  reviewed,
  takes,
  turbine,
} from "./src/comparisons.ts"
import { Competitor, SiteRoute } from "./src/routes.ts"

// The files a crawler or an agent asks a site for, written once its pages are prerendered:
//
// - `sitemap.xml`, every prerendered page by its canonical URL, read from the page itself, so it
//   lists exactly what was built and nothing a page keeps out of search (`noindex`);
// - `robots.txt`, which lets everything in and points at the sitemap;
// - `llms.txt` (https://llmstxt.org), what corte is and where its feature pages, comparisons,
//   each guide and each module are, for an agent; those pages and each guide as Markdown at its own
//   path plus `.md`, and all of them in one `llms-full.txt`.
//
// It also fails the build while a page points at a card that og/cards.ts hasn't rendered.

/** A page points at a card that isn't in the build. */
export class MissingCardsError extends Data.TaggedError("MissingCardsError")<{
  readonly cards: ReadonlyArray<string>
  readonly message: string
}> {}

const missingCards = (cards: ReadonlyArray<string>) =>
  new MissingCardsError({
    cards,
    message: `No card for ${cards.join(", ")}: a page points at it, and og/cards.ts, which the build runs first, didn't render it: give it a card in og/cards.ts.`,
  })

/** A guide's Markdown that the site's parser refuses. */
export class GuideError extends Data.TaggedError("GuideError")<{
  readonly file: string
  readonly message: string
  readonly cause: unknown
}> {}

interface Options {
  /** Where the site is served, such as `https://corte.example`. */
  readonly origin: string
  /** The guides' Markdown, from the project's root. */
  readonly content: string
  /** The API reference `scripts/api.ts` writes, from the project's root. */
  readonly reference: string
  /** The For agents page's films, from the project's root. */
  readonly features: string
}

/** The platform the build runs on: Vite runs in Node, and these Bun layers are Node's. */
const platform = Layer.mergeAll(BunFileSystem.layer, BunPath.layer)

export const crawlers = (options: Options): Plugin => ({
  name: "corte-docs:crawlers",
  apply: "build",
  // After the build, so the pages it reads are the prerendered ones.
  buildApp: {
    order: "post",
    handler: (builder) => {
      const client = builder.environments["client"]
      if (client === undefined) return Promise.reject(new Error("crawlers: the build has no client environment"))
      const { root, build } = client.config
      return Effect.runPromise(write({ ...options, root, outDir: build.outDir }).pipe(Effect.provide(platform)))
    },
  },
})

const write = Effect.fnUntraced(function* (options: Options & { readonly root: string; readonly outDir: string }) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const outDir = path.resolve(options.root, options.outDir)
  const absolute = (pathname: string) => new URL(pathname, options.origin).href
  // A guide's Markdown is at its page's path plus `.md`.
  const guideMarkdown = (slug: string) => absolute(`${SiteRoute.print(SiteRoute.Guide({ params: { slug } }))}.md`)
  const modulePage = (module: string) => absolute(SiteRoute.print(SiteRoute.Reference({ params: { module } })))

  const pages = yield* builtPages(outDir)
  const missing = yield* Effect.filter(Array.dedupe(pages.flatMap((page) => page.cards)), (card) =>
    Effect.map(fs.exists(path.join(outDir, card)), (found) => !found),
  )
  if (missing.length > 0) return yield* missingCards(missing)

  const guides = yield* readGuides(path.resolve(options.root, options.content))
  const features = { ...featuresPage, markdown: featuresAsMarkdown(guideMarkdown, modulePage) }
  const featuresLink = absolute(`${SiteRoute.print(SiteRoute.Features())}.md`)
  // The For agents page's films, as it shows them, by their path under features/.
  const featuresFolder = path.resolve(options.root, options.features)
  const films = new Map(
    yield* Effect.forEach(Array.dedupe(agentFilms.map((film) => film.path)), (film) =>
      Effect.flatMap(fs.readFileString(path.join(featuresFolder, film)), (code) =>
        Effect.map(shownOf(film, code), (shown) => [film, shown] as const),
      ),
    ),
  )
  const agents = { ...agentsPage, markdown: agentsAsMarkdown(films) }
  const agentsLink = absolute(`${SiteRoute.print(SiteRoute.Agents())}.md`)
  const modules = yield* Schema.decodeEffect(ReferenceJson)(
    yield* fs.readFileString(path.resolve(options.root, options.reference)),
  )

  const comparisons = Competitor.literals.map((engine) => {
    const page = comparison(engine)
    return { ...page, markdown: comparisonAsMarkdown(page, absolute) }
  })

  const intro = [
    "# corte",
    "",
    "> A video library made for coding agents: a film is one TypeScript file, and corte gives an agent everything a film needs (picture, 3D, voices, music, captions) and a way to check each of them without eyes or ears, in commands that print what a frame shows and how a mix sounds.",
    "",
    `corte is built on Effect and Effect UI: a view is a pure function of its inputs, and what can fail and what a film needs are in the types. It runs on Bun and encodes with FFmpeg. Install it with \`bun add ${packageName} effect @effect/platform-bun\`, and give a coding agent its skills with \`bunx corte install skill\`.`,
  ]
  const llms = [
    ...intro,
    "",
    "## Features",
    "",
    `- [${features.title}](${featuresLink}): ${features.summary}`,
    `- [${agents.title}](${agentsLink}): ${agents.summary} Every check an agent can run, with real output.`,
    "",
    "## Comparisons",
    "",
    ...comparisons.map((page) => `- [${page.title}](${absolute(page.path)}.md): ${page.summary}`),
    "",
    "## Guides",
    "",
    ...guides.map((guide) => `- [${guide.title}](${guideMarkdown(guide.slug)}): ${guide.summary}`),
    "",
    ...Group.literals.flatMap((group) => [
      `## API reference: ${group}`,
      "",
      ...modules
        .filter((module) => module.group === group)
        .map(
          (module) => `- [${importsOf(module).label}](${modulePage(module.slug)}): ${inlineMarkdown(module.summary)}`,
        ),
      "",
    ]),
    "## Optional",
    "",
    `- [Every page in one file](${absolute("/llms-full.txt")}): the feature pages, comparisons and guides above, in order, as Markdown`,
    "",
  ]
  // By URL: a prefix sorts before what extends it, so the home comes first.
  const listed = Array.sort(
    pages.flatMap((page) => (page.canonical === undefined ? [] : [page.canonical])),
    Order.String,
  )

  const files = [
    { file: "sitemap.xml", text: sitemap(listed) },
    {
      file: "robots.txt",
      text: ["User-agent: *", "Allow: /", "", `Sitemap: ${absolute("/sitemap.xml")}`, ""].join("\n"),
    },
    { file: "llms.txt", text: llms.join("\n") },
    {
      file: "llms-full.txt",
      text: [
        ...intro,
        "",
        features.markdown,
        agents.markdown,
        ...comparisons.map((page) => page.markdown),
        ...guides.map((guide) => guide.markdown),
      ].join("\n"),
    },
    ...comparisons.map((page) => ({ file: `${page.path.slice(1)}.md`, text: page.markdown })),
    { file: "features.md", text: features.markdown },
    { file: "features/agents.md", text: agents.markdown },
    ...guides.map((guide) => ({ file: `docs/${guide.slug}.md`, text: guide.markdown })),
  ]
  yield* Effect.forEach(
    files,
    ({ file, text }) =>
      fs
        .makeDirectory(path.dirname(path.join(outDir, file)), { recursive: true })
        .pipe(Effect.andThen(fs.writeFileString(path.join(outDir, file), text))),
    { concurrency: "unbounded", discard: true },
  )
})

/**
 * What each built page says about itself: its canonical URL, unless it keeps out of search
 * (`noindex`), and the cards it points at, as paths.
 */
const builtPages = Effect.fnUntraced(function* (outDir: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const files = (yield* fs.readDirectory(outDir, { recursive: true })).filter((file) => file.endsWith(".html"))
  return yield* Effect.forEach(
    files,
    (file) =>
      Effect.map(fs.readFileString(path.join(outDir, file)), (html) => {
        const noindex = /<meta\b[^>]*\bname="robots"[^>]*\bcontent="[^"]*noindex/.test(html)
        const link = /<link\b[^>]*\brel="canonical"[^>]*>/.exec(html)?.[0]
        const href = link === undefined ? undefined : /\bhref="([^"]+)"/.exec(link)?.[1]
        const cards = [...html.matchAll(/<meta\b[^>]*\bproperty="og:image"[^>]*\bcontent="([^"]+)"/g)].map(
          ([, url]) => new URL(url ?? "").pathname,
        )
        return { canonical: noindex || file === "404.html" ? undefined : href, cards }
      }),
    { concurrency: "unbounded" },
  )
})

const escapeXml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

const sitemap = (urls: ReadonlyArray<string>) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((url) => `  <url><loc>${escapeXml(url)}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n")

/** The guides, in the site's order, each as Markdown that stands alone: its title and summary first. */
export const readGuides = Effect.fnUntraced(function* (content: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const files = (yield* fs.readDirectory(content)).filter((file) => file.endsWith(".md"))
  const guides = yield* Effect.forEach(files, (file) =>
    Effect.gen(function* () {
      const source = yield* fs.readFileString(path.join(content, file))
      const { frontmatter } = yield* Effect.try({
        try: () =>
          MarkdownParser.parseMarkdownWithFrontmatter(source, { islands: GuideIslands, frontmatter: GuideFrontmatter }),
        catch: (cause) => new GuideError({ file, message: `${file}: ${String(cause)}`, cause }),
      })
      const meta = yield* Schema.decodeUnknownEffect(GuideFrontmatter)(Option.getOrElse(frontmatter, () => ({})))
      const body = callouts(source.replace(/^---\n[\s\S]*?\n---\n/, "").trim())
      return { slug: file.replace(/\.md$/, ""), ...meta, markdown: `# ${meta.title}\n\n> ${meta.summary}\n\n${body}\n` }
    }),
  )
  return Array.sort(
    guides,
    Order.mapInput(Order.Number, (guide: (typeof guides)[number]) => guide.order),
  )
})

/**
 * The Features page as Markdown that stands alone: its title and summary, then each department,
 * with its guide at `guideMarkdown`.
 */
const featuresAsMarkdown = (guideMarkdown: (slug: string) => string, modulePage: (slug: string) => string) =>
  [
    `# ${featuresPage.title}`,
    "",
    `> ${featuresPage.summary}`,
    "",
    ...tabs.flatMap((tab) => [`## ${tab.name}`, "", tab.lede, "", `Guide: ${guideMarkdown(tab.guide)}.`, ""]),
    "## Everything, by department",
    "",
    ...departments.flatMap((department) => [
      `### ${department.name}`,
      "",
      ...department.features.map((feature) => `- **${feature.title}.** ${feature.text}`),
      "",
      [
        `Guide: ${guideMarkdown(department.guide)}`,
        ...(department.modules.length === 0
          ? []
          : [
              `Modules: ${department.modules.map((name) => `[${name}](${modulePage(name.toLowerCase())})`).join(", ")}`,
            ]),
      ].join(". ") + ".",
      "",
    ]),
  ].join("\n")

/** Text in a fence of its own: one longer than any run of backticks in it. */
const fenced = (language: string, text: string) => {
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(([run]) => run.length + 1)))
  return [`${fence}${language}`, text, fence].join("\n")
}

/**
 * The For agents page as Markdown that stands alone: its title and summary, its loop, then each
 * section with its films' code, the lines it changed and what each command printed, by `films`, the
 * shown code of each film by its path under features/.
 */
const agentsAsMarkdown = (films: ReadonlyMap<string, string>) => {
  const fileName = (file: string) => file.slice(file.lastIndexOf("/") + 1)
  const film = (file: string) => [`\`${fileName(file)}\`:`, "", fenced("ts", films.get(file) ?? ""), ""]
  const change = (file: string, note: string, was: string, is: string) => [
    `In \`${file}\`, ${note}:`,
    "",
    fenced("diff", `- ${was}\n+ ${is}`),
    "",
  ]
  const picture = (alt: string, made: string | undefined) => [
    made === undefined ? `A picture: ${alt}.` : `A picture, made by \`${made}\`: ${alt}.`,
    "",
  ]
  const beat = ({ title, note, left, right, made }: Beat) => [
    `### ${title}`,
    "",
    note,
    "",
    ...(left === undefined
      ? []
      : left._tag === "Film"
        ? film(left.path)
        : left._tag === "Change"
          ? change(left.file, left.note, left.was, left.is)
          : picture(left.alt, made)),
    ...(right._tag === "Terminal" ? [fenced("text", right.text), ""] : picture(right.alt, made)),
  ]
  return [
    `# ${agentsPage.title}: ${agentsPage.headline}`,
    "",
    `> ${agentsPage.summary}`,
    "",
    "## The loop",
    "",
    "An agent writes a film and checks it; it changes what the check said to, and checks it again.",
    "",
    // The film as the check first found it: before the line it changed.
    `\`${fileName(loop.film.path)}\`:`,
    "",
    fenced("ts", (films.get(loop.film.path) ?? "").replace(loop.fix.is, loop.fix.was)),
    "",
    fenced("text", loop.found.text),
    "",
    ...change(loop.fix.file, loop.fix.note, loop.fix.was, loop.fix.is),
    fenced("text", loop.passed.text),
    "",
    ...sections.flatMap((section) => [
      `## ${section.title}`,
      "",
      `Runs: ${section.commands}.`,
      "",
      section.lede,
      "",
      ...section.beats.flatMap(beat),
    ]),
  ].join("\n")
}

/** The site's `:::Callout{tone="tip"}` islands as the blockquotes any Markdown reader knows. */
const callouts = (markdown: string) =>
  markdown.replaceAll(/^:::Callout\{tone="(\w+)"\}\n([\s\S]*?)\n:::$/gm, (_, tone: string, inner: string) =>
    [
      `> **${tone.charAt(0).toUpperCase()}${tone.slice(1)}:**`,
      ...inner.split("\n").map((line) => `> ${line}`.trimEnd()),
    ].join("\n"),
  )

const exampleBlock = ({ language, code }: Example) => fenced(language, code)

const comparisonAsMarkdown = (page: Comparison, absolute: (path: string) => string) =>
  [
    `# ${page.title}`,
    "",
    `> ${page.summary}`,
    "",
    `Reviewed by the corte project on ${reviewed}. [Comparison](${absolute(page.path)})`,
    "",
    buildNote,
    "",
    "## Watch First Light",
    "",
    firstLight.description,
    "",
    `[60-second film](${absolute(firstLight.movie)}) · [English captions](${absolute(firstLight.captions)}) · [FirstLight.ts](${absolute(firstLight.source)})`,
    "",
    "## How we made First Light",
    "",
    firstLight.production,
    "",
    firstLight.revision,
    "",
    ...firstLight.edits.map(
      (edit) =>
        `- [${edit.label}](${absolute(`/compare/first-light-${edit.id}.mp4`)}) · ${edit.tempo} BPM · ${edit.shots.map((shot) => `${shot.name} ${shot.seconds}s`).join(" → ")} · “${edit.line}”`,
    ),
    "",
    firstLight.instructions,
    "",
    exampleBlock(firstLight.script),
    "",
    firstLight.scene,
    "",
    firstLight.sound,
    "",
    `${firstLight.verification} [Original render reports and frame inspection](${absolute(firstLight.report)}) · [Frame 512](${absolute(firstLight.poster)})`,
    "",
    "The web player uses a compressed copy. Check identity against the original local render.",
    "",
    exampleBlock(firstLight.commands),
    "",
    "## How the engines compare",
    "",
    `| Workflow | Better fit | corte ${page.corteVersion} | ${page.name} ${page.version} |`,
    "| --- | --- | --- | --- |",
    ...page.rows.map(
      (row) =>
        `| ${row.topic} | ${row.fit === "either" ? "—" : row.fit === "corte" ? "corte" : page.name} | ${row.corte} [Source](${row.source}) | ${row.other} [Docs](${row.evidence}) |`,
    ),
    "",
    `[Perihelion, a 22-second orbital race rendered in corte ${page.corteVersion}](${absolute(page.film.movie)}) · [English captions](${absolute(page.film.captions)}) · [Perihelion.ts](${absolute(page.film.source)})`,
    "",
    `[${turbine.title}](${absolute(turbine.clip)})`,
    "",
    turbine.description,
    "",
    `## ${race.edit}`,
    "",
    race.change,
    "",
    ...takes.map(
      (take) =>
        `- [${take.label}](${absolute(`/compare/${take.id}.mp4`)}) “${take.line}” Engine sound starts at frame ${take.engine}, cut at frame ${take.cut}.`,
    ),
    "",
    page.experiment,
    "",
    "### corte",
    "",
    race.timing,
    "",
    exampleBlock(race.cue),
    "",
    exampleBlock(turbine.sync),
    "",
    `### ${page.name}`,
    "",
    page.timing,
    "",
    exampleBlock(page.timingExample),
    "",
    "## Hear how the music changes under the voice",
    "",
    race.audio,
    "",
    `[Fixed levels](${absolute("/compare/flat.m4a")}) · [Dialogue lowers the mix](${absolute("/compare/ducked.m4a")})`,
    "",
    exampleBlock(race.duck),
    "",
    page.audio,
    "",
    exampleBlock(page.mix),
    "",
    "## What can an agent verify?",
    "",
    race.inspect,
    "",
    exampleBlock(race.verify),
    "",
    race.reuse,
    "",
    ...race.proof.map(({ label, href }) => `- [${label}](${absolute(href)})`),
    "",
    page.review,
    "",
    exampleBlock(page.inspect),
    "",
    `## ${race.checksTitle}`,
    "",
    ...race.checks.map((check) => `- **${check.title}** — ${check.result}`),
    "",
    race.limits,
    "",
    exampleBlock(race.checkCommands),
    "",
    `## ${race.title}`,
    "",
    race.intro,
    "",
    ...layers.flatMap((layer) => [
      `### [${layer.label}](${absolute(`/compare/${layer.id}.${layer.id === "fly" ? "mp4" : "jpg"}`)})`,
      "",
      layer.text,
      "",
      exampleBlock(layer.example),
      "",
    ]),
    "## Reproduce the edit",
    "",
    race.method,
    "",
    race.delivery,
    "",
    exampleBlock(race.commands),
    "",
    `[Revised ${page.name} edit](${absolute(page.movie)}) · [${page.file}](${absolute(page.source)}) · [Shared footage and stems](${absolute("/compare/launch-media.zip")})`,
    "",
    exampleBlock(page.commands),
    "",
    ...page.questions.flatMap((item) => [`## ${item.question}`, "", `${item.answer} [Source](${item.href})`, ""]),
    "## Sources",
    "",
    ...page.sources.map(({ label, href }) => `- [${label}](${href})`),
    "",
  ].join("\n")
