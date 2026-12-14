import { comparisonTitle, engineNames } from "./pageTitles.ts"
import { type Competitor, SiteRoute } from "./routes.ts"

// A dated comparison. Keep the evidence pinned even when the live guides move on.
export const reviewed = "2026-12-13"
const revision = "0e06d11860de456a3ea3f838bb4d9524fe1f2c52"
const repo = "https://github.com/fedeya/corte"
const guide = (slug: string) => `${repo}/blob/${revision}/apps/docs/src/content/${slug}.md`
export const corteVersion = "0.2.0"
export const buildNote = "corte 0.2.0 is a preview built from source. The examples use the pinned revision below."
const remotion = "https://www.remotion.dev/docs"
const hyperframes = "https://github.com/heygen-com/hyperframes/blob/v0.10.42"
const cli = `${hyperframes}/docs/packages/cli.mdx`

const engines = {
  remotion: {
    version: "4.0.549",
    date: "2026-12-07",
    tag: "https://github.com/remotion-dev/remotion/tree/v4.0.549",
    choices: [
      "Choose corte when an agent needs to inspect both frames and audio.",
      "Choose Remotion for interactive video in a React app.",
    ],
    decision:
      "Use corte when a camera move, a caption and a sound need to follow the same cue. Use Remotion Player when customers need to edit a title and see the result live.",
    question: "Does a dissolve change the running time?",
    answer:
      "Two 60-frame shots with a 12-frame fade still take 120 frames in corte. Remotion’s `TransitionSeries.Transition` overlaps the sequences, so they occupy 108 frames. Its `Overlay` preserves timing for effects like flashes.",
    evidence: `${remotion}/transitions/transitionseries`,
    file: "Eclipse.tsx",
    code: "const t = useCurrentFrame() / useVideoConfig().fps\nconst x = 480 - 280 * Math.cos(Math.PI * t / 4)",
    commands:
      "bun init -y\nbun add remotion@4.0.549 @remotion/cli@4.0.549 react@19.3.1 react-dom@19.3.1\nbunx remotion render Eclipse.tsx Eclipse remotion.mp4\nbunx remotion still Eclipse.tsx Eclipse mid.png --frame=60",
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
    choices: [
      "Choose corte for narrated films with precise sound cues and native 3D.",
      "Choose HyperFrames to animate HTML and edit keyframes visually.",
    ],
    decision:
      "Use corte to apply the same dialogue-driven mix across a series. Use HyperFrames Studio when an editor wants to adjust keyframes and volume curves by hand.",
    question: "What if a voice take gets longer?",
    answer:
      "In corte, a shot can wait for the new take to finish and move the next cut automatically. In HyperFrames, preview a clip move with `timeline move --plan` before applying it.",
    evidence: cli,
    file: "index.html",
    code: 'const timeline = gsap.timeline({ paused: true })\ntimeline.to("#moon", { attr: { cx: 760 }, duration: 4, ease: "sine.inOut" }, 0)',
    commands:
      "bun init -y\nbun add hyperframes@0.10.42\nbunx hyperframes render . --fps 30 -o hyperframes.mp4\nbunx hyperframes snapshot . --at 2",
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
    topic: "Timing",
    corte: "A TypeScript timeline shares cues across shots, voices and music.",
    source: "films",
    remotion: ["React components read a local frame number inside each Sequence.", `${remotion}/sequence`],
    hyperframes: [
      "HTML tracks set clip timing and GSAP controls the motion.",
      `${hyperframes}/docs/guides/gsap-animation.mdx`,
    ],
  },
  {
    topic: "3D",
    corte: "Compose cameras, lights and volumetric fog in typed 3D views.",
    source: "pixels-and-3d",
    remotion: ["Reuse Three.js scenes and materials with React Three Fiber.", `${remotion}/three`],
    hyperframes: ["Combine Three.js with SVG, CSS and Lottie on one page.", `${hyperframes}/README.md`],
  },
  {
    topic: "Mixing",
    corte: "Trigger compression on the music bus directly from dialogue.",
    source: "audio-and-captions",
    remotion: ["Animate clip volume with a function of the current frame.", `${remotion}/audio/volume`],
    hyperframes: [
      "Automate track effects or carve space for speech in music.",
      `${hyperframes}/docs/studio/audio-effects.mdx`,
    ],
  },
  {
    topic: "Captions",
    corte: "Generate speech locally and use each line’s timing for subtitles.",
    source: "audio-and-captions",
    remotion: ["Import or transcribe captions and style them in React.", `${remotion}/captions`],
    hyperframes: ["Transcribe footage to word timestamps and export SRT or VTT.", cli],
  },
  {
    topic: "Agent review",
    corte: "Read scene geometry, motion paths and mix levels as JSON.",
    source: "rendering",
    remotion: ["Use agent skills to render stills or review frames in Studio.", `${remotion}/agents/skills`],
    hyperframes: ["Check layout, motion and contrast in Chrome and compare snapshots.", cli],
  },
  {
    topic: "Rendering",
    corte: "Bun runs the film, Skia draws frames and FFmpeg encodes without Chrome.",
    source: "rendering",
    remotion: ["Render locally in Chrome, in the browser or on AWS Lambda.", `${remotion}/options/browser-executable`],
    hyperframes: ["Headless Chrome captures the page and FFmpeg encodes the video.", `${hyperframes}/README.md`],
  },
  {
    topic: "Revisions",
    corte: "Check one shot and reuse unchanged frames and encoded segments.",
    source: "rendering",
    remotion: ["Preview changes in Player or render a frame range.", `${remotion}/cli/render`],
    hyperframes: ["Edit clips visually and render just the affected seconds.", cli],
  },
] as const

const checkout = `git clone https://github.com/fedeya/corte.git
cd corte
git checkout ${revision}
bun install --frozen-lockfile
bun run build:native`

export const cut = {
  title: "Hit the cut at frame 60",
  text: "A whoosh starts at 1.52 s, peaks as the sky changes color at 2 s and ends at 2.32 s. Move the cut and the sound follows.",
  code: `yield* Film.shot(Dusk, { length: "2 seconds" })
yield* Sound.play(sweep, { sync: "peak" })
yield* Film.shot(Dawn, { length: "2 seconds", transition: Transition.fade("12 frames") })`,
  result:
    "The timeline reports a fade on frames 54–65 and a cut at frame 60. Both shots keep their two seconds. The render targeted −14 LUFS. The finished MP4 measured −15.1 LUFS integrated and −1.9 dBTP true peak, so the render report flagged the 1.1 LU shortfall.",
  commands: `${checkout}
# Save Cut.ts in the checkout root.
bun run corte timeline Cut.ts --json
bun run corte render Cut.ts --loudness -14 --output cut.mp4 --json
bun run corte listen cut.mp4 --json`,
}

export const method =
  "Both renders use the same shapes and easing. The moon centers on the sun at frame 60. Each silent MP4 runs for four seconds at 960 × 540 and 30 fps. Encoder defaults differ. We did not benchmark speed, quality or cost."
const setup =
  "We used macOS on Apple silicon, Bun 1.4.3, Node 22.23.3 and FFmpeg 9.0.2. Run each example in a separate directory. The corte build requires Rust. The browser renderer may download Chrome."
export const inspection = {
  title: "How can an agent verify the shot?",
  text: "At frame 60, corte reports the moon’s bounding box at (350, 80). Add its radius of 130 px to get the sun’s center, (480, 210). An agent can check this before encoding.",
  command: "bun run corte inspect Eclipse.ts --at 60 --json",
  output: '{"_tag":"Ellipse","at":{"x":350,"y":80},"width":260,"height":260,"fill":"#071627"}',
}

export const comparison = (engine: Competitor) => {
  const other = engines[engine]
  const name = engineNames[engine]
  const title = comparisonTitle(engine)
  const path = SiteRoute.print(SiteRoute.Compare({ params: { engine } }))
  return {
    ...other,
    summary: other.choices.join(" "),
    name,
    title,
    reviewed,
    corteVersion,
    path,
    film: {
      movie: `/compare/perihelion-${engine}.mp4`,
      poster: `/compare/perihelion-${engine}.jpg`,
      source: "/compare/Perihelion.ts",
      captions: `/compare/perihelion-${engine}.vtt`,
      description:
        engine === "remotion"
          ? "Two spacecraft race through orbit. Compare scene and audio inspection in corte with live React previews in Remotion Player."
          : "Two spacecraft race through orbit. Compare scene and audio inspection in corte with visual keyframe editing in HyperFrames Studio.",
    },
    setup: setup + (engine === "hyperframes" ? " The HTML loads GSAP 3.13.0 from jsDelivr." : ""),
    rows: rows.map((row) => ({
      topic: row.topic,
      corte: row.corte,
      source: guide(row.source),
      other: row[engine][0],
      evidence: row[engine][1],
    })),
    demos: [
      {
        name: "corte",
        version: corteVersion,
        file: "Eclipse.ts",
        source: "/compare/Eclipse.ts",
        id: "corte",
        code: "const t = h.reads.time.age\nconst x = 480 - 280 * Math.cos((Math.PI * t) / 4)",
        commands: `${checkout}
# Save Eclipse.ts in the checkout root.
bun run corte check Eclipse.ts --json
bun run corte render Eclipse.ts --output corte.mp4`,
      },
      { ...other, name, id: engine, source: `/compare/${other.file}.txt` },
    ],
    sources: [
      { label: `corte ${corteVersion} · ${revision.slice(0, 8)}`, href: `${repo}/tree/${revision}` },
      { label: `${name} ${other.version} · ${other.date}`, href: other.tag },
      ...other.links,
    ],
  }
}
export type Comparison = ReturnType<typeof comparison>
