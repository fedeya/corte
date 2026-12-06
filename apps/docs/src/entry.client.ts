import { type Renderer, Router } from "effect/ui"
import { BrowserRouter, HtmlHydrate } from "effect/ui/html"
import { Effect, Layer } from "effect"
import { App } from "./App.ts"
import { SiteRoute } from "./routes.ts"

// A page's chunk from an older build is gone once a new one deploys: load the new build instead.
window.addEventListener("vite:preloadError", () => window.location.reload())

const container = document.getElementById("app")
// The server embeds the state it rendered with; the client adopts it as is, as Effect UI's own
// hydration example does: Effect UI has no Schema for it.
// oxlint-disable-next-line typescript/no-unsafe-assignment
const state: Renderer.State = JSON.parse(document.getElementById("state")?.textContent ?? "{}")

if (container !== null) {
  Effect.runFork(
    Layer.launch(HtmlHydrate.hydrate(App, Router.props(SiteRoute), container, state)).pipe(
      Effect.provide(BrowserRouter.layer({ routes: SiteRoute, base: import.meta.env.BASE_URL })),
    ),
  )
}
