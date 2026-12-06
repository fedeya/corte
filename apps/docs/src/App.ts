import { Command, Head, Mount, Router, UiSchema } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { Schema } from "effect"
import { Home } from "./pages/Home.ts"
import { guidePages, referencePages } from "./pages/lazy.ts"
import { LostFace } from "./pages/Lost.ts"
import { SiteRoute } from "./routes.ts"
import * as Seo from "./seo.ts"

export const AppMessage = UiSchema.TaggedEnum({ ChangedRoute: { route: SiteRoute }, ClickedHome: {} })

const home = SiteRoute.print(SiteRoute.Home())
const docs = SiteRoute.print(SiteRoute.Guide({ params: { slug: "getting-started" } }))
const api = SiteRoute.print(SiteRoute.Reference({ params: { module: "composition" } }))

/** A guide or a module the build doesn't have. */
const Missing = <M>(h: Html.H<M>, title: string) =>
  h.div.class("docs").children(h.article.class("prose").children(h.h1.children(title)))

/** Where a page is while its chunk loads, on a client navigation: a prerendered page stays as it is. */
const Loading = <M>(h: Html.H<M>) => h.div.class("docs loading").attr("aria-busy", "true").children()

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
    // A link to a guide or a module loads its page's chunk as the reader points at it.
    Router.prefetch(SiteRoute, {
      Home: () => [],
      Guide: ({ params }) => {
        const page = guidePages.get(params.slug)
        return page === undefined ? [] : [Router.page(page)]
      },
      Reference: ({ params }) => {
        const page = referencePages.get(params.module)
        return page === undefined ? [] : [Router.page(page)]
      },
      NotFound: () => [],
    }),
  ],
  // The home's title is the site's: "corte" and what it is. A page under it says what it is first,
  // the site after; the lost page says so. Every page is known by its route's path, but the lost
  // one, which no search should list. A page gives its own title and description, and `Seo.mirror`
  // writes them into the card a link unfurls as.
  head: ($) => [
    Head.title($.model.route._tag === "NotFound" ? "Page not found · corte" : "corte — Give your agent a film studio"),
    Head.titleTemplate((title) => `${title} · corte`),
    HtmlHead.lang("en"),
    Seo.description(Seo.siteDescription),
    $.model.route._tag === "NotFound" ? Seo.noindex : Seo.canonical(SiteRoute.print($.model.route)),
    HtmlHead.meta({ property: "og:type", content: $.model.route._tag === "Home" ? "website" : "article" }),
    ...Seo.site,
    Seo.mirror,
  ],
  view: (h, { route }) => {
    const section = route._tag

    return h.div.class("site").children(
      h.header.class("topbar").children(
        h.a
          .class("brand")
          .attr("href", home)
          .children(
            h.img.class("clac-mark").attrs({ src: "/brand/clac-icon.png", alt: "", width: "40", height: "40" }),
            // The other face, for after the cartoon's cut (pages/Home.ts).
            h.img
              .class("clac-mark dark")
              .attrs({ src: "/brand/clac-icon-dark.png", alt: "", width: "40", height: "40" }),
            "corte",
          ),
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
          Home: () => Home(h, { key: "home" }),
          Guide: (route) => {
            const page = guidePages.get(route.params.slug)
            return page === undefined
              ? Missing(h, "No such guide")
              : page(h, { key: SiteRoute.printPath(route), fallback: () => Loading(h) })
          },
          Reference: (route) => {
            const page = referencePages.get(route.params.module)
            return page === undefined
              ? Missing(h, "No such module")
              : page(h, { key: SiteRoute.printPath(route), fallback: () => Loading(h) })
          },
          NotFound: () =>
            h.section
              .class("lost")
              .onMount(LostFace().pipe(Mount.map(() => AppMessage.ClickedHome())))
              .children(
                // Clac, sorry the page isn't there, until he's caught: then the other face, chuckling.
                h.div
                  .class("lost-screen")
                  .children(
                    h.video
                      .class("lost-sorry")
                      .attrs({
                        src: "/rollo/lost/sorry.mp4",
                        poster: "/rollo/lost/sorry.jpg",
                        autoplay: "",
                        loop: "",
                        muted: "",
                        playsinline: "",
                        "aria-hidden": "true",
                      })
                      .children(),
                    h.video
                      .class("lost-caught")
                      .attrs({
                        src: "/rollo/lost/caught.mp4",
                        preload: "auto",
                        loop: "",
                        muted: "",
                        playsinline: "",
                        "aria-hidden": "true",
                      })
                      .children(),
                  ),
                h.p.class("eyebrow").children("404"),
                // One line or the other shows, and display: none keeps the hidden one from screen readers.
                h.h1.children(
                  h.span.class("lost-sweet").children("Sorry! This page isn't here."),
                  h.span.class("lost-truth").children("It was."),
                ),
                h.p.children(
                  h.span.class("lost-sweet").children("Clac says it was like that when he got here."),
                  h.span.class("lost-truth").children("Clac cut it. What Clac cuts doesn't come back."),
                ),
                h.button.class("button primary").on("click", AppMessage.ClickedHome()).children("Back to the top"),
              ),
        }),
      ),
      h.footer
        .class("footer")
        .children(
          h.p
            .class("footer-brand")
            .children(
              h.img.attrs({ src: "/brand/clac-seal.svg", alt: "Corte Pictures, est. 2026", width: "64", height: "64" }),
              "corte",
            ),
          h.p
            .class("footer-author")
            .children(
              "Made by ",
              h.a.attrs({ href: "https://fedeminaya.com", rel: "author" }).children("Federico Minaya"),
            ),
        ),
    )
  },
})
