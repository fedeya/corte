import { Route } from "effect/ui"
import { Schema } from "effect"

export const RenderTest = Schema.Literals([
  "graphics",
  "footage",
  "orbit",
  "hybrid",
  "stills",
  "live-preview",
  "incremental",
  "variants",
])
export type RenderTest = typeof RenderTest.Type

export const SiteRoute = Route.union({
  Home: Route.make("/"),
  Features: Route.make("/features"),
  // What an agent gets from corte: a page under the Features page.
  Agents: Route.make("/features/agents"),
  Comparison: Route.make("/features/comparison"),
  ComparisonRender: Route.make("/features/comparison/render", { search: { test: Schema.optional(RenderTest) } }),
  ComparisonAgents: Route.make("/features/comparison/agents"),
  ComparisonMethod: Route.make("/features/comparison/method"),
  Guide: Route.make("/docs/:slug", { params: { slug: Schema.String } }),
  Reference: Route.make("/api/:module", { params: { module: Schema.String } }),
  NotFound: Route.make("/*"),
})
export type SiteRoute = typeof SiteRoute.Type

export const renderTestHref = (test: RenderTest) =>
  `${SiteRoute.print(SiteRoute.ComparisonRender({ search: { test } }))}#render-tests`
