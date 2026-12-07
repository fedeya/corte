import { Schema } from "effect"
import graphicsLog from "../../../benchmarks/comparison/results/graphics-exports.jsonl?raw"
import graphicsDownload from "../../../benchmarks/comparison/results/graphics-exports.jsonl?url"
import stillsLog from "../../../benchmarks/comparison/results/graphics-stills.jsonl?raw"
import stillsDownload from "../../../benchmarks/comparison/results/graphics-stills.jsonl?url"
import footageLog from "../../../benchmarks/comparison/results/footage-exports.jsonl?raw"
import footageDownload from "../../../benchmarks/comparison/results/footage-exports.jsonl?url"
import orbitLog from "../../../benchmarks/comparison/results/orbit-exports.jsonl?raw"
import orbitDownload from "../../../benchmarks/comparison/results/orbit-exports.jsonl?url"
import hybridLog from "../../../benchmarks/comparison/results/hybrid-exports.jsonl?raw"
import hybridDownload from "../../../benchmarks/comparison/results/hybrid-exports.jsonl?url"
import incrementalLog from "../../../benchmarks/comparison/results/graphics-incremental.jsonl?raw"
import incrementalDownload from "../../../benchmarks/comparison/results/graphics-incremental.jsonl?url"
import heavyLog from "../../../benchmarks/comparison/results/heavy-incremental.jsonl?raw"
import heavyDownload from "../../../benchmarks/comparison/results/heavy-incremental.jsonl?url"
import variantsLog from "../../../benchmarks/comparison/results/graphics-variants.jsonl?raw"
import variantsDownload from "../../../benchmarks/comparison/results/graphics-variants.jsonl?url"
import browserReuseLog from "../../../benchmarks/comparison/results/graphics-browser-reuse.jsonl?raw"
import browserReuseDownload from "../../../benchmarks/comparison/results/graphics-browser-reuse.jsonl?url"
import variantPrep from "../../../benchmarks/comparison/results/graphics-variants-preparation.json?raw"
import previewLog from "../../../benchmarks/comparison/results/graphics-preview.jsonl?raw"
import previewDownload from "../../../benchmarks/comparison/results/graphics-preview.jsonl?url"
import nativePreviewLog from "../../../benchmarks/comparison/results/graphics-native-preview.jsonl?raw"
import nativePreviewDownload from "../../../benchmarks/comparison/results/graphics-native-preview.jsonl?url"
import dialogueLog from "../../../benchmarks/comparison/results/dialogue-agents.jsonl?raw"
import dialogueDownload from "../../../benchmarks/comparison/results/dialogue-agents.jsonl?url"
import moreAgentLog from "../../../benchmarks/comparison/results/beat-footage-agents.jsonl?raw"
import moreAgentDownload from "../../../benchmarks/comparison/results/beat-footage-agents.jsonl?url"
import captionAgentLog from "../../../benchmarks/comparison/results/captions-agents.jsonl?raw"
import captionAgentDownload from "../../../benchmarks/comparison/results/captions-agents.jsonl?url"
import diagnosisLog from "../../../benchmarks/comparison/results/diagnosis-agents.jsonl?raw"
import diagnosisDownload from "../../../benchmarks/comparison/results/diagnosis-agents.jsonl?url"
import preflightDownload from "../../../benchmarks/comparison/results/runner-preflights.jsonl?url"

// The charts and tables read the same trial records that a reader can download.
export const benchmarkIssue = "https://github.com/fedeya/corte/issues/61"
export const historicalPilot = "https://github.com/fedeya/corte/tree/bench/2026-12-05-opencode"
export const historicalRhythm = "https://github.com/fedeya/corte/tree/bench/2026-12-04"
export const historicalFootage = "https://github.com/fedeya/corte/tree/bench/2026-12-05-footage"
export const benchmarkSources = "https://github.com/fedeya/corte/tree/main/benchmarks/comparison"
export const benchmarkPullRequest = "https://github.com/fedeya/corte/pull/247/files"

const toolNames = {
  corte: "corte",
  fframes: "fframes",
  hyperframes: "HyperFrames",
  remotion: "Remotion",
  general: "Bash / FFmpeg",
}
const renderTools = ["corte", "fframes", "hyperframes", "remotion"] as const
const agentTools = [...renderTools, "general"] as const
const RenderTrial = Schema.fromJsonString(
  Schema.Struct({
    tool: Schema.Literals(renderTools),
    phase: Schema.String,
    block: Schema.Int,
    renderMs: Schema.Finite,
    passed: Schema.Boolean,
  }),
)
const AgentTrial = Schema.fromJsonString(
  Schema.Struct({
    tool: Schema.Literals(agentTools),
    phase: Schema.Literals(["initial", "revision", "retake"]),
    replayPassed: Schema.Boolean,
    session: Schema.optional(Schema.Struct({ ms: Schema.Finite, delivered: Schema.Boolean })),
    shellCalls: Schema.optional(Schema.Int),
    usage: Schema.optional(Schema.Struct({ input_tokens: Schema.Int, output_tokens: Schema.Int })),
    failed: Schema.Array(Schema.String),
  }),
)

const FollowupTrial = Schema.fromJsonString(
  Schema.Struct({
    tool: Schema.Literals(agentTools),
    brief: Schema.Literals(["beat", "footage", "captions"]),
    phase: Schema.Literals(["initial", "revision"]),
    attempt: Schema.Int,
    status: Schema.String,
    ms: Schema.optional(Schema.Finite),
    delivered: Schema.Boolean,
    passed: Schema.Boolean,
    replayPassed: Schema.Boolean,
    failed: Schema.Array(Schema.String),
  }),
)

const DiagnosisTrial = Schema.fromJsonString(
  Schema.Struct({
    tool: Schema.Literals(agentTools),
    attempt: Schema.Int,
    ms: Schema.Finite,
    passed: Schema.Boolean,
    diagnosisPassed: Schema.Boolean,
    replayAssetsUnchanged: Schema.Boolean,
    replayPassed: Schema.Boolean,
  }),
)

const renderTrials = (log: string) =>
  log
    .trim()
    .split("\n")
    .map((line) => Schema.decodeSync(RenderTrial)(line))
    .filter((trial) => trial.block > 0)

const medianOfSorted = (values: ReadonlyArray<number>) => {
  const lower = values[Math.floor((values.length - 1) / 2)]
  const upper = values[Math.floor(values.length / 2)]
  return lower === undefined || upper === undefined ? undefined : (lower + upper) / 2
}

const chart = (
  label: string,
  trials: ReadonlyArray<typeof RenderTrial.Type>,
  phase: string,
  tools: ReadonlyArray<(typeof renderTools)[number]> = renderTools,
) => ({
  label,
  rows: tools.map((tool) => {
    const rows = trials.filter((trial) => trial.phase === phase && trial.tool === tool)
    const values = rows.flatMap((trial) => (trial.passed ? [trial.renderMs] : [])).sort((a, b) => a - b)
    return { tool: toolNames[tool], values, attempted: rows.length, median: medianOfSorted(values) }
  }),
})

const graphics = renderTrials(graphicsLog)
const stills = renderTrials(stillsLog)
const footage = renderTrials(footageLog)
const orbit = renderTrials(orbitLog)
const hybrid = renderTrials(hybridLog)
const incremental = renderTrials(incrementalLog)
const heavy = renderTrials(heavyLog)
const variants = renderTrials(variantsLog)
const browserReuse = renderTrials(browserReuseLog)
const previews = renderTrials(previewLog)
const nativePreviews = renderTrials(nativePreviewLog)
const browserTools = ["corte", "hyperframes", "remotion"] as const
export const graphicsCharts = [
  chart("Export again", graphics, "prepared"),
  chart("After color edit", graphics, "source-edit"),
] as const
export const stillCharts = [
  chart("Draw again", stills, "still"),
  chart("After color edit", stills, "still-edit"),
] as const
export const footageChart = chart("Export picture and sound", footage, "prepared")
export const orbitChart = chart("Draw the scene and export", orbit, "prepared")
export const hybridChart = chart("Composite the layers and export", hybrid, "prepared")
export const incrementalCharts = [
  chart("Full export", incremental, "full-edit", ["corte"]),
  chart("Incremental export", incremental, "incremental-edit", ["corte"]),
]
export const heavyIncrementalCharts = [
  chart("Full export", heavy, "full-edit", ["corte"]),
  chart("Incremental export", heavy, "incremental-edit", ["corte"]),
]
const HeavyMetrics = Schema.fromJsonString(
  Schema.Struct({
    block: Schema.Int,
    phase: Schema.String,
    passed: Schema.Boolean,
    peakFamilyRssKiB: Schema.optional(Schema.Finite),
    incremental: Schema.optional(Schema.NullOr(Schema.Struct({ rasterizationsAvoided: Schema.Int }))),
  }),
)
export const heavyMetrics = heavyLog
  .trim()
  .split("\n")
  .map((line) => Schema.decodeSync(HeavyMetrics)(line))
  .filter((row) => row.passed && row.block > 0)
export const variantChart = chart("Five MP4s with five different accents", variants, "variants")
export const browserReuseCharts = [
  chart("Restart Chrome per export", browserReuse, "restarted", ["remotion"]),
  chart("Keep one Chrome process", browserReuse, "retained", ["remotion"]),
]
const BrowserReuseDetail = Schema.fromJsonString(
  Schema.Struct({
    block: Schema.Int,
    phase: Schema.Literals(["restarted", "retained"]),
    passed: Schema.Boolean,
    peakFamilyRssKiB: Schema.Finite,
    variants: Schema.Array(Schema.Struct({ renderMs: Schema.optional(Schema.Finite) })),
  }),
)
const browserReuseDetails = browserReuseLog
  .trim()
  .split("\n")
  .map((line) => Schema.decodeSync(BrowserReuseDetail)(line))
  .filter((row) => row.passed && row.block > 0)
export const browserReuseMemory = browserReuseDetails.map((row) => row.peakFamilyRssKiB / 1024 ** 2)
export const browserReuseBreakdown = [
  { phase: "restarted", label: "Restart Chrome" },
  { phase: "retained", label: "Keep Chrome" },
].map(({ phase, label }) => {
  const rows = browserReuseDetails.filter((row) => row.phase === phase)
  const times = (variants: (typeof BrowserReuseDetail.Type)["variants"]) =>
    variants.flatMap(({ renderMs }) => (renderMs === undefined ? [] : [renderMs])).sort((a, b) => a - b)
  return {
    label,
    first: medianOfSorted(times(rows.flatMap((row) => row.variants.slice(0, 1)))),
    later: medianOfSorted(times(rows.flatMap((row) => row.variants.slice(1)))),
  }
})
export const previewCharts = [
  chart("Open editor", previews, "preview-open", browserTools),
  chart("Save with tab open", previews, "preview-edit", browserTools),
] as const
export const nativePreviewCharts = [
  chart("Open the compiled player", nativePreviews, "native-open", ["fframes"]),
  chart("Save, recompile and reopen", nativePreviews, "native-after-edit", ["fframes"]),
]
export const variantPreparation = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ fframes: Schema.Finite, remotion: Schema.Finite })),
)(variantPrep)
export const exportCount = [...graphics, ...footage, ...orbit, ...hybrid].filter((trial) => trial.passed).length
export const stillCount = stills.filter((trial) => trial.passed).length
export const trialFiles = {
  "graphics-exports": graphicsDownload,
  "graphics-stills": stillsDownload,
  "graphics-incremental": incrementalDownload,
  "heavy-incremental": heavyDownload,
  "graphics-variants": variantsDownload,
  "graphics-browser-reuse": browserReuseDownload,
  "graphics-preview": previewDownload,
  "graphics-native-preview": nativePreviewDownload,
  "footage-exports": footageDownload,
  "orbit-exports": orbitDownload,
  "hybrid-exports": hybridDownload,
  "dialogue-agents": dialogueDownload,
  "beat-footage-agents": moreAgentDownload,
  "captions-agents": captionAgentDownload,
  "diagnosis-agents": diagnosisDownload,
  "runner-preflights": preflightDownload,
}

const dialogueTrials = dialogueLog
  .trim()
  .split("\n")
  .map((line) => Schema.decodeSync(AgentTrial)(line))
export const dialogue = agentTools.map((tool) => {
  const trials = dialogueTrials.filter((trial) => trial.tool === tool)
  return {
    tool: toolNames[tool],
    initial: trials.find((trial) => trial.phase === "initial"),
    revision: trials.find((trial) => trial.phase === "revision"),
    retake: trials.find((trial) => trial.phase === "retake"),
  }
})

const followups = [moreAgentLog, captionAgentLog]
  .join("\n")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line) => Schema.decodeSync(FollowupTrial)(line))
const diagnosisTrials = diagnosisLog
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line) => Schema.decodeSync(DiagnosisTrial)(line))
export const diagnosisRuns = agentTools.map((tool) => ({
  tool: toolNames[tool],
  trials: diagnosisTrials.filter((trial) => trial.tool === tool),
}))
export const agentFollowups = [
  {
    id: "beat",
    title: "Cut on the beat",
    brief: "Change the click from 120 to 100 BPM, swap two bars and preserve the timed flashes and hit.",
  },
  {
    id: "footage",
    title: "Retime a clip and its audio",
    brief: "Change the trim and speed, keep original audio in sync, and preserve the opening and closing plates.",
  },
  {
    id: "captions",
    title: "Reorder captioned takes and preserve the mix",
    brief:
      "Make three captioned cards, then move BRAVO before ALPHA and use a longer BRAVO take. Check caption timing and bounds on every frame, read the text mid-cue, and measure the expected take and bed levels in the decoded audio.",
  },
].map(({ id, title, brief }) => ({
  id,
  title,
  brief,
  runs: agentTools.map((tool) => {
    const trials = followups.filter((trial) => trial.brief === id && trial.tool === tool)
    const initial = trials.filter((trial) => trial.phase === "initial")
    const revision = trials.filter((trial) => trial.phase === "revision")
    return {
      tool: toolNames[tool],
      initial,
      revision,
      pairs: initial.filter(
        (run) => run.replayPassed && revision.some((next) => next.attempt === run.attempt && next.replayPassed),
      ).length,
    }
  }),
}))

export const revisionPilot = {
  date: "December 6, 2026",
  environment: "Apple Silicon · Codex CLI 0.172.0 · GPT‑6.2 Sol, high effort",
  // One session per arm. These are session measurements, not renderer timings.
  runs: [
    { tool: "Bash / FFmpeg", passed: true, rebuilt: true, regressions: 0, seconds: 122, tools: 15, renders: 2 },
    { tool: "fframes 1.4.2", passed: true, rebuilt: true, regressions: 0, seconds: 151, tools: 20, renders: 2 },
    { tool: "HyperFrames 0.10.15", passed: true, rebuilt: true, regressions: 0, seconds: 178, tools: 33, renders: 3 },
  ],
}

// The shot boundaries validated in the dialogue brief, expressed in frames at 30 fps.
export const cuts = [
  {
    label: "Before",
    frames: 255,
    shots: [
      { color: "Red", frames: 90 },
      { color: "Blue", frames: 54 },
      { color: "Green", frames: 111 },
    ],
  },
  {
    label: "After",
    frames: 303,
    shots: [
      { color: "Red", frames: 90 },
      { color: "Yellow", frames: 30 },
      { color: "Blue", frames: 72 },
      { color: "Green", frames: 111 },
    ],
  },
]

export const authoring = [
  {
    name: "corte",
    language: "TypeScript · Effect UI",
    origin: "Dialogue calibration · Film.ts",
    code: `yield* Film.shot(Yellow, Effect.sleep("1 second"))

// In the next shot:
const line = yield* Sound.play(lineB)
yield* Film.until(Moment.add(line.end, "0.2 seconds"))`,
    change:
      "The agent inserted the new shot. The next shot already waited for the take to end, so its downstream timing moved with the audio.",
    preview: "Saving reloads the TypeScript film; preview and export draw through the same rasterizer.",
    inspect: "Timeline, structural checks, stills, contact sheets, and audio analysis.",
    media: "Footage trims can carry the source audio. Dialogue cues and subtitle export live on the film timeline.",
    threeD: "Space scenes with meshes, lights and cameras; the local renderer requires Apple Silicon.",
    docs: "/docs/rendering",
  },
  {
    name: "fframes",
    language: "Rust · SVG",
    origin: "Dialogue calibration · src/lib.rs",
    code: `const B_LENGTH: usize = 54;
const BLUE_CUT: usize = YELLOW_CUT + FPS;
const SQUARE_START: usize = BLUE_CUT + B_LENGTH + 6;
const GREEN_CUT: usize = SQUARE_START + 12;

// In the frame's color match:
YELLOW_CUT..BLUE_CUT => "#FFFF00",`,
    change: "The agent measured the take, entered its length in frames, and derived the later cues from that constant.",
    preview:
      "The native preview runs the compiled film. A Rust source edit rebuilds it; input variants can reuse a binary.",
    inspect: "Timeline, frame and SVG inspection, contact sheets, and audio analysis.",
    media:
      "Clip ranges sample source video, with a placed audio track for its sound. Subtitle files can be read as cues.",
    threeD: "A native scene graph through the optional three_d feature.",
    docs: "https://github.com/dmtrKovalenko/fframes/tree/v1.4.2/skills/fframes-video",
  },
  {
    name: "HyperFrames",
    language: "HTML · CSS · JavaScript",
    origin: "Dialogue calibration · index.html",
    code: `<div id="yellow" class="clip shot"
     data-start="3" data-duration="1" data-track-index="0"></div>
<audio id="line-b" class="clip" src="assets/b.wav"
       data-start="4" data-duration="1.8" data-track-index="2"></audio>`,
    change: "The agent added an HTML clip and updated the start times and durations of the affected clips.",
    preview: "Live HTML preview; the local exporter seeks the composition and captures frames in Chrome.",
    inspect: "Lint, composition checks and snapshots.",
    media: "HTML video and audio clips use start, duration and source offset attributes. Captions are timed HTML.",
    threeD: "Three.js through a frame-seekable browser integration.",
    docs: "https://github.com/heygen-com/hyperframes/blob/v0.10.15/docs/concepts/compositions.mdx",
  },
  {
    name: "Remotion",
    language: "TypeScript · React",
    origin: "Dialogue calibration · film.tsx",
    code: `const lineB = frames(1.8);
const yellowDuration = frames(1);
const blueCut = yellowCut + yellowDuration;

<Sequence name="Yellow shot" from={yellowCut}
          durationInFrames={yellowDuration}>
  <AbsoluteFill style={{backgroundColor: '#FFFF00'}} />
</Sequence>`,
    change: "The agent added a Sequence, moved the blue cue after it, and updated the take length in frames.",
    preview: "Studio updates in the browser. Local export can reuse a prepared bundle and Chrome instance.",
    inspect: "Studio, rendered stills and frame sequences.",
    media: "The footage case uses OffthreadVideo. Caption rendering is React UI driven by caption data.",
    threeD: "An official React Three Fiber integration through @remotion/three.",
    docs: "https://www.remotion.dev/docs/",
  },
  {
    name: "Bash / FFmpeg",
    language: "Shell · FFmpeg filter graph",
    origin: "Dialogue calibration · film.sh",
    code: `yellow_cut=$((a_start + $(line_samples "$a") + half_second))
blue_cut=$((yellow_cut + sample_rate))
square_in=$((blue_cut + $(line_samples "$b") + beat))
green_cut=$((square_in + square_duration))`,
    change:
      "The script probes WAV lengths in samples, derives the following cues, and turns them into frame indices for a filter graph.",
    preview: "This delivery generates an MP4; a live preview would be another tool or script.",
    inspect: "ffprobe and FFmpeg filters, with the script responsible for matching audio samples to video frames.",
    media: "Trim, delay, subtitle and mix filters, with the edit assembled by the script.",
    threeD: "This delivery uses no 3D scene. A general-purpose workflow would need its own renderer.",
    docs: "https://ffmpeg.org/ffmpeg-filters.html",
  },
]

export const externalMeasurements = [
  {
    title: "fframes · 4K stress test",
    note: "300 dense 4K30 frames on the same M4 Max: 4.07 s with Skia GPU and 118.68 s with Remotion’s FFmpeg path. One run per path, after warm-up; the clock excludes browser startup and bundling, and capture and encode paths differ.",
    source:
      "https://github.com/dmtrKovalenko/fframes/tree/4dbf1e8a88f74ac539e7cbfd4ead6896bd3f62c3/render-bench/vs-remotion",
  },
  {
    title: "HyperFrames · launch-video authoring",
    note: "11:50 for HyperFrames and 12:30 for Remotion to produce an MP4. One session each with the same prompt; the creative outputs had different audio and effects. The clock includes agent work.",
    source: "https://hyperframes.heygen.com/guides/hyperframes-vs-remotion",
  },
  {
    title: "Voyager · source edit vs. five variants",
    note: "For one short title on an M5 Max, fframes and Remotion took 2.4 s and 8.4 s for a five-variant batch, but 4.8 s and 2.5 s after a source edit. The edit clock included rebuilding Rust.",
    source: "https://voyager.so/blog/fframes-vs-remotion",
  },
  {
    title: "ultrafast · graphics vs. footage",
    note: "On a Ryzen / RTX 5090 Linux system, the fastest tested Remotion and HyperFrames profiles reported 2.25 s and 3.31 s for graphics, then 6.69 s and 4.46 s for footage. Five runs after warm-up; hardware paths did not always match output quality.",
    source: "https://github.com/ultrafastmov/benchmarks",
  },
]

export const nextMeasurements = [
  {
    title: "Repeat across briefs",
    note: "Run enough independent agent sessions on rhythm, captions, footage and diagnosis to estimate how often each workflow delivers and preserves an edit.",
    output: "Success rates · cost · variation across briefs",
  },
  {
    title: "Test other warm render paths",
    note: "The Chrome reuse comparison is Remotion-only. Try additional retained-process paths when available and measure memory on longer batches.",
    output: "Retained processes · throughput · memory",
  },
  {
    title: "Stress more demanding 3D scenes",
    note: "Try complex assets, HDR, and shadows cast onto footage. The hybrid test uses simple boxes, clean transparency and two fixed caption cues.",
    output: "Advanced 3D coverage",
  },
  {
    title: "Judge the finished video blind",
    note: "Use an open creative brief with the same budget for each workflow. Judge full clips with audio and count how many attempts delivered something publishable.",
    output: "Blind preference · publishable clips per attempt",
  },
]
