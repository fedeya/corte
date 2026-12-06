import { Schema } from "effect"
import { guides as index, load } from "virtual:corte-docs/guides"

// The guides as the site lists them, in order. Each guide's document is in a module of its own
// (`content.ts`), which only its page loads.

/** A guide as the site lists it: in the sidebar, the pager and the prerender. */
export const GuideSummary = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  order: Schema.Finite,
})
export type Guide = typeof GuideSummary.Type

export const guides = Schema.decodeUnknownSync(Schema.Array(GuideSummary))(index)

export const findGuide = (slug: string) => guides.find((guide) => guide.slug === slug)

/** Loads a guide's module: its document and its code's tokens. */
export const loadGuide = (slug: string) => load[slug]?.()
