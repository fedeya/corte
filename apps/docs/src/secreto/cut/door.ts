// The cut's door: `?corte=cut&take=N` on the page each take plays on. Small, so the parts of the
// site that open it (the moth, the terminal, the four pokes found) don't load the cut itself.

import { Component } from "effect/ui"
import { SiteRoute } from "../../routes.ts"
import type { Secret } from "../Secret.ts"
import type { Take } from "./model.ts"

/** The page take `take` plays on, with the cut's door in its search. */
export const routeOf = (take: Take): SiteRoute => {
  const search = { corte: "cut" as const, take }
  return take === 1
    ? SiteRoute.Home({ search })
    : take === 2
      ? SiteRoute.Guide({ params: { slug: "getting-started" }, search })
      : SiteRoute.Reference({ params: { module: "cut" }, search })
}

/** The take a route opens the cut on, or `null` when it doesn't carry the door. */
export const cutOf = (route: SiteRoute): Take | null => {
  if (route._tag !== "Home" && route._tag !== "Guide" && route._tag !== "Reference") return null
  if (route.search.corte !== "cut") return null
  const take = route.search.take ?? 1
  return take === 2 || take === 3 || take === 4 ? take : 1
}

/**
 * Whether the path, as `secret` now has it, opens the cut's door, when `before` pokes had been
 * found: the fourth found, on a site not yet spliced, opens it once. Not when the moth was the
 * fourth: the moth opens it itself, every time it burns the film.
 */
export const opensAt = (before: number, secret: Secret) =>
  before < 4 && secret.found.length === 4 && !secret.spliced && secret.last !== "moth"

/** The cut, in a chunk of its own: loaded only once a reader opens its door. */
export const CutStage = Component.lazy("CutStage", () => import("./Cut.ts").then((cut) => cut.Cut))
