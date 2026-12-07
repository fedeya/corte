import { type Renderer, Router } from "effect/ui"
import { BrowserRouter, HtmlHydrate } from "effect/ui/html"
import { Effect, Layer, Option, Schema } from "effect"
import { App } from "./App.ts"
import { pageOf } from "./pages/lazy.ts"
import { RenderTest, SiteRoute } from "./routes.ts"

// A page's chunk from an older build is gone once a new one deploys: load the new build instead.
window.addEventListener("vite:preloadError", () => window.location.reload())

const container = document.getElementById("app")
// The server embeds the state it rendered with; the client adopts it as is, as Effect UI's own
// hydration example does: Effect UI has no Schema for it.
// oxlint-disable-next-line typescript/no-unsafe-assignment
const state: Renderer.State = JSON.parse(document.getElementById("state")?.textContent ?? "{}")

// Preserve the old links to individual render tests when they open the explorer directly.
const url = new URL(window.location.href)
const route = SiteRoute.parse(url.pathname + url.search)
if (Option.isSome(route) && route.value._tag === "ComparisonRender") {
  const legacyTest = Schema.decodeUnknownOption(RenderTest)(url.hash.slice(1))
  if (Option.isSome(legacyTest) || url.hash === "#render-tests") {
    if (route.value.search.test === undefined && Option.isSome(legacyTest)) {
      url.searchParams.set("test", legacyTest.value)
    }
    url.hash = ""
    const entry: unknown = window.history.state
    window.history.replaceState(entry, "", url)
  }
}

/**
 * The open page's chunk, loaded before the page hydrates. A lazy page whose chunk arrives while
 * the page hydrates is drawn anew, not adopted (effect 4.2.0): every node the server sent for it
 * would be replaced, 17,000 on GoogleFonts'. A chunk that doesn't load leaves it to the lazy page,
 * which tries again.
 */
const openPage = SiteRoute.parse(url.pathname + url.search).pipe(
  Option.flatMap((route) => Option.fromNullishOr(pageOf(route))),
  Option.match({
    onNone: () => Effect.void,
    onSome: (page) => Effect.tryPromise(() => page.preload()).pipe(Effect.ignore),
  }),
)

if (container !== null) {
  Effect.runFork(
    openPage.pipe(
      Effect.andThen(Layer.launch(HtmlHydrate.hydrate(App, Router.props(SiteRoute), container, state))),
      Effect.provide(BrowserRouter.layer({ routes: SiteRoute, base: import.meta.env.BASE_URL })),
    ),
  )
}
