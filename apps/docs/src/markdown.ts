import type * as Markdown from "effect/ui/html/Markdown"
import { Schema } from "effect"

// One vocabulary for the Markdown build (vite.config.ts) and the pages that render it.
export const GuideIslands = { Callout: Schema.Struct({ tone: Schema.Literals(["tip", "warning"]) }) }

/** What a guide, or a section's `index.md`, says about itself. */
export const GuideFrontmatter = Schema.Struct({
  title: Schema.String,
  summary: Schema.String,
  /** Where it goes among its siblings: the top-level guides and sections, or a section's guides. */
  order: Schema.FiniteFromString,
})

/** A piece of inline Markdown as plain text, its code spans by their code. */
const inlineText = (inline: Markdown.Inline): string => {
  switch (inline._tag) {
    case "Text":
    case "InlineCode":
      return inline.value
    case "HardBreak":
      return " "
    case "Image":
      return inline.alt
    case "Emphasis":
    case "Strong":
    case "Strikethrough":
    case "Link":
      return plainInline(inline.content)
  }
}

/** Some inline Markdown as plain text, its code spans by their code. */
export const plainInline = (inlines: ReadonlyArray<Markdown.Inline>): string => inlines.map(inlineText).join("")

/**
 * A heading's anchor: its text in lower case, each run of characters that aren't letters or
 * digits made one hyphen, none at the ends. `What's new` is `what-s-new`.
 */
export const headingId = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, "-")
    .replaceAll(/^-+|-+$/g, "")

/** A guide's headings the page lists beside it, and that a link can point at. */
export const Heading = Schema.Struct({ level: Schema.Int, text: Schema.String, id: Schema.String })
export type Heading = typeof Heading.Type

/** The second- and third-level headings of a document, with their anchors. */
export const headingsOf = (document: Markdown.Document): ReadonlyArray<Heading> =>
  document.blocks.flatMap((block) => {
    if (block._tag !== "Heading" || (block.level !== 2 && block.level !== 3)) return []
    const text = plainInline(block.content)
    return [{ level: block.level, text, id: headingId(text) }]
  })
