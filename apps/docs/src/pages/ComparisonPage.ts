import { Schema } from "effect"
import { Html } from "effect/ui/html"
import {
  authoring,
  benchmarkIssue,
  benchmarkPullRequest,
  benchmarkSources,
  cuts,
  dialogueCalibration,
  dialogueData,
  externalMeasurements,
  graphicsExports,
  graphicsStills,
  historicalFootage,
  historicalPilot,
  historicalRhythm,
  nextMeasurements,
  otherExports,
  revisionPilot,
} from "../comparison.ts"
import { comparisonTitle } from "../pageTitles.ts"
import { SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"
import styles from "./ComparisonPage.module.css"
import house from "./FeaturesPage.module.css"

const description =
  "Local video render timings, agent deliveries, and source comparisons for corte, fframes, HyperFrames, Remotion and FFmpeg."
const longest = Math.max(...cuts.map((cut) => cut.frames))

const ResultTable = <M>(
  h: Html.H<M>,
  label: string,
  columns: ReadonlyArray<string>,
  rows: ReadonlyArray<readonly [string, ...Array<string>]>,
) =>
  h.div
    .class(styles.tableViewport)
    .attr("role", "region")
    .attrs({ "aria-label": label, tabindex: "0" })
    .children(
      h.table
        .class(styles.results)
        .children(
          h.caption.children(label),
          h.thead.children(h.tr.children(...columns.map((column) => h.th.attr("scope", "col").children(column)))),
          h.tbody.children(
            ...rows.map(([name, ...cells]) =>
              h.tr.children(h.th.attr("scope", "row").children(name), ...cells.map((cell) => h.td.children(cell))),
            ),
          ),
        ),
    )

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

const CaseFrames = <M>(h: Html.H<M>, name: string, alt: string, caption: string) =>
  h.figure
    .class(styles.frames)
    .children(
      h.img.attrs({ src: `/features/comparison/${name}.png`, alt, width: "968", height: "180", loading: "lazy" }),
      h.figcaption.class(styles.meta).children(caption),
    )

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
        h.p.class(house.eyebrow).children("Video tooling benchmarks"),
        h.h1.children("Same edit. Different tools."),
        h.p
          .class(house.lede)
          .children(
            "Compare the time to export the same video, what five agents delivered, and what their code had to change when the edit moved.",
          ),
        h.nav
          .class(styles.jump)
          .attr("aria-label", "On this page")
          .children(
            h.a.attr("href", "#speed").children("Render speed"),
            h.a.attr("href", "#results").children("Agent results"),
            h.a.attr("href", "#code").children("Code and workflows"),
            h.a.attr("href", "#next").children("What we measure next"),
          ),
      ),
      CueMap(h),
    )

const Speed = <M>(h: Html.H<M>) =>
  h.section
    .class(styles.section)
    .attr("id", "speed")
    .children(
      h.p.class(house.eyebrow).children("01 / Local rendering"),
      h.h2.children("From source to an MP4"),
      h.p
        .class(styles.intro)
        .children(
          "Four implementations of the same 12-second 2D spot: 1920×1080 at 30 fps, three vector scenes, no audio. Each tool redraws the spot and encodes a new H.264 file. All 48 timed exports passed frame count, dimensions, codec and pixel checks at 10 cue frames.",
        ),
      h.p.class(styles.meta).children("Apple M5 Max · 18 cores · 36 GB · macOS 27.0.1 · FFmpeg 9.0.2"),
      CaseFrames(
        h,
        "graphics",
        "A moving lockup, bars growing on a chart, and the final wipe, all in the blue-accent version.",
        "Frames 30, 180 and 270 · sampled from the revised corte export",
      ),
      ResultTable(
        h,
        "Vector spot · seconds, median (observed range) · six blocks per condition",
        ["Workflow", "Prepared → MP4", "Source edit → MP4", "Valid"],
        graphicsExports.map((row) => [row.tool, row.prepared, row.edit, row.validated]),
      ),
      h.div.class(styles.case).children(
        h.h3.children("Check just one frame"),
        h.p
          .class(styles.intro)
          .children(
            "Each tool starts a new command and writes a PNG of the chart at frame 180. The second condition saves the accent edit first. This is the time to a correct still an agent can inspect; live editors have a separate clock.",
          ),
        ResultTable(
          h,
          "Vector spot stills · seconds, median (observed range) · all 48 stills passed",
          ["Workflow", "Prepared → PNG", "Source edit → PNG"],
          graphicsStills.map((row) => [row.tool, row.prepared, row.edit]),
        ),
      ),
      h.div.class(styles.case).children(
        h.h3.children("Footage and editable 3D"),
        h.p
          .class(styles.intro)
          .children(
            "The footage case trims a synthetic recording with its original sound, between two plates. The 3D case orbits two lit and unlit boxes, one crossing in front of the other. Every tool rendered the 3D scene from live geometry.",
          ),
        ResultTable(
          h,
          "Prepared exports · seconds, median (observed range) · all six runs per tool and case passed",
          ["Workflow", "Footage and audio · 6 s, 640×360", "Editable 3D · 5 s, 1280×720"],
          otherExports.map((row) => [row.tool, row.footage, row.orbit]),
        ),
        CaseFrames(
          h,
          "footage",
          "The red opener, a magenta source frame with its identifying binary code, and the blue closer.",
          "Frames 10, 80 and 160 · sampled from the corte footage export",
        ),
        CaseFrames(
          h,
          "orbit",
          "Three stages of a camera orbit: an amber piece moves from left of the teal body, across its face, and out to the right.",
          "Frames 0, 74 and 149 · sampled from the corte Space export",
        ),
        h.p
          .class(styles.references)
          .children(
            "Footage checks identify frames by their embedded index and check source tones and silence. 3D checks verify the object’s position and occlusion. Lighting and antialiasing differ by renderer. The footage case has no captions, and the 3D case tests opaque geometry rather than a full composited shot.",
          ),
      ),
      h.div
        .class(styles.notes)
        .children(
          h.div.children(
            h.h3.children("What the clock includes"),
            h.p.children(
              "Prepared starts a fresh export process with dependency and project caches warm. The edit clock also includes saving an accent-color change. fframes can reuse its Rust binary in the first case and rebuilds it in the second. Remotion enters through its source and bundles again. Neither a live browser nor a previous MP4 is reused.",
            ),
          ),
          h.div.children(
            h.h3.children("How to read the numbers"),
            h.p.children(
              "The validation runs after export. The range shows every measured run, including slow ones. This is a single-machine calibration with tool-specific raster and encoder paths; passing the oracle does not establish pixel-identical output or equal compression quality.",
            ),
          ),
        ),
      h.p
        .class(styles.references)
        .children(
          h.a.attr("href", benchmarkSources).children("Fixtures, commands and raw trials"),
          " · ",
          h.a.attr("href", benchmarkPullRequest).children("Comparison changes on GitHub"),
        ),
    )

const AgentResults = <M>(h: Html.H<M>) =>
  h.section
    .class(styles.section)
    .attr("id", "results")
    .children(
      h.p.class(house.eyebrow).children("02 / Agent authoring and revision"),
      h.h2.children("Five workflows completed the dialogue edit"),
      h.p
        .class(styles.intro)
        .children(
          "In one common calibration, each agent started with an installed tool and the same three synthetic WAVs. A fresh session then replaced the second take and inserted a silent yellow shot. All five initial deliveries and all five revisions passed the same picture and audio checks, including after a clean rebuild.",
        ),
      h.p.class(styles.meta).children(`${dialogueCalibration.date} · ${dialogueCalibration.environment}`),
      ResultTable(
        h,
        "One initial session and one fresh revision session per workflow",
        ["Workflow", "Initial session", "Revision session", "Rebuilt", "Asset-only retake"],
        dialogueCalibration.runs.map((run) => [
          run.tool,
          seconds(run.initialMs),
          seconds(run.revisionMs),
          "2/2",
          run.retake,
        ]),
      ),
      h.div
        .class(styles.notes)
        .children(
          h.div.children(
            h.h3.children("What the session time includes"),
            h.p.children(
              "The clock includes model work, edits and checking; dependencies were installed before it started. The five sessions overlapped, with an eight-minute limit per phase. fframes used its CPU backend, and the browser sandbox settings differ from the render runs above. One attempt per tool cannot establish a typical time or success rate.",
            ),
          ),
          h.div.children(
            h.h3.children("One more take, with no code edits"),
            h.p.children(
              "We swapped the 1.8-second WAV for a 2.4-second WAV in each revised project. The corte and Bash / FFmpeg deliveries took timing from the file, so the later cues moved. The other three agents’ sources used fixed lengths. This is a property of the submitted code; those tools can express other approaches.",
            ),
          ),
        ),
      h.p
        .class(styles.references)
        .children(
          "Bash / FFmpeg is the general-purpose arm, without a video framework. ",
          h.a.attr("href", dialogueData).children("Session and rebuild data"),
          " include shell calls, token usage and failed retake checks.",
        ),
      h.details.class(styles.history).children(
        h.summary.children("Earlier agent pilots"),
        h.p
          .class(styles.references)
          .children(
            "corte and Remotion each passed four revisions in the ",
            h.a.attr("href", historicalPilot).children("OpenCode pilot"),
            ". In a separate Codex pilot, agents started from handwritten films; all three revised deliveries also passed clean rebuilds.",
          ),
        h.p
          .class(styles.references)
          .children(
            "The ",
            h.a.attr("href", historicalRhythm).children("first dialogue and rhythm batch"),
            " scored 24/24 valid outputs across corte, Remotion and Revideo. The ",
            h.a.attr("href", historicalFootage).children("early footage batch"),
            " scored 8/8 across corte and Remotion, but one session found the corte skill through its working directory. These runs used different setups.",
          ),
        ResultTable(
          h,
          "Earlier Codex revision-only sessions · high effort",
          ["Workflow", "Session", "Tool calls", "Render attempts"],
          revisionPilot.runs.map((run) => [run.tool, `${run.seconds} s`, String(run.tools), String(run.renders)]),
        ),
      ),
    )

const CodeAndWorkflows = <M>(h: Html.H<M>) =>
  h.section
    .class(styles.section)
    .attr("id", "code")
    .children(
      h.p.class(house.eyebrow).children("03 / Authoring and capabilities"),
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
                    h.dt.children("Footage and captions"),
                    h.dd.children(tool.media),
                    h.dt.children("Editable 3D"),
                    h.dd.children(tool.threeD),
                  ),
                h.div.class(styles.sources).children(h.a.attr("href", tool.docs).children("Docs")),
              ),
          ),
        ),
    )

const OutsideBenchmarks = <M>(h: Html.H<M>) =>
  h.section
    .class(styles.section)
    .attr("id", "references")
    .children(
      h.p.class(house.eyebrow).children("04 / Published comparisons"),
      h.h2.children("What other benchmarks time"),
      h.p
        .class(styles.intro)
        .children(
          "These are published results from other teams. Their workloads, hardware and clocks differ from the calibration above.",
        ),
      h.div
        .class(styles.notes)
        .children(
          ...externalMeasurements.map(({ title, note, source }) =>
            h.div.children(h.h3.children(h.a.attr("href", source).children(title)), h.p.children(note)),
          ),
        ),
    )

const Next = <M>(h: Html.H<M>) =>
  h.section
    .class(styles.section)
    .attr("id", "next")
    .children(
      h.p.class(house.eyebrow).children("05 / Still to measure"),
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
  view: (h) =>
    h.div
      .class(house.page, styles.page)
      .children(Hero(h), Speed(h), AgentResults(h), CodeAndWorkflows(h), OutsideBenchmarks(h), Next(h)),
})
