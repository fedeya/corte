import { type Renderer, Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { App } from "./App.ts"
import { SiteRoute } from "./routes.ts"
import "./styles.css"

const container = document.getElementById("app")
// The server embeds the state it rendered with; the client adopts it as is.
const state: Renderer.State = JSON.parse(document.getElementById("state")?.textContent ?? "{}")

if (container !== null) {
  Effect.runFork(
    Layer.launch(HtmlHydrate.hydrate(App, Router.props(SiteRoute), container, state)).pipe(
      Effect.provide(BrowserRouter.layer({ routes: SiteRoute, base: import.meta.env.BASE_URL })),
    ),
  )
}
