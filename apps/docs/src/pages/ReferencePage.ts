import { UiSchema } from "effect/ui"
import { Html, Markdown } from "effect/ui/html"
import { Option, Schema } from "effect"
import { homeCard, moduleCard } from "../cards.ts"
import { Code, codeBlock, CodeSpans } from "../code.ts"
import { Highlights } from "../highlights.ts"
import { modulesOf } from "../modules.ts"
import {
  type Entry,
  FontCatalog,
  type FontFamily,
  Group,
  importsOf,
  type Kind,
  Module,
  plainText,
} from "../reference.ts"
import { moduleHref, versionedLink } from "../routes.ts"
import type { Version } from "../versions.ts"
import { CutTitle } from "../secreto/CutTitle.ts"
import * as Seo from "../seo.ts"
import docs from "./docs.module.css"
import styles from "./ReferencePage.module.css"
import { NextNotice, VersionSwitch } from "./VersionSwitch.ts"

// Categories are written as Effect writes them, `motion blur`; a heading starts with a capital.
const heading = (category: string) => `${category.charAt(0).toUpperCase()}${category.slice(1)}`

// How each kind of export's label is drawn: functions filled, types dashed, values bare.
const kindStyles = {
  function: styles.filled,
  class: "",
  interface: styles.dashed,
  type: styles.dashed,
  const: styles.bare,
  namespace: styles.bare,
} satisfies Record<Kind, string>

// The right rail's one-letter key for each kind of export.
const glyphs = { function: "ƒ", class: "C", interface: "I", type: "T", const: "K", namespace: "N" } satisfies Record<
  Kind,
  string
>

/**
 * What `virtual:corte-docs/reference/<slug>` holds: the module and its code's tokens, and for
 * GoogleFonts its families, out of the module's categories.
 */
const ModuleData = Schema.Struct({ module: Module, highlights: Highlights, catalog: Schema.optionalKey(FontCatalog) })

/** A family's weights, short: a run of hundreds as its ends, `100–900`; none as a dash. */
const weightsText = (weights: ReadonlyArray<number>) => {
  const first = weights[0]
  const last = weights.at(-1)
  if (first === undefined || last === undefined) return "—"
  const run = weights.length > 2 && weights.every((weight, index) => weight === first + index * 100)
  return run ? `${first}–${last}` : weights.join(" ")
}

/**
 * A function's name that may break after each underscore, on a narrow screen, and nowhere else:
 * `Abhaya_` over `Libre`. Copied, it is the name.
 */
const breakable = <M>(h: Html.H<M>, name: string) =>
  name.split(/(?<=_)/).flatMap((part, index) => (index === 0 ? [part] : [h.wbr, part]))

/** A family's row: drawn again only when the filter brings it back. */
const familyRow = <M>(h: Html.H<M>, family: FontFamily) =>
  h.tr
    .attr("id", family.name)
    .children(
      h.th
        .attr("scope", "row")
        .children(h.a.attr("href", `#${family.name}`).children(h.code.children(...breakable(h, family.name)))),
      h.td.class(styles.style).children(family.style),
      h.td.class(styles.designers).children(family.designers.join(", ")),
      h.td.class(styles.weights).children(weightsText(family.weights)),
      h.td.class(styles.weights).children(weightsText(family.italic)),
    )

/** A family stays under the filter by its name, its style or a designer's name, or as a function. */
const familyMatches = (family: FontFamily, query: string) =>
  query === "" ||
  query === "function" ||
  family.name.toLowerCase().includes(query) ||
  family.style.includes(query) ||
  family.designers.some((designer) => designer.toLowerCase().includes(query))

/** The first family under each letter, for the rail. */
const lettersOf = (families: ReadonlyArray<FontFamily>) =>
  families.reduce<Array<{ readonly letter: string; readonly name: string; count: number }>>((letters, family) => {
    const letter = family.name.charAt(0).toUpperCase()
    const last = letters.at(-1)
    if (last?.letter === letter) last.count++
    else letters.push({ letter, name: family.name, count: 1 })
    return letters
  }, [])

const ReferenceMessage = UiSchema.TaggedEnum({ TypedFilter: { value: Schema.String } })

/** The same module in `version`'s reference, or its first module when it has no such module. */
const hrefIn = (version: Version, slug: string) =>
  moduleHref(modulesOf(version).some((entry) => entry.slug === slug) ? slug : "film", version)

/**
 * The page of a module in `version`'s reference, from its module's data: the App loads it, with
 * this module, when the page is first shown.
 */
export const referencePage = (version: Version, data: unknown) => {
  const { module: current, highlights, catalog } = Schema.decodeUnknownSync(ModuleData)(data)
  const modules = modulesOf(version)
  const imports = importsOf(current)
  const description = `${imports.label}: ${plainText(current.summary)}`
  const total =
    current.categories.reduce((sum, { entries }) => sum + entries.length, 0) + (catalog?.families.length ?? 0)
  // One category needs no heading: Skia's `layer` is all there is.
  const headed = current.categories.length + (catalog === undefined ? 0 : 1) > 1
  /** TSDoc, which is Markdown, with its examples highlighted. */
  const prose = <M>(h: Html.H<M>, document: Markdown.Document) =>
    Markdown.view(h, document, {
      views: {
        CodeBlock: codeBlock(highlights),
        // TSDoc links to `/docs/…` and `/api/…`: on a next page, to the next ones.
        Link: (h, { title, url }, content) =>
          h.a.attr("href", versionedLink(url, version)).attr("title", Option.getOrUndefined(title)).children(content),
      },
    })
  const signature = <M>(h: Html.H<M>, code: string) => Code(h, highlights, code, "ts", styles.signature)
  // An entry is drawn again only when the filter brings it back: the same entry, the same nodes.
  const entryView = <M>(h: Html.H<M>, entry: Entry) =>
    h.section
      .class(styles.entry)
      .attr("id", entry.name)
      .children(
        h.h3.children(
          h.a.attr("href", `#${entry.name}`).children(entry.name),
          h.span.class(`${styles.kind} ${kindStyles[entry.kind]}`).children(entry.kind),
        ),
        prose(h, entry.doc),
        signature(h, entry.signature),
      )

  return Html.component({
    name: "ReferencePage",
    model: Schema.Struct({ filter: Schema.String }),
    message: ReferenceMessage,
  }).make({
    init: () => ({ filter: "" }),
    update: ($, message) =>
      ReferenceMessage.match(message, { TypedFilter: ({ value }) => ({ ...$.model, filter: value }) }),
    head: () => [
      Seo.description(description),
      // og/cards.ts renders the released modules' cards: a next page is kept out of search.
      ...(version === "released"
        ? Seo.card(
            moduleCard(current.slug),
            `Clac, corte's clapperboard, on a stage beside “${current.name}”, a module of corte's API`,
          )
        : Seo.card(
            homeCard,
            "Clac, corte's clapperboard, on a stage beside the words “Give your agent a film studio.”",
          )),
      Seo.reference({ name: current.name, description, path: moduleHref(current.slug, version) }),
    ],
    view: (h, model) => {
      const query = model.filter.trim().toLowerCase()
      // The categories with what the filter leaves of them: an export stays by its name or its kind.
      const shown = current.categories
        .map(({ name, entries }) => ({
          name,
          entries: entries.filter(
            (entry) => query === "" || entry.name.toLowerCase().includes(query) || entry.kind === query,
          ),
        }))
        .filter(({ entries }) => entries.length > 0)
      const families = catalog?.families.filter((family) => familyMatches(family, query)) ?? []
      return h.div.class(`${docs.docs} ${docs.withRail}`).children(
        h.nav
          .class(docs.sidebar)
          .attr("aria-label", "API reference")
          .children(
            VersionSwitch(h, version, {
              released: hrefIn("released", current.slug),
              next: hrefIn("next", current.slug),
            }),
            ...Group.literals.map((group) =>
              h.div.children(
                h.p.class(docs.sidebarTitle).children(heading(group)),
                h.ol.children(
                  ...modules
                    .filter((entry) => entry.group === group)
                    .map((entry) =>
                      h.li.children(
                        h.a
                          .class(entry.slug === current.slug ? docs.active : "")
                          .attr("href", moduleHref(entry.slug, version))
                          .children(entry.name, h.small.children(String(entry.count))),
                      ),
                    ),
                ),
              ),
            ),
          ),
        h.article.class(`${docs.prose} ${styles.reference}`).children(
          version === "next" ? NextNotice(h, hrefIn("released", current.slug)) : null,
          h.p.class(docs.eyebrow).children("API reference"),
          CutTitle(h, { key: "title", props: { text: current.name, code: true } }),
          h.div.class(docs.summary).children(prose(h, current.summary)),
          h.dl
            .class(styles.moduleSlate)
            .children(
              h.div.children(h.dt.children("Import"), h.dd.children(...CodeSpans(h, highlights, imports.named, "ts"))),
              imports.path === undefined
                ? undefined
                : h.div.children(h.dt.children("Or"), h.dd.children(...CodeSpans(h, highlights, imports.path, "ts"))),
              h.div.children(h.dt.children("Exports"), h.dd.class(styles.number).children(String(total))),
            ),
          h.input
            .class(styles.filter)
            .attrs({
              type: "search",
              placeholder: `Filter ${current.name}'s exports by name or kind`,
              "aria-label": "Filter exports",
            })
            .value(model.filter)
            .on("input", ({ value }) => ReferenceMessage.TypedFilter({ value })),
          h.div.class(styles.entries).children(
            shown.length === 0 && families.length === 0
              ? h.p.class(styles.empty).children(`Nothing in ${current.name} matches “${model.filter}”.`)
              : null,
            // GoogleFonts' families: one table, one family's signature for them all.
            ...(catalog === undefined || families.length === 0
              ? []
              : [
                  headed ? h.h2.attr("id", catalog.category).children(heading(catalog.category)) : null,
                  h.p
                    .class(styles.catalogLead)
                    .children(
                      `A function for each of its ${catalog.families.length.toLocaleString("en")} families, typed with the weights the family has. ${catalog.example.name}'s:`,
                    ),
                  signature(h, catalog.example.signature),
                  h.div
                    .class(styles.catalog)
                    .children(
                      h.table.children(
                        h.thead.children(
                          h.tr.children(
                            h.th.attr("scope", "col").children("Family"),
                            h.th.attr("scope", "col").children("Style"),
                            h.th.attr("scope", "col").class(styles.designers).children("Designers"),
                            h.th.attr("scope", "col").class(styles.weights).children("Weights"),
                            h.th.attr("scope", "col").class(styles.weights).children("Italic"),
                          ),
                        ),
                        h.tbody.children(...families.map((family) => h.lazy(familyRow, family))),
                      ),
                    ),
                ]),
            ...shown.flatMap(({ name, entries }) => [
              headed ? h.h2.attr("id", name).children(heading(name)) : null,
              ...entries.map((entry) => h.lazy(entryView, entry)),
            ]),
          ),
        ),
        h.nav
          .class(docs.rail)
          .attr("aria-label", "On this page")
          .children(
            catalog === undefined || families.length === 0
              ? null
              : h.div.children(
                  h.p.class(docs.sidebarTitle).children(heading(catalog.category)),
                  h.ol.class(styles.letters).children(
                    ...lettersOf(families).map(({ letter, name, count }) =>
                      h.li.children(
                        h.a
                          .attr("href", `#${name}`)
                          .attr("title", `${count} ${count === 1 ? "family" : "families"}, from ${name}`)
                          .children(letter),
                      ),
                    ),
                  ),
                ),
            ...shown.map(({ name, entries }) =>
              h.div.children(
                h.p.class(docs.sidebarTitle).children(headed ? heading(name) : "On this page"),
                h.ol.children(
                  ...entries.map((entry) =>
                    h.li.children(
                      h.a.attr("href", `#${entry.name}`).children(h.i.children(glyphs[entry.kind]), entry.name),
                    ),
                  ),
                ),
              ),
            ),
          ),
      )
    },
  })
}
