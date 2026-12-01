import { Head } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Code } from "../code.ts"
import reference from "../generated/api.json" with { type: "json" }
import { SiteRoute } from "../routes.ts"

export const referenceModules = reference

const moduleHref = (slug: string) => SiteRoute.print(SiteRoute.Reference({ params: { module: slug } }))

const rendering = new Set(["Assets", "Movie", "Output", "Rasterizer", "Resvg", "Skia", "Strip", "Svg"])
const groups = [
  { title: "Authoring", match: (name: string) => !rendering.has(name) },
  { title: "Rendering", match: (name: string) => rendering.has(name) },
]

// TSDoc uses backticks for code; render those stretches as <code>.
const prose = <M>(h: Html.H<M>, text: string) =>
  text
    .split(/(`[^`]+`)/)
    .map((part) => (part.startsWith("`") && part.endsWith("`") ? h.code.children(part.slice(1, -1)) : part))

export const ReferencePage = Html.component({
  name: "ReferencePage",
  props: Schema.Struct({ module: Schema.String }),
  // Each page mounts fresh per path (the App keys it), so the props seed the model once.
  model: Schema.Struct({ module: Schema.String }),
  message: Schema.Never,
}).make({
  init: ({ props }) => props,
  update: ($) => $.model,
  head: ($) => [Head.title(reference.find((entry) => entry.slug === $.props.module)?.name ?? "API reference")],
  view: (h, props) => {
    const current = reference.find((entry) => entry.slug === props.module)
    return h.div.class("docs").children(
      h.nav
        .class("sidebar")
        .attr("aria-label", "API reference")
        .children(
          ...groups.map(({ title, match }) =>
            h.div.children(
              h.p.class("sidebar-title").children(title),
              h.ol.children(
                ...reference
                  .filter((entry) => match(entry.name))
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
            h.p.class("summary").children(...prose(h, current.summary)),
            Code(h, `import { ${current.name} } from "corte"`, "ts"),
            ...current.entries.map((entry) =>
              h.section
                .class("entry")
                .attr("id", entry.name)
                .children(
                  h.h3.children(
                    h.a.attr("href", `#${entry.name}`).children(entry.name),
                    h.span.class(`kind ${entry.kind}`).children(entry.kind),
                  ),
                  entry.doc === "" ? null : h.p.children(...prose(h, entry.doc)),
                  Code(h, entry.signature, "ts", "code signature"),
                ),
            ),
          ),
    )
  },
})
