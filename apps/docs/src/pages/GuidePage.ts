import { Html, Markdown } from "effect/ui/html"
import { Schema } from "effect"
import { guideCard } from "../cards.ts"
import { codeBlock } from "../code.ts"
import { findGuide, type Guide, guides, guidesIn, topLevel } from "../guides.ts"
import { Highlights } from "../highlights.ts"
import { GuideIslands, Heading, headingId, plainInline } from "../markdown.ts"
import { guideHref } from "../routes.ts"
import { CutTitle } from "../secreto/CutTitle.ts"
import * as Seo from "../seo.ts"
import docs from "./docs.module.css"
import styles from "./GuidePage.module.css"

// A callout's tone: a tip is plain, a warning is striped.
const tones = { tip: "", warning: styles.warning } satisfies Record<typeof GuideIslands.Callout.Type.tone, string>

/** What `virtual:corte-docs/guide/<slug>` holds: the guide's document, its headings and its code's tokens. */
const GuideData = Schema.Struct({
  document: Markdown.Document,
  headings: Schema.Array(Heading),
  highlights: Highlights,
})

/** Where a page sits: the guides on their own, or "3D · 3 of 14" in a section. */
const placeOf = (guide: Guide) => {
  if (guide.kind === "section") return `${guidesIn(guide.slug).length} guides`
  const section = guide.section === null ? undefined : findGuide(guide.section)
  if (section === undefined) return "Guide"
  const siblings = guidesIn(section.slug)
  return `${section.title} · ${siblings.findIndex((entry) => entry.slug === guide.slug) + 1} of ${siblings.length}`
}

/**
 * The page of `guide`, or of a section, from its module's data: the App loads it, with this
 * module, when the page is first shown. A section's page lists its guides after its introduction.
 */
export const guidePage = (guide: Guide, data: unknown) => {
  const { document, headings, highlights } = Schema.decodeUnknownSync(GuideData)(data)
  const index = guides.findIndex((entry) => entry.slug === guide.slug)
  const previous = guides[index - 1]
  const next = guides[index + 1]
  // The section open in the sidebar: this page's, or this section.
  const open = guide.kind === "section" ? guide.slug : guide.section
  const CodeBlock = codeBlock(highlights)
  // Only the second-level headings go beside the page: the third are its details.
  const rail = headings.filter((heading) => heading.level === 2)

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
    view: (h) => {
      const link = (entry: Guide) =>
        h.a
          .class(entry.slug === guide.slug ? docs.active : "")
          .attr("href", guideHref(entry.slug))
          .children(entry.title)
      return h.div.class(`${docs.docs} ${rail.length > 1 ? docs.withRail : ""}`).children(
        h.nav
          .class(`${docs.sidebar} ${styles.sections}`)
          .attr("aria-label", "Guides")
          .children(
            h.p.class(docs.sidebarTitle).children("Guides"),
            h.ol.children(
              ...topLevel.map((entry) =>
                h.li
                  .class(entry.kind === "section" ? styles.section : "")
                  .children(
                    link(entry),
                    entry.slug === open
                      ? h.ol.children(...guidesIn(entry.slug).map((each) => h.li.children(link(each))))
                      : null,
                  ),
              ),
            ),
          ),
        h.article.class(docs.prose).children(
          h.p.class(docs.eyebrow).children(placeOf(guide)),
          CutTitle(h, { key: "title", props: { text: guide.title, code: false } }),
          h.p.class(docs.summary).children(guide.summary),
          Markdown.view(h, document, {
            views: {
              CodeBlock,
              // Every heading has its anchor, for the rail and for links between guides.
              Heading: (h, { level, content: inlines }, content) => {
                const id = headingId(plainInline(inlines))
                return level === 2
                  ? h.h2.attr("id", id).children(content)
                  : level === 3
                    ? h.h3.attr("id", id).children(content)
                    : h.h4.attr("id", id).children(content)
              },
            },
            islands: Markdown.islandsFor(GuideIslands, {
              Callout: (h, { tone }, content) => h.aside.class(`${styles.callout} ${tones[tone]}`).children(content),
            }),
          }),
          guide.kind === "section"
            ? h.ul
                .class(styles.contents)
                .children(
                  ...guidesIn(guide.slug).map((entry) =>
                    h.li.children(
                      h.a
                        .attr("href", guideHref(entry.slug))
                        .children(h.strong.children(entry.title), h.span.children(entry.summary)),
                    ),
                  ),
                )
            : null,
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
        rail.length > 1
          ? h.nav
              .class(docs.rail)
              .attr("aria-label", "On this page")
              .children(
                h.p.class(docs.sidebarTitle).children("On this page"),
                h.ol.children(
                  ...rail.map((heading) => h.li.children(h.a.attr("href", `#${heading.id}`).children(heading.text))),
                ),
              )
          : null,
      )
    },
  })
}
