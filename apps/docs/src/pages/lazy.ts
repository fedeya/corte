import { Component } from "effect/ui"
import { guides, loadGuide } from "../guides.ts"
import { loadModule, modules } from "../modules.ts"

// Each guide's page and each module's in a chunk of its own, with the page's code: a page loads
// what it shows and nothing of the rest. The prerendered page stays on the screen while its chunk
// loads, and a link to one loads it on hover (App's `Router.prefetch`).

/** A page's chunk didn't load: the network dropped it, or the build has no such page. */
const loaded = <A>(load: Promise<A> | undefined) => load ?? Promise.reject(new Error("No such page in this build"))

/** A guide's page, by its slug. */
export const guidePages = new Map(
  guides.map((guide) => [
    guide.slug,
    Component.lazy("GuidePage", () =>
      Promise.all([import("./GuidePage.ts"), loaded(loadGuide(guide.slug))]).then(([page, data]) =>
        page.guidePage(guide, data.default),
      ),
    ),
  ]),
)

/** A module's page, by its slug. */
export const referencePages = new Map(
  modules.map((module) => [
    module.slug,
    Component.lazy("ReferencePage", () =>
      Promise.all([import("./ReferencePage.ts"), loaded(loadModule(module.slug))]).then(([page, data]) =>
        page.referencePage(data.default),
      ),
    ),
  ]),
)
