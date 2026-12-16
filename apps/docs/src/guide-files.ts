import { Array, Data, Effect, FileSystem, Option, Order, Path, Schema } from "effect"
import type * as Markdown from "effect/ui/html/Markdown"
import { MarkdownParser } from "effect/ui/html"
import { GuideFrontmatter, GuideIslands, headingsOf, type Heading } from "./markdown.ts"

// The guides as files: what the site's build (content.ts), its crawler files (crawlers.ts) and its
// cards (og/cards.ts) read. A top-level `.md` in the folder is a guide on its own; a folder is a
// section, its `index.md` the section's page and every other `.md` in it one of its guides.

/** A guide's Markdown, or the folder they're in, that the site can't take. */
export class GuideError extends Data.TaggedError("GuideError")<{
  readonly file: string
  readonly message: string
  readonly cause?: unknown
}> {}

/** A guide or a section's page, read and parsed. */
export interface GuideFile {
  /** Its path under the folder, without `.md` or `/index.md`: `3d/materials`, `3d`, `getting-started`. */
  readonly slug: string
  readonly title: string
  readonly summary: string
  readonly order: number
  readonly kind: "section" | "guide"
  /** The section it's in, or `null` for a section or a guide on its own. */
  readonly section: string | null
  /** Its path, for messages. */
  readonly file: string
  /** Its Markdown, as written. */
  readonly source: string
  readonly document: Markdown.Document
  readonly headings: ReadonlyArray<Heading>
}

const byOrder = Order.mapInput(Order.Number, (guide: GuideFile) => guide.order)

/** Every guide and section's page under `content`, in reading order: each section's guides after its page. */
export const readGuideFiles = Effect.fnUntraced(function* (content: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const names = (yield* fs.readDirectory(content, { recursive: true })).filter((name) => name.endsWith(".md")).sort()
  const files = yield* Effect.forEach(names, (name) =>
    Effect.gen(function* () {
      const file = path.join(content, name)
      const parts = name.split(path.sep)
      if (parts.length > 2) {
        return yield* new GuideError({
          file,
          message: `${file}: a guide goes in src/content or in one folder of it, a section; move it up`,
        })
      }
      const source = yield* fs.readFileString(file)
      const { document, frontmatter } = yield* Effect.try({
        try: () =>
          MarkdownParser.parseMarkdownWithFrontmatter(source, { islands: GuideIslands, frontmatter: GuideFrontmatter }),
        catch: (cause) => new GuideError({ file, message: `${file}: ${String(cause)}`, cause }),
      })
      const meta = yield* Schema.decodeUnknownEffect(GuideFrontmatter)(Option.getOrElse(frontmatter, () => ({}))).pipe(
        Effect.mapError(
          (cause) =>
            new GuideError({
              file,
              message: `${file}: its frontmatter needs a title, a summary and an order: ${cause.message}`,
              cause,
            }),
        ),
      )
      const [folder, base] = parts.length === 2 ? [parts[0] ?? "", parts[1] ?? ""] : [null, parts[0] ?? ""]
      const stem = base.replace(/\.md$/, "")
      const guide: GuideFile = {
        ...meta,
        slug: folder === null ? stem : stem === "index" ? folder : `${folder}/${stem}`,
        kind: folder !== null && stem === "index" ? "section" : "guide",
        section: folder !== null && stem !== "index" ? folder : null,
        file,
        source,
        document,
        headings: headingsOf(document),
      }
      return guide
    }),
  )
  const top = Array.sort(
    files.filter((guide) => guide.section === null),
    byOrder,
  )
  const orphans = files.filter(
    (guide) => guide.section !== null && !top.some((section) => section.slug === guide.section),
  )
  const [orphan] = orphans
  if (orphan !== undefined) {
    return yield* new GuideError({
      file: orphan.file,
      message: `${orphan.file}: its folder, ${orphan.section}, has no index.md: give the section a page with its title, summary and order`,
    })
  }
  return top.flatMap((entry) =>
    entry.kind === "section"
      ? [
          entry,
          ...Array.sort(
            files.filter((guide) => guide.section === entry.slug),
            byOrder,
          ),
        ]
      : [entry],
  )
})

/** Every link of a document, by its URL. */
export const linksOf = (document: Markdown.Document): ReadonlyArray<string> => {
  const inline = (inlines: ReadonlyArray<Markdown.Inline>): ReadonlyArray<string> =>
    inlines.flatMap((each) => {
      switch (each._tag) {
        case "Link":
          return [each.url, ...inline(each.content)]
        case "Emphasis":
        case "Strong":
        case "Strikethrough":
          return inline(each.content)
        default:
          return []
      }
    })
  const block = (blocks: ReadonlyArray<Markdown.Block>): ReadonlyArray<string> =>
    blocks.flatMap((each) => {
      switch (each._tag) {
        case "Heading":
        case "Paragraph":
          return inline(each.content)
        case "Blockquote":
        case "Island":
          return block(each.blocks)
        case "List":
          return each.items.flatMap((item) => block(item.blocks))
        case "Table":
          return [each.headerRow, ...each.bodyRows].flatMap((row) => row.cells.flatMap((cell) => inline(cell.content)))
        default:
          return []
      }
    })
  return block(document.blocks)
}

/**
 * Each link of the guides into the guides or the API reference that goes nowhere: to a guide
 * there isn't, a heading a guide doesn't have or a module there isn't. `modules` are the
 * reference's slugs.
 */
export const brokenLinks = (guides: ReadonlyArray<GuideFile>, modules: ReadonlyArray<string>) => {
  const bySlug = new Map(guides.map((guide) => [guide.slug, guide]))
  return guides.flatMap((guide) =>
    linksOf(guide.document).flatMap((url) => {
      const [target = "", anchor] = url.split("#")
      if (target.startsWith("/api/")) {
        const module = target.slice("/api/".length)
        return modules.includes(module) ? [] : [`${guide.file}: links to ${url}, but the API has no module ${module}`]
      }
      if (!target.startsWith("/docs/") && !(target === "" && anchor !== undefined)) return []
      const linked = target === "" ? guide : bySlug.get(target.slice("/docs/".length))
      if (linked === undefined) return [`${guide.file}: links to ${url}, but there's no guide ${target}`]
      if (anchor === undefined || linked.headings.some((heading) => heading.id === anchor)) return []
      return [
        `${guide.file}: links to ${url}, but ${linked.file} has no heading with that anchor; it has ${linked.headings.map((heading) => `#${heading.id}`).join(", ")}`,
      ]
    }),
  )
}
