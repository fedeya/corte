import { Route } from "effect/ui"
import { Schema } from "effect"

/**
 * `?corte=cut`, on the pages Clac cuts: the cut runs over them (secreto/cut/Cut.ts), from the take
 * `take` says, the first when it's left out. A reload in the middle of the cut starts its take again.
 */
const cutting = {
  corte: Schema.optional(Schema.Literal("cut")),
  take: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))),
}

export const Competitor = Schema.Literals(["remotion", "hyperframes"])
export type Competitor = typeof Competitor.Type

export const SiteRoute = Route.union({
  Home: Route.make("/", { search: cutting }),
  Features: Route.make("/features"),
  // What an agent gets from corte: a page under the Features page.
  Agents: Route.make("/features/agents"),
  Compare: Route.make("/compare/:engine", { params: { engine: Competitor } }),
  Guide: Route.make("/docs/:slug", { params: { slug: Schema.String }, search: cutting }),
  Reference: Route.make("/api/:module", { params: { module: Schema.String }, search: cutting }),
  // Under the page: the terminal Clac's door on the home's stage leads to (secreto/Under.ts).
  Under: Route.make("/under"),
  NotFound: Route.make("/*"),
})
export type SiteRoute = typeof SiteRoute.Type
