import * as fs from "node:fs/promises"
import * as path from "node:path"
import { Option, Schema } from "effect"
import { MarkdownParser } from "effect/ui/html"
import type { Plugin } from "vite"
import { GuideFrontmatter, GuideIslands } from "./src/markdown.ts"
import { inlineMarkdown, Reference } from "./src/reference.ts"
import { SiteRoute } from "./src/routes.ts"

// The files a crawler or an agent asks a site for, written once its pages are prerendered:
//
// - `sitemap.xml`, every prerendered page by its canonical URL, read from the page itself, so it
//   lists exactly what was built and nothing a page keeps out of search (`noindex`);
// - `robots.txt`, which lets everything in and points at the sitemap;
// - `llms.txt` (https://llmstxt.org), what corte is and where each guide and module is, for an
//   agent; each guide as Markdown at its own path plus `.md`, and every guide in one
//   `llms-full.txt`.

interface Options {
  /** Where the site is served, such as `https://corte.example`. */
  readonly origin: string
  /** The guides' Markdown. */
  readonly content: string
  /** The API reference `scripts/api.ts` writes. */
  readonly reference: string
}

export const crawlers = (options: Options): Plugin => ({
  name: "corte-docs:crawlers",
  apply: "build",
  // After the build, so the pages it reads are the prerendered ones.
  buildApp: {
    order: "post",
    async handler(builder) {
      const client = builder.environments["client"]
      if (client === undefined) throw new Error("crawlers: the build has no client environment to write into")
      const outDir = path.resolve(client.config.root, client.config.build.outDir)
      const absolute = (pathname: string) => new URL(pathname, options.origin).href
      // A guide's Markdown is at its page's path plus `.md`.
      const guideMarkdown = (slug: string) => absolute(`${SiteRoute.print(SiteRoute.Guide({ params: { slug } }))}.md`)
      const modulePage = (module: string) => absolute(SiteRoute.print(SiteRoute.Reference({ params: { module } })))

      await cardsExist(outDir)
      const pages = await prerendered(outDir)
      const guides = await readGuides(options.content)
      const modules = Schema.decodeUnknownSync(Reference)(JSON.parse(await fs.readFile(options.reference, "utf8")))

      const intro = [
        "# corte",
        "",
        "> A video library made for coding agents: a film is one TypeScript file, and corte gives an agent everything a film needs (picture, 3D, voices, music, captions) and a way to check each of them without eyes or ears, in commands that print what a frame shows and how a mix sounds.",
        "",
        "corte is built on Effect and Effect UI: a view is a pure function of its inputs, and what can fail and what a film needs are in the types. It runs on Bun and encodes with FFmpeg. Install it with `bun add corte effect @effect/platform-bun`, and give a coding agent its skill with `bunx corte install skill`.",
      ]
      const llms = [
        ...intro,
        "",
        "## Guides",
        "",
        ...guides.map((guide) => `- [${guide.title}](${guideMarkdown(guide.slug)}): ${guide.summary}`),
        "",
        ...(["authoring", "rendering"] as const).flatMap((group) => [
          `## API reference: ${group}`,
          "",
          ...modules
            .filter((module) => module.group === group)
            .map((module) => `- [corte/${module.name}](${modulePage(module.slug)}): ${inlineMarkdown(module.summary)}`),
          "",
        ]),
        "## Optional",
        "",
        `- [Every guide in one file](${absolute("/llms-full.txt")}): the guides above, in order, as Markdown`,
        "",
      ]

      await Promise.all([
        write(outDir, "sitemap.xml", sitemap(pages)),
        write(
          outDir,
          "robots.txt",
          ["User-agent: *", "Allow: /", "", `Sitemap: ${absolute("/sitemap.xml")}`, ""].join("\n"),
        ),
        write(outDir, "llms.txt", llms.join("\n")),
        write(outDir, "llms-full.txt", [...intro, "", ...guides.map((guide) => guide.markdown)].join("\n")),
        ...guides.map((guide) => write(outDir, `docs/${guide.slug}.md`, guide.markdown)),
      ])
    },
  },
})

const write = (outDir: string, file: string, text: string) =>
  fs
    .mkdir(path.dirname(path.join(outDir, file)), { recursive: true })
    .then(() => fs.writeFile(path.join(outDir, file), text))

/** The canonical URL of every page built, but those kept out of search. */
const prerendered = async (outDir: string): Promise<ReadonlyArray<string>> => {
  const files = await fs.readdir(outDir, { recursive: true })
  const urls = await Promise.all(
    files
      .filter((file) => file.endsWith(".html") && file !== "404.html")
      .map(async (file) => {
        const html = await fs.readFile(path.join(outDir, file), "utf8")
        const noindex = /<meta\b[^>]*\bname="robots"[^>]*\bcontent="[^"]*noindex/.test(html)
        const link = /<link\b[^>]*\brel="canonical"[^>]*>/.exec(html)?.[0]
        const href = link === undefined ? undefined : /\bhref="([^"]+)"/.exec(link)?.[1]
        return noindex || href === undefined ? [] : [href]
      }),
  )
  // By URL: a prefix sorts before what extends it, so the home comes first.
  return urls.flat().sort()
}

/** Fails the build while a page points at a card og/cards.ts hasn't rendered. */
const cardsExist = async (outDir: string) => {
  const files = (await fs.readdir(outDir, { recursive: true })).filter((file) => file.endsWith(".html"))
  const missing = new Set<string>()
  for (const file of files) {
    const html = await fs.readFile(path.join(outDir, file), "utf8")
    for (const [, url] of html.matchAll(/<meta\b[^>]*\bproperty="og:image"[^>]*\bcontent="([^"]+)"/g)) {
      const card = new URL(url ?? "").pathname
      const found = await fs.stat(path.join(outDir, card)).then(
        () => true,
        () => false,
      )
      if (!found) missing.add(card)
    }
  }
  if (missing.size > 0) {
    throw new Error(
      `No card for ${[...missing].join(", ")}: a page points at it. Render the cards with \`bun run --cwd apps/docs og\`.`,
    )
  }
}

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
export const readGuides = async (content: string) => {
  const files = (await fs.readdir(content)).filter((file) => file.endsWith(".md"))
  const guides = await Promise.all(
    files.map(async (file) => {
      const source = await fs.readFile(path.join(content, file), "utf8")
      const { frontmatter } = MarkdownParser.parseMarkdownWithFrontmatter(source, {
        islands: GuideIslands,
        frontmatter: GuideFrontmatter,
      })
      const meta = Schema.decodeUnknownSync(GuideFrontmatter)(Option.getOrElse(frontmatter, () => ({})))
      const body = callouts(source.replace(/^---\n[\s\S]*?\n---\n/, "").trim())
      return { slug: file.replace(/\.md$/, ""), ...meta, markdown: `# ${meta.title}\n\n> ${meta.summary}\n\n${body}\n` }
    }),
  )
  return guides.sort((a, b) => a.order - b.order)
}

/** The site's `:::Callout{tone="tip"}` islands as the blockquotes any Markdown reader knows. */
const callouts = (markdown: string) =>
  markdown.replaceAll(/^:::Callout\{tone="(\w+)"\}\n([\s\S]*?)\n:::$/gm, (_, tone: string, inner: string) =>
    [
      `> **${tone.charAt(0).toUpperCase()}${tone.slice(1)}:**`,
      ...inner.split("\n").map((line) => `> ${line}`.trimEnd()),
    ].join("\n"),
  )
