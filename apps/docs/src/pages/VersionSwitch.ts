import type { Html } from "effect/ui/html"
import { versionLabel } from "../guides.ts"
import type { Version } from "../versions.ts"
import docs from "./docs.module.css"

// What a guide's and a module's page share about versions: the switch over the sidebar, and the
// notice over a page of the next version.

/**
 * The switch between the released docs and the next ones, at the top of the sidebar: each the same
 * page in that version, or its first page when it doesn't have this one.
 */
export const VersionSwitch = <M>(h: Html.H<M>, current: Version, hrefs: Record<Version, string>) =>
  h.nav
    .class(docs.versions)
    .attr("aria-label", "Version")
    .children(
      ...(["released", "next"] as const).map((version) =>
        h.a
          .class(version === current ? docs.active : "")
          .attrs({
            href: hrefs[version],
            title:
              version === "released" ? "What npm install corte-video gives you" : "What's on main, not released yet",
            ...(version === current ? { "aria-current": "page" } : {}),
          })
          .children(versionLabel(version)),
      ),
    )

/** Over a page of the next version: what it is, and the way back to the released one. */
export const NextNotice = <M>(h: Html.H<M>, released: string) =>
  h.p
    .class(docs.nextNotice)
    .children(
      h.strong.children("Not released yet. "),
      `This page shows corte as it is on main. npm install corte-video gives you ${versionLabel("released")}: `,
      h.a.attr("href", released).children(`read its docs`),
      ".",
    )
