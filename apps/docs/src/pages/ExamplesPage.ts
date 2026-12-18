import { Html } from "effect/ui/html"
import { Schema } from "effect"
import { examplesCard } from "../cards.ts"
import { type ExampleFilm, ExamplesData, type ExampleState, groupTitle, page, setup, sourceBase } from "../examples.ts"
import { SiteRoute } from "../routes.ts"
import { CutTitle } from "../secreto/CutTitle.ts"
import * as Seo from "../seo.ts"
import styles from "./ExamplesPage.module.css"
import { Inline } from "./featureParts.ts"
import house from "./FeaturesPage.module.css"

// The Examples page, from `examples.ts`: every film in the repository's examples/, a section per
// folder, each film a card with what it shows and the file it's written in. A film `bun run
// examples` rendered on this machine plays in its card while `bun run docs` serves the site; one
// that isn't rendered shows the command that renders it, and one whose render failed shows why.
// The site anyone else reads holds no movies, so it opens with how to render them.

/** The films by their folder, in the order they're found. */
const groupsOf = (films: ReadonlyArray<ExampleFilm>) => {
  const groups = new Map<string, Array<ExampleFilm>>()
  for (const film of films) groups.set(film.group, [...(groups.get(film.group) ?? []), film])
  return [...groups]
}

/** An anchor for a folder, such as `rollo-reel`. */
const anchorOf = (group: string) => `examples-${group.replaceAll(/[^a-z0-9]+/gi, "-")}`

/** A movie's length, as a reader says it: `7 s`, `1 min 16 s`. */
const lengthOf = (seconds: number) => {
  const whole = Math.round(seconds)
  return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)} min ${whole % 60} s`
}

/** A command that wraps only between its parts: `bun run examples`, then each flag with its value. */
const Command = <M>(h: Html.H<M>, command: string) =>
  h.code
    .class(styles.command)
    .children(
      ...command
        .split(/ (?=--)/)
        .flatMap((part, index) => [index === 0 ? null : " ", h.span.class(styles.part).children(part)]),
    )

/** The Examples page, from the films' module: the App loads it, with this module, when it's first shown. */
export const examplesPage = (data: unknown) => {
  const { films, local } = Schema.decodeUnknownSync(ExamplesData)(data)
  const path = SiteRoute.print(SiteRoute.Examples())
  const groups = groupsOf(films)
  const playable = films.filter((film) => film.state._tag === "Playable").length

  /** What's in a card's frame: the movie, why it didn't render, or the command that renders it. */
  const Screen = <M>(h: Html.H<M>, film: ExampleFilm, state: ExampleState) => {
    switch (state._tag) {
      case "Playable":
        return h.video
          .class(styles.movie)
          .attrs({
            src: state.video,
            poster: state.poster,
            width: String(state.width),
            height: String(state.height),
            controls: "",
            playsinline: "",
            preload: "none",
            "aria-label": `${film.name}, ${lengthOf(state.seconds)}`,
          })
      case "Failed":
        return h.div
          .class(`${styles.screen} ${styles.failed}`)
          .children(
            h.p.class(styles.screenLabel).children("Its last render failed"),
            h.pre.children(state.message),
            Command(h, film.command),
          )
      case "Unrendered":
        return h.div
          .class(styles.screen)
          .children(h.p.class(styles.screenLabel).children("Not rendered here yet"), Command(h, film.command))
    }
  }

  /** What a rendered movie is: its size, length and whether it has sound. */
  const Facts = <M>(h: Html.H<M>, state: ExampleState) =>
    state._tag === "Playable"
      ? h.span.children(
          `${state.width}×${state.height} · ${lengthOf(state.seconds)}${state.sound ? " · sound" : " · silent"}`,
        )
      : null

  const Card = <M>(h: Html.H<M>, film: ExampleFilm) =>
    h.article
      .class(styles.card)
      .attr("id", `example-${film.path}`)
      .children(
        Screen(h, film, film.state),
        h.div
          .class(styles.text)
          .children(
            h.h3.children(film.name),
            h.p.children(...Inline(h, film.summary)),
            h.p
              .class(styles.facts)
              .children(
                h.a
                  .attrs({ href: `${sourceBase}${film.path}`, rel: "noreferrer" })
                  .children(h.code.children(film.path)),
                Facts(h, film.state),
              ),
          ),
      )

  const Group = <M>(h: Html.H<M>, group: string, members: ReadonlyArray<ExampleFilm>) =>
    h.section
      .class(styles.group)
      .attr("id", anchorOf(group))
      .children(
        h.header
          .class(styles.groupHead)
          .children(h.p.class(house.eyebrow).children(`examples/${group}/`), h.h2.children(groupTitle(group))),
        h.div.class(styles.grid).children(...members.map((film) => Card(h, film))),
      )

  /** How a clone renders them: the commands, each with what it's for. */
  const Setup = <M>(h: Html.H<M>) =>
    h.figure
      .class(styles.setup)
      .children(
        h.figcaption.children(
          local
            ? playable === films.length
              ? `All ${films.length} films are rendered on this machine. To render them again after an edit:`
              : `${playable} of ${films.length} films are rendered on this machine. To render the rest, or one again after an edit:`
            : "The movies aren't part of this site: render them on your machine, from a clone of the repository, and this page plays them under bun run docs.",
        ),
        h.pre.children(
          ...(local ? setup.slice(-2) : setup).map((step) =>
            h.span
              .class(styles.step)
              .children(
                h.span.class(styles.prompt).children(step.command),
                h.span.class(styles.note).children(step.note),
              ),
          ),
        ),
      )

  /** Each folder, to jump to, with how many films it holds. */
  const Contents = <M>(h: Html.H<M>) =>
    h.nav
      .class(styles.contents)
      .attr("aria-label", "Folders of examples")
      .children(
        h.ol.children(
          ...groups.map(([group, members]) =>
            h.li.children(
              h.a
                .attr("href", `#${anchorOf(group)}`)
                .children(h.span.children(groupTitle(group)), h.small.children(String(members.length))),
            ),
          ),
        ),
      )

  return Html.component({ name: "ExamplesPage", model: Schema.Struct({}), message: Schema.Never }).make({
    init: () => ({}),
    update: ($) => $.model,
    head: () => [
      Seo.description(page.summary.replaceAll("`", "")),
      ...Seo.card(examplesCard, `Clac, corte's clapperboard, on a stage beside “${page.headline}”`),
      Seo.article({ title: page.title, description: page.summary.replaceAll("`", ""), path }),
    ],
    view: (h) =>
      h.div
        .class(house.page)
        .children(
          h.section
            .class(`${house.hero} ${styles.hero}`)
            .children(
              h.div
                .class(house.heroCopy)
                .children(
                  h.p.class(house.eyebrow).children(page.title),
                  CutTitle(h, { key: "title", props: { text: page.headline, code: false } }),
                  h.p.class(house.lede).children(...Inline(h, page.summary)),
                  Setup(h),
                ),
            ),
          Contents(h),
          ...groups.map(([group, members]) => Group(h, group, members)),
        ),
  })
}
