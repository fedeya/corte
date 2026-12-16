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

export const SiteRoute = Route.union({
  Home: Route.make("/", { search: cutting }),
  Features: Route.make("/features"),
  // What an agent gets from corte: a page under the Features page.
  Agents: Route.make("/features/agents"),
  // A guide or a section of them by its path under src/content: `/docs/3d/materials`, `/docs/3d`.
  Guide: Route.make("/docs/*", { search: cutting }),
  Reference: Route.make("/api/:module", { params: { module: Schema.String }, search: cutting }),
  // Under the page: the terminal Clac's door on the home's stage leads to (secreto/Under.ts).
  Under: Route.make("/under"),
  NotFound: Route.make("/*"),
})
export type SiteRoute = typeof SiteRoute.Type

/** A guide's route, by its slug: its path under src/content without `.md`, `3d/materials`. */
export const guideRoute = (slug: string, search: { readonly corte?: "cut"; readonly take?: number } = {}) =>
  SiteRoute.Guide({ params: { "*": slug }, search })

/** A guide's page, by its slug. */
export const guideHref = (slug: string) => SiteRoute.print(guideRoute(slug))
