import { Route } from "effect/ui"
import { Schema } from "effect"

export const SiteRoute = Route.union({
  Home: Route.make("/"),
  Features: Route.make("/features"),
  // What an agent gets from corte: a page under the Features page.
  Agents: Route.make("/features/agents"),
  Comparison: Route.make("/features/comparison"),
  Guide: Route.make("/docs/:slug", { params: { slug: Schema.String } }),
  Reference: Route.make("/api/:module", { params: { module: Schema.String } }),
  NotFound: Route.make("/*"),
})
export type SiteRoute = typeof SiteRoute.Type
