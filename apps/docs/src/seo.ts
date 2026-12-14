import { HtmlHead } from "effect/ui/html"
import type { Comparison } from "./comparisons.ts"
import { homeCard } from "./cards.ts"
import { referenceTitle } from "./pageTitles.ts"
import { SiteRoute } from "./routes.ts"

// What the site says about itself to search engines, link previews and agents: absolute URLs, the
// card a link unfurls as, and the structured data. `App` sets the title from the route and each page
// gives its description; `mirror` copies them into Open Graph.

/** Where the site is served, as `vite.config.ts` resolved it: canonical URLs are absolute. */
export const origin: string = import.meta.env.SITE_URL

/** A path of the site as an absolute URL. */
export const absolute = (path: string): string => new URL(path, origin).href

export const siteName = "corte"

export const siteDescription =
  "corte: a video library made for coding agents. Picture, 3D, voices, music and captions in TypeScript, checked frame by frame and rendered natively."

const author = { "@type": "Person", name: "Federico Minaya", url: "https://fedeminaya.com" } as const

/**
 * The picture a link to the page unfurls as, made with corte (og/card.ts): a page's own replaces the
 * home's, which every page has.
 */
export const card = (path: string, alt: string) => [
  HtmlHead.meta({ property: "og:image", content: absolute(path) }),
  HtmlHead.meta({ property: "og:image:type", content: "image/jpeg" }),
  HtmlHead.meta({ property: "og:image:width", content: "1200" }),
  HtmlHead.meta({ property: "og:image:height", content: "630" }),
  HtmlHead.meta({ property: "og:image:alt", content: alt }),
  HtmlHead.meta({ name: "twitter:image:alt", content: alt }),
]

/** What every page shares: the card, the site's name, and what corte is, as structured data. */
export const site = [
  HtmlHead.meta({ property: "og:site_name", content: siteName }),
  HtmlHead.meta({ property: "og:locale", content: "en_US" }),
  ...card(homeCard, "Clac, corte's clapperboard, on a stage beside the words “Give your agent a film studio.”"),
  HtmlHead.meta({ name: "twitter:card", content: "summary_large_image" }),
  HtmlHead.jsonLd(
    {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebSite",
          "@id": absolute("/#website"),
          name: siteName,
          url: absolute("/"),
          description: siteDescription,
          inLanguage: "en",
          author,
        },
        {
          "@type": "SoftwareSourceCode",
          "@id": absolute("/#corte"),
          name: siteName,
          description: siteDescription,
          url: absolute("/"),
          programmingLanguage: "TypeScript",
          runtimePlatform: "Bun",
          license: "https://opensource.org/licenses/MIT",
          image: absolute(homeCard),
          author,
        },
      ],
    },
    { key: "site" },
  ),
]

/** A page's description, for search results and the card. */
export const description = (content: string) => HtmlHead.meta({ name: "description", content })

/** The one URL a page is known by. */
export const canonical = (path: string) => HtmlHead.link({ rel: "canonical", href: absolute(path) })

/** Keeps a page out of search results: the lost page. */
export const noindex = HtmlHead.meta({ name: "robots", content: "noindex" })

/**
 * Open Graph from what won below: the title, the description and the canonical URL the page set,
 * so they are written once.
 */
export const mirror = HtmlHead.reduce((below) => {
  const content = below.meta.find((meta) => meta.name === "description")?.content
  const url = below.links.find((link) => link.attributes.rel === "canonical")?.attributes.href
  const derived = [
    below.title === undefined ? [] : [HtmlHead.meta({ property: "og:title", content: below.title })],
    content === undefined ? [] : [HtmlHead.meta({ property: "og:description", content })],
    url === undefined ? [] : [HtmlHead.meta({ property: "og:url", content: url })],
  ].flat()
  return { ...below, meta: [...below.meta, ...derived] }
})

/** A guide as an article, and where it sits in the site. */
export const article = (page: { readonly title: string; readonly description: string; readonly path: string }) =>
  HtmlHead.jsonLd(
    {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "TechArticle",
          headline: page.title,
          description: page.description,
          url: absolute(page.path),
          inLanguage: "en",
          isPartOf: { "@id": absolute("/#website") },
          about: { "@id": absolute("/#corte") },
          author,
        },
        breadcrumbs([
          { name: "Docs", path: SiteRoute.print(SiteRoute.Guide({ params: { slug: "getting-started" } })) },
          { name: page.title, path: page.path },
        ]),
      ],
    },
    { key: "page" },
  )

/** Both subjects and the dated source list belong to the comparison itself. */
export const comparison = (page: Comparison) =>
  HtmlHead.jsonLd(
    {
      "@context": "https://schema.org",
      "@type": "TechArticle",
      headline: page.title,
      description: page.summary,
      url: absolute(page.path),
      dateModified: page.reviewed,
      video: {
        "@type": "VideoObject",
        name: page.firstLight.title,
        description: page.firstLight.description,
        contentUrl: absolute(page.firstLight.movie),
        thumbnailUrl: absolute(page.firstLight.poster),
        duration: "PT1M",
        inLanguage: "en",
        uploadDate: page.reviewed,
      },
      inLanguage: "en",
      isPartOf: { "@id": absolute("/#website") },
      about: [
        { "@id": absolute("/#corte"), version: page.corteVersion },
        { "@type": "SoftwareApplication", name: page.name, softwareVersion: page.version, url: page.tag },
      ],
      citation: page.sources.map(({ href }) => href),
      author,
    },
    { key: "page" },
  )

/** A module of the API reference, and where it sits in the site. */
export const reference = (page: { readonly name: string; readonly description: string; readonly path: string }) =>
  HtmlHead.jsonLd(
    {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "TechArticle",
          headline: referenceTitle(page.name),
          description: page.description,
          url: absolute(page.path),
          inLanguage: "en",
          isPartOf: { "@id": absolute("/#website") },
          about: { "@id": absolute("/#corte") },
        },
        breadcrumbs([
          { name: "API", path: SiteRoute.print(SiteRoute.Reference({ params: { module: "film" } })) },
          { name: page.name, path: page.path },
        ]),
      ],
    },
    { key: "page" },
  )

const breadcrumbs = (trail: ReadonlyArray<{ readonly name: string; readonly path: string }>) => ({
  "@type": "BreadcrumbList",
  itemListElement: trail.map(({ name, path }, index) => ({
    "@type": "ListItem",
    position: index + 1,
    name,
    item: absolute(path),
  })),
})
