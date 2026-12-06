import { Schema } from "effect"
import { Html } from "effect/ui/html"
import {
  agentFollowups,
  authoring,
  benchmarkIssue,
  benchmarkPullRequest,
  benchmarkSources,
  cuts,
  dialogue,
  exportCount,
  externalMeasurements,
  footageChart,
  graphicsCharts,
  historicalFootage,
  historicalPilot,
  historicalRhythm,
  hybridChart,
  incrementalCharts,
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
import { SiteRoute } from "../routes.ts"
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

const sampleTools = [
  { id: "corte", label: "corte" },
  { id: "fframes", label: "fframes" },
  { id: "hyperframes", label: "HyperFrames" },
  { id: "remotion", label: "Remotion" },
]

const Frames = <M>(h: Html.H<M>, file: string, frame: number, description: string, provenance: string) =>
  h.div
    .class(styles.samples)
    .children(
      h.h3.children(`Same shot, four exports · frame ${frame}`),
      h.p.children(`${description} ${provenance}`),
      h.div
        .class(styles.sampleGrid)
        .children(
          ...sampleTools.map(({ id, label }) =>
            h.figure.children(
              h.figcaption.children(label),
              h.img.attrs({
                src: `${shotRoot}/${file}-${id}.png`,
                alt: `${description} Frame ${frame} from ${label}'s measured MP4.`,
                width: "480",
                height: "270",
                loading: "lazy",
              }),
            ),
          ),
        ),
    )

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
            h.p.children("Compare full exports and the wait for a correct frame after an edit."),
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
          h.h2.children("Read the experiment"),
          h.p.children(
            "One Mac for the render timings. One session per workflow and phase in the dialogue study. Each result has its own test and raw records.",
          ),
        ),
        h.a.class(styles.action).attr("href", method.path).children("Methodology & downloads →"),
      ),
  )

type ChartData = (typeof graphicsCharts)[number]

const Chart = <M>(h: Html.H<M>, chart: ChartData, limit: number) =>
  h.figure.class(styles.chart).children(
    h.figcaption.children(
      chart.label,
      h.small.children(`${chart.rows[0]?.attempted ?? 0} attempts per tool · median and range`),
    ),
    h.div
      .class(styles.axis)
      .attr("aria-hidden", "true")
      .children(
        h.div.children(h.span.children("0"), h.span.children(`${limit / 2000}`), h.span.children(`${limit / 1000} s`)),
      ),
    h.ul.class(styles.bars).children(
      ...chart.rows.map(({ tool, median, values, attempted }) => {
        const low = values.at(0)
        const high = values.at(-1)
        return h.li.children(
          h.span.class(styles.toolName).children(tool),
          h.span
            .class(styles.track)
            .attr("aria-hidden", "true")
            .children(
              median === undefined ? null : h.span.class(styles.bar).style({ width: `${(100 * median) / limit}%` }),
              ...values.map((value, index) =>
                h.span.class(styles.dot).style({ left: `${(100 * value) / limit}%`, top: `${1 + (index % 3) * 3}px` }),
              ),
            ),
          h.span
            .class(styles.reading)
            .children(
              h.strong.children(median === undefined ? "—" : formatSeconds(median)),
              h.small.children(
                low === undefined || high === undefined
                  ? `0/${attempted} valid`
                  : `${formatSeconds(low)} – ${formatSeconds(high)}${values.length === attempted ? "" : ` · ${values.length}/${attempted} valid`}`,
              ),
            ),
        )
      }),
    ),
  )

const Charts = <M>(h: Html.H<M>, charts: ReadonlyArray<ChartData>) => {
  const largest = Math.max(100, ...charts.flatMap((chart) => chart.rows.flatMap((row) => row.values)))
  const step = largest > 10_000 ? 5000 : largest > 2000 ? 1000 : 500
  const limit = Math.ceil(largest / step) * step
  return h.div.class(styles.charts).children(...charts.map((chart) => Chart(h, chart, limit)))
}

const Download = <M>(h: Html.H<M>, name: keyof typeof trialFiles, label = "Download raw trials (JSONL)") =>
  h.a
    .class(styles.dataLink)
    .attrs({ href: trialFiles[name], download: `${name}.jsonl` })
    .children(`${label} ↓`)

const RenderResults = <M>(h: Html.H<M>) =>
  h.div.children(
    Heading(
      h,
      "01 / Render speed",
      "Time the render. Then time the edit.",
      "Every tool starts from editable source and makes a new output. A bar shows the median; dots are individual valid runs. Shorter is faster.",
    ),
    h.div.class(styles.runline).children("Apple M5 Max · macOS 27.0.1 · Each test has its own clock"),
    h.nav
      .class(styles.contents)
      .attr("aria-label", "Render tests")
      .children(
        h.a.attr("href", "#graphics").children("2D graphics"),
        h.a.attr("href", "#footage").children("Footage + audio"),
        h.a.attr("href", "#orbit").children("3D"),
        h.a.attr("href", "#hybrid").children("Hybrid"),
        h.a.attr("href", "#stills").children("Single frame"),
        h.a.attr("href", "#incremental").children("Incremental export"),
        h.a.attr("href", "#variants").children("Batch variants"),
        h.a.attr("href", "#live-preview").children("Live preview"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "graphics")
      .children(
        h.p.class(styles.label).children("Test A / MP4 export"),
        h.h2.children("2D motion graphics"),
        h.p
          .class(styles.intro)
          .children(
            "A 12-second silent spot at 1080p, 30 fps. The edit changes the accent color everywhere it appears.",
          ),
        Charts(h, graphicsCharts),
        h.p
          .class(styles.insight)
          .children(
            "fframes reused its Rust binary for a repeat export. After the same color edit it rebuilt that binary; corte reloaded the TypeScript source. Both exported the whole film again.",
          ),
        Frames(
          h,
          "graphics",
          180,
          "The middle shot is a bar chart with the revised blue accent.",
          "Each thumbnail is extracted from that tool’s timed MP4, edit run 6.",
        ),
        Download(h, "graphics-exports"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "footage")
      .children(
        h.p.class(styles.label).children("Test B / MP4 export"),
        h.h2.children("Trim footage with its audio"),
        h.p
          .class(styles.intro)
          .children(
            "Six seconds at 640×360, 30 fps. Two solid plates surround a four-second source trim. The checker reads embedded frame numbers and listens for the original tones in sync.",
          ),
        Charts(h, [footageChart]),
        Frames(
          h,
          "footage",
          80,
          "The black and white cells on the magenta source give the checker the precise frame number.",
          "Each thumbnail comes from that tool’s timed MP4, repeat run 1.",
        ),
        Download(h, "footage-exports"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "orbit")
      .children(
        h.p.class(styles.label).children("Test C / MP4 export"),
        h.h2.children("Orbit an editable 3D scene"),
        h.p
          .class(styles.intro)
          .children(
            "Five seconds at 720p, 30 fps. Every tool draws two boxes as the camera orbits. The checker verifies where the foreground object crosses and covers the other one.",
          ),
        Charts(h, [orbitChart]),
        Frames(
          h,
          "orbit",
          74,
          "The amber piece is halfway across the teal box; compare shading and edges.",
          "Each thumbnail comes from that tool’s timed MP4, repeat run 1.",
        ),
        Download(h, "orbit-exports"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "hybrid")
      .children(
        h.p.class(styles.label).children("Test D / MP4 export"),
        h.h2.children("Combine footage, 3D and captions"),
        h.p
          .class(styles.intro)
          .children(
            "The same six-second footage edit, now with a transparent 3D orbit in front of the clip and two timed captions. We check the original audio and frame code, plus 3D movement, caption changes and transparency.",
          ),
        Charts(h, [hybridChart]),
        Frames(
          h,
          "hybrid",
          95,
          "The magenta plate is the diagnostic footage. The boxes are rendered from editable 3D; the white text is the active cue.",
          "Each frame comes from that tool’s timed MP4, repeat run 1.",
        ),
        Download(h, "hybrid-exports"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "stills")
      .children(
        h.p.class(styles.label).children("Test E / PNG inspection"),
        h.h2.children("Get one correct frame"),
        h.p
          .class(styles.intro)
          .children(
            "Each tool's terminal command writes frame 180 of the 2D spot. The edit clock starts when the accent change is saved. A live editor left open is a separate test.",
          ),
        Charts(h, stillCharts),
        Download(h, "graphics-stills"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "incremental")
      .children(
        h.p.class(styles.label).children("Test F / One tool, two modes"),
        h.h2.children("Change only the end card"),
        h.p
          .class(styles.intro)
          .children(
            "In corte, the same edit changes the closing accent and leaves the first two scenes intact. Both paths make a new MP4. The incremental path starts with a cache seeded by an earlier export.",
          ),
        Charts(h, incrementalCharts),
        h.p
          .class(styles.insight)
          .children(
            "The cache avoided drawing 339 of 360 frames in every run. Wall-clock times still overlap on this very light scene. Seeding the cache is timed separately in the raw trials.",
          ),
        Download(h, "graphics-incremental"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "variants")
      .children(
        h.p.class(styles.label).children("Test G / Reuse the project"),
        h.h2.children("Export five versions without editing any code"),
        h.p
          .class(styles.intro)
          .children(
            "Each batch makes the same five MP4s, each with its own accent color passed as a runtime input. Three batches per tool. The chart sums the five export commands; one-time preparation is separate.",
          ),
        Charts(h, [variantChart]),
        h.p
          .class(styles.insight)
          .children(
            `fframes reused the compiled binary (build: ${formatSeconds(variantPreparation.fframes)}). Remotion reused the prepared bundle (bundle: ${formatSeconds(variantPreparation.remotion)}) but started Chrome for each export. corte passed JSON props; HyperFrames supplied composition variables.`,
          ),
        Download(h, "graphics-variants"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "live-preview")
      .children(
        h.p.class(styles.label).children("Test H / Live browser editors"),
        h.h2.children("Wait for the correct frame in preview"),
        h.p
          .class(styles.intro)
          .children(
            "Open starts the editor server and visits it from an already-running Chrome. Save changes the accent while the tab stays open. A screenshot must contain the expected rendered colors; server readiness alone does not count.",
          ),
        Charts(h, previewCharts),
        h.p
          .class(styles.insight)
          .children(
            "Two Remotion edit trials timed out in the screenshot sampler. The chart retains 4 of 6 observed values; those timeouts do not establish an editor failure. The native fframes window is outside this browser test.",
          ),
        Download(h, "graphics-preview"),
      ),
    h.p
      .class(styles.references)
      .children(h.a.attr("href", method.path).children("See exactly where the clocks start and stop →")),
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
        ...test.runs.map(({ tool, initial, revision }) =>
          h.article.class(styles.agentRow).children(
            h.h3.children(tool),
            h.dl.children(
              ...[
                { label: "Initial", trials: initial },
                { label: "Revision", trials: revision },
              ].map(({ label, trials }) =>
                h.div.children(
                  h.dt.children(label),
                  h.dd
                    .class(styles.outcome)
                    .children(`${trials.filter((trial) => trial.replayPassed).length}/${trials.length} rebuilt`),
                  h.small.children(
                    trials
                      .map((trial) => {
                        if (trial.status === "skipped_after_invalid_initial") return "Skipped"
                        if (trial.ms === undefined) return "Missing"
                        return `${formatSeconds(trial.ms, 1)}${trial.replayPassed ? "" : " · failed"}`
                      })
                      .join(" / "),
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
    )

const AgentResults = <M>(h: Html.H<M>) =>
  h.div.children(
    Heading(
      h,
      "02 / Agent workflows",
      "Make a film. Revise it. Rebuild it.",
      "Five workflows started with the same dialogue brief and three WAVs. Each fresh revision session had to replace the second take and insert a silent yellow shot.",
    ),
    h.div
      .class(styles.agentBrief)
      .children(
        h.div.children(
          h.p.class(styles.label).children("Dialogue / One session per phase"),
          h.h2.children("All five finished. Two handled another take automatically."),
          h.p.children(
            "The third take replaced only the WAV. corte and Bash / FFmpeg read the length from the file; the other three submissions had fixed timings.",
          ),
        ),
        CueMap(h),
      ),
    h.div
      .class(styles.runline)
      .children("GPT‑6.2 Sol · Medium effort · 8 minutes per phase · Sessions ran concurrently"),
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
                    h.dd.children(run.session === undefined ? "—" : formatSeconds(run.session.ms, 1)),
                    h.small.children(run.replayPassed ? "Rebuilt and passed" : "Did not pass rebuild"),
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
        "Session time includes reading, editing, rendering and checking. ",
        Download(h, "dialogue-agents", "Session logs and check outcomes"),
      ),
    h.section
      .class(styles.section)
      .attr("id", "follow-ups")
      .children(
        h.p.class(styles.label).children("Two separate follow-up cohorts"),
        h.h2.children("Rhythm and footage"),
        h.p
          .class(styles.intro)
          .children(
            "Each workflow gets two fresh starts per brief. A revision starts only after the first film passes. Results count full attempts, including invalid and skipped phases; session durations appear in attempt order.",
          ),
        ...agentFollowups.map((test) => FollowupCase(h, test)),
        Download(h, "beat-footage-agents", "Download rhythm and footage sessions (JSONL)"),
      ),
    h.section
      .class(styles.section)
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

const Method = <M>(h: Html.H<M>) =>
  h.div.children(
    Heading(
      h,
      "03 / Method & data",
      "What counts as a result?",
      "The local renderer tests and the agent study have different clocks. This page records what starts the clock, what passes, and what still needs testing.",
    ),
    h.section
      .class(styles.section)
      .children(
        h.h2.children("Render tests"),
        h.dl
          .class(styles.facts)
          .children(
            h.dt.children("Machine"),
            h.dd.children("Apple M5 Max, 18 CPU cores, 36 GB memory, macOS 27.0.1. FFmpeg 9.0.2 checks the files."),
            h.dt.children("Versions"),
            h.dd.children("corte at 2bc5f84d; fframes 1.4.2; HyperFrames 0.10.15; Remotion 4.0.548."),
            h.dt.children("Repeat export"),
            h.dd.children(
              "The export command starts a new process after a warm-up. It can reuse disk caches or a compiled binary. The clock stops when the command returns.",
            ),
            h.dt.children("After an edit"),
            h.dd.children(
              "The clock also includes saving the same accent-color change. Timing stops at the new MP4 or PNG; the checker runs afterwards.",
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
      .children(
        h.h2.children("Agent study"),
        h.p
          .class(styles.intro)
          .children(
            "Each workflow gets the same objective brief, assets, session limit and model. Tools and documentation are installed first. The revision runs in a fresh session against the original source with a new WAV. A clean replay uses the saved source and installed dependencies, with no earlier outputs.",
          ),
          h.p
            .class(styles.intro)
            .children(
              "The agent prompt disallowed internet access, but the sandbox did not enforce it. fframes used the CPU backend in that sandbox. Bash / FFmpeg was the general-purpose arm, with no video framework. The study has one start per workflow for dialogue and two each for rhythm and footage.",
            ),
          Download(h, "dialogue-agents", "Download dialogue results"),
          " · ",
          Download(h, "beat-footage-agents", "Download rhythm and footage results"),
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
      .children(
        h.h2.children("Still to measure"),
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
export const ComparisonRenderPage = benchmarkPage("ComparisonRenderPage", render, RenderResults)
export const ComparisonAgentsPage = benchmarkPage("ComparisonAgentsPage", agents, AgentResults)
export const ComparisonMethodPage = benchmarkPage("ComparisonMethodPage", method, Method)
