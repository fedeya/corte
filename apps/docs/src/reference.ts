import * as Markdown from "effect/ui/html/Markdown"
import { Schema } from "effect"
import { packageName } from "@corte/core/internal/package-name"

// The API reference `scripts/api.ts` reads from corte's TSDoc and the reference pages show: one
// schema for the file it writes and the pages that decode it.

/** What an export is, by its declaration. */
export const Kind = Schema.Literals(["function", "class", "interface", "type", "const", "namespace"])
export type Kind = typeof Kind.Type

/** Where a module goes in the sidebar: its barrel comment's `@category`. */
export const Group = Schema.Literals(["authoring", "kit", "rendering"])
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

/** A public module or recipe catalog: its summary, from its barrel comment, and its exports. */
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

/** A Google Fonts family, as `corte-video/GoogleFonts` documents its function. */
export const FontFamily = Schema.Struct({
  /** The function's name: `Press_Start_2P`. */
  name: Schema.String,
  /** Google Fonts' kind of face, lower case: `sans serif`, `display`. */
  style: Schema.String,
  designers: Schema.Array(Schema.String),
  weights: Schema.Array(Schema.Int),
  italic: Schema.Array(Schema.Int),
})
export type FontFamily = typeof FontFamily.Type

/**
 * A category of a module shown as one table, not an entry each: GoogleFonts' two thousand
 * families, which differ only in their weights. One family's signature stands for them all.
 */
export const FontCatalog = Schema.Struct({
  category: Schema.String,
  example: Schema.Struct({ name: Schema.String, signature: Schema.String }),
  families: Schema.Array(FontFamily),
})
export type FontCatalog = typeof FontCatalog.Type

/** The import shown in the reference, search results and agent guides. */
export const importsOf = ({ name, group }: Pick<Module, "name" | "group">) => {
  const kit = group === "kit"
  const entry = kit ? `${packageName}/kit` : packageName
  return {
    named: `import { ${name} } from "${entry}"`,
    path: kit ? undefined : `"${packageName}/${name}"`,
    label: kit ? `${name} from ${entry}` : `${packageName}/${name}`,
  }
}

/** A module as the site lists it: in the sidebar, the prerender and its page's route. */
export const ModuleSummary = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  group: Group,
  count: Schema.Int,
})
export type ModuleSummary = typeof ModuleSummary.Type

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
