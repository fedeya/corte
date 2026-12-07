import { Html, Markdown } from "effect/ui/html"
import { Schema } from "effect"
import { guideCard } from "../cards.ts"
import { codeBlock } from "../code.ts"
import { type Guide, guides } from "../guides.ts"
import { Highlights } from "../highlights.ts"
import { GuideIslands } from "../markdown.ts"
import { SiteRoute } from "../routes.ts"
import { CutTitle } from "../secreto/CutTitle.ts"
import * as Seo from "../seo.ts"
import docs from "./docs.module.css"
import styles from "./GuidePage.module.css"

// A callout's tone: a tip is plain, a warning is striped.
const tones = { tip: "", warning: styles.warning } satisfies Record<typeof GuideIslands.Callout.Type.tone, string>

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
      Seo.description(guide.summary),
      ...Seo.card(
        guideCard(guide.slug),
        `Clac, corte's clapperboard, on a stage beside “${guide.title}”, a guide to corte`,
      ),
      Seo.article({ title: guide.title, description: guide.summary, path: guideHref(guide.slug) }),
    ],
    view: (h) =>
      h.div.class(docs.docs).children(
        h.nav
          .class(`${docs.sidebar} ${docs.numbered}`)
          .attr("aria-label", "Guides")
          .children(
            h.p.class(docs.sidebarTitle).children("Guides"),
            h.ol.children(
              ...guides.map((entry) =>
                h.li.children(
                  h.a
                    .class(entry.slug === guide.slug ? docs.active : "")
                    .attr("href", guideHref(entry.slug))
                    .children(entry.title),
                ),
              ),
            ),
          ),
        h.article
          .class(docs.prose)
          .children(
            h.p.class(docs.eyebrow).children(`Guide ${index + 1} of ${guides.length}`),
            CutTitle(h, { key: "title", props: { text: guide.title, code: false } }),
            h.p.class(docs.summary).children(guide.summary),
            Markdown.view(h, document, {
              views: { CodeBlock },
              islands: Markdown.islandsFor(GuideIslands, {
                Callout: (h, { tone }, content) => h.aside.class(`${styles.callout} ${tones[tone]}`).children(content),
              }),
            }),
            h.nav
              .class(styles.pager)
              .children(
                previous === undefined
                  ? null
                  : h.a.attr("href", guideHref(previous.slug)).children(h.small.children("← Previous"), previous.title),
                next === undefined
                  ? null
                  : h.a
                      .class(styles.next)
                      .attr("href", guideHref(next.slug))
                      .children(h.small.children("Next →"), next.title),
              ),
          ),
      ),
  })
}
