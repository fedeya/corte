import { Route } from "effect/ui"
import { Schema } from "effect"
import type { Version } from "./versions.ts"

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
  // The same pages for what's on main and not released yet (src/versions.ts).
  NextGuide: Route.make("/next/docs/*"),
  NextReference: Route.make("/next/api/:module", { params: { module: Schema.String } }),
  // Under the page: the terminal Clac's door on the home's stage leads to (secreto/Under.ts).
  Under: Route.make("/under"),
  NotFound: Route.make("/*"),
})
export type SiteRoute = typeof SiteRoute.Type

/** A guide's route in the released docs, by its slug: its path under the guides without `.md`, `3d/materials`. */
export const guideRoute = (slug: string, search: { readonly corte?: "cut"; readonly take?: number } = {}) =>
  SiteRoute.Guide({ params: { "*": slug }, search })

/** A guide's page in `version`'s docs, by its slug. */
export const guideHref = (slug: string, version: Version = "released") =>
  SiteRoute.print(version === "released" ? guideRoute(slug) : SiteRoute.NextGuide({ params: { "*": slug } }))

/** A module's page in `version`'s API reference, by its slug: `space`. */
export const moduleHref = (slug: string, version: Version = "released") =>
  SiteRoute.print(
    version === "released"
      ? SiteRoute.Reference({ params: { module: slug } })
      : SiteRoute.NextReference({ params: { module: slug } }),
  )

/**
 * A link written in a guide or in TSDoc, as `version`'s pages draw it: a guide's `/docs/…` and a
 * module's `/api/…` stay in the version the reader is in.
 */
export const versionedLink = (url: string, version: Version) =>
  version === "next" && /^\/(docs|api)\//.test(url) ? `/next${url}` : url
