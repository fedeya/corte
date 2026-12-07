import { layerHttp } from "effect/ui/html/HtmlServerHttp"
import { document } from "virtual:effect/ui/document"
import { App } from "./App.ts"
import { guides } from "./guides.ts"
import { modules } from "./modules.ts"
import { SiteRoute } from "./routes.ts"

export default layerHttp(App, { routes: SiteRoute, document, base: import.meta.env.BASE_URL })

// Every page is prerendered to static HTML; /404 becomes 404.html.
export const prerender = [
  SiteRoute.print(SiteRoute.Home()),
  SiteRoute.print(SiteRoute.Features()),
  SiteRoute.print(SiteRoute.Agents()),
  SiteRoute.print(SiteRoute.Comparison()),
  SiteRoute.print(SiteRoute.ComparisonRender()),
  SiteRoute.print(SiteRoute.ComparisonAgents()),
  SiteRoute.print(SiteRoute.ComparisonMethod()),
  ...guides.map(({ slug }) => SiteRoute.print(SiteRoute.Guide({ params: { slug } }))),
  ...modules.map(({ slug }) => SiteRoute.print(SiteRoute.Reference({ params: { module: slug } }))),
  "/404",
]
