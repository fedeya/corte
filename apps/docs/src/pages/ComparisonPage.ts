import { Schema } from "effect"
import { Html } from "effect/ui/html"
import {
  authoring,
  benchmarkIssue,
  cuts,
  historicalPilot,
  nextMeasurements,
  pilotRig,
  revisionPilot,
} from "../comparison.ts"
import { comparisonTitle } from "../pageTitles.ts"
import { SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"
import styles from "./ComparisonPage.module.css"
import house from "./FeaturesPage.module.css"

const description =
  "How corte, fframes, HyperFrames and Remotion express the same edit, what our pilot measured, and what we still need to test."
const passed = revisionPilot.runs.filter((run) => run.passed && run.rebuilt && run.regressions === 0).length
const longest = Math.max(...cuts.map((cut) => cut.frames))

const CueMap = <M>(h: Html.H<M>) =>
  h.figure.class(styles.slate).children(
    h.figcaption.class(house.eyebrow).children("The dialogue brief · 30 fps"),
    ...cuts.map((cut) =>
      h.div.class(styles.cut).children(
        h.p.children(h.span.children(cut.label), h.code.children(`${cut.frames} frames`)),
        h.div
          .class(styles.strip)
          .style({ width: `${(cut.frames / longest) * 100}%` })
          .attr("aria-label", cut.shots.map((shot) => `${shot.color}: ${shot.frames} frames`).join(", "))
          .attr("role", "img")
          .children(
            ...cut.shots.map((shot) =>
              h.span
                .attr("data-color", shot.color)
                .style({ flexGrow: String(shot.frames) })
                .children(shot.color),
            ),
          ),
      ),
    ),
    h.p
      .class(styles.context)
      .children("Replace the second take. Insert one silent second. Keep the later cues in sync."),
  )

const Hero = <M>(h: Html.H<M>) =>
  h.header
    .class(house.hero, styles.hero)
    .children(
      h.div.children(
        h.p.class(house.eyebrow).children("Benchmarks · In progress"),
        h.h1.children("Same edit. Different tools."),
        h.p
          .class(house.lede)
          .children(
            "See how four video tools express one revision, what the agents actually delivered, and which tests still have to run.",
          ),
        h.nav
          .class(styles.jump)
          .attr("aria-label", "On this page")
          .children(
            h.a.attr("href", "#results").children("Pilot results"),
            h.a.attr("href", "#code").children("Code and workflows"),
            h.a.attr("href", "#next").children("What we measure next"),
          ),
      ),
      CueMap(h),
    )

const Results = <M>(h: Html.H<M>) =>
  h.section
    .class(styles.section)
    .attr("id", "results")
    .children(
      h.p.class(house.eyebrow).children("01 / Observed results"),
      h.h2.children(`${passed} of ${revisionPilot.runs.length} revisions passed`),
      h.p
        .class(styles.intro)
        .children(
          "Each fresh agent session started from a hand-written, validated film. Every revised MP4 passed the same picture and audio checks, and passed again after a clean rebuild from source.",
        ),
      h.p.class(styles.meta).children(`${revisionPilot.date} · ${revisionPilot.environment}`),
      h.div
        .class(styles.tableViewport)
        .attr("role", "region")
        .attrs({ "aria-label": "Dialogue pilot results", tabindex: "0" })
        .children(
          h.table
            .class(styles.results)
            .children(
              h.caption.children("One revision per workflow. Session observations are not render benchmarks."),
              h.thead.children(
                h.tr.children(
                  ...[
                    "Workflow",
                    "Valid MP4",
                    "Clean rebuild",
                    "Regressions",
                    "Session",
                    "Tool calls",
                    "Render attempts",
                  ].map((label) => h.th.attr("scope", "col").children(label)),
                ),
              ),
              h.tbody.children(
                ...revisionPilot.runs.map((run) =>
                  h.tr.children(
                    h.th.attr("scope", "row").children(run.tool),
                    h.td.children(run.passed ? "Pass" : "Fail"),
                    h.td.children(run.rebuilt ? "Pass" : "Fail"),
                    h.td.children(String(run.regressions)),
                    h.td.children(`${run.seconds} s`),
                    h.td.children(String(run.tools)),
                    h.td.children(String(run.renders)),
                  ),
                ),
              ),
            ),
        ),
      h.div
        .class(styles.notes)
        .children(
          h.div.children(
            h.h3.children("Why the clocks differ"),
            h.p.children(
              "The session time includes editing, checking, and working around sandbox problems. fframes fell back from Metal to CPU; HyperFrames used headless Chrome with one worker and browser GPU disabled. The ",
              h.a.attr("href", pilotRig).children("pilot changes"),
              " fix a logging path that also affected these sessions.",
            ),
          ),
          h.div.children(
            h.h3.children("An earlier batch"),
            h.p.children(
              "corte and Remotion each passed all four revisions in the ",
              h.a.attr("href", historicalPilot).children("earlier OpenCode pilot"),
              ". Those results used a different runner and project setup and sit outside this table.",
            ),
          ),
        ),
    )

const CodeAndWorkflows = <M>(h: Html.H<M>) =>
  h.section
    .class(styles.section)
    .attr("id", "code")
    .children(
      h.p.class(house.eyebrow).children("02 / How the edit is written"),
      h.h2.children("Where does the new second go?"),
      h.p
        .class(styles.intro)
        .children(
          "Excerpts from the agents’ source changes, with surrounding code omitted. The workflow notes describe the documented paths; they are not performance results.",
        ),
      h.div
        .class(styles.tools)
        .children(
          ...authoring.map((tool) =>
            h.article
              .class(styles.tool)
              .children(
                h.header.children(h.h3.children(tool.name), h.p.class(styles.meta).children(tool.language)),
                h.figure
                  .class(styles.snippet)
                  .children(h.figcaption.children(tool.origin), h.pre.children(h.code.children(tool.code))),
                h.p.class(styles.change).children(tool.change),
                h.dl
                  .class(styles.capabilities)
                  .children(
                    h.dt.children("Preview and export"),
                    h.dd.children(tool.preview),
                    h.dt.children("Inspection"),
                    h.dd.children(tool.inspect),
                    h.dt.children("Editable 3D"),
                    h.dd.children(tool.threeD),
                  ),
                h.div
                  .class(styles.sources)
                  .children(
                    h.a.attr("href", tool.docs).children("Docs"),
                    tool.source === undefined ? null : h.a.attr("href", tool.source).children("Source diff"),
                  ),
              ),
          ),
        ),
    )

const Next = <M>(h: Html.H<M>) =>
  h.section
    .class(styles.section)
    .attr("id", "next")
    .children(
      h.p.class(house.eyebrow).children("03 / Still to measure"),
      h.h2.children("What the next runs need to tell us"),
      h.ol
        .class(styles.pending)
        .children(
          ...nextMeasurements.map((item) =>
            h.li.children(
              h.h3.children(item.title),
              h.p.children(item.note),
              h.p.class(styles.meta).children(item.output),
            ),
          ),
        ),
      h.div
        .class(styles.sources)
        .children(
          h.a.attr("href", benchmarkIssue).children("Benchmark plan"),
          h.a.attr("href", "https://github.com/fedeya/corte/issues/229").children("Creative coverage"),
        ),
      h.p
        .class(styles.references)
        .children(
          "Related experiments: ",
          h.a
            .attr(
              "href",
              "https://github.com/dmtrKovalenko/fframes/tree/4dbf1e8a88f74ac539e7cbfd4ead6896bd3f62c3/render-bench/vs-remotion",
            )
            .children("fframes’ 4K stress test"),
          ", ",
          h.a
            .attr("href", "https://hyperframes.heygen.com/guides/hyperframes-vs-remotion")
            .children("HyperFrames’ launch-video test"),
          ", and ",
          h.a.attr("href", "https://voyager.so/blog/fframes-vs-remotion").children("Voyager’s edit and batch timings"),
          ".",
        ),
    )

export const ComparisonPage = Html.component({
  name: "ComparisonPage",
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [
    Seo.description(description),
    Seo.article({ title: comparisonTitle, description, path: SiteRoute.print(SiteRoute.Comparison()) }),
  ],
  view: (h) => h.div.class(house.page, styles.page).children(Hero(h), Results(h), CodeAndWorkflows(h), Next(h)),
})
