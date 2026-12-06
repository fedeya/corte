import "./global.css"
import { Command, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { Schema } from "effect"
import { findGuide, guides as guideIndex } from "./guides.ts"
import { modules } from "./modules.ts"
import { Home } from "./pages/Home.ts"
import {
  agentsPage,
  comparisonAgentsPage,
  comparisonMethodPage,
  comparisonPage,
  comparisonRenderPage,
  featuresPage,
  guidePages,
  referencePages,
} from "./pages/lazy.ts"
import docs from "./pages/docs.module.css"
import { Lost } from "./pages/Lost.ts"
import {
  agentsTitle,
  comparisonAgentsTitle,
  comparisonMethodTitle,
  comparisonRenderTitle,
  comparisonTitle,
  featuresTitle,
  referenceTitle,
} from "./pageTitles.ts"
import { SiteRoute } from "./routes.ts"
import * as Seo from "./seo.ts"
import styles from "./App.module.css"

export const AppMessage = UiSchema.TaggedEnum({ ChangedRoute: { route: SiteRoute }, ClickedHome: {} })

const home = SiteRoute.print(SiteRoute.Home())
const features = SiteRoute.print(SiteRoute.Features())
const agents = SiteRoute.print(SiteRoute.Agents())
const comparison = SiteRoute.print(SiteRoute.Comparison())
const guides = SiteRoute.print(SiteRoute.Guide({ params: { slug: "getting-started" } }))
const api = SiteRoute.print(SiteRoute.Reference({ params: { module: "composition" } }))

/** The footer's columns: every page a reader may look for. */
const footerColumns: ReadonlyArray<{
  readonly title: string
  readonly links: ReadonlyArray<{ readonly label: string; readonly href: string }>
}> = [
  {
    title: "Features",
    links: [
      { label: "Features", href: features },
      { label: "For agents", href: agents },
      { label: "Benchmarks", href: comparison },
    ],
  },
  {
    title: "Guides",
    links: guideIndex.map((guide) => ({
      label: guide.title,
      href: SiteRoute.print(SiteRoute.Guide({ params: { slug: guide.slug } })),
    })),
  },
  { title: "Reference", links: [{ label: "API reference", href: api }] },
]

/** A guide or a module the build doesn't have. */
const Missing = <M>(h: Html.H<M>, title: string) =>
  h.div.class(docs.docs).children(h.article.class(docs.prose).children(h.h1.children(title)))

/** Where a page is while its chunk loads, on a client navigation: a prerendered page stays as it is. */
const Loading = <M>(h: Html.H<M>) => h.div.class(docs.docs).attr("aria-busy", "true").children()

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
    // A link to the Features page, a guide or a module loads its page's chunk as the reader points at it.
    Router.prefetch(SiteRoute, {
      Home: () => [],
      Features: () => [Router.page(featuresPage)],
      Agents: () => [Router.page(agentsPage)],
      Comparison: () => [Router.page(comparisonPage)],
      ComparisonRender: () => [Router.page(comparisonRenderPage)],
      ComparisonAgents: () => [Router.page(comparisonAgentsPage)],
      ComparisonMethod: () => [Router.page(comparisonMethodPage)],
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
  head: ({ model: { route } }) => {
    // The route already has enough information to title the page while its chunk loads.
    const title = SiteRoute.match(route, {
      Home: () => "TypeScript video library for coding agents",
      Features: () => featuresTitle,
      Agents: () => agentsTitle,
      Comparison: () => comparisonTitle,
      ComparisonRender: () => comparisonRenderTitle,
      ComparisonAgents: () => comparisonAgentsTitle,
      ComparisonMethod: () => comparisonMethodTitle,
      Guide: ({ params }) => findGuide(params.slug)?.title,
      Reference: ({ params }) => {
        const module = modules.find(({ slug }) => slug === params.module)
        return module === undefined ? undefined : referenceTitle(module.name)
      },
      NotFound: () => undefined,
    })
    return [
      Head.title(`${title ?? "Page not found"} · ${Seo.siteName}`),
      HtmlHead.lang("en"),
      Seo.description(Seo.siteDescription),
      title === undefined ? Seo.noindex : Seo.canonical(SiteRoute.print(route)),
      HtmlHead.meta({ property: "og:type", content: route._tag === "Home" ? "website" : "article" }),
      ...Seo.site,
      Seo.mirror,
    ]
  },
  view: (h, { route }) => {
    const section = route._tag

    return h.div.class(styles.site).children(
      h.header.class(styles.topbar).children(
        h.a
          .class(styles.brand)
          .attr("href", home)
          .children(
            h.img.class(styles.clacMark).attrs({ src: "/brand/clac-icon.png", alt: "", width: "40", height: "40" }),
            // The other face, for after the cartoon's cut (pages/Home.ts).
            h.img
              .class(`${styles.clacMark} ${styles.dark}`)
              .attrs({ src: "/brand/clac-icon-dark.png", alt: "", width: "40", height: "40" }),
            "corte",
          ),
        h.nav.class(styles.links).children(
          h.a
            .class(
              section === "Features" || section === "Agents" || section.startsWith("Comparison") ? styles.active : "",
            )
            .attr("href", features)
            .children("Features"),
          h.a
            .class(section === "Guide" ? styles.active : "")
            .attr("href", guides)
            .children("Docs"),
          h.a
            .class(section === "Reference" ? styles.active : "")
            .attr("href", api)
            .children("API"),
        ),
      ),
      h.main.children(
        SiteRoute.match(route, {
          Home: () => Home(h, { key: "home" }),
          Features: () => featuresPage(h, { key: features, fallback: () => Loading(h) }),
          Agents: () => agentsPage(h, { key: agents, fallback: () => Loading(h) }),
          Comparison: () => comparisonPage(h, { key: comparison, fallback: () => Loading(h) }),
          ComparisonRender: (route) =>
            comparisonRenderPage(h, {
              key: SiteRoute.printPath(route),
              props: route.search,
              fallback: () => Loading(h),
            }),
          ComparisonAgents: (route) =>
            comparisonAgentsPage(h, { key: SiteRoute.printPath(route), fallback: () => Loading(h) }),
          ComparisonMethod: (route) =>
            comparisonMethodPage(h, { key: SiteRoute.printPath(route), fallback: () => Loading(h) }),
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
          NotFound: () => Lost(h, AppMessage.ClickedHome()),
        }),
      ),
      h.footer.class(styles.footer).children(
        h.div
          .class(styles.footerBrand)
          .children(
            h.a
              .attr("href", home)
              .children(
                h.img.attrs({
                  src: "/brand/clac-seal.svg",
                  alt: "Corte Pictures, est. 2026",
                  width: "64",
                  height: "64",
                }),
                "corte",
              ),
            h.p.children("Give your agent a film studio."),
          ),
        h.nav
          .class(styles.footerLinks)
          .attr("aria-label", "Every page")
          .children(
            ...footerColumns.map((column) =>
              h.div.children(
                h.h2.children(column.title),
                h.ul.children(
                  ...column.links.map((link) => h.li.children(h.a.attr("href", link.href).children(link.label))),
                ),
              ),
            ),
          ),
        h.p
          .class(styles.footerAuthor)
          .children(
            "Made by ",
            h.a.attrs({ href: "https://fedeminaya.com", rel: "author" }).children("Federico Minaya"),
          ),
      ),
    )
  },
})
