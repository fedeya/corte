import { Component } from "effect/ui"
import { guidesOf, loadGuide } from "../guides.ts"
import { loadModule, modulesOf } from "../modules.ts"
import { SiteRoute } from "../routes.ts"
import { Version } from "../versions.ts"

// The Features and For agents pages, each guide's page and each module's in a chunk of its own, with
// the page's code: a page loads what it shows and nothing of the rest. The prerendered page stays on the screen while its chunk
// loads, and a link to one loads it on hover (App's `Router.prefetch`).

/** A page's chunk didn't load: the network dropped it, or the build has no such page. */
const loaded = <A>(load: Promise<A> | undefined) => load ?? Promise.reject(new Error("No such page in this build"))

/** The Features page. */
export const featuresPage = Component.lazy("FeaturesPage", () =>
  Promise.all([import("./FeaturesPage.ts"), import("virtual:corte-docs/features")]).then(([page, data]) =>
    page.featuresPage(data.default),
  ),
)

/** The For agents page, under the Features page: it shows films of the same module. */
export const agentsPage = Component.lazy("AgentsPage", () =>
  Promise.all([import("./AgentsPage.ts"), import("virtual:corte-docs/features")]).then(([page, data]) =>
    page.agentsPage(data.default),
  ),
)

/** Each version's guides' pages, by their slug. */
const guidePagesOf = (version: Version) =>
  new Map(
    guidesOf(version).map((guide) => [
      guide.slug,
      Component.lazy("GuidePage", () =>
        Promise.all([import("./GuidePage.ts"), loaded(loadGuide(version, guide.slug))]).then(([page, data]) =>
          page.guidePage(version, guide, data.default),
        ),
      ),
    ]),
  )

/** Each version's modules' pages, by their slug. */
const referencePagesOf = (version: Version) =>
  new Map(
    modulesOf(version).map((module) => [
      module.slug,
      Component.lazy("ReferencePage", () =>
        Promise.all([import("./ReferencePage.ts"), loaded(loadModule(version, module.slug))]).then(([page, data]) =>
          page.referencePage(version, data.default),
        ),
      ),
    ]),
  )

const guidePagesByVersion = new Map(Version.literals.map((version) => [version, guidePagesOf(version)]))
const referencePagesByVersion = new Map(Version.literals.map((version) => [version, referencePagesOf(version)]))

/** A guide's page in `version`'s docs, by its slug. */
export const guidePage = (version: Version, slug: string) => guidePagesByVersion.get(version)?.get(slug)

/** A module's page in `version`'s API reference, by its slug. */
export const referencePage = (version: Version, slug: string) => referencePagesByVersion.get(version)?.get(slug)

/** The page a route opens, if it has one of its own chunk: the Features or For agents page, a guide's or a module's. */
export const pageOf = (route: SiteRoute) =>
  SiteRoute.match(route, {
    Home: () => undefined,
    Features: () => featuresPage,
    Agents: () => agentsPage,
    Guide: ({ params }) => guidePage("released", params["*"]),
    Reference: ({ params }) => referencePage("released", params.module),
    NextGuide: ({ params }) => guidePage("next", params["*"]),
    NextReference: ({ params }) => referencePage("next", params.module),
    Under: () => undefined,
    NotFound: () => undefined,
  })

/** A guide's or a module's page, as its chunk loads it: both are a lazy component with no props. */
export type LazyPage = NonNullable<ReturnType<typeof guidePage>>
