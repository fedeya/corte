import { Effect, Schema, Stream } from "effect"
import { Mount } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import tokens from "virtual:corte-docs/comparisons"
import { Code as HighlightedCode } from "../code.ts"
import { Highlights } from "../highlights.ts"
import { comparisonCard } from "../cards.ts"
import {
  buildNote,
  comparison,
  type Comparison,
  type Example,
  firstLight,
  layers,
  race,
  reviewed,
  takes,
  turbine,
} from "../comparisons.ts"
import type { Cameo } from "../features.ts"
import { comparisonLinks } from "../pageTitles.ts"
import { type Competitor, SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"
import { GetStarted } from "./featureParts.ts"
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
const Breakdown = <M>(h: Html.H<M>, { film, name }: Comparison) =>
  h.section.attr("id", "tunnel").children(
    Chapter(h, "04", race.title, "clac-photos"),
    h.p.children(
      "Download Perihelion, the 22-second technical example. ",
      h.a.attrs({ href: film.movie, download: `Perihelion-${name}.mp4` }).children("MP4"),
      " · ",
      h.a.attrs({ href: film.captions, download: "" }).children("English captions"),
      " · ",
      h.a.attrs({ href: film.source, download: "Perihelion.ts" }).children("Perihelion.ts"),
    ),
    h.figure
      .class(styles.turbine)
      .children(
        h.figcaption.children(h.strong.children(turbine.title), h.span.children(turbine.description)),
        h.audio.attrs({ src: turbine.clip, controls: "", preload: "metadata", "aria-label": turbine.title }),
      ),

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
      .children(
        h.span
          .style({ width: `${(take.cut / 167) * 100}%` })
          .children(h.i.style({ left: `${(take.engine / take.cut) * 100}%` })),
        h.span.style({ width: `${(90 / 167) * 100}%` }),
      ),
    h.p
      .class(styles.cues)
      .children(h.span.children(`Engine · frame ${take.engine}`), h.strong.children(`Cut · frame ${take.cut}`)),
  )
}

const Edit = <M>(h: Html.H<M>, page: Comparison) =>
  h.section.attr("id", "edit").children(
    Chapter(h, "03", race.edit, "clac-hears"),
    h.p.children(race.change),
    h.div.class(styles.pair).children(...takes.map((take) => Take(h, take))),
    h.p
      .class(styles.experiment)
      .children(page.experiment, " ", h.a.attr("href", page.movie).children(`Watch the ${page.name} edit ↗`)),
    h.div
      .class(styles.pair)
      .children(
        h.div.children(h.h3.children("corte"), h.p.children(race.timing), Code(h, race.cue), Code(h, turbine.sync)),
        h.div.children(h.h3.children(page.name), h.p.children(page.timing), Code(h, page.timingExample)),
      ),
    h.details.attr("id", "sound").children(
      h.summary.children("Hear how the music changes under the voice"),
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
    h.aside
      .class(styles.findings)
      .children(
        h.h3.attr("id", "checks").children(race.checksTitle),
        h.dl
          .class(styles.results)
          .children(
            ...race.checks.flatMap((check) => [h.dt.children(check.title), h.dd.children(check.result)]),
            h.dt.children("Incremental render"),
            h.dd.children(race.reuse),
          ),
        h.a.attr("href", "/compare/checks.json").children("Snapshot and render checks ↗"),
        h.a.attr("href", "/compare/revision.json").children("Frame reuse report ↗"),
      ),
    h.details
      .attr("id", "regression")
      .children(
        h.summary.children("Reproduce the checks and see their limits"),
        h.p.children(race.limits),
        Code(h, race.checkCommands),
      ),
    h.details
      .attr("id", "inspect")
      .children(
        h.summary.children("Check the camera, timing and audio with an agent"),
        h.p.children(race.inspect),
        Code(h, race.verify),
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

const ShortFilm = <M>(h: Html.H<M>) =>
  h.figure
    .attr("id", "film")
    .class(styles.premiere)
    .children(
      h.video
        .attrs({
          src: firstLight.movie,
          poster: firstLight.poster,
          width: "1920",
          height: "816",
          controls: "",
          playsinline: "",
          preload: "none",
          "aria-label": firstLight.description,
        })
        .children(
          h.track.attrs({
            kind: "captions",
            src: firstLight.soundCues,
            srclang: "en",
            label: "Music and sound effects",
          }),
        ),
      h.figcaption.children(
        h.strong.children(firstLight.title),
        h.span.children("60s · English subtitles · Sound on"),
        h.a.attrs({ href: firstLight.movie, download: "FirstLight.mp4" }).children("MP4"),
        h.a
          .attrs({ href: firstLight.captions, download: "FirstLight.vtt", "aria-label": "Download English captions" })
          .children("CC"),
        h.a.attrs({ href: firstLight.source, download: "FirstLight.ts" }).children("FirstLight.ts"),
      ),
    )

const Revision = <M>(h: Html.H<M>, edit: (typeof firstLight.edits)[number]) => {
  const base = `/compare/first-light-${edit.id}`
  return h.figure.class(styles.revision).children(
    Clip(h, `${base}.mp4`, `${base}.jpg`, `${edit.label} of First Light, 00:40 to 00:50. ${edit.line}`),
    h.figcaption.children(
      h.strong.children(edit.label),
      h.span.children(`${edit.tempo} BPM`),
      h.a.attrs({ href: `${base}.mp4`, download: "", "aria-label": `Download ${edit.label}` }).children("MP4"),
      h.a
        .attrs({ href: `${base}.vtt`, download: "", "aria-label": `Download captions for ${edit.label}` })
        .children("CC"),
      h.div.class(styles.sequence).children(
        ...edit.shots.map((shot) =>
          h.span
            .attr("data-shot", shot.name)
            .style({ width: `${shot.seconds * 10}%` })
            .children(`${shot.name} · ${shot.seconds}s`),
        ),
      ),
      h.q.children(edit.line),
    ),
  )
}

const Production = <M>(h: Html.H<M>) =>
  h.section
    .attr("id", "making-of")
    .children(
      Chapter(h, "01", "How we made First Light", "clac-photos"),
      h.p.children(firstLight.production),
      h.p.children(firstLight.revision),
      h.div.class(styles.pair).children(...firstLight.edits.map((edit) => Revision(h, edit))),
      h.aside
        .class(styles.evidence)
        .children(
          h.p.children(firstLight.verification),
          h.a.attrs({ href: firstLight.report, rel: "external" }).children("Render report · JSON ↗"),
        ),
      h.details
        .attr("id", "production")
        .children(
          h.summary.children("Explore the code and verify the render"),
          h.p.children(firstLight.instructions),
          Code(h, firstLight.script),
          h.p.children(firstLight.scene, " ", h.a.attr("href", firstLight.poster).children("View frame 512 ↗")),
          h.p.children(firstLight.sound),
          h.p.children(
            "Both original renders matched their source. Run the identity check locally before compressing the film for the web. Keep the build fixed between renders because corte hashes its own files.",
          ),
          h.p.children(
            buildNote,
            " ",
            h.a.attrs({ href: firstLight.source, download: "FirstLight.ts" }).children("Download FirstLight.ts"),
          ),
          Code(h, firstLight.commands),
        ),
    )

const Chapter = <M>(h: Html.H<M>, number: string, title: string, pose: Cameo["pose"]) =>
  h.header
    .class(styles.chapter)
    .children(
      h.div.children(h.p.class(styles.kicker).children(`Chapter ${number}`), h.h2.children(title)),
      h.img.attrs({ src: `/features/cast/${pose}.png`, alt: "", loading: "lazy", decoding: "async" }),
    )

const ratings = { up: { symbol: "↑", label: "Better fit" }, down: { symbol: "↓", label: "Trade-off" } }

const Signal = <M>(h: Html.H<M>, rating: keyof typeof ratings) =>
  h.span
    .class(styles.signal)
    .attr("data-rating", rating)
    .attrs({ role: "img", "aria-label": ratings[rating].label })
    .children(ratings[rating].symbol)

const Choice = <M>(h: Html.H<M>, name: string, reason: string) =>
  h.p.children(h.strong.children(`Choose ${name}`), " if ", reason)

const Assessment = <M>(h: Html.H<M>, row: Comparison["rows"][number], side: "corte" | "other", name: string) => {
  const rating = row.fit === "either" ? undefined : row.fit === side ? "up" : "down"
  return h.td
    .attrs({ "data-rating": rating })
    .children(
      rating && Signal(h, rating),
      h.span.children(
        row[side],
        "\u00a0",
        h.a
          .attrs({
            href: side === "corte" ? row.source : row.evidence,
            "aria-label": `${name} documentation for ${row.topic}`,
          })
          .children("↗"),
      ),
    )
}

const Headings = <M>(h: Html.H<M>, left: string, right: string) =>
  h.thead.children(h.tr.children(...["Workflow", left, right].map((name) => h.th.attr("scope", "col").children(name))))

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
              h.div.class(styles.summary).children(Choice(h, "corte", page.chooseCorte), Choice(h, name, page.choice)),
            ),
          ShortFilm(h),
          h.nav
            .class(styles.index)
            .attr("aria-label", "On this page")
            .children(
              h.a.attr("href", "#making-of").children("How it was made"),
              h.a.attr("href", "#comparison").children("Compare engines"),
              h.a.attr("href", "#edit").children("Voiceover test"),
              h.a.attr("href", "#tunnel").children("3D breakdown"),
            ),
          Production(h),
          h.section
            .attr("id", "comparison")
            .children(
              Chapter(h, "02", "How the engines compare", "clac-looks"),
              h.div
                .class(styles.legend)
                .children(
                  ...(["up", "down"] as const).map((rating) =>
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
            ),
          Edit(h, page),
          Breakdown(h, page),
          h.section
            .attr("id", "questions")
            .class(styles.questions)
            .children(
              h.h2.children("Choosing an engine"),
              ...page.questions.map((item) =>
                h.details.children(
                  h.summary.children(item.question),
                  h.p.children(item.answer, " ", h.a.attr("href", item.href).children("Source ↗")),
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
