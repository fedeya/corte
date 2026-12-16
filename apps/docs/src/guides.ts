import { Schema } from "effect"
import { guides as index, load } from "virtual:corte-docs/guides"

// The guides as the site lists them, in reading order. Each guide's document is in a module of
// its own (`content.ts`), which only its page loads.
//
// The guides live in src/content: a top-level `.md` is a guide on its own, and a folder is a
// section, its `index.md` the section's page and every other `.md` in it one of its guides.

/** A guide or a section as the site lists it: in the sidebar, the pager and the prerender. */
export const GuideSummary = Schema.Struct({
  /** Its path under src/content, without `.md` or `/index.md`: `3d/materials`, `3d`, `getting-started`. */
  slug: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  /** A section's own page, or a guide. */
  kind: Schema.Literals(["section", "guide"]),
  /** The slug of the section it's in, or `null` for a section or a guide on its own. */
  section: Schema.NullOr(Schema.String),
})
export type Guide = typeof GuideSummary.Type

/** Every section's page and every guide, in reading order: each section's guides after its page. */
export const guides = Schema.decodeUnknownSync(Schema.Array(GuideSummary))(index)

export const findGuide = (slug: string) => guides.find((guide) => guide.slug === slug)

/** A section's guides, in order. */
export const guidesIn = (section: string) => guides.filter((guide) => guide.section === section)

/** What the sidebar lists at its top level: the sections and the guides on their own. */
export const topLevel = guides.filter((guide) => guide.section === null)

/** Loads a guide's module: its document, its headings and its code's tokens. */
export const loadGuide = (slug: string) => load[slug]?.()
