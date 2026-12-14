import { comparisonTitle, engineNames } from "./pageTitles.ts"
import { type Competitor, SiteRoute } from "./routes.ts"

// A dated comparison. Keep the evidence pinned even when the live guides move on.
export const reviewed = "2026-12-13"
const revision = "0e06d11860de456a3ea3f838bb4d9524fe1f2c52"
const repo = "https://github.com/fedeya/corte"
const guide = (ref: string, slug: string) => `${repo}/blob/${ref}/apps/docs/src/content/${slug}.md`
const released = (slug: string) => guide("v0.1.2", slug)
const remotion = "https://www.remotion.dev/docs"
const hyperframes = "https://github.com/heygen-com/hyperframes/blob/v0.10.42"
const cli = `${hyperframes}/docs/packages/cli.mdx`

const engines = {
  remotion: {
    version: "4.0.549",
    date: "2026-12-07",
    tag: "https://github.com/remotion-dev/remotion/tree/v4.0.549",
    summary:
      "Choose corte for a film an agent can time, mix and inspect in TypeScript. Choose Remotion for a React video editor, an embedded Player or Lambda rendering.",
    decision:
      "If a customer needs to change a title in your React app and see it play immediately, start with Remotion Player. If the deliverable is a finished short and the title has to land on the end of a spoken line, corte can use the voice timing in the shot and report what it drew.",
    recommendation:
      "For an animated short, corte main can put a camera and lights in a typed 3D view and report which lights cast shadows into fog. That gives an agent a way to diagnose a missing beam. For an existing React Three Fiber scene, Remotion can keep the scene and its materials in React.",
    question: "Will a dissolve move the next beat?",
    answer:
      "Two 60-frame sequences with a 12-frame TransitionSeries.Transition occupy 108 frames in Remotion. The composition duration is set separately. Budget for the overlap, or use an Overlay for a flash that leaves both sequences intact. In corte the fade straddles the cut, so the full sequence still spans 120 frames.",
    evidence: `${remotion}/transitions/transitionseries`,
    file: "Eclipse.tsx",
    code: "const t = useCurrentFrame() / useVideoConfig().fps\nconst x = 480 - 280 * Math.cos(Math.PI * t / 4)",
    commands:
      "bun add remotion@4.0.549 @remotion/cli@4.0.549 react@19.3.1 react-dom@19.3.1\nbunx remotion render Eclipse.tsx Eclipse remotion.mp4\nbunx remotion still Eclipse.tsx Eclipse mid.png --frame=60",
    links: [
      { label: "Remotion Player", href: `${remotion}/player` },
      { label: "Remotion Lambda", href: `${remotion}/lambda` },
      { label: "Client-side rendering", href: `${remotion}/client-side-rendering` },
      { label: "CLI reference", href: `${remotion}/cli` },
    ],
  },
  hyperframes: {
    version: "0.10.42",
    date: "2026-12-13",
    tag: "https://github.com/heygen-com/hyperframes/tree/v0.10.42",
    summary:
      "Choose corte for typed shots, native rendering and mix analysis in one film. Choose HyperFrames for editable HTML, browser animation and visual timeline edits.",
    decision:
      "If the brief starts with a web layout and ends with a designer adjusting keyframes, keep the CSS and use HyperFrames Studio. If it starts with dialogue and the camera, captions and score all follow the take, corte can pass the line’s timing directly to the view.",
    recommendation:
      "For a narrated series, corte main can feed dialogue into a compressor on the music bus, then measure the exported file. That makes the mix rule reusable across episodes. For a one-off edit where a producer wants to draw a volume curve by hand, HyperFrames Studio exposes automation lanes.",
    question: "What happens when the voice take gets longer?",
    answer:
      "In corte a shot can wait for a line to finish. Its end then moves the following shot, and the same line supplies the caption. A fixed shot can instead fail on overrun. HyperFrames lets you move a clip after another with `timeline move` and preview the edit with `--plan`. That’s useful when an editor wants to approve each change.",
    evidence: cli,
    file: "index.html",
    code: 'const timeline = gsap.timeline({ paused: true })\ntimeline.to("#moon", { attr: { cx: 760 }, duration: 4, ease: "sine.inOut" }, 0)',
    commands:
      "bun add hyperframes@0.10.42\nbunx hyperframes render . --fps 30 -o hyperframes.mp4\nbunx hyperframes snapshot . --at 2",
    links: [
      { label: "HyperFrames skills and rendering", href: `${hyperframes}/README.md` },
      { label: "GSAP timing", href: `${hyperframes}/docs/guides/gsap-animation.mdx` },
      { label: "Studio audio effects", href: `${hyperframes}/docs/studio/audio-effects.mdx` },
      { label: "CLI reference", href: cli },
    ],
  },
}

const rows = [
  {
    topic: "Shots and time",
    corte:
      "An Effect timeline runs in film time. A shot can return a cue to its view, so changing a pause moves picture and sound together.",
    source: "compositions",
    remotion: [
      "React components read the current frame. Sequence places a section by start frame and duration and gives it a local clock.",
      `${remotion}/sequence`,
    ],
    hyperframes: [
      "HTML attributes set start, duration and track. A paused GSAP timeline gives the renderer a playhead it can seek.",
      `${hyperframes}/docs/guides/gsap-animation.mdx`,
    ],
  },
  {
    topic: "Camera and light",
    corte:
      "Space draws 3D on the GPU. Set focus, shadows, fog and motion blur in the film and composite the result with 2D layers.",
    source: "pixels-and-3d",
    remotion: [
      "@remotion/three brings the frame clock into React Three Fiber. Reuse Three.js materials, scenes and tooling.",
      `${remotion}/three`,
    ],
    hyperframes: [
      "Use Three.js for a moving camera, or mix SVG, CSS and Lottie in one HTML composition.",
      `${hyperframes}/README.md`,
    ],
  },
  {
    topic: "Sound design",
    corte:
      "Place a sound by a named point such as a swell’s peak. Apply filters to a voice, a group, a role or the master. A one-shot can ring across a cut.",
    source: "audio-and-captions",
    remotion: [
      "Set volume on Audio or Video. A function of the frame draws a gain curve, useful for fades timed to an existing animation.",
      `${remotion}/audio/volume`,
    ],
    hyperframes: [
      "Studio has track effects, group buses, automation and a carve effect that makes room for narration in music.",
      `${hyperframes}/docs/studio/audio-effects.mdx`,
    ],
  },
  {
    topic: "Voice and captions",
    corte:
      "Generate a voice locally or with ElevenLabs. A spoken line supplies both its timing and caption text. Burn captions in or export SRT and VTT.",
    source: "audio-and-captions",
    remotion: [
      "Import subtitles or transcribe audio. Style typed caption data with React, HTML and CSS.",
      `${remotion}/captions`,
    ],
    hyperframes: [
      "Use the CLI for text to speech or transcribe footage to get word timestamps. Export SRT or VTT from the transcript.",
      cli,
    ],
  },
  {
    topic: "Agent review",
    corte:
      "`corte check` builds each frame without rasterizing. `inspect` returns the scene as JSON. `motion` tracks a view, `listen` measures the mix and `rhythm` compares cuts with onsets.",
    source: "rendering",
    remotion: [
      "Official agent skills cover creation and rendering. Use Studio to scrub the composition or render a still at a precise frame for review.",
      `${remotion}/agents/skills`,
    ],
    hyperframes: [
      "`hyperframes check` runs lint and browser checks for layout, motion and contrast. `snapshot` can compare against reference footage. `audio` reports onsets and loudness.",
      cli,
    ],
  },
  {
    topic: "Rendering",
    corte:
      "Bun runs the film, Skia draws frames and FFmpeg encodes the movie. Local rendering needs no browser. Space needs a compatible GPU backend.",
    source: "rendering",
    remotion: [
      "The local CLI uses Chrome Headless Shell by default. Remotion also offers browser-side export and distributed rendering on AWS Lambda.",
      `${remotion}/options/browser-executable`,
    ],
    hyperframes: [
      "Headless Chrome seeks through the page and FFmpeg encodes it. The same HTML can be previewed and edited in a browser.",
      `${hyperframes}/README.md`,
    ],
  },
  {
    topic: "Iteration",
    corte:
      "Save approved frames with `snapshot`, check them after edits and use `--incremental` to reuse eligible frames and encoded segments.",
    source: "rendering",
    remotion: [
      "Use the Player for interactive previews driven by React props. The render CLI can export a frame range with `--frames`.",
      `${remotion}/cli/render`,
    ],
    hyperframes: [
      "Edit clips on the timeline, review snapshots and render a time range with `--start` and `--end`. `check` can reuse an unchanged result.",
      cli,
    ],
  },
] as const

export const changes = [
  {
    topic: "Timing",
    release: "`Composition.entry`, `Film.composition` and a shot-local frame counter.",
    main: "`Film.entry` and `Film.make`. Views read `age` and `remaining` in seconds. A transition still keeps the cut in place.",
    source: "films",
  },
  {
    topic: "Mix",
    release: "Music and ambience dip automatically under dialogue. `listen` measures the film’s mix.",
    main: "Ducking is explicit. Route a sidechain from a role, group or voice. Run `listen` on the encoded MP4 to measure delivery.",
    source: "audio-and-captions",
  },
  {
    topic: "3D",
    release: "`Space.source` draws the world as a pixel source.",
    main: "`h.space` mounts a tree of 3D views. Point lights can cast shadows through fog. A group can take ambient light from nearby objects.",
    source: "pixels-and-3d",
  },
  {
    topic: "Review",
    release: "`check` covers the film. Use `--scene` to render one shot.",
    main: "Limit `check` to a shot or range. Render one shot with `--shot`. `timeline` reports gaps between lines of dialogue.",
    source: "rendering",
  },
].map((change) => ({ ...change, href: guide(revision, change.source) }))

export const mainRef = { label: "main · 0e06d118", href: `${repo}/tree/${revision}` }
export const cut = {
  title: "Can the sound hit the cut?",
  text: "This second example uses corte main. The sky changes from blue to purple as the moon crosses the sun. A synthesized whoosh starts at 1.52 s, reaches its named peak at the cut (2.00 s) and ends at 2.32 s.",
  code: `yield* Film.shot(Dusk, { length: "2 seconds" })
yield* Sound.play(sweep, { sync: "peak" })
yield* Film.shot(Dawn, { length: "2 seconds", transition: Transition.fade("12 frames") })`,
  result:
    "The timeline reports a fade on frames 54–65 and a cut at frame 60. Both shots keep their two seconds. The render targeted −14 LUFS. The finished MP4 measured −15.1 LUFS integrated and −1.9 dBTP true peak, so the render report flagged the 1.1 LU shortfall.",
  commands: `git clone https://github.com/fedeya/corte.git
cd corte
git checkout ${revision}
bun install --frozen-lockfile
bun run build:native
# Save Cut.ts in the checkout root.
bun run corte timeline Cut.ts --json
bun run corte render Cut.ts --loudness -14 --output cut.mp4 --json
bun run corte listen cut.mp4 --json`,
}

export const method =
  "We rendered the same silent eclipse with each published package. The moon moves from left to right with sinusoidal easing and centers on the sun at frame 60. Each H.264 file has 120 frames at 960 × 540, 30 fps. This tests timing and authoring only. Encoder defaults differ. We did not benchmark speed, quality or cost."
const setup =
  "Save each source under the name shown in its own directory. Run bun init -y there before installing the dependencies. We used macOS on Apple silicon, Bun 1.4.3, Node 22.23.3 and FFmpeg 9.0.2. The browser renderers may download Chrome."
export const inspection = {
  title: "How can an agent verify the shot?",
  text: "Run `inspect` on the published corte example. At frame 60 the moon’s top-left corner is (350, 80). Add its 130 px radius to get (480, 210), the sun’s center. An agent can assert that alignment before encoding. A scene check cannot tell you whether the final pixels look right, so review the rendered frame too.",
  command: "bunx corte inspect Eclipse.ts --at 60 --json",
  output: '{"_tag":"Ellipse","at":{"x":350,"y":80},"width":260,"height":260,"fill":"#071627"}',
}

export const comparison = (engine: Competitor) => {
  const other = engines[engine]
  const name = engineNames[engine]
  const title = comparisonTitle(engine)
  const path = SiteRoute.print(SiteRoute.Compare({ params: { engine } }))
  return {
    ...other,
    name,
    title,
    reviewed,
    path,
    setup: setup + (engine === "hyperframes" ? " The HTML loads GSAP 3.13.0 from jsDelivr." : ""),
    rows: rows.map((row) => ({
      topic: row.topic,
      corte: row.corte,
      source: released(row.source),
      other: row[engine][0],
      evidence: row[engine][1],
    })),
    demos: [
      {
        name: "corte",
        version: "0.1.2",
        date: "2026-12-08",
        file: "Eclipse.ts",
        id: "corte",
        code: "const t = h.reads.time.frame / h.reads.time.fps\nconst x = 480 - 280 * Math.cos(Math.PI * t / 4)",
        commands:
          "bun add corte-video@0.1.2 effect@4.2.0 @effect/platform-bun@4.2.0\nbunx corte render Eclipse.ts --output corte.mp4\nbunx corte check Eclipse.ts --json",
      },
      { ...other, name, id: engine },
    ],
    sources: [
      { label: "corte-video 0.1.2", href: `${repo}/tree/v0.1.2` },
      mainRef,
      { label: `${name} ${other.version}`, href: other.tag },
      ...other.links,
    ],
  }
}
export type Comparison = ReturnType<typeof comparison>
