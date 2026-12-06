import { Head } from "effect/ui"
import { Html, Markdown } from "effect/ui/html"
import { Schema } from "effect"
import { guideCard } from "../cards.ts"
import { codeBlock, Highlights } from "../code.ts"
import { type Guide, guides } from "../guides.ts"
import { GuideIslands } from "../markdown.ts"
import { SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"

const guideHref = (slug: string) => SiteRoute.print(SiteRoute.Guide({ params: { slug } }))

/** What `virtual:corte-docs/guide/<slug>` holds: the guide's document and its code's tokens. */
const GuideData = Schema.Struct({ document: Markdown.Document, highlights: Highlights })

/**
 * The page of `guide`, from its module's data: the App loads it, with this module, when the page
 * is first shown.
 */
export const guidePage = (guide: Guide, data: unknown) => {
  const { document, highlights } = Schema.decodeUnknownSync(GuideData)(data)
  const index = guides.findIndex((entry) => entry.slug === guide.slug)
  const previous = guides[index - 1]
  const next = guides[index + 1]
  const CodeBlock = codeBlock(highlights)

  return Html.component({ name: "GuidePage", model: Schema.Struct({}), message: Schema.Never }).make({
    init: () => ({}),
    update: ($) => $.model,
    head: () => [
      Head.title(guide.title),
      Seo.description(guide.summary),
      ...Seo.card(
        guideCard(guide.slug),
        `Clac, corte's clapperboard, on a stage beside “${guide.title}”, a guide to corte`,
      ),
      Seo.article({ title: guide.title, description: guide.summary, path: guideHref(guide.slug) }),
    ],
    view: (h) =>
      h.div.class("docs").children(
        h.nav
          .class("sidebar guides")
          .attr("aria-label", "Guides")
          .children(
            h.p.class("sidebar-title").children("Guides"),
            h.ol.children(
              ...guides.map((entry) =>
                h.li.children(
                  h.a
                    .class(entry.slug === guide.slug ? "active" : "")
                    .attr("href", guideHref(entry.slug))
                    .children(entry.title),
                ),
              ),
            ),
          ),
        h.article
          .class("prose")
          .children(
            h.p.class("eyebrow").children(`Guide ${index + 1} of ${guides.length}`),
            h.h1.children(guide.title),
            h.p.class("summary").children(guide.summary),
            Markdown.view(h, document, {
              views: { CodeBlock },
              islands: Markdown.islandsFor(GuideIslands, {
                Callout: (h, { tone }, content) => h.aside.class(`callout ${tone}`).children(content),
              }),
            }),
            h.nav
              .class("pager")
              .children(
                previous === undefined
                  ? null
                  : h.a.attr("href", guideHref(previous.slug)).children(h.small.children("← Previous"), previous.title),
                next === undefined
                  ? null
                  : h.a
                      .class("next")
                      .attr("href", guideHref(next.slug))
                      .children(h.small.children("Next →"), next.title),
              ),
          ),
      ),
  })
}
