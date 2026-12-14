import { Effect, Schema, Stream } from "effect"
import { Mount } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import tokens from "virtual:corte-docs/comparisons"
import { Code as HighlightedCode } from "../code.ts"
import { Highlights } from "../highlights.ts"
import { comparisonCard } from "../cards.ts"
import { buildNote, comparison, type Comparison, type Example, layers, race, reviewed, takes } from "../comparisons.ts"
import type { Cameo } from "../features.ts"
import { comparisonLinks } from "../pageTitles.ts"
import { type Competitor, SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"
import { GetStarted, Inline, Play } from "./featureParts.ts"
import styles from "./ComparisonPage.module.css"

// Native players work independently without JS. When mounted, keep the examples
// from talking over each other or playing inside a collapsed panel.
const Playback = Mount.makeStream("ComparisonPlayback", {}, (article: HTMLElement) =>
  Stream.callback<never>(() =>
    Effect.gen(function* () {
      const pauseOthers = (event: Event) => {
        for (const player of article.querySelectorAll<HTMLMediaElement>("video, audio")) {
          if (event.type === "play" && player !== event.target) player.pause()
          if (event.type === "change" && player.closest("fieldset") && !player.getClientRects().length) player.pause()
          if (event.type === "toggle" && player.closest("details:not([open])")) player.pause()
        }
      }
      const events = ["play", "change", "toggle"]
      for (const name of events) article.addEventListener(name, pauseOthers, true)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const name of events) article.removeEventListener(name, pauseOthers, true)
        }),
      )
    }),
  ),
)

const highlights = Schema.decodeUnknownSync(Highlights)(tokens)
const Code = <M>(h: Html.H<M>, { language, code }: Example) => HighlightedCode(h, highlights, code, language)

const Clip = <M>(h: Html.H<M>, src: string, poster: string, label: string, captions?: string) =>
  h.video
    .attrs({
      src,
      poster,
      width: captions ? "1000" : "1280",
      height: captions ? "426" : "544",
      controls: "",
      playsinline: "",
      preload: "none",
      "aria-label": label,
    })
    .children(captions && h.track.attrs({ kind: "captions", src: captions, srclang: "en", label: "English" }))

// Native radios keep the camera fixed while the reader switches passes, even before hydration.
const Breakdown = <M>(h: Html.H<M>) =>
  h.section.attr("id", "tunnel").children(
    Chapter(h, "01", race.title, "clac-photos"),
    h.fieldset.class(styles.passes).children(
      h.legend.children(race.intro),
      ...layers.flatMap((layer) => {
        const image = `/compare/${layer.id === "fly" ? "final" : layer.id}.jpg`
        const radio = h.input.attrs({ type: "radio", name: "tunnel-pass", "aria-controls": `pass-${layer.id}` })
        return [
          h.label.children(
            layer.id === "geometry" ? radio.attr("checked", "") : radio,
            h.img.attrs({ src: image, alt: "", loading: "lazy", width: "160", height: "68" }),
            h.span.children(layer.label, layer.id === "fly" && h.b.attr("aria-hidden", "true").children(" ▶")),
          ),
          h.figure
            .attr("id", `pass-${layer.id}`)
            .children(
              layer.id === "fly"
                ? Clip(h, "/compare/fly.mp4", image, layer.text)
                : h.img.attrs({ src: image, alt: layer.text, width: "1600", height: "680", loading: "lazy" }),
              h.figcaption.children(
                h.span.children(layer.text),
                h.a
                  .attrs({ href: layer.id === "fly" ? "/compare/fly.mp4" : image, download: "" })
                  .children(layer.id === "fly" ? "MP4" : "JPG"),
              ),
              Code(h, layer.example),
            ),
        ]
      }),
    ),
  )

const Take = <M>(h: Html.H<M>, take: (typeof takes)[number]) => {
  const url = `/compare/${take.id}`
  return h.figure.class(styles.take).children(
    Clip(
      h,
      `${url}.mp4`,
      `${url}.jpg`,
      `${take.label} radio call. The camera cuts to the tunnel at frame ${take.cut}.`,
      `${url}.vtt`,
    ),
    h.figcaption.children(
      h.strong.children(take.label),
      h.a.attrs({ href: `${url}.json`, rel: "external" }).children("Timeline JSON"),
      h.q.children(take.line),
    ),
    h.div
      .class(styles.track)
      .attr("aria-hidden", "true")
      .children(h.span.style({ width: `${(take.cut / 167) * 100}%` }), h.span.style({ width: `${(90 / 167) * 100}%` })),
    h.p
      .class(styles.cues)
      .children(h.span.children(`Engine · frame ${take.engine}`), h.strong.children(`Cut · frame ${take.cut}`)),
  )
}

const Edit = <M>(h: Html.H<M>, page: Comparison) =>
  h.section.attr("id", "edit").children(
    Chapter(h, "02", race.edit, "clac-hears"),
    h.p.children(race.change),
    h.div.class(styles.pair).children(...takes.map((take) => Take(h, take))),
    h.div
      .class(styles.pair)
      .children(
        h.div.children(h.h3.children("corte"), h.p.children(race.timing), Code(h, race.cue)),
        h.div.children(h.h3.children(page.name), h.p.children(page.timing), Code(h, page.timingExample)),
      ),
    h.details.attr("id", "sound").children(
      h.summary.children("Hear the mix with and without ducking"),
      h.p.children(race.audio),
      h.div.class(styles.pair).children(
        ...["flat", "ducked"].map((id) => {
          const label = id === "flat" ? "Fixed levels" : "Dialogue lowers the mix"
          return h.figure.children(
            h.audio.attrs({ src: `/compare/${id}.m4a`, controls: "", preload: "none", "aria-label": label }),
            h.figcaption.children(h.strong.children(label)),
          )
        }),
      ),
      h.div
        .class(styles.pair)
        .children(
          h.div.children(h.h3.children("corte"), Code(h, race.duck)),
          h.div.children(h.h3.children(page.name), h.p.children(page.audio), Code(h, page.mix)),
        ),
    ),
    h.details
      .attr("id", "inspect")
      .children(
        h.summary.children("Verify the camera, cut, mix and 90 reused frames"),
        h.p.children(race.inspect),
        Code(h, race.verify),
        h.p.children(race.reuse),
        Links(h, race.proof),
        h.p.children(page.review),
        Code(h, page.inspect),
      ),
    h.details
      .attr("id", "reproduce")
      .children(
        h.summary.children(`Play the ${page.name} edit and reproduce both versions`),
        h.p.children(race.method),
        h.div
          .class(styles.pair)
          .children(
            h.figure.children(
              Clip(
                h,
                page.movie,
                "/compare/long.jpg",
                `Revised edit assembled in ${page.name} from corte footage.`,
                "/compare/long.vtt",
              ),
              h.figcaption.children(
                h.strong.children(page.name),
                h.a.attrs({ href: page.movie, download: "" }).children("MP4"),
                h.a.attrs({ href: page.source, download: page.file }).children(page.file),
              ),
            ),
            h.div.children(
              h.p.children(`In a separate folder, save ${page.file} and the media pack. ${race.delivery}`),
              h.a
                .attrs({ href: "/compare/launch-media.zip", download: "" })
                .children("Download the two clips and three stems (ZIP)"),
              Code(h, page.commands),
            ),
          ),
        h.h3.children(
          "corte · ",
          h.a.attrs({ href: page.film.source, download: "Perihelion.ts" }).children("Perihelion.ts"),
        ),
        h.p.children(buildNote),
        Code(h, race.commands),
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

const ratings = {
  up: { symbol: "↑", label: "Better fit" },
  down: { symbol: "↓", label: "Trade-off" },
  both: { symbol: "=", label: "Both fit" },
}

const Signal = <M>(h: Html.H<M>, rating: keyof typeof ratings) =>
  h.span
    .class(styles.signal)
    .attr("data-rating", rating)
    .attrs({ role: "img", "aria-label": ratings[rating].label })
    .children(ratings[rating].symbol)

const Choice = <M>(h: Html.H<M>, name: string, advantage: string, tradeoff: string) =>
  h.div.children(
    h.strong.children(name),
    h.span.children(Signal(h, "up"), advantage),
    h.span.children(Signal(h, "down"), tradeoff),
  )

const Assessment = <M>(h: Html.H<M>, row: Comparison["rows"][number], side: "corte" | "other", name: string) => {
  const rating = row.fit === "both" ? "both" : row.fit === side ? "up" : "down"
  const report = side === "corte" ? row.report : undefined
  return h.td
    .attr("data-rating", rating)
    .children(
      Signal(h, rating),
      h.span.children(
        row[side],
        " ",
        h.a
          .attrs({
            href: report ?? (side === "corte" ? row.source : row.evidence),
            "aria-label": `${name} ${report ? "JSON report" : "documentation"} for ${row.topic}`,
          })
          .children(report ? "JSON" : "Docs"),
      ),
    )
}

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
      h.article
        .class(styles.page)
        .attr("data-engine", engine)
        .onMount(Playback())
        .children(
          h.header
            .class(styles.hero)
            .children(
              h.p
                .class(styles.kicker)
                .children(h.span.children("Engine comparison"), h.time.attr("datetime", reviewed).children(reviewed)),
              h.h1.children(h.b.children("corte"), " ", h.span.children("vs"), " ", h.b.children(name)),
              h.div
                .class(styles.summary)
                .children(
                  Choice(
                    h,
                    "corte",
                    "Sync cuts to dialogue",
                    engine === "remotion" ? "No built-in React player" : "Edit keyframes in code",
                  ),
                  Choice(h, name, page.advantage, page.tradeoff),
                ),
            ),
          ShortFilm(h, page),
          h.nav
            .class(styles.index)
            .attr("aria-label", "On this page")
            .children(
              h.a.attr("href", "#tunnel").children("3D breakdown"),
              h.a.attr("href", "#edit").children("Edit & sound"),
              h.a.attr("href", "#comparison").children("Workflows"),
            ),
          Breakdown(h),
          Edit(h, page),
          h.section
            .attr("id", "comparison")
            .children(
              Chapter(h, "03", "Which engine fits?", "clac-looks"),
              h.div
                .class(styles.legend)
                .children(
                  ...(["up", "down", "both"] as const).map((rating) =>
                    h.span.children(
                      Signal(h, rating),
                      h.span.attr("aria-hidden", "true").children(ratings[rating].label),
                    ),
                  ),
                ),
              h.table
                .attr("aria-label", "Film production workflows")
                .children(
                  Headings(h, `corte ${page.corteVersion}`, `${name} ${page.version}`),
                  h.tbody.children(
                    ...page.rows.map((row) =>
                      h.tr.children(
                        h.th.attr("scope", "row").children(row.topic),
                        Assessment(h, row, "corte", "corte"),
                        Assessment(h, row, "other", name),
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
