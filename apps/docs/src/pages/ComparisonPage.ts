import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { comparisonCard } from "../cards.ts"
import { buildNote, comparison, type Comparison, cut, inspection, method, reviewed } from "../comparisons.ts"
import type { Cameo } from "../features.ts"
import { comparisonLinks } from "../pageTitles.ts"
import { type Competitor, SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"
import { GetStarted, Inline, Play } from "./featureParts.ts"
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
      h.a.attrs({ href: demo.source, download: demo.file }).children(demo.file),
    ),
  )

const ShortFilm = <M>(h: Html.H<M>, { film, corteVersion, name }: Comparison) =>
  h.figure.class(styles.premiere).children(
    h.video
      .attrs({
        src: film.movie,
        poster: film.poster,
        width: "1600",
        height: "680",
        controls: "",
        loop: "",
        muted: "",
        playsinline: "",
        preload: "none",
        "aria-label": film.description,
      })
      .prop("muted", true)
      .onMount(Play())
      .children(h.track.attrs({ kind: "captions", src: film.captions, srclang: "en", label: "English" })),
    h.figcaption.children(
      h.strong.children("Perihelion"),
      h.span.children(`3D, voice and score in corte ${corteVersion}`),
      h.a.attrs({ href: film.movie, download: `Perihelion-${name}.mp4` }).children("MP4"),
      h.a
        .attrs({ href: film.captions, download: `Perihelion-${name}.vtt`, "aria-label": "Download English captions" })
        .children("CC"),
      h.a.attrs({ href: film.source, download: "Perihelion.ts" }).children("Perihelion.ts"),
    ),
  )

const Chapter = <M>(h: Html.H<M>, number: string, title: string, pose: Cameo["pose"]) =>
  h.header
    .class(styles.chapter)
    .children(
      h.div.children(h.p.class(styles.kicker).children(`Chapter ${number}`), h.h2.children(title)),
      h.img.attrs({ src: `/features/cast/${pose}.png`, alt: "", loading: "lazy", decoding: "async" }),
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
        h.header
          .class(styles.hero)
          .children(
            h.p
              .class(styles.kicker)
              .children(h.span.children("Engine comparison"), h.time.attr("datetime", reviewed).children(reviewed)),
            h.h1.children("corte ", h.span.children("vs"), " ", name),
            h.p.class(styles.summary).children(...page.choices.map((choice) => h.span.children(choice))),
          ),
        ShortFilm(h, page),
        h.nav
          .class(styles.index)
          .attr("aria-label", "On this page")
          .children(
            h.a.attr("href", "#comparison").children("Workflows"),
            h.a.attr("href", "#eclipse").children("Side by side"),
            h.a.attr("href", "#sound").children("Sound & timing"),
          ),
        h.section
          .attr("id", "comparison")
          .children(
            Chapter(h, "01", "Which engine fits?", "clac-looks"),
            h.p.children(page.decision),
            h.table
              .attr("aria-label", "Film production workflows")
              .children(
                Headings(h, `corte ${page.corteVersion}`, `${name} ${page.version}`),
                h.tbody.children(
                  ...page.rows.map((row) =>
                    h.tr.children(
                      h.th.attr("scope", "row").children(row.topic),
                      h.td.children(
                        row.corte,
                        " ",
                        h.a
                          .attrs({ href: row.source, "aria-label": `corte documentation for ${row.topic}` })
                          .children("↗"),
                      ),
                      h.td.children(
                        row.other,
                        " ",
                        h.a
                          .attrs({ href: row.evidence, "aria-label": `${name} documentation for ${row.topic}` })
                          .children("↗"),
                      ),
                    ),
                  ),
                ),
              ),
            h.aside
              .class(styles.answer)
              .children(
                h.h3.children(page.question),
                h.p.children(
                  ...Inline(h, page.answer),
                  " ",
                  h.a.attr("href", page.evidence).children(`${name} timing ↗`),
                ),
              ),
          ),
        h.section
          .attr("id", "eclipse")
          .children(
            Chapter(h, "02", "One shot, two renders", "clac-photos"),
            h.div.class(styles.pair).children(...page.demos.map((demo) => Demo(h, demo))),
            h.details
              .attr("id", "reproduce")
              .children(
                h.summary.children("Reproduce the eclipse and inspect frame 60"),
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
                          h.a.attrs({ href: demo.source, download: demo.file }).children(demo.file),
                        ),
                        Code(h, demo.code),
                        Code(h, demo.commands),
                      ),
                    ),
                  ),
                h.h3.children(inspection.title),
                h.p.children(inspection.text),
                Code(h, inspection.command),
                h.p.class(styles.kicker).children("Scene JSON · excerpt"),
                Code(h, inspection.output),
              ),
          ),
        h.section
          .attr("id", "sound")
          .children(
            Chapter(h, "03", cut.title, "clac-hears"),
            h.div
              .class(styles.pair)
              .children(
                h.figure.children(
                  Video(h, "cut", cut.text),
                  h.figcaption.children(
                    h.strong.children(`corte ${page.corteVersion}`),
                    h.a.attrs({ href: "/compare/cut.mp4", download: "cut.mp4" }).children("MP4"),
                    h.a.attrs({ href: "/compare/Cut.ts", download: "Cut.ts" }).children("Cut.ts"),
                  ),
                ),
                h.div.children(h.p.children(cut.text), Code(h, cut.code)),
              ),
            h.details.children(
              h.summary.children("Check the timing and audio levels"),
              h.p.children(cut.result),
              h.p.children(
                h.a.attrs({ href: "/compare/timeline.json", rel: "external" }).children("Timeline JSON"),
                " · ",
                h.a.attrs({ href: "/compare/audio.json", rel: "external" }).children("Audio JSON"),
              ),
              Code(h, cut.commands),
            ),
          ),
        h.details
          .attr("id", "sources")
          .children(h.summary.children("Sources and versions"), h.p.children(buildNote), Links(h, page.sources)),
        h.nav
          .class(styles.more)
          .attr("aria-label", "Further reading")
          .children(
            GetStarted(h),
            Links(h, [
              { label: "Checks for agents", href: SiteRoute.print(SiteRoute.Agents()) },
              ...comparisonLinks.filter((link) => link.href !== path),
              { label: "Read as Markdown", href: markdown },
            ]),
          ),
      ),
  })
}
