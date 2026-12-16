import { layerHttp } from "effect/ui/html/HtmlServerHttp"
import { document } from "virtual:effect/ui/document"
import { App } from "./App.ts"
import { guidesOf } from "./guides.ts"
import { modulesOf } from "./modules.ts"
import { guideHref, moduleHref, SiteRoute } from "./routes.ts"
import { Version } from "./versions.ts"

export default layerHttp(App, { routes: SiteRoute, document, base: import.meta.env.BASE_URL })

// Every page is prerendered to static HTML; /404 becomes 404.html.
export const prerender = [
  SiteRoute.print(SiteRoute.Home()),
  SiteRoute.print(SiteRoute.Features()),
  SiteRoute.print(SiteRoute.Agents()),
  // Each version's guides and modules: the released ones at /docs and /api, the next at /next/….
  ...Version.literals.flatMap((version) => [
    ...guidesOf(version).map(({ slug }) => guideHref(slug, version)),
    ...modulesOf(version).map(({ slug }) => moduleHref(slug, version)),
  ]),
  SiteRoute.print(SiteRoute.Under()),
  "/404",
]
