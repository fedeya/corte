import { Schema } from "effect"
import { load, versions as index } from "virtual:corte-docs/guides"
import { Version } from "./versions.ts"

// The guides as the site lists them, in reading order, for each version of the docs. Each guide's
// document is in a module of its own (`content.ts`), which only its page loads.
//
// The guides live in a folder: a top-level `.md` is a guide on its own, and a subfolder is a
// section, its `index.md` the section's page and every other `.md` in it one of its guides.

/** A guide or a section as the site lists it: in the sidebar, the pager and the prerender. */
export const GuideSummary = Schema.Struct({
  /** Its path in the guides' folder, without `.md` or `/index.md`: `3d/materials`, `3d`, `getting-started`. */
  slug: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  /** A section's own page, or a guide. */
  kind: Schema.Literals(["section", "guide"]),
  /** The slug of the section it's in, or `null` for a section or a guide on its own. */
  section: Schema.NullOr(Schema.String),
})
export type Guide = typeof GuideSummary.Type

/** A version's guides: its label, `0.2.1` or `next`, and every page in reading order, each section's guides after its page. */
const Edition = Schema.Struct({ label: Schema.String, guides: Schema.Array(GuideSummary) })

const editions = Schema.decodeUnknownSync(Schema.Record(Version, Edition))(index)

/** What `version` is called in its switch: the released version's number, or `next`. */
export const versionLabel = (version: Version) => editions[version].label

/** Every section's page and every guide of `version`, in reading order. */
export const guidesOf = (version: Version) => editions[version].guides

export const findGuide = (version: Version, slug: string) => guidesOf(version).find((guide) => guide.slug === slug)

/** A section's guides, in order. */
export const guidesIn = (version: Version, section: string) =>
  guidesOf(version).filter((guide) => guide.section === section)

/** What the sidebar lists at its top level: the sections and the guides on their own. */
export const topLevel = (version: Version) => guidesOf(version).filter((guide) => guide.section === null)

/** Loads a guide's module: its document, its headings and its code's tokens. */
export const loadGuide = (version: Version, slug: string) => load[`${version}/${slug}`]?.()
