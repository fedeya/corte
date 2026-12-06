import { Component, Head, Mount, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Effect, Schema } from "effect"
import { featuresCard } from "../cards.ts"
import { Code, CodeSpans } from "../code.ts"
import {
  type Card,
  cards,
  checks,
  departments,
  hero,
  install,
  page,
  type Picture,
  type Tab,
  tabs,
  type Terminal,
} from "../features.ts"
import { Highlights } from "../highlights.ts"
import { SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"
import styles from "./FeaturesPage.module.css"

// The Features page, from `features.ts`: a hero with its film's code beside the film playing; a grid
// of cards, each a picture of something corte does; tabs of examples, each code beside what it
// makes; the commands that check a film, with what they printed; and everything else, listed.
// Code always sits beside something its own height: it scrolls inside its window, never pushes.
// It's the home page's picture palace with the house lights down: only what's projected is lit,
// the headings are a silent film's intertitles with the cartoon's cast standing in them, and the
// way in is a ticket.

/** What `virtual:corte-docs/features` holds: each film's shown lines, by its file's name, and their tokens. */
const FeaturesData = Schema.Struct({ sources: Schema.Record(Schema.String, Schema.String), highlights: Highlights })

const FeaturesMessage = UiSchema.TaggedEnum({ Selected: { tab: Schema.Int } })
type FeaturesMessage = typeof FeaturesMessage.Type

/** Plays the hero's film, unless the reader asked for less motion: then its first frame stays. */
const Play = Mount.make("FeaturesPlay", {}, (video: HTMLVideoElement) =>
  Effect.sync(() => {
    if (!globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches) void video.play().catch(() => {})
  }).pipe(Effect.as(Component.noop)),
)

const guideHref = (slug: string) => SiteRoute.print(SiteRoute.Guide({ params: { slug } }))
const moduleHref = (name: string) => SiteRoute.print(SiteRoute.Reference({ params: { module: name.toLowerCase() } }))

/** Text whose spans in backticks are code. */
const Inline = <M>(h: Html.H<M>, text: string) =>
  text.split(/`([^`]+)`/).map((part, index) => (index % 2 === 1 ? h.code.children(part) : part))

/** What a command printed, line by line, the command itself set apart. */
const TerminalView = <M>(h: Html.H<M>, { text }: Terminal) =>
  h.pre
    .class(styles.terminal)
    .children(
      ...text
        .split("\n")
        .map((line) =>
          line.startsWith("$ ") ? h.span.class(styles.prompt).children(`${line}\n`) : h.span.children(`${line}\n`),
        ),
    )

const PictureView = <M>(h: Html.H<M>, { still, alt }: Picture, width: number, height: number) =>
  h.img.attrs({ src: still, alt, width: String(width), height: String(height), loading: "lazy", decoding: "async" })

/**
 * A section's heading: a small line over a large one on an intertitle, banner-wide, one of the cast
 * standing in it if it has one; then a sentence or two under it.
 */
const SectionHead = <M>(h: Html.H<M>, eyebrow: string, title: string, lede?: string, cameo?: Cameo) =>
  h.header
    .class(styles.head)
    .children(
      h.div
        .class(styles.titleCard)
        .children(
          h.p.class(styles.eyebrow).children(eyebrow),
          h.h2.children(title),
          cameo === undefined
            ? null
            : h.img
                .class(`${styles.cameo} ${cameo.side === "left" ? styles.cameoLeft : styles.cameoRight}`)
                .attrs({ src: `/features/cast/${cameo.pose}.png`, alt: "", loading: "lazy", decoding: "async" }),
        ),
      lede === undefined ? null : h.p.class(styles.headLede).children(...Inline(h, lede)),
    )

/** One of the cartoon's cast at the side of a heading, breaking its frame: a pose, and which side. */
interface Cameo {
  readonly pose: "clac-show" | "clac-sign" | "mega-wind" | "clac-scheme"
  readonly side: "left" | "right"
}

/**
 * The Features page, from its module's data: the App loads it, with this module, when the page is
 * first shown.
 */
export const featuresPage = (data: unknown) => {
  const { sources, highlights } = Schema.decodeUnknownSync(FeaturesData)(data)
  const path = SiteRoute.print(SiteRoute.Features())
  const started = guideHref("getting-started")

  /** The way in, as the home page sells it: a ticket, admit one. */
  const GetStarted = <M>(h: Html.H<M>) =>
    h.a
      .class(styles.ticket)
      .attr("href", started)
      .children(h.small.children("Admit one"), h.span.children("Get started"))

  /** A film's code in a window whose bar names its file: it scrolls inside, so its neighbour sets the height. */
  const CodeWindow = <M>(h: Html.H<M>, file: string) =>
    h.div
      .class(styles.window)
      .children(
        h.div.class(styles.bar).children(h.span.children(file)),
        h.div.class(styles.scroll).children(Code(h, highlights, sources[file] ?? "", "ts")),
      )

  const Hero = <M>(h: Html.H<M>) =>
    h.section.class(styles.hero).children(
      h.div.class(styles.heroCopy).children(
        h.p.class(styles.eyebrow).children(page.title),
        h.h1.children(page.headline),
        h.p.class(styles.lede).children(page.summary),
        h.div.class(styles.actions).children(
          GetStarted(h),
          h.a
            .class(styles.button)
            .attr("href", SiteRoute.print(SiteRoute.Reference({ params: { module: "film" } })))
            .children("API reference"),
          h.code.class(styles.install).children(...CodeSpans(h, highlights, install, "sh")),
        ),
      ),
      h.div.class(`${styles.pair} ${styles.heroPair}`).children(
        CodeWindow(h, hero.file),
        h.figure.class(styles.film).children(
          h.video
            .attrs({
              src: hero.video,
              poster: hero.poster,
              width: "1080",
              height: "1080",
              loop: "",
              muted: "",
              playsinline: "",
              preload: "auto",
              "aria-label":
                "Hello.ts playing: Clac springs into a spotlight, ta-da, and “Hello, film.” rises under him",
            })
            // As a property too: the browser plays a video without a click only when it is muted.
            .prop("muted", true)
            .onMount(Play()),
          h.figcaption.children(h.code.children(`$ ${hero.made}`)),
        ),
      ),
    )

  const CardView = <M>(h: Html.H<M>, card: Card) =>
    h.li
      .class(card.wide === true ? `${styles.card} ${styles.wide}` : styles.card)
      .children(
        h.a
          .attr("href", guideHref(card.guide))
          .children(
            h.div
              .class(styles.cardShow)
              .children(
                card.show._tag === "Picture" ? PictureView(h, card.show, 800, 450) : TerminalView(h, card.show),
              ),
            h.h3.children(card.title),
            h.p.children(...Inline(h, card.text)),
          ),
      )

  const Box = <M>(h: Html.H<M>) =>
    h.section
      .class(styles.section)
      .children(
        SectionHead(
          h,
          "What's in the box",
          "Picture, 3D, voices and sound, in one import",
          "Every picture here is a frame of a film made with corte: Cuadro, a history of the moving picture, and Turbina, a nature documentary about a cow.",
          { pose: "clac-show", side: "left" },
        ),
        h.ul.class(styles.cards).children(...cards.map((card) => CardView(h, card))),
      )

  const TabPanel = <M>(h: Html.H<M>, tab: Tab) =>
    h.div
      .class(styles.panel)
      .attr("role", "tabpanel")
      .children(
        h.div
          .class(styles.pair)
          .children(
            CodeWindow(h, tab.file),
            h.figure
              .class(styles.output)
              .children(
                tab.output._tag === "Picture" ? PictureView(h, tab.output, 1280, 720) : TerminalView(h, tab.output),
                h.figcaption.children(h.code.children(`$ ${tab.made}`)),
              ),
          ),
        h.div
          .class(styles.panelText)
          .children(
            h.p.children(...Inline(h, tab.lede)),
            h.a.class(styles.more).attr("href", guideHref(tab.guide)).children(`The ${tab.name} guide →`),
          ),
      )

  const Write = (h: Html.H<FeaturesMessage>, selected: number) => {
    const current = tabs[selected] ?? tabs[0]
    return h.section.class(styles.section).children(
      SectionHead(
        h,
        "Write it",
        "A film is a TypeScript file",
        "Each example below is a whole film that compiles with this site; beside it, what it makes, drawn by corte.",
        { pose: "clac-sign", side: "right" },
      ),
      h.div
        .class(styles.tabs)
        .attr("role", "tablist")
        .children(
          ...tabs.map((tab, index) =>
            h.button
              .class(index === selected ? `${styles.tab} ${styles.selected}` : styles.tab)
              .attrs({ type: "button", role: "tab", "aria-selected": index === selected ? "true" : "false" })
              .on("click", FeaturesMessage.Selected({ tab: index }))
              .children(tab.name),
          ),
        ),
      current === undefined ? null : TabPanel(h, current),
    )
  }

  const Check = <M>(h: Html.H<M>) =>
    h.section
      .class(styles.section)
      .children(
        SectionHead(
          h,
          "Check it",
          "Commands that see and hear for you",
          "An agent can't watch a render or hear a mix, so every command prints something it can read. Each takes `--json`, and answers an error with the command that fixes it.",
          { pose: "mega-wind", side: "left" },
        ),
        h.ul
          .class(styles.checks)
          .children(
            ...checks.map((check) =>
              h.li.children(
                h.div.class(styles.bar).children(h.span.children(`$ ${check.command}`)),
                h.div
                  .class(styles.checkShow)
                  .children(
                    check.output._tag === "Picture"
                      ? PictureView(h, check.output, 1600, 900)
                      : TerminalView(h, check.output),
                  ),
                h.p.children(check.text),
              ),
            ),
          ),
      )

  const Everything = <M>(h: Html.H<M>) =>
    h.section
      .class(styles.section)
      .children(
        SectionHead(h, "And the rest", "Everything, by department", undefined, { pose: "clac-scheme", side: "right" }),
        h.div
          .class(styles.everything)
          .children(
            ...departments.map((department) =>
              h.div.children(
                h.h3.children(h.a.attr("href", guideHref(department.guide)).children(department.name)),
                h.ul.children(...department.features.map((feature) => h.li.children(feature.title))),
                department.modules.length === 0
                  ? null
                  : h.p
                      .class(styles.modules)
                      .children(
                        ...department.modules.map((name) =>
                          h.a.attr("href", moduleHref(name)).children(h.code.children(name)),
                        ),
                      ),
              ),
            ),
          ),
      )

  return Html.component({
    name: "FeaturesPage",
    model: Schema.Struct({ tab: Schema.Int }),
    message: FeaturesMessage,
  }).make({
    init: () => ({ tab: 0 }),
    update: ($, message) => FeaturesMessage.match(message, { Selected: ({ tab }) => ({ ...$.model, tab }) }),
    head: () => [
      Head.title(page.title),
      Seo.description(page.summary),
      ...Seo.card(featuresCard, `Clac, corte's clapperboard, on a stage beside “${page.headline}”`),
      Seo.article({ title: page.title, description: page.summary, path }),
    ],
    view: (h, model) =>
      h.div.class(styles.page).children(
        Hero(h),
        Box(h),
        Write(h, model.tab),
        Check(h),
        Everything(h),
        h.nav.class(styles.next).children(
          // The way out is a lobby card: Clac, waving the reader in.
          h.img
            .class(styles.clac)
            .attrs({ src: "/features/clac-wave.png", alt: "", width: "560", height: "560", loading: "lazy" }),
          h.p.children("Ready to cut your first film?"),
          GetStarted(h),
        ),
      ),
  })
}
