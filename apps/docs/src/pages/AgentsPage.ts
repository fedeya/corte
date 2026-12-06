import { Head } from "effect/ui"
import { Html } from "effect/ui/html"
import { Schema } from "effect"
import { type Beat, type Change, loop, page, type Section, sections, skills, type Still } from "../agents.ts"
import { agentsCard } from "../cards.ts"
import { CodeSpans } from "../code.ts"
import type { Terminal } from "../features.ts"
import { SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"
import styles from "./AgentsPage.module.css"
import { CodeWindow, FeaturesData, GetStarted, PictureView, SectionHead, TerminalView } from "./featureParts.ts"
import house from "./FeaturesPage.module.css"

// The For agents page, from `agents.ts`: how an agent makes a film right without watching it. It
// opens on a loop, Mega's name too long for his marquee, the check that says so and the line that
// fixes it; then, a section each, what the type checker says, what `corte check` finds, what a frame
// shows, how it moves, how the mix sounds, what changed since frames were approved, what a render
// did, and how an agent learns corte. It wears the Features page's look (featureParts.ts).

const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1)

/** The For agents page, from the films' module: the App loads it, with this module, when it's first shown. */
export const agentsPage = (data: unknown) => {
  const films = Schema.decodeUnknownSync(FeaturesData)(data)
  const path = SiteRoute.print(SiteRoute.Agents())

  /** What a command printed, in a screen of its own height: its lines wrap, as an agent reads them. */
  const Printout = <M>(h: Html.H<M>, terminal: Terminal) =>
    h.figure.class(`${house.output} ${styles.printout}`).children(TerminalView(h, terminal))

  /** A picture corte made, on a screen, the command that made it under it if it says one. */
  const Frame = <M>(h: Html.H<M>, still: Still, made?: string) =>
    h.figure
      .class(house.output)
      .children(
        PictureView(h, still, still.width, still.height),
        made === undefined ? null : h.figcaption.children(h.code.children(`$ ${made}`)),
      )

  /** A line of a film changed: what it was, struck, and what it is. */
  const Diff = <M>(h: Html.H<M>, change: Change) =>
    h.figure
      .class(styles.fix)
      .children(
        h.figcaption.children(h.code.children(change.file), ` · ${change.note}`),
        h.pre.children(
          h.span.class(styles.was).children("- ", ...CodeSpans(h, films.highlights, change.was, "ts"), "\n"),
          h.span.class(styles.is).children("+ ", ...CodeSpans(h, films.highlights, change.is, "ts")),
        ),
      )

  const Left = <M>(h: Html.H<M>, left: NonNullable<Beat["left"]>, made?: string) => {
    switch (left._tag) {
      case "Film":
        return CodeWindow(h, films, left.path, basename(left.path))
      case "Change":
        return h.div.class(styles.changed).children(Diff(h, left))
      case "Picture":
        return Frame(h, left, made)
    }
  }

  const BeatView = <M>(h: Html.H<M>, beat: Beat) => {
    const right = beat.right._tag === "Terminal" ? Printout(h, beat.right) : Frame(h, beat.right, beat.made)
    return beat.left === undefined
      ? h.div.class(styles.solo).children(right)
      : h.div.class(`${house.pair} ${styles.beat}`).children(Left(h, beat.left, beat.made), right)
  }

  const Hero = <M>(h: Html.H<M>) =>
    h.section.class(house.hero).children(
      h.div
        .class(house.heroCopy)
        .children(
          h.p.class(house.eyebrow).children(page.title),
          h.h1.children(page.headline),
          h.p.class(house.lede).children(page.summary),
          h.div
            .class(house.actions)
            .children(GetStarted(h), h.code.class(house.install).children("corte install skill")),
        ),
      h.ol
        .class(styles.loop)
        .attr("aria-label", "A loop an agent runs: the check finds Mega's name past its marquee, one line fixes it")
        .children(
          h.li.children(
            h.p.class(styles.step).children("Write it, check it"),
            h.div.class(`${house.pair} ${styles.beat}`).children(Frame(h, loop.before), Printout(h, loop.found)),
          ),
          h.li.children(h.p.class(styles.step).children("Do what the check says"), Diff(h, loop.fix)),
          h.li.children(
            h.p.class(styles.step).children("Check again"),
            h.div.class(`${house.pair} ${styles.beat}`).children(Frame(h, loop.after), Printout(h, loop.passed)),
          ),
        ),
    )

  const SectionView = <M>(h: Html.H<M>, section: Section) =>
    h.section
      .class(house.section)
      .attr("id", section.id)
      .children(
        SectionHead(h, section.commands, section.title, section.lede, section.cameo),
        h.div.class(styles.beats).children(...section.beats.map((beat) => BeatView(h, beat))),
      )

  const Skills = <M>(h: Html.H<M>) =>
    h.section
      .class(house.section)
      .attr("id", skills.id)
      .children(
        SectionHead(h, skills.commands, skills.title, skills.lede, skills.cameo),
        h.div
          .class(styles.beats)
          .children(
            h.div
              .class(`${house.pair} ${styles.beat}`)
              .children(Printout(h, skills.install), Printout(h, skills.doctor)),
            h.div.class(styles.solo).children(Printout(h, skills.generate)),
          ),
      )

  /** What the page runs, a section each, to jump to. */
  const Contents = <M>(h: Html.H<M>) =>
    h.nav
      .class(styles.contents)
      .attr("aria-label", "What an agent runs")
      .children(
        h.ol.children(
          ...[...sections, skills].map((section) =>
            h.li.children(
              h.a
                .attr("href", `#${section.id}`)
                .children(h.span.children(section.title), h.code.children(section.commands)),
            ),
          ),
        ),
      )

  return Html.component({ name: "AgentsPage", model: Schema.Struct({}), message: Schema.Never }).make({
    init: () => ({}),
    update: ($) => $.model,
    head: () => [
      Head.title(page.title),
      Seo.description(page.summary),
      ...Seo.card(agentsCard, `Clac, corte's clapperboard, on a stage beside “${page.headline}”`),
      Seo.article({ title: page.title, description: page.summary, path }),
    ],
    view: (h) =>
      h.div.class(house.page).children(
        Hero(h),
        Contents(h),
        ...sections.map((section) => SectionView(h, section)),
        Skills(h),
        h.nav.class(house.next).children(
          // The way out is a lobby card: Clac, waving the reader in.
          h.img
            .class(house.clac)
            .attrs({ src: "/features/clac-wave.png", alt: "", width: "560", height: "560", loading: "lazy" }),
          h.p.children("Hand it to your agent."),
          GetStarted(h),
        ),
      ),
  })
}
