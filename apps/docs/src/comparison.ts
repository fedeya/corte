// Benchmark observations and excerpts. Each cohort retains its own starting state and clock.
export const benchmarkIssue = "https://github.com/fedeya/corte/issues/61"
export const historicalPilot = "https://github.com/fedeya/corte/tree/bench/2026-12-05-opencode"
export const historicalRhythm = "https://github.com/fedeya/corte/tree/bench/2026-12-04"
export const historicalFootage = "https://github.com/fedeya/corte/tree/bench/2026-12-05-footage"
export const benchmarkSources = "https://github.com/fedeya/corte/tree/main/benchmarks/comparison"
export const benchmarkPullRequest = "https://github.com/fedeya/corte/pull/247/files"
export const dialogueData =
  "https://github.com/fedeya/corte/blob/main/benchmarks/comparison/results/dialogue-agents.jsonl"

export const dialogueCalibration = {
  date: "December 6, 2026",
  environment: "Apple Silicon · Codex CLI 0.172.0 · GPT‑6.2 Sol, medium effort",
  runs: [
    { tool: "corte", initialMs: 117_898, revisionMs: 64_496, retake: "Passed" },
    { tool: "fframes", initialMs: 74_035, revisionMs: 54_895, retake: "Timing stayed fixed" },
    { tool: "HyperFrames", initialMs: 79_224, revisionMs: 56_359, retake: "Timing stayed fixed" },
    { tool: "Remotion", initialMs: 174_853, revisionMs: 63_058, retake: "Timing stayed fixed" },
    { tool: "Bash / FFmpeg", initialMs: 57_775, revisionMs: 45_413, retake: "Passed" },
  ],
}

export const graphicsExports = [
  { tool: "corte", prepared: "1.45 (1.04–5.19)", edit: "1.18 (1.03–1.25)", validated: "12/12" },
  { tool: "fframes", prepared: "1.15 (1.00–3.01)", edit: "6.55 (6.35–17.20)", validated: "12/12" },
  { tool: "HyperFrames", prepared: "6.11 (4.80–12.03)", edit: "5.74 (5.37–13.99)", validated: "12/12" },
  { tool: "Remotion", prepared: "4.65 (4.47–13.83)", edit: "4.52 (4.34–5.84)", validated: "12/12" },
]

export const otherExports = [
  { tool: "corte", footage: "0.56 (0.56–0.60)", orbit: "1.07 (1.03–1.09)" },
  { tool: "fframes", footage: "0.67 (0.66–1.03)", orbit: "0.77 (0.76–0.82)" },
  { tool: "HyperFrames", footage: "4.46 (4.43–4.49)", orbit: "3.95 (3.88–4.06)" },
  { tool: "Remotion", footage: "2.98 (2.96–3.02)", orbit: "2.99 (2.94–3.01)" },
]

export const graphicsStills = [
  { tool: "corte", prepared: "0.18 (0.18–0.19)", edit: "0.18 (0.18–0.18)" },
  { tool: "fframes", prepared: "0.55 (0.51–0.56)", edit: "4.67 (4.66–5.48)" },
  { tool: "HyperFrames", prepared: "1.12 (1.08–1.15)", edit: "1.09 (1.08–1.14)" },
  { tool: "Remotion", prepared: "1.53 (1.52–1.56)", edit: "1.57 (1.52–1.59)" },
]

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
    title: "Keep the preview open",
    note: "Measure first interactive preview and save-to-correct-frame with each tool’s live editor. Measure parameter-only variant batches and track memory across child processes.",
    output: "Live preview · retained processes · memory",
  },
  {
    title: "Combine footage, captions and 3D",
    note: "Put a live 3D scene over footage, add captions and check picture and sound against the same edit. Test HDR and shadow catching separately.",
    output: "Hybrid composition · advanced 3D coverage",
  },
  {
    title: "Judge the finished video blind",
    note: "Use an open creative brief with the same budget for each workflow. Judge full clips with audio and count how many attempts delivered something publishable.",
    output: "Blind preference · publishable clips per attempt",
  },
]
