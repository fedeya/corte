import { Component, Mount } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Effect, Schema } from "effect"
import { Code } from "../code.ts"
import type { Cameo, Picture, Terminal } from "../features.ts"
import { Highlights } from "../highlights.ts"
import { findGuide } from "../guides.ts"
import { modulesOf } from "../modules.ts"
import { guideHref as versionedHref, moduleHref as versionedModuleHref } from "../routes.ts"
import styles from "./FeaturesPage.module.css"

// What the Features page and the pages under it (the For agents page) are made of, drawn in the
// Features page's styles: the home page's picture palace with the house lights down, its headings
// a silent film's intertitles with the cartoon's cast standing in them, its way in a ticket.

/** What `virtual:corte-docs/features` holds: each film's shown lines, by its name, and their tokens. */
export const FeaturesData = Schema.Struct({
  sources: Schema.Record(Schema.String, Schema.String),
  highlights: Highlights,
})
export type FeaturesData = typeof FeaturesData.Type

/** Plays a film on its own, unless the reader asked for less motion: then its first frame stays. */
export const Play = Mount.make("FeaturesPlay", {}, (video: HTMLVideoElement) =>
  Effect.sync(() => {
    if (!globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches) void video.play().catch(() => {})
  }).pipe(Effect.as(Component.noop)),
)

/** A guide the Features page sends the reader to: in the released docs, or the next ones while it isn't released. */
export const guideHref = (slug: string) =>
  versionedHref(slug, findGuide("released", slug) !== undefined ? "released" : "next")

/** A module the Features page names, by its name: in the released reference, or the next one while it isn't released. */
export const moduleHref = (name: string) => {
  const slug = name.toLowerCase()
  return versionedModuleHref(slug, modulesOf("released").some((module) => module.slug === slug) ? "released" : "next")
}

/** Text whose spans in backticks are code. */
export const Inline = <M>(h: Html.H<M>, text: string) =>
  text.split(/`([^`]+)`/).map((part, index) => (index % 2 === 1 ? h.code.children(part) : part))

/** What a command printed, line by line, the command itself set apart. */
export const TerminalView = <M>(h: Html.H<M>, { text }: Terminal) =>
  h.pre
    .class(styles.terminal)
    .children(
      ...text
        .split("\n")
        .map((line) =>
          line.startsWith("$ ") ? h.span.class(styles.prompt).children(`${line}\n`) : h.span.children(`${line}\n`),
        ),
    )

export const PictureView = <M>(h: Html.H<M>, { still, alt }: Picture, width: number, height: number) =>
  h.img.attrs({ src: still, alt, width: String(width), height: String(height), loading: "lazy", decoding: "async" })

/**
 * A section's heading: a small line over a large one on an intertitle, banner-wide, one of the cast
 * standing in it if it has one, breaking its frame; then a sentence or two under it.
 */
export const SectionHead = <M>(h: Html.H<M>, eyebrow: string, title: string, lede?: string, cameo?: Cameo) =>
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

/** The way in, as the home page sells it: a ticket, admit one, to the getting started guide. */
export const GetStarted = <M>(h: Html.H<M>) =>
  h.a
    .class(styles.ticket)
    .attr("href", guideHref("getting-started"))
    .children(h.small.children("Admit one"), h.span.children("Get started"))

/**
 * A film's code in a window whose bar names its file: it scrolls inside, so its neighbour sets the
 * height. `name` is the film's in the data, `file` what the bar says.
 */
export const CodeWindow = <M>(h: Html.H<M>, { sources, highlights }: FeaturesData, name: string, file = name) =>
  h.div
    .class(styles.window)
    .children(
      h.div.class(styles.bar).children(h.span.children(file)),
      h.div.class(styles.scroll).children(Code(h, highlights, sources[name] ?? "", "ts")),
    )
