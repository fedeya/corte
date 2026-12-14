import { layerHttp } from "effect/ui/html/HtmlServerHttp"
import { document } from "virtual:effect/ui/document"
import { App } from "./App.ts"
import { guides } from "./guides.ts"
import { modules } from "./modules.ts"
import { comparisonLinks } from "./pageTitles.ts"
import { SiteRoute } from "./routes.ts"

export default layerHttp(App, { routes: SiteRoute, document, base: import.meta.env.BASE_URL })

// Every page is prerendered to static HTML; /404 becomes 404.html.
export const prerender = [
  SiteRoute.print(SiteRoute.Home()),
  SiteRoute.print(SiteRoute.Features()),
  SiteRoute.print(SiteRoute.Agents()),
  ...comparisonLinks.map(({ href }) => href),
  ...guides.map(({ slug }) => SiteRoute.print(SiteRoute.Guide({ params: { slug } }))),
  ...modules.map(({ slug }) => SiteRoute.print(SiteRoute.Reference({ params: { module: slug } }))),
  SiteRoute.print(SiteRoute.Under()),
  "/404",
]
