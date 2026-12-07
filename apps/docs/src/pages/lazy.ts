import { Component } from "effect/ui"
import { guides, loadGuide } from "../guides.ts"
import { loadModule, modules } from "../modules.ts"
import { SiteRoute } from "../routes.ts"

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

export const comparisonPage = Component.lazy("ComparisonPage", () =>
  import("./ComparisonPage.ts").then((page) => page.ComparisonPage),
)
export const comparisonRenderPage = Component.lazy("ComparisonRenderPage", () =>
  import("./ComparisonPage.ts").then((page) => page.ComparisonRenderPage),
)
export const comparisonAgentsPage = Component.lazy("ComparisonAgentsPage", () =>
  import("./ComparisonPage.ts").then((page) => page.ComparisonAgentsPage),
)
export const comparisonMethodPage = Component.lazy("ComparisonMethodPage", () =>
  import("./ComparisonPage.ts").then((page) => page.ComparisonMethodPage),
)

/** A guide's page, by its slug. */
export const guidePages = new Map(
  guides.map((guide) => [
    guide.slug,
    Component.lazy("GuidePage", () =>
      Promise.all([import("./GuidePage.ts"), loaded(loadGuide(guide.slug))]).then(([page, data]) =>
        page.guidePage(guide, data.default),
      ),
    ),
  ]),
)

/** A module's page, by its slug. */
export const referencePages = new Map(
  modules.map((module) => [
    module.slug,
    Component.lazy("ReferencePage", () =>
      Promise.all([import("./ReferencePage.ts"), loaded(loadModule(module.slug))]).then(([page, data]) =>
        page.referencePage(data.default),
      ),
    ),
  ]),
)

/** The page a route opens, if it has one of its own chunk: the Features or For agents page, a guide's or a module's. */
export const pageOf = (route: SiteRoute) =>
  SiteRoute.match(route, {
    Home: () => undefined,
    Features: () => featuresPage,
    Agents: () => agentsPage,
    Comparison: () => comparisonPage,
    ComparisonRender: () => comparisonRenderPage,
    ComparisonAgents: () => comparisonAgentsPage,
    ComparisonMethod: () => comparisonMethodPage,
    Guide: ({ params }) => guidePages.get(params.slug),
    Reference: ({ params }) => referencePages.get(params.module),
    NotFound: () => undefined,
  })
