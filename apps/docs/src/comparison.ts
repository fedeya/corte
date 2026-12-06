// Benchmark observations and source excerpts. The two pilot batches are kept separate because
// they used different runners and starting projects.
export const benchmarkIssue = "https://github.com/fedeya/corte/issues/61"
export const pilotRig = "https://github.com/fedeya/corte/pull/247"
export const historicalPilot = "https://github.com/fedeya/corte/tree/bench/2026-12-05-opencode"
const historicalDiffs = "https://github.com/fedeya/corte/blob/bench/2026-12-05-opencode/revisions"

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
    origin: "Earlier pilot · Film.ts",
    code: `yield* Film.shot(ColorShot, Effect.gen(function* () {
  yield* Effect.sleep("1 second")
  return { color: "#FFFF00" }
}), { key: "yellow" })

// In the next shot:
const line = yield* Sound.play(lineB)
yield* line.ended`,
    change:
      "The agent inserted the new shot. The next shot already waited for the take to end, so its downstream timing moved with the audio.",
    preview: "Saving reloads the TypeScript film; preview and export draw through the same rasterizer.",
    inspect: "Timeline, structural checks, stills, contact sheets, and audio analysis.",
    threeD: "Space scenes with meshes, lights and cameras; the local renderer requires Apple Silicon.",
    source: `${historicalDiffs}/corte-dialogue-1.patch`,
    docs: "/docs/rendering",
  },
  {
    name: "fframes",
    language: "Rust · SVG",
    origin: "Revision pilot · dialogue.rs",
    code: `const B_LENGTH: usize = 54;
const B_START: usize = YELLOW_START + FPS;
const SQUARE_START: usize = B_START + B_LENGTH + FPS / 5;
const GREEN_START: usize = SQUARE_START + 2 * FPS / 5;

// In the frame's color match:
YELLOW_START..B_START => "#FFFF00",`,
    change: "The agent measured the take, entered its length in frames, and derived the later cues from that constant.",
    preview:
      "The native preview runs the compiled film. A Rust source edit rebuilds it; input variants can reuse a binary.",
    inspect: "Timeline, frame and SVG inspection, contact sheets, and audio analysis.",
    threeD: "A native scene graph through the optional three_d feature.",
    docs: "https://github.com/dmtrKovalenko/fframes/tree/v1.4.2/skills/fframes-video",
  },
  {
    name: "HyperFrames",
    language: "HTML · CSS · JavaScript",
    origin: "Revision pilot · index.html",
    code: `<div id="yellow" class="clip plate"
     style="background: #ff0"
     data-start="3" data-duration="1" data-track-index="0"></div>
<audio id="b" class="clip" src="assets/b.wav"
       data-start="4" data-duration="1.8" data-track-index="2"></audio>`,
    change: "The agent added an HTML clip and updated the start times and durations of the affected clips.",
    preview: "Live HTML preview; the local exporter seeks the composition and captures frames in Chrome.",
    inspect: "Lint, composition checks and snapshots.",
    threeD: "Three.js through a frame-seekable browser integration.",
    docs: "https://github.com/heygen-com/hyperframes/blob/v0.10.15/docs/concepts/compositions.mdx",
  },
  {
    name: "Remotion",
    language: "TypeScript · React",
    origin: "Earlier pilot · film.tsx",
    code: `const yellowDuration = fps;
const bStart = yellowStart + yellowDuration;
const bDuration = 54;

<Sequence name="Yellow shot" from={yellowStart}
          durationInFrames={yellowDuration}>
  <AbsoluteFill style={{ backgroundColor: "#FFFF00" }} />
</Sequence>`,
    change: "The agent added a Sequence, moved the blue cue after it, and updated the take length in frames.",
    preview: "Studio updates in the browser. Local export can reuse a prepared bundle and Chrome instance.",
    inspect: "Studio, rendered stills and frame sequences.",
    threeD: "An official React Three Fiber integration through @remotion/three.",
    source: `${historicalDiffs}/remotion-dialogue-1.patch`,
    docs: "https://www.remotion.dev/docs/",
  },
]

export const nextMeasurements = [
  {
    title: "Find and make the edit",
    note: "Put all five workflows in the same batch, from a blank project through a fresh-session revision. Measure time to the first correct edit and to a valid, reproducible delivery.",
    output: "Valid deliveries · edits attempted · time and cost",
  },
  {
    title: "Replace the take again",
    note: "Swap in another take without touching the source. See which dependent cuts, cues and captions move correctly and which numbers an agent has to re-enter.",
    output: "Cues preserved · timings manually changed",
  },
  {
    title: "Time preview and export separately",
    note: "Use equivalent 2D graphics and footage. Separate first preview, save to a corrected frame, and export to a valid MP4. Record what each tool reuses: binary, browser, bundle, or frames.",
    output: "Cold and prepared timings · memory · output checks",
  },
  {
    title: "Render the same editable 3D shot",
    note: "Start with a product shot, a camera orbit, a light and an occluding object. Validate the frames and repeat on a native machine; keep advanced features as separate coverage cases.",
    output: "Valid frames · render time · capability coverage",
  },
  {
    title: "Judge the finished video blind",
    note: "Use an open creative brief with the same budget for each workflow. Judge full clips with audio and count how many attempts delivered something publishable.",
    output: "Blind preference · publishable clips per attempt",
  },
]
