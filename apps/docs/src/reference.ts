import * as Markdown from "effect/ui/html/Markdown"
import { Schema } from "effect"

// The API reference `scripts/api.ts` reads from corte's TSDoc and the reference pages show: one
// schema for the file it writes and the pages that decode it.

/** What an export is, by its declaration. */
export const Kind = Schema.Literals(["function", "class", "interface", "type", "const", "namespace"])
export type Kind = typeof Kind.Type

/** Where a module goes in the sidebar: its barrel comment's `@category`. */
export const Group = Schema.Literals(["authoring", "rendering"])
export type Group = typeof Group.Type

/** One export: its signature, and its TSDoc as Markdown. */
export const Entry = Schema.Struct({
  name: Schema.String,
  kind: Kind,
  signature: Schema.String,
  doc: Markdown.Document,
})
export type Entry = typeof Entry.Type

/** The exports of a module under one `@category`, by name. */
export const Category = Schema.Struct({ name: Schema.String, entries: Schema.Array(Entry) })
export type Category = typeof Category.Type

/** A module of corte, `corte/<name>`: its summary, from its barrel comment, and its exports. */
export const Module = Schema.Struct({
  /** The URL segment: `movie` for `Movie`. */
  slug: Schema.String,
  name: Schema.String,
  group: Group,
  summary: Markdown.Document,
  categories: Schema.Array(Category),
})
export type Module = typeof Module.Type

export const Reference = Schema.Array(Module)

/** The file `scripts/api.ts` writes. */
export const ReferenceJson = Schema.fromJsonString(Reference)

const inlineText =
  (code: (value: string) => string) =>
  (inline: Markdown.Inline): string => {
    switch (inline._tag) {
      case "Text":
        return inline.value
      case "InlineCode":
        return code(inline.value)
      case "HardBreak":
        return " "
      case "Image":
        return inline.alt
      case "Emphasis":
      case "Strong":
      case "Strikethrough":
      case "Link":
        return inline.content.map(inlineText(code)).join("")
    }
  }

const paragraphs = (document: Markdown.Document, code: (value: string) => string): string =>
  document.blocks
    .flatMap((block) => (block._tag === "Paragraph" ? [block.content.map(inlineText(code)).join("")] : []))
    .join(" ")
    .replaceAll(/\s+/g, " ")
    .trim()

/** A Markdown document's paragraphs as one line of plain text: a page's description, from TSDoc. */
export const plainText = (document: Markdown.Document): string => paragraphs(document, (value) => value)

/** A Markdown document's paragraphs as one line of Markdown that keeps its code spans: for `llms.txt`. */
export const inlineMarkdown = (document: Markdown.Document): string => paragraphs(document, (value) => `\`${value}\``)
