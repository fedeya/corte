import { Schema } from "effect"

// One vocabulary for the Markdown build (vite.config.ts) and the pages that render it.
export const GuideIslands = {
  Callout: Schema.Struct({ tone: Schema.Literals(["tip", "warning"]) }),
}

export const GuideFrontmatter = Schema.Struct({
  title: Schema.String,
  summary: Schema.String,
  order: Schema.FiniteFromString,
})
