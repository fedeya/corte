import { Head } from "@effect/ui"
import { Html, Markdown } from "@effect/ui/html"
import { Schema } from "effect"
import { Code, CodeBlock } from "../code.ts"
import api from "../generated/api.json" with { type: "json" }
import { type Group, Reference } from "../reference.ts"
import { SiteRoute } from "../routes.ts"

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

export const ReferencePage = Html.component({
  name: "ReferencePage",
  props: Schema.Struct({ module: Schema.String }),
  // Each page mounts fresh per path (the App keys it), so the props seed the model once.
  model: Schema.Struct({ module: Schema.String }),
  message: Schema.Never,
}).make({
  init: ({ props }) => props,
  update: ($) => $.model,
  head: ($) => [Head.title(referenceModules.find((entry) => entry.slug === $.props.module)?.name ?? "API reference")],
  view: (h, props) => {
    const current = referenceModules.find((entry) => entry.slug === props.module)
    return h.div.class("docs").children(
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
                        .class(entry.slug === props.module ? "active" : "")
                        .attr("href", moduleHref(entry.slug))
                        .children(entry.name),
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
            Code(h, `import { ${current.name} } from "corte"`, "ts"),
            // One category needs no heading: Skia's `layer` is all there is.
            ...current.categories.flatMap(({ name, entries }) => [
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
    )
  },
})
