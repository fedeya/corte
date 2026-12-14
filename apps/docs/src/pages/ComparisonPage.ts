import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { comparisonCard } from "../cards.ts"
import { changes, comparison, type Comparison, cut, inspection, mainRef, method, reviewed } from "../comparisons.ts"
import { comparisonLinks } from "../pageTitles.ts"
import { type Competitor, SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"
import { guideHref, Inline } from "./featureParts.ts"
import styles from "./ComparisonPage.module.css"

const Video = <M>(h: Html.H<M>, id: string, label: string) =>
  h.video
    .attrs({
      src: `/compare/${id}.mp4`,
      poster: `/compare/${id}.jpg`,
      width: "960",
      height: "540",
      controls: "",
      playsinline: "",
      preload: "none",
      "aria-label": label,
    })
    .children(
      id === "cut" && h.track.attrs({ kind: "captions", src: "/compare/cut.vtt", srclang: "en", label: "English" }),
    )

const Code = <M>(h: Html.H<M>, value: string) => h.pre.children(h.code.children(value))

const Demo = <M>(h: Html.H<M>, demo: Comparison["demos"][number]) =>
  h.figure.children(
    Video(h, demo.id, `Silent eclipse rendered with ${demo.name}. The moon crosses the sun from left to right.`),
    h.figcaption.children(
      h.strong.children(demo.name),
      h.span.children(demo.version),
      h.a.attrs({ href: `/compare/${demo.id}.mp4`, download: `${demo.id}.mp4` }).children("MP4"),
      h.a.attrs({ href: `/compare/${demo.file}.txt`, download: demo.file }).children(demo.file),
    ),
  )

const Headings = <M>(h: Html.H<M>, left: string, right: string) =>
  h.thead.children(h.tr.children(...["Task", left, right].map((name) => h.th.attr("scope", "col").children(name))))

const Links = <M>(h: Html.H<M>, links: ReadonlyArray<{ readonly href: string; readonly label: string }>) =>
  h.ul
    .class(styles.links)
    .children(
      ...links.map(({ href, label }) =>
        h.li.children(h.a.attrs({ href, rel: href.endsWith(".md") ? "external" : undefined }).children(label)),
      ),
    )

export const comparisonPage = (engine: Competitor) => {
  const page = comparison(engine)
  const { title, summary, name, path } = page
  const markdown = `${path}.md`
  return Html.component({ name: "ComparisonPage", model: Schema.Struct({}), message: Schema.Never }).make({
    init: () => ({}),
    update: ($) => $.model,
    head: () => [
      Seo.description(summary),
      ...Seo.card(comparisonCard(engine), `Clac beside “${title}”`),
      HtmlHead.link({ rel: "alternate", type: "text/markdown", href: Seo.absolute(markdown) }),
      Seo.comparison(page),
    ],
    view: (h) =>
      h.article.class(styles.page).children(
        h.header.class(styles.hero).children(
          h.p
            .class(styles.kicker)
            .children("Engine comparison  /  ", h.time.attr("datetime", reviewed).children(reviewed)),
          h.h1.children(title),
          h.p.class(styles.summary).children(summary),
          h.nav.attr("aria-label", "On this page").children(
            Links(h, [
              { href: "#comparison", label: "Capabilities" },
              { href: "#main", label: "Release vs main" },
              { href: "#sound", label: "Sound and timing" },
              { href: "#reproduce", label: "Run the examples" },
              { href: "#sources", label: "Sources" },
            ]),
          ),
        ),
        h.div.class(styles.pair).children(...page.demos.map((demo) => Demo(h, demo))),
        h.section
          .attr("id", "comparison")
          .children(
            h.p.class(styles.kicker).children("01  /  Published versions"),
            h.h2.children(`When should you use corte or ${name}?`),
            h.p.children(page.decision),
            h.table.children(
              h.caption.children("How each engine handles a film, from the first shot to a revision"),
              Headings(h, "corte 0.1.2", `${name} ${page.version}`),
              h.tbody.children(
                ...page.rows.map((row) =>
                  h.tr.children(
                    h.th.attr("scope", "row").children(row.topic),
                    h.td.children(...Inline(h, row.corte), " ", h.a.attr("href", row.source).children("corte guide")),
                    h.td.children(
                      ...Inline(h, row.other),
                      " ",
                      h.a.attr("href", row.evidence).children(`${name} docs`),
                    ),
                  ),
                ),
              ),
            ),
            h.h3.children(page.question),
            h.p.children(...Inline(h, page.answer), " ", h.a.attr("href", page.evidence).children(`${name} timing`)),
          ),
        h.section
          .attr("id", "main")
          .children(
            h.p.class(styles.kicker).children("02  /  Release notes"),
            h.h2.children("What’s in corte main?"),
            h.p.children(page.recommendation),
            h.p.children(
              "The published package is ",
              h.code.children("corte-video@0.1.2"),
              ". The guides on this site follow development. The right column describes ",
              h.a.attr("href", mainRef.href).children(mainRef.label),
              ". Pin the release if you need a stable target during the alpha.",
            ),
            h.table.children(
              h.caption.children("Changes since the npm release"),
              Headings(h, "corte 0.1.2", "main only · 0e06d118"),
              h.tbody.children(
                ...changes.map((change) =>
                  h.tr.children(
                    h.th.attr("scope", "row").children(change.topic),
                    h.td.children(...Inline(h, change.release)),
                    h.td.children(...Inline(h, change.main), " ", h.a.attr("href", change.href).children("Source")),
                  ),
                ),
              ),
            ),
          ),
        h.section
          .attr("id", "sound")
          .children(
            h.p.class(styles.kicker).children("03  /  corte main"),
            h.h2.children(cut.title),
            h.div
              .class(styles.pair)
              .children(
                h.figure.children(
                  Video(h, "cut", cut.text),
                  h.figcaption.children(
                    h.strong.children("Dusk to dawn"),
                    h.a.attrs({ href: "/compare/cut.mp4", download: "cut.mp4" }).children("MP4"),
                    h.a.attrs({ href: "/compare/Cut.ts", download: "Cut.ts" }).children("Cut.ts"),
                    h.a.attrs({ href: "/compare/timeline.json", rel: "external" }).children("Timeline JSON"),
                    h.a.attrs({ href: "/compare/audio.json", rel: "external" }).children("Audio JSON"),
                  ),
                ),
                h.div.children(h.p.children(cut.text), h.p.children(cut.result)),
              ),
            Code(h, cut.code),
            h.details.children(h.summary.children("Reproduce the cut from the pinned checkout"), Code(h, cut.commands)),
          ),
        h.section
          .attr("id", "reproduce")
          .children(
            h.p.class(styles.kicker).children("04  /  Published versions"),
            h.h2.children("Reproduce the eclipse"),
            h.p.children(method),
            h.p.children(page.setup),
            h.div
              .class(styles.pair)
              .children(
                ...page.demos.map((demo) =>
                  h.div.children(
                    h.h3.children(
                      demo.name,
                      " · ",
                      h.a.attrs({ href: `/compare/${demo.file}.txt`, download: demo.file }).children(demo.file),
                    ),
                    Code(h, demo.code),
                    Code(h, demo.commands),
                  ),
                ),
              ),
            h.h3.children(inspection.title),
            h.p.children(...Inline(h, inspection.text)),
            Code(h, inspection.command),
            h.p.class(styles.kicker).children("Scene JSON · excerpt"),
            Code(h, inspection.output),
            h.a.attr("href", SiteRoute.print(SiteRoute.Agents())).children("See the checks an agent can run →"),
          ),
        h.section
          .attr("id", "sources")
          .children(
            h.p.class(styles.kicker).children("05  /  References"),
            h.h2.children("Sources and versions"),
            h.p.children(
              "Compared by the corte project. Package dates are in UTC. Documentation links describe capabilities beyond the rendered examples.",
            ),
            h.ul.children(
              ...page.demos.map((demo) =>
                h.li.children(
                  h.a
                    .attr(
                      "href",
                      `https://www.npmjs.com/package/${demo.id === "corte" ? "corte-video" : demo.id}/v/${demo.version}`,
                    )
                    .children(demo.name, " ", demo.version),
                  " · ",
                  demo.date,
                ),
              ),
            ),
            Links(h, page.sources),
            h.nav
              .attr("aria-label", "Further reading")
              .children(
                Links(h, [
                  { label: "Get started", href: guideHref("getting-started") },
                  { label: "Audio and captions", href: guideHref("audio-and-captions") },
                  { label: "3D and lighting", href: guideHref("pixels-and-3d") },
                  ...comparisonLinks.filter((link) => link.href !== path),
                  { label: "Read as Markdown", href: markdown },
                ]),
              ),
          ),
      ),
  })
}
