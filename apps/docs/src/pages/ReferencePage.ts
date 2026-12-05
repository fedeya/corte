import { Head, UiSchema } from "effect/ui"
import { Html, Markdown } from "effect/ui/html"
import { Schema } from "effect"
import { moduleCard } from "../cards.ts"
import { Code, CodeBlock, CodeSpans } from "../code.ts"
import api from "../generated/api.json" with { type: "json" }
import { type Group, type Kind, plainText, Reference } from "../reference.ts"
import { SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"

/** corte's modules, as `scripts/api.ts` read them from its TSDoc. */
export const referenceModules = Schema.decodeUnknownSync(Reference)(api)

const moduleHref = (slug: string) => SiteRoute.print(SiteRoute.Reference({ params: { module: slug } }))

const groups = [
  { title: "Authoring", group: "authoring" },
  { title: "Rendering", group: "rendering" },
] satisfies ReadonlyArray<{ readonly title: string; readonly group: Group }>

// Categories are written as Effect writes them, `motion blur`; a heading starts with a capital.
const heading = (category: string) => `${category.charAt(0).toUpperCase()}${category.slice(1)}`

/** TSDoc, which is Markdown, with its examples highlighted. */
const prose = <M>(h: Html.H<M>, document: Markdown.Document) => Markdown.view(h, document, { views: { CodeBlock } })

// The right rail's one-letter key for each kind of export.
const glyphs = { function: "ƒ", class: "C", interface: "I", type: "T", const: "K", namespace: "N" } satisfies Record<
  Kind,
  string
>

const ReferenceMessage = UiSchema.TaggedEnum({ TypedFilter: { value: Schema.String } })

export const ReferencePage = Html.component({
  name: "ReferencePage",
  props: Schema.Struct({ module: Schema.String }),
  // Each page mounts fresh per path (the App keys it), so the props seed the model once.
  model: Schema.Struct({ module: Schema.String, filter: Schema.String }),
  message: ReferenceMessage,
}).make({
  init: ({ props }) => ({ module: props.module, filter: "" }),
  update: ($, message) =>
    ReferenceMessage.match(message, { TypedFilter: ({ value }) => ({ ...$.model, filter: value }) }),
  head: ($) => {
    const current = referenceModules.find((entry) => entry.slug === $.props.module)
    if (current === undefined) return [Head.title("API reference")]
    const description = `corte/${current.name}: ${plainText(current.summary)}`
    return [
      Head.title(`${current.name} API`),
      Seo.description(description),
      ...Seo.card(
        moduleCard(current.slug),
        `Clac, corte's clapperboard, on a stage beside “${current.name}”, a module of corte's API`,
      ),
      Seo.reference({ name: current.name, description, path: moduleHref(current.slug) }),
    ]
  },
  view: (h, model) => {
    const current = referenceModules.find((entry) => entry.slug === model.module)
    const query = model.filter.trim().toLowerCase()
    // The categories with what the filter leaves of them: an export stays by its name or its kind.
    const shown = (current?.categories ?? [])
      .map(({ name, entries }) => ({
        name,
        entries: entries.filter(
          (entry) => query === "" || entry.name.toLowerCase().includes(query) || entry.kind === query,
        ),
      }))
      .filter(({ entries }) => entries.length > 0)
    const count = (categories: ReadonlyArray<{ readonly entries: ReadonlyArray<unknown> }>) =>
      categories.reduce((sum, { entries }) => sum + entries.length, 0)
    return h.div.class("docs with-rail").children(
      h.nav
        .class("sidebar")
        .attr("aria-label", "API reference")
        .children(
          ...groups.map(({ title, group }) =>
            h.div.children(
              h.p.class("sidebar-title").children(title),
              h.ol.children(
                ...referenceModules
                  .filter((entry) => entry.group === group)
                  .map((entry) =>
                    h.li.children(
                      h.a
                        .class(entry.slug === model.module ? "active" : "")
                        .attr("href", moduleHref(entry.slug))
                        .children(entry.name, h.small.children(String(count(entry.categories)))),
                    ),
                  ),
              ),
            ),
          ),
        ),
      current === undefined
        ? h.article.class("prose").children(h.h1.children("No such module"))
        : h.article.class("prose reference").children(
            h.p.class("eyebrow").children("API reference"),
            h.h1.children(h.code.children(current.name)),
            h.div.class("summary").children(prose(h, current.summary)),
            h.dl
              .class("module-slate")
              .children(
                h.div.children(
                  h.dt.children("Import"),
                  h.dd.children(...CodeSpans(h, `import { ${current.name} } from "corte"`, "ts")),
                ),
                h.div.children(h.dt.children("Or"), h.dd.children(...CodeSpans(h, `"corte/${current.name}"`, "ts"))),
                h.div.children(
                  h.dt.children("Exports"),
                  h.dd.class("number").children(String(count(current.categories))),
                ),
              ),
            h.input
              .class("filter")
              .attrs({
                type: "search",
                placeholder: `Filter ${current.name}'s exports by name or kind`,
                "aria-label": "Filter exports",
              })
              .value(model.filter)
              .on("input", ({ value }) => ReferenceMessage.TypedFilter({ value })),
            h.div.class("entries").children(
              shown.length === 0
                ? h.p.class("empty").children(`Nothing in ${current.name} matches “${model.filter}”.`)
                : null,
              // One category needs no heading: Skia's `layer` is all there is.
              ...shown.flatMap(({ name, entries }) => [
                current.categories.length === 1 ? null : h.h2.attr("id", name).children(heading(name)),
                ...entries.map((entry) =>
                  h.section
                    .class("entry")
                    .attr("id", entry.name)
                    .children(
                      h.h3.children(
                        h.a.attr("href", `#${entry.name}`).children(entry.name),
                        h.span.class(`kind ${entry.kind}`).children(entry.kind),
                      ),
                      prose(h, entry.doc),
                      Code(h, entry.signature, "ts", "code signature"),
                    ),
                ),
              ]),
            ),
          ),
      current === undefined
        ? null
        : h.nav
            .class("rail")
            .attr("aria-label", "On this page")
            .children(
              ...shown.map(({ name, entries }) =>
                h.div.children(
                  h.p.class("sidebar-title").children(current.categories.length === 1 ? "On this page" : heading(name)),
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
