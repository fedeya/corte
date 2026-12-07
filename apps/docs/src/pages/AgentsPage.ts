import { Html } from "effect/ui/html"
import { Schema } from "effect"
import { type Beat, type Change, type Film, loop, page, type Section, sections, type Still } from "../agents.ts"
import { agentsCard } from "../cards.ts"
import { CodeLines, CodeSpans } from "../code.ts"
import codeStyles from "../code.module.css"
import type { Terminal } from "../features.ts"
import { type PrintKind, printout, type PrintToken } from "../printout.ts"
import { SiteRoute } from "../routes.ts"
import { CutTitle } from "../secreto/CutTitle.ts"
import * as Seo from "../seo.ts"
import styles from "./AgentsPage.module.css"
import { FeaturesData, GetStarted, Inline, PictureView, SectionHead } from "./featureParts.ts"
import house from "./FeaturesPage.module.css"

// The For agents page, from `agents.ts`: how an agent makes a film right without watching it. It
// opens on a loop, Mega's name too long for his marquee, the check that says so and the line that
// fixes it; then, a section each, what the type checker says, what `corte check` finds, what a frame
// shows, how it moves, how the mix sounds, what changed since frames were approved, what a render
// did, and how an agent learns corte. Each step is a title and a sentence on what to look at, over
// the code or picture and what a command printed of it: the code and the output coloured as a
// terminal and an editor would, and the lines to look at marked in both, as Code Hike marks them.

const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1)

/** The class each kind of piece of an output is drawn with: plain text has none. */
const printClass: Record<PrintKind, string> = {
  text: "",
  muted: styles.muted,
  program: styles.program,
  command: styles.command,
  flag: styles.flag,
  string: styles.string,
  number: styles.number,
  path: styles.path,
  key: styles.key,
  literal: styles.literal,
  ok: styles.ok,
  error: styles.error,
  warn: styles.warn,
  hint: styles.hint,
  heading: styles.heading,
}

/** The For agents page, from the films' module: the App loads it, with this module, when it's first shown. */
export const agentsPage = (data: unknown) => {
  const films = Schema.decodeUnknownSync(FeaturesData)(data)
  const path = SiteRoute.print(SiteRoute.Agents())

  const Tokens = <M>(h: Html.H<M>, tokens: ReadonlyArray<PrintToken>) => {
    // Marked pieces next to each other are one mark, so it reads as one highlighted run.
    const runs: Array<{ marked: boolean; tokens: Array<PrintToken> }> = []
    for (const token of tokens) {
      const last = runs.at(-1)
      if (last !== undefined && last.marked === token.marked) last.tokens.push(token)
      else runs.push({ marked: token.marked, tokens: [token] })
    }
    return runs.map((run) => {
      const spans = run.tokens.map((token) => h.span.class(printClass[token.kind]).children(token.text))
      return run.marked ? h.mark.class(styles.mark).children(...spans) : h.span.children(...spans)
    })
  }

  /**
   * What a command printed, a line to a row: the command on a band of its own, a line too long for
   * the screen wrapped under itself, so it still reads as one.
   */
  const Printout = <M>(h: Html.H<M>, terminal: Terminal, marks: ReadonlyArray<string> = []) =>
    h.figure
      .class(`${house.output} ${styles.printout}`)
      .children(
        h.pre.children(
          ...printout(terminal.text, marks).map((line) =>
            h.span
              .class(line.prompt ? `${styles.line} ${styles.typed}` : styles.line)
              .children(...(line.tokens.length === 0 ? [" "] : Tokens(h, line.tokens))),
          ),
        ),
      )

  /** A film's code in a window that names its file, as tall as its lines, the ones to look at marked. */
  const Source = <M>(h: Html.H<M>, film: Film) => {
    const code = films.sources[film.path] ?? ""
    const lines = code.split("\n")
    return h.div.class(`${house.window} ${styles.source}`).children(
      h.div.class(house.bar).children(h.span.children(basename(film.path))),
      h.pre
        .class(`${codeStyles.code} ${styles.code}`)
        .attr("data-language", "ts")
        .children(
          h.code.children(
            ...CodeLines(h, films.highlights, code, "ts").map((spans, index) =>
              h.span
                .class(
                  film.marks.some((mark) => lines[index]?.includes(mark))
                    ? `${styles.codeLine} ${styles.markedLine}`
                    : styles.codeLine,
                )
                .children(...spans),
            ),
          ),
        ),
    )
  }

  /** A picture corte made, on a screen, the command that made it under it if it says one. */
  const Frame = <M>(h: Html.H<M>, still: Still, made?: string) =>
    h.figure
      .class(house.output)
      .children(
        PictureView(h, still, still.width, still.height),
        made === undefined ? null : h.figcaption.children(h.code.children(`$ ${made}`)),
      )

  /** A line of a film changed, as a diff: what it was, in red, and what it is, in green. */
  const Diff = <M>(h: Html.H<M>, change: Change) =>
    h.figure
      .class(styles.fix)
      .children(
        h.figcaption.children(h.code.children(change.file), ` · ${change.note}`),
        h.pre
          .class(codeStyles.code)
          .children(
            h.span.class(styles.was).children("- ", ...CodeSpans(h, films.highlights, change.was, "ts")),
            h.span.class(styles.is).children("+ ", ...CodeSpans(h, films.highlights, change.is, "ts")),
          ),
      )

  const Left = <M>(h: Html.H<M>, left: NonNullable<Beat["left"]>, made?: string) => {
    switch (left._tag) {
      case "Film":
        return Source(h, left)
      case "Change":
        return h.div.class(styles.changed).children(Diff(h, left))
      case "Picture":
        return Frame(h, left, made)
    }
  }

  /** A step of a section: its title and what to look at, then the code or picture and what was printed. */
  const BeatView = <M>(h: Html.H<M>, beat: Beat) => {
    const right = beat.right._tag === "Terminal" ? Printout(h, beat.right, beat.marks) : Frame(h, beat.right, beat.made)
    return h.article
      .class(styles.step)
      .children(
        h.header.class(styles.stepHead).children(h.h3.children(beat.title), h.p.children(...Inline(h, beat.note))),
        beat.left === undefined
          ? h.div.class(styles.solo).children(right)
          : h.div.class(`${house.pair} ${styles.beat}`).children(Left(h, beat.left, beat.made), right),
      )
  }

  const Hero = <M>(h: Html.H<M>) =>
    h.section.class(house.hero).children(
      h.div
        .class(house.heroCopy)
        .children(
          h.p.class(house.eyebrow).children(page.title),
          CutTitle(h, { key: "title", props: { text: page.headline, code: false } }),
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
            h.p.class(styles.loopStep).children("Write it, check it"),
            h.div
              .class(`${house.pair} ${styles.beat}`)
              .children(Frame(h, loop.before), Printout(h, loop.found, loop.foundMarks)),
          ),
          h.li.children(h.p.class(styles.loopStep).children("Do what the check says"), Diff(h, loop.fix)),
          h.li.children(
            h.p.class(styles.loopStep).children("Check again"),
            h.div
              .class(`${house.pair} ${styles.beat}`)
              .children(Frame(h, loop.after), Printout(h, loop.passed, loop.passedMarks)),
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

  /** What the page runs, a section each, to jump to. */
  const Contents = <M>(h: Html.H<M>) =>
    h.nav
      .class(styles.contents)
      .attr("aria-label", "What an agent runs")
      .children(
        h.ol.children(
          ...sections.map((section) =>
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
      Seo.description(page.summary),
      ...Seo.card(agentsCard, `Clac, corte's clapperboard, on a stage beside “${page.headline}”`),
      Seo.article({ title: page.title, description: page.summary, path }),
    ],
    view: (h) =>
      h.div.class(house.page).children(
        Hero(h),
        Contents(h),
        ...sections.map((section) => SectionView(h, section)),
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
