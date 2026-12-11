import "./global.css"
import { Command, Component, Head, Mount, Router, Subscription, UiSchema } from "effect/ui"
import { Html, HtmlHead, HtmlSubscription } from "effect/ui/html"
import { Effect, Layer, Schema, Stream } from "effect"
import { AtomRegistry } from "effect/reactivity"
import { findGuide, guides as guideIndex } from "./guides.ts"
import { modules } from "./modules.ts"
import { Home } from "./pages/Home.ts"
import { agentsPage, featuresPage, guidePages, referencePages } from "./pages/lazy.ts"
import docs from "./pages/docs.module.css"
import { Lost } from "./pages/Lost.ts"
import { agentsTitle, featuresTitle, referenceTitle } from "./pageTitles.ts"
import { SiteRoute } from "./routes.ts"
import { CutStage, cutOf, opensAt, routeOf } from "./secreto/cut/door.ts"
import { ClacLogo, ClacSeal } from "./secreto/marks.ts"
import { effects, KeepSecret, left, level, Secreto, SecretStore, uncut } from "./secreto/Secret.ts"
import { CutCopies, cutLinks, Floor, Greet, Signed } from "./secreto/site.ts"
import secreto from "./secreto/site.module.css"
import { Sfx } from "./secreto/sound.ts"
import { Under } from "./secreto/Under.ts"
import * as Seo from "./seo.ts"
import styles from "./App.module.css"

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: SiteRoute },
  ClickedHome: {},
  /** The secret path changed, or was read from the browser as the site opened. */
  ChangedSecret: {},
  ClickedUncut: {},
  LeftTab: {},
  ReturnedToTab: {},
  SettledTab: {},
})

/** Whether the reader is on the tab: Clac minds being left. */
const Tab = Schema.Literals(["here", "away", "back"])

const home = SiteRoute.print(SiteRoute.Home())
const features = SiteRoute.print(SiteRoute.Features())
const agents = SiteRoute.print(SiteRoute.Agents())
const guides = SiteRoute.print(SiteRoute.Guide({ params: { slug: "getting-started" } }))
const api = SiteRoute.print(SiteRoute.Reference({ params: { module: "composition" } }))
const github = "https://github.com/fedeya/corte"
const sponsor = "https://github.com/sponsors/fedeya"

/** The footer's columns: site pages, project links and where to support the project. */
const footerColumns: ReadonlyArray<{
  readonly title: string
  readonly links: ReadonlyArray<{ readonly label: string; readonly href: string }>
}> = [
  {
    title: "Features",
    links: [
      { label: "Features", href: features },
      { label: "For agents", href: agents },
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
  {
    title: "Project",
    links: [
      { label: "GitHub", href: github },
      { label: "Report an issue", href: `${github}/issues` },
    ],
  },
  {
    title: "Support",
    links: [
      { label: "GitHub Sponsors", href: sponsor },
      { label: "Ko-fi", href: "https://ko-fi.com/fedeya" },
    ],
  },
]

/** A guide or a module the build doesn't have. */
const Missing = <M>(h: Html.H<M>, title: string) =>
  h.div.class(docs.docs).children(h.article.class(docs.prose).children(h.h1.children(title)))

/** Where a page is while its chunk loads, on a client navigation: a prerendered page stays as it is. */
const Loading = <M>(h: Html.H<M>) => h.div.class(docs.docs).attr("aria-busy", "true").children()

export const AppNoDeps = Html.component({
  name: "App",
  props: Schema.Struct({ route: SiteRoute }),
  model: Schema.Struct({
    route: SiteRoute,
    tab: Tab,
    /** Whether Clac has greeted the reader in the console, once the path was read. */
    greeted: Schema.Boolean,
    /** How many pokes were found when the path last changed: the fourth opens the cut's door. */
    found: Schema.Int,
  }),
  message: AppMessage,
  reads: {
    secreto: { owner: Secreto, onChange: (secret) => (secret.loaded ? AppMessage.ChangedSecret() : undefined) },
  },
}).make({
  init: ($) => ({ route: $.props.route, tab: "here" as const, greeted: false, found: 0 }),
  update: ($, message) =>
    AppMessage.match(message, {
      ChangedRoute: ({ route }) => $.evolve({ route }),
      ClickedHome: () => $.run(Router.push(SiteRoute, SiteRoute.Home()).pipe(Command.asNoop)),
      ChangedSecret: () => {
        const secret = $.reads.secreto
        const found = secret.found.length
        if (!$.model.greeted) {
          // A new reader is nudged toward the moth, the path's way in.
          return $.evolve({ greeted: true, found }).run(
            Greet.make({ level: level(secret), next: level(secret) === 0 ? "moth" : (left(secret)[0] ?? null) }),
          )
        }
        if (opensAt($.model.found, secret) && cutOf($.model.route) === null) {
          return $.evolve({ found }).run(Router.push(SiteRoute, routeOf(1)).pipe(Command.asNoop))
        }
        return found === $.model.found ? $.model : $.evolve({ found })
      },
      ClickedUncut: () => $.run(Secreto.set(uncut($.reads.secreto))),
      // Clac minds being left, until the site is spliced back.
      LeftTab: () => ($.reads.secreto.loaded && level($.reads.secreto) < 5 ? $.evolve({ tab: "away" }) : $.model),
      ReturnedToTab: () => $.evolve({ tab: $.model.tab === "away" ? "back" : $.model.tab }),
      SettledTab: () => $.evolve({ tab: "here" }),
    }),
  subscriptions: ({ model }) => [
    HtmlSubscription.onWindow("blur", AppMessage.LeftTab()),
    HtmlSubscription.onWindow("focus", AppMessage.ReturnedToTab()),
    model.tab === "back" &&
      Subscription.make("settle-tab", 0, () =>
        Stream.fromEffect(Effect.as(Effect.sleep("2600 millis"), AppMessage.SettledTab())),
      ),
    Router.subscription(SiteRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    // A link to the Features page, a guide or a module loads its page's chunk as the reader points at it.
    Router.prefetch(SiteRoute, {
      Home: () => [],
      Features: () => [Router.page(featuresPage)],
      Agents: () => [Router.page(agentsPage)],
      Guide: ({ params }) => {
        const page = guidePages.get(params.slug)
        return page === undefined ? [] : [Router.page(page)]
      },
      Reference: ({ params }) => {
        const page = referencePages.get(params.module)
        return page === undefined ? [] : [Router.page(page)]
      },
      Under: () => [],
      NotFound: () => [],
    }),
  ],
  head: ({ model: { route, tab } }) => {
    if (tab === "away") return [Head.title("come back")]
    if (tab === "back") return [Head.title("I cut the part where you left.")]
    if (route._tag === "Under") {
      return [Head.title(`under the page · ${Seo.siteName}`), HtmlHead.lang("en"), Seo.noindex]
    }
    // The route already has enough information to title the page while its chunk loads.
    const title = SiteRoute.match(route, {
      Home: () => "TypeScript video library for coding agents",
      Features: () => featuresTitle,
      Agents: () => agentsTitle,
      Guide: ({ params }) => findGuide(params.slug)?.title,
      Reference: ({ params }) => {
        const module = modules.find(({ slug }) => slug === params.module)
        return module === undefined ? undefined : referenceTitle(module.name)
      },
      Under: () => undefined,
      NotFound: () => undefined,
    })
    return [
      Head.title(`${title ?? "Page not found"} · ${Seo.siteName}`),
      HtmlHead.lang("en"),
      Seo.description(Seo.siteDescription),
      // A page with the cut's door is the secret's, not one to index.
      title === undefined || cutOf(route) !== null ? Seo.noindex : Seo.canonical(SiteRoute.print(route)),
      HtmlHead.meta({ property: "og:type", content: route._tag === "Home" ? "website" : "article" }),
      ...Seo.site,
      Seo.mirror,
    ]
  },
  view: (h, { route }) => {
    const section = route._tag
    const take = cutOf(route)
    const secret = h.reads.secreto
    const cut = cutLinks(secret, {
      features,
      agents,
      api,
      guides: guideIndex.map((guide) => SiteRoute.print(SiteRoute.Guide({ params: { slug: guide.slug } }))),
    })
    /** A link's class: whether it's the section's, and whether Clac cut it. */
    const linkClass = (href: string, active: boolean) =>
      [active ? styles.active : "", cut.has(href) ? secreto.cut : ""].filter((name) => name !== "").join(" ")
    const fallen = footerColumns.flatMap((column) => column.links).filter((link) => cut.has(link.href))
    const site = h.div.class(styles.site).onMount(KeepSecret().pipe(Mount.map((never) => never)))

    // Under the page there's no site: only the terminal.
    if (route._tag === "Under") return site.children(Under(h, { key: "under" }))
    return site.children(
      h.header.class(styles.topbar).children(
        ClacLogo(h, { key: "logo", props: { href: home, home: section === "Home" } }),
        h.nav.class(styles.links).children(
          h.a
            .class(linkClass(features, section === "Features" || section === "Agents"))
            .attr("href", features)
            .children("Features"),
          h.a
            .class(linkClass(guides, section === "Guide"))
            .attr("href", guides)
            .children("Docs"),
          h.a
            .class(linkClass(api, section === "Reference"))
            .attr("href", api)
            .children("API"),
          h.a
            .class(styles.iconLink)
            .attrs({ href: sponsor, "aria-label": "Sponsor corte", title: "Sponsor corte" })
            .children(
              h.svg
                .attrs({ viewBox: "0 0 24 24", width: "18", height: "18", "aria-hidden": "true" })
                .children(
                  h.path.attrs({
                    fill: "currentColor",
                    d: "M12 21.2s-7.6-4.5-9.8-9.3C.7 8.4 2.9 4.3 6.8 4.3c2.2 0 3.8 1.2 5.2 3 1.4-1.8 3-3 5.2-3 3.9 0 6.1 4.1 4.6 7.6-2.2 4.8-9.8 9.3-9.8 9.3Z",
                  }),
                ),
            ),
          h.a
            .class(styles.iconLink)
            .attrs({ href: github, "aria-label": "GitHub", title: "GitHub" })
            .children(
              h.svg.attrs({ viewBox: "0 0 24 24", width: "18", height: "18", "aria-hidden": "true" }).children(
                h.path.attrs({
                  fill: "currentColor",
                  // GitHub's Octicons mark-github-24.
                  d: "M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943",
                }),
              ),
            ),
        ),
      ),
      h.p
        .class(styles.releaseNotice)
        .children(h.strong.children("Public alpha"), " Expect breaking API changes as the design takes shape."),
      h.main.onMount(CutCopies({ on: effects(secret).tiny }).pipe(Mount.map((never) => never))).children(
        SiteRoute.match(route, {
          Home: () => Home(h, { key: "home" }),
          Features: () => featuresPage(h, { key: features, fallback: () => Loading(h) }),
          Agents: () => agentsPage(h, { key: agents, fallback: () => Loading(h) }),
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
          Under: () => null,
          NotFound: () => Lost(h, AppMessage.ClickedHome()),
        }),
      ),
      h.footer.class(styles.footer).children(
        h.div
          .class(styles.footerBrand)
          .children(
            ClacSeal(h, { key: "seal", props: { href: home } }),
            h.p.children("Give your agent a film studio."),
          ),
        h.nav
          .class(styles.footerLinks)
          .attr("aria-label", "Footer")
          .children(
            ...footerColumns.map((column) =>
              h.div.children(
                h.h2.children(column.title),
                h.ul.children(
                  ...column.links.map((link) =>
                    h.li.children(h.a.class(linkClass(link.href, false)).attr("href", link.href).children(link.label)),
                  ),
                ),
              ),
            ),
          ),
        Floor(h, fallen),
        effects(secret).signed ? Signed(h, AppMessage.ClickedUncut()) : null,
        h.p
          .class(styles.footerAuthor)
          .children(
            "Made by ",
            h.a.attrs({ href: "https://fedeminaya.com", rel: "author" }).children("Federico Minaya"),
          ),
      ),
      // The cut, over the site, while the route carries its door: it stays the one cut as it moves
      // from page to page, and is gone with the door.
      take === null ? null : CutStage(h, { key: "cut", props: { take } }),
    )
  },
})

/**
 * The site, with what its secret path needs: the path shared by every part that changes with it,
 * where the browser keeps it, and the path's sounds.
 */
export const App = AppNoDeps.pipe(Component.provide(Layer.mergeAll(AtomRegistry.layer, SecretStore.layer, Sfx.layer)))
