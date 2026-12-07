import { Schema } from "effect"
import { Command, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import {
  agentFollowups,
  authoring,
  benchmarkIssue,
  benchmarkPullRequest,
  benchmarkSources,
  browserReuseBreakdown,
  browserReuseCharts,
  browserReuseMemory,
  cuts,
  diagnosisRuns,
  dialogue,
  exportCount,
  externalMeasurements,
  footageChart,
  graphicsCharts,
  heavyIncrementalCharts,
  heavyMetrics,
  historicalFootage,
  historicalPilot,
  historicalRhythm,
  hybridChart,
  incrementalCharts,
  nativePreviewCharts,
  nextMeasurements,
  orbitChart,
  previewCharts,
  revisionPilot,
  stillCharts,
  stillCount,
  trialFiles,
  variantChart,
  variantPreparation,
} from "../comparison.ts"
import { comparisonAgentsTitle, comparisonMethodTitle, comparisonRenderTitle, comparisonTitle } from "../pageTitles.ts"
import { RenderTest, renderTestHref, SiteRoute } from "../routes.ts"
import * as Seo from "../seo.ts"
import styles from "./ComparisonPage.module.css"

const overview = {
  label: "Overview",
  title: comparisonTitle,
  path: SiteRoute.print(SiteRoute.Comparison()),
  description: "Compare what video tools render, how long edits take, and what coding agents deliver.",
}
const render = {
  label: "Render speed",
  title: comparisonRenderTitle,
  path: SiteRoute.print(SiteRoute.ComparisonRender()),
  description: "Local export and still timings for corte, fframes, HyperFrames and Remotion.",
}
const agents = {
  label: "Agent results",
  title: comparisonAgentsTitle,
  path: SiteRoute.print(SiteRoute.ComparisonAgents()),
  description: "Five coding agents build and revise the same film. See their results and what each changed.",
}
const method = {
  label: "Method & data",
  title: comparisonMethodTitle,
  path: SiteRoute.print(SiteRoute.ComparisonMethod()),
  description: "The fixtures, environment, timing rules, checks and raw trial records behind the benchmarks.",
}

const Navigation = <M>(h: Html.H<M>, current: string) =>
  h.nav
    .class(styles.nav)
    .attr("aria-label", "Benchmark pages")
    .children(
      ...[overview, render, agents, method].map(({ path, label }) =>
        h.a.attrs({ href: path, "aria-current": current === path ? "page" : undefined }).children(label),
      ),
    )

const Heading = <M>(h: Html.H<M>, eyebrow: string, title: string, subtitle: string) =>
  h.header
    .class(styles.heading)
    .children(
      h.p.class(styles.label).children(eyebrow),
      h.h1.children(title),
      h.p.class(styles.lede).children(subtitle),
    )

const formatSeconds = (ms: number, precision = 2) => `${(ms / 1000).toFixed(precision)} s`
const shotRoot = "/features/comparison"
type ChartData = (typeof graphicsCharts)[number]
type TimingRow = ChartData["rows"][number]
type TimingGroup = {
  readonly label: string
  readonly lanes: ReadonlyArray<{ readonly condition: string; readonly row: TimingRow }>
}

const sampleTools = [
  { id: "corte", label: "corte" },
  { id: "fframes", label: "fframes" },
  { id: "hyperframes", label: "HyperFrames" },
  { id: "remotion", label: "Remotion" },
]

type FrameSample = {
  readonly file: "graphics" | "footage" | "orbit" | "hybrid" | "caption-revision" | "trim-repair"
  readonly frame: number
  readonly description: string
  readonly run: string
}

const Frames = <M>(h: Html.H<M>, { file, frame, description, run }: FrameSample) => {
  const agentDelivery = file === "caption-revision" || file === "trim-repair"
  const tools = agentDelivery ? [...sampleTools, { id: "general", label: "Bash / FFmpeg" }] : sampleTools
  return h.div.class(styles.samples).children(
    h.p.class(styles.label).children(agentDelivery ? "From the delivered MP4s" : "From the timed MP4s"),
    h.h3.children(`Same shot, ${agentDelivery ? "five" : "four"} exports · frame ${frame}`),
    h.div.class(styles.sampleGrid).children(
      ...tools.map(({ id, label }) => {
        const src = `${shotRoot}/${file}-${id}.png`
        return h.figure.children(
          h.figcaption.children(label, h.small.children(`Frame ${frame} · ${run}`)),
          h.a
            .attr("href", src)
            .children(
              h.img.attrs({
                src,
                alt: `Open frame ${frame} from the ${label} MP4 (${run}). ${description}`,
                width: "480",
                height: "270",
                loading: "lazy",
              }),
            ),
        )
      }),
    ),
    h.p.class(styles.sampleCaption).children(`${description} Open any frame for the full PNG.`),
  )
}

const Overview = <M>(h: Html.H<M>) =>
  h.div.children(
    Heading(
      h,
      "corte / Benchmarks",
      "How do video tools compare?",
      "The same footage, graphics and 3D rendered four ways. The same editing tasks given to five agent workflows.",
    ),
    h.div.class(styles.featured).children(
      h.a
        .class(styles.poster)
        .attr("href", render.path)
        .children(
          h.figure
            .class(styles.cover)
            .children(
              h.img.attrs({
                src: `${shotRoot}/orbit.png`,
                alt: "An amber piece crosses a teal box as the camera turns.",
                width: "968",
                height: "180",
              }),
              h.figcaption.children("From corte’s measured 3D export · frames 0, 74, 149"),
            ),
          h.div.children(
            h.p.class(styles.label).children("01 / Performance"),
            h.h2.children("How long does a render take?"),
            h.p.children(
              "Compare full exports, what changes after an edit, and the wait for a correct frame in preview.",
            ),
            h.span.class(styles.action).children("Explore render speed →"),
          ),
        ),
      h.a
        .class(styles.poster, styles.agentPoster)
        .attr("href", agents.path)
        .children(
          CueMap(h),
          h.div.children(
            h.p.class(styles.label).children("02 / Agent workflows"),
            h.h2.children("Can the agent make the edit?"),
            h.p.children(
              "See which deliveries passed, what changed in the code, and whether another take needed another edit.",
            ),
            h.span.class(styles.action).children("Explore agent results →"),
          ),
        ),
    ),
    h.dl
      .class(styles.counts)
      .children(
        h.div.children(h.dt.children("Core MP4 exports passed"), h.dd.children(String(exportCount))),
        h.div.children(h.dt.children("PNG stills passed"), h.dd.children(String(stillCount))),
        h.div.children(
          h.dt.children("Dialogue deliveries rebuilt"),
          h.dd.children(
            `${dialogue.filter((run) => run.initial?.replayPassed && run.revision?.replayPassed).length * 2}/${dialogue.length * 2}`,
          ),
        ),
      ),
    h.div
      .class(styles.callout)
      .children(
        h.div.children(
          h.h2.children("How to read the results"),
          h.p.children(
            "Every test has its own clock and pass criteria. ",
            h.a
              .attrs({ href: `${method.path}#limits`, rel: "external" })
              .children("Creative quality hasn’t been rated."),
          ),
        ),
        h.a.class(styles.action).attr("href", method.path).children("Methodology & downloads →"),
      ),
  )

const TimingPlot = <M>(h: Html.H<M>, title: string, groups: ReadonlyArray<TimingGroup>) => {
  const largest = Math.max(100, ...groups.flatMap(({ lanes }) => lanes.flatMap(({ row }) => row.values)))
  const step = largest > 10_000 ? 5000 : largest > 2000 ? 1000 : 500
  const limit = Math.ceil(largest / step) * step
  const position = (ms: number) => `${(100 * ms) / limit}%`

  return h.figure
    .class(styles.chart, groups.every(({ lanes }) => lanes.length === 1) ? styles.singlePlot : undefined)
    .children(
      h.figcaption.children(
        h.p.class(styles.label).children("Wall-clock time"),
        h.strong.children(title),
        h.span.class(styles.plotLegend).children("● Median   ━ Passing range   ·   Further left is faster"),
      ),
      h.div
        .class(styles.plotRow, styles.axis)
        .attr("aria-hidden", "true")
        .children(
          h.div.children(
            h.span.children("0"),
            h.span.children(`${limit / 2000}`),
            h.span.children(`${limit / 1000} s`),
          ),
        ),
      h.ul.class(styles.plotGroups).children(
        ...groups.map(({ label, lanes }) =>
          h.li.children(
            h.strong.class(styles.toolName).children(label),
            ...lanes.map(({ condition, row: { median, values, attempted } }) => {
              const low = values.at(0)
              const high = values.at(-1)
              return h.div.class(styles.plotRow).children(
                h.span.class(styles.condition).children(condition),
                h.span
                  .class(styles.track)
                  .attr("aria-hidden", "true")
                  .children(
                    low === undefined || high === undefined
                      ? null
                      : h.span.class(styles.range).style({ left: position(low), width: position(high - low) }),
                    median === undefined ? null : h.span.class(styles.marker).style({ left: position(median) }),
                  ),
                h.span
                  .class(styles.reading)
                  .children(
                    h.strong.children(median === undefined ? "—" : formatSeconds(median)),
                    h.small.children(`${values.length}/${attempted} valid`),
                  ),
              )
            }),
          ),
        ),
      ),
      h.details
        .class(styles.runDetails)
        .children(
          h.summary.children("Times for individual runs"),
          h.p.children("Passing times in ascending order. The counts above include failed attempts."),
          h.dl.children(
            ...groups.flatMap(({ label, lanes }) =>
              lanes.map(({ condition, row }) =>
                h.div.children(
                  h.dt.children(condition === "" ? label : `${label} · ${condition}`),
                  h.dd.children(
                    row.values.length === 0
                      ? "No passing runs"
                      : row.values.map((ms) => formatSeconds(ms, 3)).join(" · "),
                  ),
                ),
              ),
            ),
          ),
        ),
    )
}

const toolTimings = (first: ChartData, afterEdit?: ChartData): ReadonlyArray<TimingGroup> =>
  first.rows.map((row) => {
    const edited = afterEdit?.rows.find((next) => next.tool === row.tool)
    return {
      label: row.tool,
      lanes: [
        { condition: afterEdit === undefined ? "" : first.label, row },
        ...(edited === undefined || afterEdit === undefined ? [] : [{ condition: afterEdit.label, row: edited }]),
      ],
    }
  })

const modeTimings = (charts: ReadonlyArray<ChartData>): ReadonlyArray<TimingGroup> =>
  charts.map(({ label, rows }) => ({ label, lanes: rows.map((row) => ({ condition: "", row })) }))

const heavyReuse = heavyMetrics.flatMap(({ phase, incremental }) =>
  phase === "incremental-edit" && incremental ? [incremental.rasterizationsAvoided] : [],
)

const heavyMemory = (phase: string) => {
  const values = heavyMetrics.flatMap((row) =>
    row.phase === phase && row.peakFamilyRssKiB !== undefined ? [row.peakFamilyRssKiB / 1024 ** 2] : [],
  )
  return values.length === 0 ? "unavailable" : `${Math.min(...values).toFixed(2)}–${Math.max(...values).toFixed(2)} GiB`
}

const Download = <M>(h: Html.H<M>, name: keyof typeof trialFiles, label = "Download raw trials (JSONL)") =>
  h.a
    .class(styles.dataLink)
    .attrs({ href: trialFiles[name], download: `${name}.jsonl` })
    .children(`${label} ↓`)

type RenderCase = {
  readonly id: RenderTest
  readonly title: string
  readonly task: string
  readonly spec: string
  readonly clock: string
  readonly measurement: string
  readonly checks: string
  readonly timings: ReadonlyArray<TimingGroup>
  readonly log: keyof typeof trialFiles
  readonly sample?: FrameSample
  readonly result?: string
}

const renderCases: ReadonlyArray<RenderCase> = [
  {
    id: "graphics",
    title: "2D motion graphics",
    task: "Export a silent motion-graphics spot. Then change its accent color in the source and export the whole spot again.",
    spec: "MP4 · 1080p · 30 fps · 12 s",
    clock: "Repeat export vs. export after a color edit",
    measurement:
      "From launching the export command, or just before saving the edit, until the command exits. Any recompilation is included.",
    checks: "360 frames and the expected colors in the chart, cuts, wipe and end card.",
    timings: toolTimings(...graphicsCharts),
    log: "graphics-exports",
    sample: {
      file: "graphics",
      frame: 180,
      run: "Edit run 6",
      description: "The blue accent is the source edit, shown here in the middle shot.",
    },
    result: "fframes had the lowest repeat-export median; corte had the lowest after the color edit.",
  },
  {
    id: "footage",
    title: "Footage + audio",
    task: "Take seconds 2–6 of a test clip, keep its original audio, and put a one-second color plate on either side.",
    spec: "MP4 · 640×360 · 30 fps · 6 s",
    clock: "Export the trimmed clip and its audio",
    measurement:
      "From launching the export command on a prepared project until it exits. This includes decoding, trimming and encoding the new MP4.",
    checks: "Embedded source frame numbers and the timing of the source audio tones.",
    timings: toolTimings(footageChart),
    log: "footage-exports",
    sample: {
      file: "footage",
      frame: 80,
      run: "Repeat run 1",
      description: "The magenta is the test clip itself. The black-and-white cells encode its source frame number.",
    },
  },
  {
    id: "orbit",
    title: "Editable 3D orbit",
    task: "Render two editable 3D boxes as the camera orbits. The foreground box passes in front of the other one.",
    spec: "MP4 · 720p · 30 fps · 5 s",
    clock: "Render and encode the 3D scene",
    measurement:
      "From launching the export command until it exits, including drawing each frame from the 3D scene and encoding the MP4.",
    checks: "The foreground piece crosses and covers the other box at the expected poses.",
    timings: toolTimings(orbitChart),
    log: "orbit-exports",
    sample: {
      file: "orbit",
      frame: 74,
      run: "Repeat run 1",
      description: "The amber piece is halfway across the teal box. Shading can differ by renderer.",
    },
  },
  {
    id: "hybrid",
    title: "Footage, 3D + captions",
    task: "Take the same trimmed clip and audio, layer an editable 3D orbit over it, and show two timed captions.",
    spec: "MP4 · 640×360 · 30 fps · 6 s",
    clock: "Composite and encode all layers",
    measurement:
      "From launching the export command on a prepared project until it exits. All three visual layers and the audio go into the timed MP4.",
    checks: "Audio sync, source frame number, foreground movement, transparency and caption changes.",
    timings: toolTimings(hybridChart),
    log: "hybrid-exports",
    sample: {
      file: "hybrid",
      frame: 95,
      run: "Repeat run 1",
      description:
        "The magenta is the source clip, the boxes are editable 3D, and the white text is the active caption.",
    },
  },
  {
    id: "stills",
    title: "Terminal still",
    task: "Write frame 180 of the 2D spot to a PNG from the terminal. Repeat after changing the accent color in the source.",
    spec: "PNG · 1080p · Frame 180",
    clock: "PNG from the same source vs. after a color edit",
    measurement: "From launching the still command, or just before saving the edit, until the still command exits.",
    checks: "The PNG must show the expected design and accent at frame 180.",
    timings: toolTimings(...stillCharts),
    log: "graphics-stills",
  },
  {
    id: "live-preview",
    title: "Live preview",
    task: "Open the 2D spot in a browser editor, then change its accent color without closing the tab. fframes’ native window wasn’t tested here.",
    spec: "Live browser · Chrome already open",
    clock: "Time to the first correct frame",
    measurement:
      "From launching the server with Chrome already running, or just before saving the edit, until capturing the first correct screenshot.",
    checks: "The screenshot must contain the expected rendered colors. Server readiness alone does not count.",
    timings: toolTimings(...previewCharts),
    log: "graphics-preview",
    result:
      "Two Remotion post-edit captures timed out. Four passed; the two timeouts don’t establish an editor failure.",
  },
  {
    id: "incremental",
    title: "Incremental export",
    task: "Change only the 2D spot’s end card. In corte, export it once from scratch and once using frames cached by a previous export.",
    spec: "corte only · Two MP4 export modes",
    clock: "Same end-card edit, two export modes",
    measurement:
      "From just before saving the edit until the export command exits in each mode. The first export that fills the cache is timed separately.",
    checks: "Only the closing accent changes. All earlier cues must stay the same.",
    timings: modeTimings(incrementalCharts),
    log: "graphics-incremental",
    result: "The cache avoided drawing 339 of 360 frames in every run. The export times still overlap.",
  },
  {
    id: "variants",
    title: "Five variants",
    task: "Export the same 2D spot five times with different accent colors, passed in as inputs without changing any source files.",
    spec: "Five MP4s per batch · Three batches per tool",
    clock: "Total render time for five MP4s",
    measurement:
      "Add the time from launch to exit of each of the five export commands. One-time project preparation is outside this total.",
    checks: "Each MP4 must pass the 2D checks with its own distinct accent.",
    timings: toolTimings(variantChart),
    log: "graphics-variants",
    result: `fframes reused its binary (build: ${formatSeconds(variantPreparation.fframes)}). Remotion reused its bundle (build: ${formatSeconds(variantPreparation.remotion)}) and started Chrome for each export.`,
  },
]

const RenderCaseView = <M>(h: Html.H<M>, test: RenderCase, index: number) =>
  h.section
    .key(test.id)
    .attrs({ id: test.id, tabindex: "-1", "aria-labelledby": `${test.id}-title` })
    .children(
      h.header
        .class(styles.caseHeading)
        .children(
          h.p.class(styles.label).children(`${String(index + 1).padStart(2, "0")} / ${test.spec}`),
          h.h2.attr("id", `${test.id}-title`).children(test.title),
        ),
      h.dl
        .class(styles.caseNotes)
        .children(
          h.div.children(h.dt.children("The task"), h.dd.children(test.task)),
          h.div.children(h.dt.children("What we timed"), h.dd.children(test.measurement)),
          h.div.children(h.dt.children("How we checked it"), h.dd.children(test.checks)),
        ),
      test.result === undefined ? null : h.p.class(styles.caseResult).children(test.result),
      h.div
        .class(styles.caseEvidence)
        .children(TimingPlot(h, test.clock, test.timings), test.sample === undefined ? null : Frames(h, test.sample)),
      h.footer
        .class(styles.caseFooter)
        .children(Download(h, test.log), h.a.attr("href", method.path).children("How timings are measured →")),
      test.id === "variants"
        ? h.section
            .class(styles.section)
            .children(
              h.h2.children("What if Chrome stays open?"),
              h.p
                .class(styles.intro)
                .children(
                  "Two Remotion runs use the same renderer API, bundle and five accents. One opens Chrome for each output; the other keeps it for the batch. The clock runs from process launch to exit and leaves out bundling and validation. We check the format, frame count and expected pixels of all five exports.",
                ),
              TimingPlot(h, "Five MP4s with a restarted or retained browser", modeTimings(browserReuseCharts)),
              h.dl
                .class(styles.facts)
                .children(
                  ...browserReuseBreakdown.flatMap(({ label, first, later }) => [
                    h.dt.children(label),
                    h.dd.children(
                      first === undefined || later === undefined
                        ? "No passing batch"
                        : `First MP4: ${formatSeconds(first)} · Later MP4s: ${formatSeconds(later)} (medians)`,
                    ),
                  ]),
                ),
              browserReuseMemory.length === 0
                ? null
                : h.p
                    .class(styles.references)
                    .children(
                      `Across passing batches, the peak sampled RSS of the process family ranged from ${Math.min(...browserReuseMemory).toFixed(2)} to ${Math.max(...browserReuseMemory).toFixed(2)} GiB. Summing process RSS can count shared memory more than once.`,
                    ),
              Download(h, "graphics-browser-reuse"),
            )
        : null,
      test.id === "incremental"
        ? h.section
            .class(styles.section)
            .children(
              h.h2.children("A 26-second layered film"),
              h.p
                .class(styles.intro)
                .children(
                  "Four edited footage sequences with audio, timed captions and a 25-box 3D scene at 1080p. Both clocks start at saving the new end-card color and stop when the export command exits. The checker compares all 780 decoded frames and the decoded mix against the full export.",
                ),
              h.div
                .class(styles.caseEvidence)
                .children(
                  TimingPlot(
                    h,
                    "Full vs. incremental after the same end-card edit",
                    modeTimings(heavyIncrementalCharts),
                  ),
                  h.figure
                    .class(styles.cover)
                    .children(
                      h.img.attrs({
                        src: `${shotRoot}/heavy-corte.png`,
                        alt: "The layered footage with editable boxes and a caption.",
                        width: "480",
                        height: "270",
                        loading: "lazy",
                      }),
                      h.figcaption.children("corte · Frame 65 · Timed full export, block 1"),
                    ),
                ),
              heavyReuse.length === 0
                ? null
                : h.p
                    .class(styles.references)
                    .children(
                      `Incremental avoided drawing at least ${Math.min(...heavyReuse)} of 780 frames. Peak sampled RSS across the renderer and encoder processes was ${heavyMemory("full-edit")} full and ${heavyMemory("incremental-edit")} incremental. The sum can count shared memory more than once.`,
                    ),
              Download(h, "heavy-incremental"),
            )
        : null,
      test.id === "live-preview"
        ? h.section
            .class(styles.section)
            .children(
              h.h2.children("fframes in its native window"),
              h.p
                .class(styles.intro)
                .children(
                  "Open starts the compiled player at six seconds and stops at the first screenshot showing the right chart. After an edit, this test includes saving the color, recompiling and reopening the native window. The browser chart above times a tab that stays open.",
                ),
              h.div
                .class(styles.caseEvidence)
                .children(
                  TimingPlot(h, "Time to the correct native frame", modeTimings(nativePreviewCharts)),
                  h.figure
                    .class(styles.cover)
                    .children(
                      h.img.attrs({
                        src: `${shotRoot}/native-fframes.png`,
                        alt: "The fframes player paused at six seconds with the revised blue accent.",
                        width: "960",
                        height: "563",
                        loading: "lazy",
                      }),
                      h.figcaption.children("fframes · Native screenshot at 6 s · After-edit block 1"),
                    ),
                ),
              Download(h, "graphics-native-preview"),
            )
        : null,
    )

const RenderMessage = UiSchema.TaggedEnum({ SelectedTest: { test: RenderTest } })

const RenderResults = (h: Html.H<typeof RenderMessage.Type>, active: RenderTest) =>
  h.div.children(
    h.div
      .class(styles.renderHero)
      .children(
        Heading(
          h,
          "corte / Benchmarks",
          "Render benchmarks",
          "Compare eight video workflows on one Mac. Pick a test to see its timings and what counted as a correct result.",
        ),
        h.div
          .class(styles.heroMeta)
          .children(
            h.p.class(styles.label).children("Local calibration"),
            h.strong.children("Apple M5 Max"),
            h.p.children("18 CPU cores · 36 GB RAM"),
          ),
      ),
    h.div
      .class(styles.renderExplorer)
      .attr("id", "render-explorer")
      .children(
        h.nav
          .class(styles.caseNav)
          .attr("aria-label", "Render tests")
          .children(
            h.p.class(styles.label).children("Pick a test"),
            h.ol.children(
              ...renderCases.map(({ id, title }, index) =>
                h.li.children(
                  h.a
                    .attrs({ href: renderTestHref(id), "aria-current": id === active ? "true" : undefined })
                    .on(
                      "click",
                      ({ button, alt, ctrl, meta, shift }) =>
                        button === 0 && !alt && !ctrl && !meta && !shift
                          ? RenderMessage.SelectedTest({ test: id })
                          : undefined,
                      { preventDefault: true },
                    )
                    .children(h.span.attr("aria-hidden", "true").children(String(index + 1).padStart(2, "0")), title),
                ),
              ),
            ),
          ),
        h.div.children(
          ...renderCases.map((test, index) => (test.id === active ? RenderCaseView(h, test, index) : null)),
        ),
      ),
  )

const CueMap = <M>(h: Html.H<M>) =>
  h.figure.class(styles.slate).children(
    h.figcaption.children("Dialogue brief · expected cuts"),
    ...cuts.map((cut) =>
      h.div.class(styles.cut).children(
        h.p.children(h.span.children(cut.label), h.code.children(`${cut.frames} frames`)),
        h.div
          .class(styles.strip)
          .style({ width: `${(cut.frames / Math.max(...cuts.map((entry) => entry.frames))) * 100}%` })
          .attrs({
            role: "img",
            "aria-label": cut.shots.map((shot) => `${shot.color}: ${shot.frames} frames`).join(", "),
          })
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
  )

const FollowupCase = <M>(h: Html.H<M>, test: (typeof agentFollowups)[number]) =>
  h.details
    .class(styles.disclosure)
    .attr("id", test.id)
    .children(
      h.summary.children(
        h.strong.children(test.title),
        h.span.children(
          `${test.runs.reduce((sum, run) => sum + run.pairs, 0)}/${test.runs.reduce((sum, run) => sum + run.initial.length, 0)} attempts rebuilt both phases`,
        ),
      ),
      h.p.children(test.brief),
      h.div.class(styles.agentRows).children(
        ...test.runs.map(({ tool, initial, revision, pairs }) =>
          h.article.class(styles.agentRow).children(
            h.h3.children(tool),
            h.dl.children(
              h.div.children(
                h.dt.children("Both phases"),
                h.dd.class(styles.outcome).children(`${pairs}/${initial.length} rebuilt`),
              ),
              ...[
                { label: "Make the film", trials: initial },
                { label: "Revise the film", trials: revision },
              ].map(({ label, trials }) =>
                h.div.children(
                  h.dt.children(label),
                  h.dd
                    .class(styles.outcome)
                    .children(`${trials.filter((trial) => trial.replayPassed).length}/${trials.length} rebuilt`),
                  h.ul.class(styles.attempts).children(
                    ...trials.map((trial) => {
                      const result =
                        trial.status === "skipped_after_invalid_initial"
                          ? "Skipped"
                          : trial.replayPassed
                            ? "Passed"
                            : trial.passed
                              ? "Rebuild failed"
                              : "Did not pass"
                      return h.li.children(
                        `#${trial.attempt} ${result}`,
                        trial.ms === undefined ? "" : ` · ${formatSeconds(trial.ms, 1)}`,
                      )
                    }),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
      test.id === "footage"
        ? h.p.children(
            "In Bash / FFmpeg's first attempt, the audio was one second ahead of the picture. That delivery failed the initial checks and its revision was skipped.",
          )
        : null,
      test.id === "captions"
        ? Frames(h, {
            file: "caption-revision",
            frame: 30,
            description: "BRAVO runs first and stays on screen for two seconds after the revision.",
            run: "Attempt 1 · Revision",
          })
        : null,
    )

const AgentResults = <M>(h: Html.H<M>) =>
  h.div.children(
    Heading(
      h,
      "02 / Agent workflows",
      "Make a film. Revise it. Rebuild it.",
      "Five workflows used the same model and task brief. A clean rebuild checks whether each delivery still works from the saved source, with no prior output.",
    ),
    h.nav
      .class(styles.contents)
      .attr("aria-label", "Agent studies")
      .children(
        h.div.children(
          h.a.attr("href", "#dialogue").children("Dialogue and WAV swap"),
          h.a.attr("href", "#follow-ups").children("Rhythm, footage and captions"),
          h.a.attr("href", "#repair").children("Diagnose and repair"),
          h.a.attr("href", "#source-edits").children("Source edits"),
          h.a.attrs({ href: `${method.path}#limits`, rel: "external" }).children("What we haven’t tested"),
        ),
      ),
    h.div
      .class(styles.agentBrief)
      .attr("id", "dialogue")
      .children(
        h.div.children(
          h.p.class(styles.label).children("Dialogue / One attempt per workflow"),
          h.h2.children("All five finished. Two handled another take automatically."),
          h.p.children(
            "The agent replaced the second take and inserted a silent yellow shot. Then we swapped only the WAV for a longer take. corte and Bash / FFmpeg read its new length; the other three submissions kept their fixed timings.",
          ),
        ),
        CueMap(h),
      ),
    h.div
      .class(styles.runline)
      .children("GPT‑6.2 Sol · Medium effort · 8-minute limit per phase · Sessions ran concurrently"),
    h.div.class(styles.agentRows).children(
      ...dialogue.map(({ tool, initial, revision, retake }) =>
        h.article.class(styles.agentRow).children(
          h.h3.children(tool),
          h.dl.children(
            ...[
              { label: "Make the film", run: initial },
              { label: "Revise the film", run: revision },
            ].map(({ label, run }) =>
              run === undefined
                ? null
                : h.div.children(
                    h.dt.children(label),
                    h.dd.class(styles.outcome).children(run.replayPassed ? "Rebuilt" : "Did not pass"),
                    h.small.children(
                      run.session === undefined ? "No session time" : `${formatSeconds(run.session.ms, 1)} in session`,
                    ),
                  ),
            ),
            h.div.children(
              h.dt.children("Swap the WAV only"),
              h.dd.class(styles.outcome).children(retake?.replayPassed ? "Passed" : "Timing failed"),
              h.small.children("No agent or source edit"),
            ),
          ),
        ),
      ),
    ),
    h.p
      .class(styles.references)
      .children(
        "Session time includes reading, editing, rendering and checking. The rebuild and WAV swap are separate checks. ",
        Download(h, "dialogue-agents", "Download dialogue trials"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "follow-ups")
      .children(
        h.p.class(styles.label).children("Independent sessions for each brief"),
        h.h2.children("Rhythm, footage, captions and mix"),
        h.p
          .class(styles.intro)
          .children(
            "We counted an attempt only if both films passed and rebuilt. A revision starts only after the first film passes. Open a brief for the time and outcome of each session.",
          ),
        ...agentFollowups.map((test) => FollowupCase(h, test)),
        Download(h, "beat-footage-agents", "Download rhythm and footage sessions (JSONL)"),
        " · ",
        Download(h, "captions-agents", "Download caption and mix sessions (JSONL)"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "repair")
      .children(
        h.p.class(styles.label).children("Two repairs per workflow"),
        h.h2.children("Diagnose and repair the source trim"),
        h.p
          .class(styles.intro)
          .children(
            "Each starter chose the wrong four seconds of the footage. The two attempts shifted the same source range one second in either direction. We checked the reported source times, decoded picture and audio, unchanged source media, and a clean rebuild separately. The clock runs from agent launch to exit; grading and the rebuild are outside it.",
          ),
        h.div
          .class(styles.agentRows)
          .children(
            ...diagnosisRuns.map(({ tool, trials }) =>
              h.article
                .class(styles.agentRow)
                .children(
                  h.h3.children(tool),
                  h.dl.children(
                    h.div.children(
                      h.dt.children("Diagnosis"),
                      h.dd.children(`${trials.filter((trial) => trial.diagnosisPassed).length}/${trials.length}`),
                    ),
                    h.div.children(
                      h.dt.children("Valid repair with original media"),
                      h.dd.children(`${trials.filter((trial) => trial.passed).length}/${trials.length}`),
                    ),
                    h.div.children(
                      h.dt.children("Rebuilt with original media"),
                      h.dd.children(
                        `${trials.filter((trial) => trial.replayPassed && trial.replayAssetsUnchanged).length}/${trials.length}`,
                      ),
                    ),
                    h.div.children(
                      h.dt.children("Session time"),
                      h.dd.children(
                        h.ul
                          .class(styles.attempts)
                          .children(
                            ...trials.map((trial) =>
                              h.li.children(`#${trial.attempt} · ${formatSeconds(trial.ms, 1)}`),
                            ),
                          ),
                      ),
                    ),
                  ),
                ),
            ),
          ),
        Download(h, "diagnosis-agents"),
        Frames(h, {
          file: "trim-repair",
          frame: 60,
          description: "The encoded cells in the test footage identify which source frame survived the trim.",
          run: "Attempt 1 · Repair",
        }),
      ),
    h.section
      .class(styles.section)
      .attr("id", "source-edits")
      .children(
        h.p.class(styles.label).children("What the agent wrote"),
        h.h2.children("The same change in five sources"),
        h.p
          .class(styles.intro)
          .children(
            "Open a workflow to see its edit, how it previews a film, and the tools it has for inspecting output.",
          ),
        ...authoring.map((tool) =>
          h.details
            .class(styles.disclosure)
            .children(
              h.summary.children(h.strong.children(tool.name), h.span.children(tool.language)),
              h.p.children(tool.change),
              h.figure
                .class(styles.code)
                .children(h.figcaption.children(tool.origin), h.pre.children(h.code.children(tool.code))),
              h.dl
                .class(styles.facts)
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
              h.a.attr("href", tool.docs).children("Read the docs ↗"),
            ),
        ),
      ),
    h.details
      .class(styles.disclosure)
      .children(
        h.summary.children(h.strong.children("Earlier agent runs")),
        h.p.children(
          "The ",
          h.a.attr("href", historicalPilot).children("OpenCode dialogue pilot"),
          " passed four revisions per tool for corte and Remotion. The ",
          h.a.attr("href", historicalRhythm).children("earlier dialogue and rhythm batch"),
          " passed 24 of 24 outputs. The ",
          h.a.attr("href", historicalFootage).children("early footage batch"),
          " passed 8 of 8; one session found the corte skill through its working directory.",
        ),
        h.p.children(
          "A separate Codex revision-only pilot started with hand-written films. All three revisions passed clean rebuilds:",
        ),
        h.ul.children(
          ...revisionPilot.runs.map((run) =>
            h.li.children(`${run.tool}: ${run.seconds} s · ${run.tools} tool calls · ${run.renders} exports`),
          ),
        ),
      ),
  )

const clocks: ReadonlyArray<{ title: string; anchor: RenderTest; start: string; stop: string }> = [
  {
    title: "Repeat MP4 export",
    anchor: "graphics",
    start: "Launch a new command after a warm-up.",
    stop: "Export command exits.",
  },
  {
    title: "Full MP4 after a source edit",
    anchor: "graphics",
    start: "Just before writing the new color to source.",
    stop: "Export command exits; any recompilation is included.",
  },
  {
    title: "One terminal PNG",
    anchor: "stills",
    start: "Launch the still command, or start saving the edit.",
    stop: "Still command exits.",
  },
  {
    title: "Live browser preview",
    anchor: "live-preview",
    start: "Launch the server with Chrome running, or save with the tab open.",
    stop: "Capture the first screenshot with the expected pixels.",
  },
  {
    title: "Native fframes preview",
    anchor: "live-preview",
    start: "Launch the compiled player, or start saving and recompiling the edit.",
    stop: "Capture the first correct chart in the native window.",
  },
  {
    title: "Incremental MP4",
    anchor: "incremental",
    start: "Start saving the end-card change after the cache is seeded.",
    stop: "Export command exits. Seeding is timed separately.",
  },
  {
    title: "Five-variant batch",
    anchor: "variants",
    start: "Launch each of five commands after project preparation.",
    stop: "Each command exits; add the five command times.",
  },
  {
    title: "Remotion Chrome reuse",
    anchor: "variants",
    start: "Launch the batch process after bundling.",
    stop: "The process exits after rendering five MP4s and closing Chrome.",
  },
]

const Method = <M>(h: Html.H<M>) =>
  h.div.children(
    Heading(
      h,
      "03 / Method & data",
      "What counts as a result?",
      "The local renderer tests and the agent study have different clocks. This page records what starts the clock, what passes, and what still needs testing.",
    ),
    h.nav
      .class(styles.contents)
      .attr("aria-label", "Benchmark method")
      .children(
        h.div.children(
          h.a.attr("href", "#clocks").children("Timing rules"),
          h.a.attr("href", "#agent-method").children("Agent study"),
          h.a.attr("href", "#downloads").children("Trial downloads"),
          h.a.attr("href", "#limits").children("Still to measure"),
        ),
      ),
    h.section
      .class(styles.section)
      .attr("id", "clocks")
      .children(
        h.h2.children("Where each clock starts and stops"),
        h.p
          .class(styles.intro)
          .children(
            "We validate MP4s and PNGs after stopping the export clock. For live preview, seeing the correct frame is what stops the clock.",
          ),
        h.div
          .class(styles.clocks)
          .children(
            ...clocks.map(({ title, anchor, start, stop }) =>
              h.article.children(
                h.h3.children(h.a.attr("href", renderTestHref(anchor)).children(title)),
                h.dl.children(h.dt.children("Start"), h.dd.children(start), h.dt.children("Stop"), h.dd.children(stop)),
              ),
            ),
          ),
        h.dl
          .class(styles.facts)
          .children(
            h.dt.children("Machine"),
            h.dd.children("Apple M5 Max, 18 CPU cores, 36 GB memory, macOS 27.0.1. FFmpeg 9.0.2 checks the files."),
            h.dt.children("Versions"),
            h.dd.children("corte at 2bc5f84d; fframes 1.4.2; HyperFrames 0.10.15; Remotion 4.0.548."),
            h.dt.children("Prepared projects"),
            h.dd.children(
              "Repeat exports may reuse disk caches or a compiled binary. See each test for its exact conditions.",
            ),
            h.dt.children("Run order"),
            h.dd.children(
              "Six serial blocks per core test, three for the five-variant batch. Tools rotate within each test. The observed range spans the successful trials; failed counts remain visible.",
            ),
            h.dt.children("Output equivalence"),
            h.dd.children(
              "Every tool must pass the same format and case-specific checks. Rasterizers, encoding settings and output size may differ.",
            ),
          ),
        h.p
          .class(styles.references)
          .children(
            h.a.attr("href", benchmarkSources).children("Fixture source, commands and all conditions ↗"),
            " · ",
            h.a.attr("href", benchmarkPullRequest).children("Benchmark changes on GitHub ↗"),
          ),
      ),
    h.section
      .class(styles.section)
      .attr("id", "agent-method")
      .children(
        h.h2.children("Agent study"),
        h.p
          .class(styles.intro)
          .children(
            "Each workflow gets the same objective brief, assets, session limit and model. Tools and documentation are installed first. A fresh revision session starts from that workflow’s first delivery. A clean rebuild uses the saved source and installed dependencies with no earlier outputs.",
          ),
        h.p
          .class(styles.intro)
          .children(
            "The agent prompt disallowed internet access, but the sandbox did not enforce it. fframes used the CPU backend in that sandbox. Bash / FFmpeg was the general-purpose arm, with no video framework. The number of independent starts appears with each brief.",
          ),
        h.p
          .class(styles.intro)
          .children(
            "Session time runs from agent launch to exit. It includes reading, editing, rendering and any checks the agent runs. The benchmark’s own validation and clean rebuilds happen separately.",
          ),
      ),
    h.section
      .class(styles.section)
      .attr("id", "downloads")
      .children(
        h.h2.children("Download the trials"),
        h.p
          .class(styles.intro)
          .children("One JSON object per line. Includes failed trials and preflights where recorded."),
        h.ul
          .class(styles.downloads)
          .children(
            h.li.children(Download(h, "graphics-exports", "2D motion graphics")),
            h.li.children(Download(h, "footage-exports", "Footage and audio")),
            h.li.children(Download(h, "orbit-exports", "Editable 3D orbit")),
            h.li.children(Download(h, "hybrid-exports", "Footage, 3D and captions")),
            h.li.children(Download(h, "graphics-stills", "Terminal PNGs")),
            h.li.children(Download(h, "graphics-preview", "Live browser preview")),
            h.li.children(Download(h, "graphics-native-preview", "fframes native preview")),
            h.li.children(Download(h, "graphics-incremental", "Incremental MP4")),
            h.li.children(Download(h, "heavy-incremental", "Layered incremental MP4")),
            h.li.children(Download(h, "graphics-variants", "Five-variant batches")),
            h.li.children(Download(h, "graphics-browser-reuse", "Remotion browser reuse")),
            h.li.children(Download(h, "dialogue-agents", "Dialogue agents")),
            h.li.children(Download(h, "beat-footage-agents", "Rhythm and footage agents")),
            h.li.children(Download(h, "captions-agents", "Caption and mix agents")),
            h.li.children(Download(h, "diagnosis-agents", "Diagnosis and repair agents")),
            h.li.children(Download(h, "runner-preflights", "Separate runner failures before scoring")),
          ),
      ),
    h.section
      .class(styles.section)
      .children(
        h.h2.children("Other published benchmarks"),
        h.p
          .class(styles.intro)
          .children("These projects used different scenes, hardware and clocks. Each result belongs to its own test."),
        h.div
          .class(styles.sources)
          .children(
            ...externalMeasurements.map(({ title, note, source }) =>
              h.article.children(h.h3.children(h.a.attr("href", source).children(title)), h.p.children(note)),
            ),
          ),
      ),
    h.section
      .class(styles.section)
      .attr("id", "limits")
      .children(
        h.h2.children("Still to measure"),
        h.p
          .class(styles.intro)
          .children(
            "The checks tell us whether a film meets the fixture requirements. There are no blind human ratings yet, so these results don’t tell us which tool makes better-looking or better-sounding videos.",
          ),
        h.ul
          .class(styles.roadmap)
          .children(
            ...nextMeasurements.map(({ title, note }) => h.li.children(h.strong.children(title), h.p.children(note))),
          ),
        h.a.attr("href", benchmarkIssue).children("Benchmark study plan ↗"),
      ),
  )

const benchmarkPage = (
  name: string,
  page: { readonly title: string; readonly path: string; readonly description: string },
  content: typeof Overview,
) =>
  Html.component({ name, model: Schema.Struct({}), message: Schema.Never }).make({
    init: () => ({}),
    update: ($) => $.model,
    head: () => [Seo.description(page.description), Seo.article(page)],
    view: (h) => h.div.class(styles.page).children(Navigation(h, page.path), content(h)),
  })

export const ComparisonPage = benchmarkPage("ComparisonPage", overview, Overview)
export const ComparisonRenderPage = Html.component({
  name: "ComparisonRenderPage",
  props: Schema.Struct({ test: Schema.optional(RenderTest) }),
  model: Schema.Struct({}),
  message: RenderMessage,
}).make({
  init: () => ({}),
  update: ($, { test }) =>
    $.run(
      Router.patchSearch(SiteRoute, SiteRoute.ComparisonRender(), { test }, { history: "push" }).pipe(Command.asNoop),
    ),
  head: () => [Seo.description(render.description), Seo.article(render)],
  view: (h) =>
    h.div.class(styles.page).children(Navigation(h, render.path), RenderResults(h, h.props.test ?? "graphics")),
})
export const ComparisonAgentsPage = benchmarkPage("ComparisonAgentsPage", agents, AgentResults)
export const ComparisonMethodPage = benchmarkPage("ComparisonMethodPage", method, Method)
