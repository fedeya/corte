import { Head } from "effect/ui"
import { Html, Markdown } from "effect/ui/html"
import { Schema } from "effect"
import { guideCard } from "../cards.ts"
import { CodeBlock } from "../code.ts"
import { findGuide, guides } from "../guides.ts"
import { GuideIslands } from "../markdown.ts"
import { SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"

const guideHref = (slug: string) => SiteRoute.print(SiteRoute.Guide({ params: { slug } }))

export const GuidePage = Html.component({
  name: "GuidePage",
  props: Schema.Struct({ slug: Schema.String }),
  // Each page mounts fresh per path (the App keys it), so the props seed the model once.
  model: Schema.Struct({ slug: Schema.String }),
  message: Schema.Never,
}).make({
  init: ({ props }) => props,
  update: ($) => $.model,
  head: ($) => {
    const guide = findGuide($.props.slug)
    return guide === undefined
      ? [Head.title("Guide")]
      : [
          Head.title(guide.title),
          Seo.description(guide.summary),
          ...Seo.card(
            guideCard(guide.slug),
            `Clac, corte's clapperboard, on a stage beside “${guide.title}”, a guide to corte`,
          ),
          Seo.article({ title: guide.title, description: guide.summary, path: guideHref(guide.slug) }),
        ]
  },
  view: (h, props) => {
    const index = guides.findIndex((guide) => guide.slug === props.slug)
    const guide = guides[index]
    const previous = guides[index - 1]
    const next = guides[index + 1]
    return h.div.class("docs").children(
      h.nav
        .class("sidebar guides")
        .attr("aria-label", "Guides")
        .children(
          h.p.class("sidebar-title").children("Guides"),
          h.ol.children(
            ...guides.map((entry) =>
              h.li.children(
                h.a
                  .class(entry.slug === props.slug ? "active" : "")
                  .attr("href", guideHref(entry.slug))
                  .children(entry.title),
              ),
            ),
          ),
        ),
      guide === undefined
        ? h.article.class("prose").children(h.h1.children("No such guide"))
        : h.article
            .class("prose")
            .children(
              h.p.class("eyebrow").children(`Guide ${index + 1} of ${guides.length}`),
              h.h1.children(guide.title),
              h.p.class("summary").children(guide.summary),
              Markdown.view(h, Markdown.decodeDocument(guide.document), {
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
                    : h.a
                        .attr("href", guideHref(previous.slug))
                        .children(h.small.children("← Previous"), previous.title),
                  next === undefined
                    ? null
                    : h.a
                        .class("next")
                        .attr("href", guideHref(next.slug))
                        .children(h.small.children("Next →"), next.title),
                ),
            ),
    )
  },
})
