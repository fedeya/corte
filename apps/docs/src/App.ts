import { Command, Head, Router, UiSchema } from "@effect/ui"
import { Html, HtmlHead } from "@effect/ui/html"
import { Schema } from "effect"
import { GuidePage } from "./pages/GuidePage.ts"
import { Landing } from "./pages/Landing.ts"
import { ReferencePage } from "./pages/ReferencePage.ts"
import { SiteRoute } from "./routes.ts"

export const AppMessage = UiSchema.TaggedEnum({ ChangedRoute: { route: SiteRoute }, ClickedHome: {} })

const home = SiteRoute.print(SiteRoute.Home())
const docs = SiteRoute.print(SiteRoute.Guide({ params: { slug: "getting-started" } }))
const api = SiteRoute.print(SiteRoute.Reference({ params: { module: "composition" } }))

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: SiteRoute }),
  model: Schema.Struct({ route: SiteRoute }),
  message: AppMessage,
}).make({
  init: ($) => ({ route: $.props.route }),
  update: ($, message) =>
    AppMessage.match(message, {
      ChangedRoute: ({ route }) => ({ route }),
      ClickedHome: () => $.run(Router.push(SiteRoute, SiteRoute.Home()).pipe(Command.asNoop)),
    }),
  subscriptions: ({ model }) => [
    Router.subscription(SiteRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: () => [
    Head.titleTemplate((title) => `${title} · corte`),
    HtmlHead.lang("en"),
    HtmlHead.meta({
      name: "description",
      content:
        "corte: a video library made for coding agents. Picture, 3D, voices, music and captions in TypeScript, checked frame by frame and rendered natively.",
    }),
  ],
  view: (h, { route }) => {
    const section = route._tag
    return h.div.class("site").children(
      h.header.class("topbar").children(
        h.a.class("brand").attr("href", home).children(h.span.class("mark").attr("aria-hidden", "true"), "corte"),
        h.nav.class("links").children(
          h.a
            .class(section === "Guide" ? "active" : "")
            .attr("href", docs)
            .children("Docs"),
          h.a
            .class(section === "Reference" ? "active" : "")
            .attr("href", api)
            .children("API"),
        ),
      ),
      h.main.children(
        SiteRoute.match(route, {
          Home: (route) => Landing(h, { key: SiteRoute.printPath(route) }),
          Guide: (route) => GuidePage(h, { key: SiteRoute.printPath(route), props: { slug: route.params.slug } }),
          Reference: (route) =>
            ReferencePage(h, { key: SiteRoute.printPath(route), props: { module: route.params.module } }),
          NotFound: () =>
            h.section
              .class("lost")
              .children(
                h.p.class("eyebrow").children("404"),
                h.h1.children("¡Corten!"),
                h.p.children("This frame didn't make the final cut."),
                h.button.class("button primary").on("click", AppMessage.ClickedHome()).children("Back to the top"),
              ),
        }),
      ),
      h.footer
        .class("footer")
        .children(
          h.p.children("corte · /ˈkor.te/ · Spanish for “cut”"),
          h.p.children("This site is an Effect UI app. The only colour on it is the film's."),
        ),
    )
  },
})
